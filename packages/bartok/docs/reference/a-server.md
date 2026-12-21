# A server

`serve()` starts a server for an app, on the runtime that the program runs on: Node, Bun or Deno.

```ts
import { serve } from "bartokjs/serve";

const server = serve(app, { port: 3000 });
await server.ready;
console.log(server.address); // { hostname: "::", port: 3000 }
```

It takes an app, or a handler (`app.createHandler(options)`) when the handler has options of its own. Without a `port` it listens on the `PORT` of the environment, and on 3000 without that; `port: 0` asks the system for a free one. A `PORT` that is no port (`abc`, `99999`) is an error that `serve()` throws: it does not listen on 3000 in its place. `tls: { key, cert }` makes it an HTTPS server. `http2: true` is for Node and for Bun (which calls its own experimental); Deno takes HTTP/2 by itself.

The server is returned at once and listens when `ready` resolves, which rejects when it cannot (the port is taken). A program that never reads `ready` is told in another way: the error is printed and the exit code of the process is set to 1, so `serve(app)` by itself does not fail without a word. Nothing ends the process: one that has other work (another server, a timer) goes on, and ends with that code when it does. `state` is `"starting"`, `"listening"`, `"closing"` or `"closed"`.

**Closing.** `await server.close()` stops taking connections, waits for the requests that are being answered and for the promises that were given to `request.waitUntil()`, and resolves when the server is closed. `close({ force: true })` closes the open connections at once and waits for nothing. `await using server = serve(app)` closes at the end of the block.

**Signals.** On SIGINT and SIGTERM the server closes in the same way, gives the requests 10 seconds, and ends the process. A second Ctrl+C does not wait. `gracefulShutdown: 30_000` gives another time, and `gracefulShutdown: false` leaves the signals alone, which is what a test that starts a server in its own process wants: the default is the same everywhere, in CI too.

