# @bartokjs/ws

WebSockets for a [Bartok](https://github.com/bartokjs/bartok) app, with one API on Node, Bun, Deno, Cloudflare Workers and uWebSockets.js. It is shaped like the server-sent events of the core (`bartokjs/sse`): a function for one connection, and a hub for many.

## Install

```sh
npm install bartokjs @bartokjs/ws
```

On Node the connections are made by the [`ws`](https://github.com/websockets/ws) library, which is a dependency of this package and is loaded when the first client connects. Bun, Deno and Cloudflare Workers have WebSockets of their own, and `ws` is never loaded there.

## Use

A WebSocket is the answer of a route, as anything else is:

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

A message is a `string` when the client sent a text and a `Uint8Array` when it sent bytes, and `peer.send()` takes the same two.

What the handler knows of the request by then is what the functions close over: the user that a hook found, a parameter of the path. A handler that refuses a client returns another response in place of this one.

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

- **`upgrade(ctx)`** is called for each request that asks for a WebSocket, with the context of the route. What it returns is the peer's `data`, unless it is a response, which is then the answer.
- **`open(peer)`**, **`message(peer, data)`** and **`close(peer, code, reason)`** are called for the connection. `close` is called once, whichever side ended it: with what the client said, with what `peer.close()` was told, or with 1006 for a connection that broke.
- **`shutdown(peer)`** is called for each open peer when the server starts to close, for a last message. The peer is then closed with the code 1001.
- **What `message` throws** (or a promise of it that rejects) is reported as an error of the request, and closes the connection with the code 1011.
- **A `message` that waits is not waited for.** The next message is given while the promise of the last is pending, and so is `close`, as the platforms themselves do it: what has to happen in order is the program's to keep in order. `open` is not waited for either, so what must be done before the first message is done before its first `await`.
- **A peer** has `send(data)`, `ping()`, `close(code?, reason?)`, `closed`, `data` and `protocol`.

## The answer to the handshake is a response

A request that the hub takes is answered with a response of the status 101, which goes through the chain as any response does. So an `afterSerialization` hook sees it, and the headers that the hooks and the hub (`headers`) give it are sent with the answer to the handshake: a cookie, for one. The connection is made where the adapter would send that response.

What is answered otherwise:

- **426** for a request that asks for no WebSocket.
- **403** for a page of another origin (the error `crossSiteRequest`, as `csrf()` of the core has it).
- **501** on a platform that has no WebSockets, or whose adapter does not know how to make one.
- What `upgrade` answered.

## Options

Of a hub, and of `webSocket()`:

- **`origins`**: other origins whose pages may connect, as one origin, a list, or a function. Without it only the site's own pages may. A browser sends the site's cookies with a handshake whoever's page asked for it, the same-origin rule does not hold a WebSocket back, and the `csrf()` of the core lets a `GET` pass: so this is what keeps another site's page from speaking as the visitor. A request without an `Origin` header is not from a browser, and passes.
- **`protocols`**: the subprotocols that the hub speaks. The first that the client offers and that is among them is chosen, and is the peer's `protocol`.
- **`maxMessageBytes`**: the largest message that is taken, 1 MiB unless told. A client that sends a larger one is closed with the code 1009.
- **`maxBufferBytesPerClient`**: how much may wait for a client that does not read, 1 MiB unless told. A client that would be further behind is closed. What waits is what the system has not taken from the server yet: a client that reads is not behind for being sent several messages in one go, as long as the system takes them.
- **`pingInterval`**: sends a ping to each peer this often, in milliseconds.
- **`headers`**: headers for the answer to the handshake.

## What each platform needs

|                    | The connection is made by | What the program does                                                                                                                         |
| ------------------ | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Node               | the `ws` library          | Nothing with `serve()`. A program with its own server listens for upgrades: see below.                                                        |
| Bun                | `server.upgrade()`        | Nothing with `serve()`. A program that calls `Bun.serve` gives it `websocket: bunWebSocket`.                                                  |
| Deno               | `Deno.upgradeWebSocket()` | Nothing.                                                                                                                                      |
| Cloudflare Workers | a `WebSocketPair`         | Nothing for a connection that is spoken to by itself. A hub that sends from one client to another runs in a Durable Object: see below.        |
| uWebSockets.js     | the library               | Nothing with the `serve()` of `@bartokjs/uwebsockets`. A program with an app of the library adds a behavior beside its route: see its readme. |

**Node with a server of the program's own** needs a listener for the server's `upgrade` event, which is where Node sends such a request, and an option that sends only WebSockets there:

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

The adapter for Node makes WebSockets on Bun and on Deno too, for a program that was written for Node and runs there with `node:http`: the `ws` library is what makes them then.

**Behind the function of the Fetch API** (`createFetchHandler` of `bartokjs/fetch`) a WebSocket is made on Deno and in workerd, whose ways need the request alone, and nowhere else. Which of the two it is, is said by the conditions of the core's package (`deno`, `workerd`), which a runtime names by itself and a bundle has to be told (`conditionNames`): nothing looks for `Deno` or a `WebSocketPair` when the program runs. Without the word such a request is answered with a 501.

**Bun with a server of the program's own:**

```ts
import { bunWebSocket, createBunHandler } from "bartokjs/bun";

Bun.serve({
  fetch: createBunHandler(app.createHandler()),
  websocket: bunWebSocket,
});
```

**On Cloudflare Workers a connection belongs to the request that made it.** Its own functions (`open`, `message`, `close`) may speak to it, and nothing else may: a `broadcast()` that reaches the peer of another request is refused by the platform, which is reported as an error, and the hub gives that peer up. And two requests need not even be in the same instance of the worker. What Cloudflare has for many clients that speak to each other is a Durable Object, where all of them are in one place. The handler runs in one as it does in the worker, and a hub needs nothing else:

```ts
import { createCloudflareHandler } from "bartokjs/cloudflare";

const handle = createCloudflareHandler(app.createHandler());

export class Room {
  #state: DurableObjectState;
  #env: Env;

  constructor(state: DurableObjectState, env: Env) {
    this.#state = state;
    this.#env = env;
  }

  fetch(request: Request) {
    return handle(request, this.#env, this.#state);
  }
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    // What is for the room goes to the one object that is the room.
    return new URL(request.url).pathname === "/chat"
      ? env.ROOM.get(env.ROOM.idFromName("lobby")).fetch(request)
      : handle(request, env, ctx);
  },
};
```

The class is bound in the configuration of the worker (here as `ROOM`), as Cloudflare's documentation of Durable Objects has it. This was run in workerd, through Miniflare, and not on Cloudflare.

**A bundler for a worker** finds the `import("ws")` of the driver for Node, which a worker never runs. One that reads the condition `browser` of a package takes the few lines that `ws` has for it (tried with esbuild and the conditions `workerd`, `worker` and `browser`: 19 KB for this whole package). One that does not is told to leave `ws` outside (`external`), or it puts all of the library into the worker, where it does nothing but weigh: a worker that was bundled so ran in workerd, without Node's modules, and was 188 KB larger before it was minified.

What differs between them:

- **The limit of a message** is Node's to keep (a larger message is not read). Bun has one limit for the whole server (its own unless told, in `websocket` among Bun's options of `serve()` of `bartokjs/bun`, its third argument) and uWebSockets.js one for a behavior (16 KiB unless told), and a message has passed it when `maxMessageBytes` is looked at: so that can only be a lower one there. On Deno and Cloudflare Workers the message has arrived before it is counted.
- **A ping** cannot be sent by a program on Deno and Cloudflare Workers, so `pingInterval` does nothing there.
- **A client that is too far behind** is cut off on Node, Bun and uWebSockets.js. The last two have a limit of their own for it as well, and drop a message that goes over it: the connection is then closed here. So `maxBufferBytesPerClient` can only be a lower limit than theirs, which is 16 MiB on Bun (`backpressureLimit`, in the option `webSocket` of `serve()`) and 64 KiB on uWebSockets.js (`maxBackpressure` of the behavior) unless told: on uWebSockets.js the default of 1 MiB is not reached without it. Deno has no way to close without the other side: the peer is closed for the program at once, and the connection goes when the client or Deno ends it. Cloudflare Workers do not say how much waits for a client, so nobody is cut off there. On Deno a message counts as waiting from the moment that it is sent, before Deno has tried to send it: so a client is judged there by what waited when the messages of one go began.
- **On Node, a client that leaves while the handler still runs** is not seen to leave until the connection is made: the request is not aborted for it, and its peer opens and closes.
- **A server that closes** is what `shutdown` is called for, and a worker is told of none: it is not called on Cloudflare Workers.
- **HTTP/2** has no WebSockets in this form. A server of `serve()` with `http2` and `tls` speaks HTTP/1.1 as well, and takes a WebSocket there; one with `http2` alone takes none on Node, and does on Bun, which speaks HTTP/1.1 there too.

## Behind a proxy

- **The proxy has to pass a WebSocket on.** Caddy does; nginx needs two lines for it, without which the app is asked a plain request and answers 426.
- **The server has to know its origin**, or the pages of its own site are refused with a 403: behind a proxy that ends TLS it thinks `http` unless it is told (`ORIGIN` or `TRUST_PROXY` of `serve()`).
- **A proxy closes a connection that is silent for long**, nginx after a minute: `pingInterval` below that keeps it, where a program can send a ping.

The lines for nginx and what was run are in [Behind a proxy](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/behind-a-proxy.md#websockets) of the core's documentation.

## What is not there

- The types of the messages, and a socket in the typed client.
- Topics. `broadcast()` with a filter is what sends to some.
- Compression of messages (`permessage-deflate`).
- Telling a peer that answers no ping from one that is only quiet.
- The hibernation of a Durable Object's WebSockets, by which Cloudflare keeps a connection while the object is out of memory: a connection here keeps its object in memory.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartok/graphs/contributors).
