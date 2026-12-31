# @bartokjs/ws

`@bartokjs/ws` adds WebSocket support to a [Bartok](https://github.com/bartokjs/bartokjs) app. It has the same API on Node, Bun, Deno, Cloudflare Workers, and uWebSockets.js. The API is modeled on the core's server-sent events (`bartokjs/sse`): a function for a single connection, and a hub for many.

## Install

```sh
npm install bartokjs @bartokjs/ws
```

On Node, the [`ws`](https://github.com/websockets/ws) library creates the connections. It's a dependency of this package, and it's loaded when the first client connects. Bun, Deno, and Cloudflare Workers have their own WebSocket implementations, so `ws` is never loaded there.

## Use

A route returns a WebSocket like any other response:

```ts
import { bartok } from "bartokjs";
import { serve } from "bartokjs/serve";
import { webSocket } from "@bartokjs/ws";

const app = bartok().get("/echo", ({ request }) =>
  webSocket(request, {
    onOpen(peer) {
      peer.send("welcome");
    },
    onMessage(peer, data) {
      peer.send(data);
    },
  }),
);

serve(app);
```

A message is a `string` when the client sent text, and a `Uint8Array` when it sent binary data. `peer.send()` accepts the same two types.

The callbacks are closures, so they can use everything that the handler knows about the request, like the user that a hook found or a path parameter. To reject a client, the handler returns a different response instead of this one.

### A hub, for many clients

```ts
import { WebSocketHub } from "@bartokjs/ws";

const chat = new WebSocketHub<
  { name: string },
  { request: BartokRequest; user: User | null }
>({
  // Before there is a connection: the peer's data, or a response that refuses.
  upgrade: (ctx) =>
    ctx.user ? { name: ctx.user.name } : text("Sign in first", { status: 401 }),
  open(peer) {
    peer.send(`hello ${peer.data.name}`);
  },
  message(peer, data) {
    chat.broadcast(`${peer.data.name}: ${data}`, (other) => other !== peer);
  },
  close(peer, code, reason) {},
});

app.get("/chat", chat.handler);

chat.broadcast("to everybody");
chat.peers.size;
```

- **`upgrade(ctx)`** is called with the route's context for each request that asks for a WebSocket. Its return value becomes the peer's `data`, unless it's a response. A response is sent to the client as it is, and no connection is made.
- **`open(peer)`**, **`message(peer, data)`**, and **`close(peer, code, reason)`** are called for the connection. `close` is called once, whichever side closed the connection. It gets the code and the reason that the client sent, the ones that `peer.close()` was called with, or 1006 for a connection that broke.
- **`shutdown(peer)`** is called for each open peer when the server starts to shut down, so that you can send a last message. The peer is then closed with the code 1001.
- **An error that `message` throws**, or a rejection of the promise that it returns, is reported as an error of the request, and the connection is closed with the code 1011.
- **The hub doesn't wait for an async `message`.** It delivers the next message while the promise of the previous call is still pending, and it calls `close` the same way, as the platforms themselves do. If things have to happen in order, your program has to keep them in order. The hub doesn't wait for `open` either, so do whatever has to happen before the first message before the first `await` in `open`.
- **A peer** has `send(data)`, `ping()`, `close(code?, reason?)`, `closed`, `data`, and `protocol`.

## The answer to the handshake is a response

The hub responds to a request that it accepts with a 101 response, which goes through the chain like any other response. So an `afterSerialization` hook sees it, and the headers that the hooks and the hub's `headers` option add to it are sent with the handshake response. That's how you set a cookie, for example. The connection is made at the point where the adapter would send that response.

The other responses are:

- **426** for a request that doesn't ask for a WebSocket.
- **403** for a page from another origin (the `crossSiteRequest` error, as in the core's `csrf()`).
- **501** on a platform that has no WebSockets, or whose adapter can't create one.
- The response that `upgrade` returned.

## Options

A hub and `webSocket()` take the same options:

- **`origins`**: the other origins whose pages can connect, as a single origin, a list, or a function. Without it, only the site's own pages can connect. This option is what keeps another site's page from acting as the visitor: A browser sends the site's cookies with a handshake no matter which site's page started it, the same-origin policy doesn't apply to WebSockets, and the core's `csrf()` lets a `GET` through. A request without an `Origin` header doesn't come from a browser, and it's accepted.
- **`protocols`**: the subprotocols that the hub supports. The hub selects the first one that the client offers and that it supports, and that one becomes the peer's `protocol`.
- **`maxMessageBytes`**: the maximum size of an incoming message, 1 MiB by default. A client that sends a larger one is closed with the code 1009.
- **`maxBufferBytesPerClient`**: how many bytes can be buffered for a client that doesn't read, 1 MiB by default. A client that falls further behind is closed. Only the data that the operating system hasn't accepted from the server yet counts as buffered. So a client that reads isn't behind just because it was sent several messages at once, as long as the system accepts them.
- **`pingInterval`**: how often a ping is sent to each peer, in milliseconds.
- **`headers`**: headers for the handshake response.

## What each platform needs

|                    | Connections are created by | What your program has to do                                                                                                                                          |
| ------------------ | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node               | the `ws` library           | Nothing with `serve()`. A program that creates its own server has to listen for upgrades. See below.                                                                 |
| Bun                | `server.upgrade()`         | Nothing with `serve()`. A program that calls `Bun.serve` itself passes it `websocket: bunWebSocket`.                                                                 |
| Deno               | `Deno.upgradeWebSocket()`  | Nothing.                                                                                                                                                             |
| Cloudflare Workers | a `WebSocketPair`          | Nothing, if each connection only talks to its own client. A hub that sends messages from one client to another has to run in a Durable Object. See below.            |
| uWebSockets.js     | the library                | Nothing with the `serve()` of `@bartokjs/uwebsockets`. A program that creates the library's app itself adds a behavior next to its route. See that package's readme. |

**On Node, with your own server**, you need a listener for the server's `upgrade` event, which is where Node sends an upgrade request, and the `shouldUpgradeCallback` option, so that only WebSocket requests are sent there:

```ts
import { createServer } from "node:http";
import { createNodeListener, createNodeUpgradeListener } from "bartokjs/node";

const handler = app.createHandler();
const server = createServer(
  {
    shouldUpgradeCallback: (req) =>
      req.headers.upgrade?.toLowerCase() === "websocket",
  },
  createNodeListener(handler),
);
server.on("upgrade", createNodeUpgradeListener(handler));
```

The Node adapter creates WebSockets on Bun and on Deno too, for a program that was written for Node and runs there with `node:http`. The `ws` library creates the connections in that case.

**Behind a Fetch API handler** (`createFetchHandler` from `bartokjs/fetch`), a WebSocket can be created on Deno and in workerd, because their APIs only need the request. It can't be created anywhere else. The export conditions of the core's package (`deno`, `workerd`) decide which of the two it is. A runtime sets its own condition, but a bundler has to be told (`conditionNames`). Nothing checks for `Deno` or `WebSocketPair` when the program runs. Without the condition, a request for a WebSocket gets a 501.

**On Bun, with your own server:**

```ts
import { bunWebSocket, createBunHandler } from "bartokjs/bun";

Bun.serve({
  fetch: createBunHandler(app),
  websocket: bunWebSocket,
});
```

**On Cloudflare Workers, a connection belongs to the request that created it.** Only the callbacks of that request's connection (`open`, `message`, `close`) can send to it. The platform rejects a `broadcast()` that reaches the peer of another request. That's reported as an error, and the hub drops the peer. Two requests may not even run in the same instance of the worker. For many clients that talk to each other, Cloudflare has Durable Objects, where all of the connections are in one place. The handler runs in a Durable Object as it does in the worker, and a hub needs nothing else:

```ts
import { DurableObject } from "cloudflare:workers";
import { createCloudflareHandler } from "bartokjs/cloudflare";

const handle = createCloudflareHandler(app);

export class Room extends DurableObject<Env> {
  override fetch(request: Request) {
    return handle(request, this.env, this.ctx);
  }
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    // What is for the room goes to the one object that is the room.
    const rooms = ctx.exports.Room;
    return new URL(request.url).pathname === "/chat"
      ? rooms.get(rooms.idFromName("lobby")).fetch(request)
      : handle(request, env, ctx);
  },
};
```

The worker's configuration names the class: `exports: { Room: exports.durableObject({ storage: "sqlite" }) }` in a `cloudflare.config.ts`, with `exports` imported from `cf/config`. In a project that uses Wrangler, the class is a binding and has a migration, as Cloudflare's documentation for Durable Objects describes, and the worker reaches it as `env.ROOM` in place of `ctx.exports.Room`.

**A bundler for a worker** finds the `import("ws")` of the Node driver, which a worker never runs. A bundler that reads a package's `browser` condition takes the few lines that `ws` has for it. With esbuild and the conditions `workerd`, `worker`, and `browser`, the whole package comes to 19 KB. A bundler that doesn't read that condition has to be told to leave `ws` out (`external`). Otherwise, it puts the whole library into the worker. The worker still runs, without Node's modules, but it's 188 KB larger before minification.

The platforms differ in these ways:

- **The message size limit** is enforced by Node itself: A larger message isn't read. Bun has one limit for the whole server. It's Bun's default unless you set another in `websocket`, which is among Bun's own options in the third argument of the `serve()` from `bartokjs/bun`. uWebSockets.js has one limit for each behavior, 16 KiB by default. On both, a message has already passed the platform's limit when `maxMessageBytes` is checked, so `maxMessageBytes` can only be a lower limit there. On Deno and Cloudflare Workers, the message has already arrived when its size is checked.
- **A ping** can't be sent by a program on Deno and Cloudflare Workers, so `pingInterval` does nothing there.
- **A client that falls too far behind** is disconnected on Node, Bun, and uWebSockets.js. Bun and uWebSockets.js also have their own limit for this, and they drop a message that exceeds it. This package then closes the connection. So `maxBufferBytesPerClient` can only be lower than their limit, which is 16 MiB on Bun by default (`backpressureLimit`, in the `websocket` option of `serve()`) and 64 KiB on uWebSockets.js (the behavior's `maxBackpressure`). On uWebSockets.js, the default of 1 MiB isn't reached unless you raise `maxBackpressure`. Deno can't close a connection without the other side: The peer is closed for the program immediately, and the connection ends when the client or Deno closes it. Cloudflare Workers doesn't report how much is buffered for a client, so no client is disconnected there. On Deno, a message counts as buffered from the moment that it's sent, before Deno has tried to send it. So a client is judged there by what was buffered when a batch of messages began.
- **On Node, a client that disconnects while the handler is still running** isn't noticed until the connection is made: The request isn't aborted for it, and its peer opens and then closes.
- **`shutdown` isn't called on Cloudflare Workers.** It's called when a server shuts down, and a worker isn't notified of that.
- **HTTP/2** has no WebSockets of this kind. A `serve()` server with `http2` and `tls` speaks HTTP/1.1 as well, and it accepts WebSockets over that. A server with `http2` alone accepts none on Node. On Bun it does, because Bun speaks HTTP/1.1 there too.

## Behind a proxy

- **The proxy has to forward WebSocket upgrades.** Caddy does. nginx needs two lines of configuration for it. Without them, the app receives an ordinary request and responds with a 426.
- **The server has to know its origin**, or it rejects the pages of its own site with a 403. Behind a proxy that terminates TLS, the server assumes `http` unless you set `ORIGIN` or `TRUST_PROXY` for `serve()`.
- **A proxy closes a connection that's idle for too long**, and nginx does after a minute. A `pingInterval` below that time keeps the connection open, on the platforms where a program can send a ping.

[Behind a proxy](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/behind-a-proxy.md#websockets) in the core's documentation has the nginx configuration.

## What is not there

- Typed messages, and WebSockets in the typed client.
- Topics. To send to some of the peers, call `broadcast()` with a filter.
- Message compression (`permessage-deflate`).
- A way to tell a peer that doesn't answer pings from one that's only quiet.
- Hibernation of a Durable Object's WebSockets, which lets Cloudflare keep a connection while the object is evicted from memory. A connection of this package keeps its object in memory.

See [the changelog](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/CHANGELOG.md) for each version's changes, with the breaking changes first. Read it before you upgrade. All of Bartok's packages have the same version and one changelog, which the `bartokjs` package includes: `node_modules/bartokjs/CHANGELOG.md` in an app.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartokjs/graphs/contributors).