**A handler that answers for a long time** listens to `request.closingSignal`, which is aborted when the server starts to close, and ends by itself instead of being cut off when the time is up. (It is the server's `closingSignal`, and `undefined` where no server tells.) Server-sent events do this by themselves.

It logs where it listens, a countdown while it closes, and that it closed. The countdown is a line for each second in a terminal and one line anywhere else, and it names Ctrl+C after a SIGINT alone. `onListening`, `onClosing` and `onClosed` take the place of each line, and `silent: true` of all three. What `onClosing` throws is reported as an unhandled error, and the server closes. A promise that `onClosed` returns is waited for before the process ends after a signal: until it is settled, for no longer than the connections were given, and a signal ends the wait at once. `close()` and `closed` do not wait for it. What it throws, or what its promise is rejected with, is reported too.

**What one runtime alone has.** `serve` of `bartokjs/serve` takes the options that mean the same on Node, Bun and Deno, and chooses the server by the conditions `node`, `bun` and `deno` of the package. `serve` of `bartokjs/node`, `/bun` and `/deno` is the same function for one runtime, and takes a third argument: what that runtime alone has. So a program that tunes a runtime says in its import which one it is for.

```ts
import { serve } from "bartokjs/node";

const server = serve(
  app,
  { port: 3000 },
  { keepAliveTimeout: 65_000, maxHeaderSize: 32 * 1024 },
);
```

- **It is what the runtime's own server takes, and a few of Bartok's.** On Node the options of `createServer()` of `node:http`, with `tls` those of `node:https`, `backlog` and `exclusive` of `listen()`, and Bartok's `middleware`, `lazyAbort` and `dropPreRequestSockets`. On Bun the options of `Bun.serve`: `idleTimeout`, `maxRequestBodySize` (which the body parsers are told as well), `development`, and the limits of `websocket`. On Deno those of `Deno.serve`, and Bartok's `lazyAbort`.
- **It is typed by the runtime's own types.** Node's always. Bun's and Deno's where the program has them (`@types/bun`, or Deno's own checker), and where it has not, the argument takes anything: Bartok names the types of neither, so a program on Node is given none of them.
- **What `serve()` says itself cannot be given there**: where it listens (`port`, `hostname`, `reusePort`), what handles a request and an error, the signal that ends the server, the `routes` of Bun. They are not in the type, and `serve()` throws for one and says where it goes.
- **The keys of TLS can be given there, in the forms that one runtime takes**: `pfx` on Node, a `tls` with `serverName` on Bun, `keyFormat` on Deno. They make an HTTPS server as `tls` does. A key is given in one of the two places: `serve()` throws for one that is in both.
- **The server of the runtime** is `server.node`, `server.bun` or `server.deno`, for what only it has.

On Deno a server that already waits for its requests cannot close their connections: a `close({ force: true })` after a `close()`, and the end of the time after a signal, close the server and leave them to end by themselves, or with the process.

## Behind a proxy

A server behind nginx, a load balancer or the router of a hosting platform is connected to by the proxy and not by the client: `request.scheme` is `http`, `rawHost` may be a name that only the proxy knows, and `remoteAddress` is the proxy's. A proxy says what it saw in headers, and a header is something that a client can write as well, so none is believed until the server is told where it stands:

```ts
// The app has one public address. No header is believed for it.
serve(app, { origin: "https://example.com" });

// One proxy in front, believed for the client's address and for the scheme.
serve(app, { proxy: 1 });

// Proxies by their addresses, believed for the host as well.
serve(app, {
  proxy: { trust: ["10.0.0.0/8", "127.0.0.1"], host: "x-forwarded-host" },
});
```

With either option `scheme`, `rawHost` and `remoteAddress` of a request say what the public sees, and so do `toURL()` and `toWebRequest()`: a [mounted](mounting-a-fetch-handler.md) handler that makes links of the URL it is given, or decides by it whether a cookie is secure, gets the right one. What the connection itself says is still to be had through `request.adapter`.

- **`origin` is the scheme and the host as a constant**, for an app that the public reaches by one address. It needs no trust in anybody, and comes before what a proxy says of the two.
- **`proxy` says who is believed.** A number is that many proxies, counted from the server: `1` for one nginx, or for the router of a platform. A list has their addresses and ranges, of IPv4 and IPv6. A function `(address, hop) => boolean` is for anything else; `hop` is `0` for what connected. **There is no `true`.** Each proxy adds the address that it saw to the right of `X-Forwarded-For`, so the left end is what the client wrote, and "believe the header" means believing the client.
- **The address of the client** is found by going through the header from the right, passing over what is believed: the first address that is no proxy, or the last one that there is. A port or brackets on an entry are left out. An entry that is no address ends the walk.
- **The scheme is believed with the address, and the host is not**, unless it is asked for with `host`. A proxy that is set up the usual way adds the client's address, and lets an `X-Forwarded-Host` through that the client wrote itself. Name the header when you know that your proxy sets it, or say the `origin`.
- **Which headers.** `address` is `"x-forwarded-for"` and `scheme` is `"x-forwarded-proto"` unless they are named, and `false` believes none for that. `"forwarded"` is the header of RFC 7239, for any of the three. A proxy with a header of its own for the address is named the same way: `address: "cf-connecting-ip"`, `"x-real-ip"`. Of a header that each proxy adds to, the entry of the proxy nearest to the client counts.
- **The environment.** Without `origin`, `serve()` takes the `ORIGIN` of the environment, and without `proxy`, `TRUST_PROXY`: a number of proxies (`1`), or addresses and ranges with commas between them. One that is not what it is to be is an error that `serve()` throws, as with `PORT`. `proxy: 0` believes nobody, whatever the environment says.
- **The adapters take the same two options**, for a program that starts its server itself: `createNodeListener`, `createNodeMiddleware`, `createBunHandler`, `createDenoHandler`, `createFetchHandler`, and that of `@bartokjs/uwebsockets`. They do not read the environment. A server that is given neither has the requests that it always had, and pays nothing.
- **A list needs to know who connected.** A server on a Unix socket has no address for that, and a function of the Fetch API has one only when its `remoteAddress` option gives it: say a number there.
- **On Cloudflare Workers and Fastly Compute** the platform is the proxy, and their adapters give the client's address by themselves.
- **Not read:** `X-Forwarded-Port` and `X-Forwarded-Prefix`. A port that the public sees is part of the `origin`, or of the host that the proxy says.
