# @bartokjs/uwebsockets

`@bartokjs/uwebsockets` runs a [Bartok](https://github.com/bartokjs/bartokjs) app on [uWebSockets.js](https://github.com/uNetworking/uWebSockets.js), an HTTP server for Node that's written in C++.

## Install

uWebSockets.js isn't on npm. Install it from GitHub, with the tag of a version:

```sh
npm install bartokjs @bartokjs/uwebsockets "uWebSockets.js@github:uNetworking/uWebSockets.js#v20.72.0"
```

It has to be version 20.62.0 or later, and the version has to have a binary for the Node version that runs it. It only runs on Node.

## Use

```ts
import { bartok, text } from "bartokjs";
import { serve } from "@bartokjs/uwebsockets";

const app = bartok().get("/", () => text("Hello"));

serve(app, { port: 3000 });
```

This `serve()` is Bartok's `serve()` (`bartokjs/serve`) on a uWebSockets.js server. It takes the same options, it returns the same server with `ready`, `close()`, and `closingSignal`, it logs the same lines, and it shuts down the same way on SIGINT and SIGTERM. [The server](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/serve.md) in Bartok's reference documents all of that. These are the differences:

- **`tls` takes the options of the library's `SSLApp()`.** They're file names (`key_file_name`, `cert_file_name`, `ca_file_name`, `passphrase`, and the rest), and not the contents of the files. The library reads the files itself, and it doesn't say what's wrong with them. `serve()` throws when the library rejects them.
- **There's no `http2` and no `ipv6Only`.** The library supports neither. Without a `hostname`, the server listens on IPv6 and IPv4.
- **`reusePort` only shares a port on Linux**, and only a port that's given explicitly. The library has nothing for it on other systems. Without it, the server can't listen on a port that another server uses, as on the runtimes. The library doesn't say why it can't listen, so the error of `ready` doesn't either.
- **With `unix`, `serve()` checks the path before the library listens on it.** The library replaces whatever is at the path, including a regular file and the socket of a running server, and it leaves the socket file behind when it closes. `serve()` only replaces a socket file that no server listens on, and it removes its own socket file when it closes, as on the runtimes.
- **`webSocket`** has the library's limits for WebSockets. See below.
- **All options are in one object.** In Bartok, a runtime's `serve()` takes that runtime's own options as a third argument. This `serve()` has no third argument: The library's own options (`tls`, `webSocket`) are among the others.
- **`server.app`** is the library's app, for the things that only the library has: `publish()`, more server names, or a route of your own.
- **`server.runtime` is `"node"`.**
- **Shutting down.** The library doesn't say which of its connections are idle between two requests, so the server counts what's in progress: the requests whose response hasn't started or is still being sent, and the open WebSockets. When there are none left, and the promises given to `waitUntil()` have settled, the server closes every remaining connection. That's slightly less than Node's server knows: A response of less than 64 KiB that its client hasn't received yet, because the client reads slowly or not at all, is cut off. A request that a route of your own on `server.app` handles isn't counted.

### An app of the library that is the program's own

```ts
import { createUWebSocketsHandler } from "@bartokjs/uwebsockets";
import { App } from "uWebSockets.js";

App()
  .any("/*", createUWebSocketsHandler(app))
  .listen(3000, (socket) => {
    if (!socket) throw new Error("Could not listen on port 3000");
  });
```

`createUWebSocketsHandler` turns a handler into a route handler for uWebSockets.js. The uWebSockets.js app is your own in that case: Its WebSockets, its other routes, and how it listens and closes are up to your program.

## WebSockets

Here, the library itself creates the WebSockets of [`@bartokjs/ws`](../ws/readme.md). With `serve()`, there's nothing to add, and the library's limits go in the `webSocket` option:

```ts
serve(app, { webSocket: { maxPayloadLength: 1024 * 1024 } });
```

The library upgrades a request in a behavior, and not in a route. A program that creates its own app adds a behavior next to the route, made from the same handler:

```ts
import {
  createUWebSocketsBehavior,
  createUWebSocketsHandler,
} from "@bartokjs/uwebsockets";

const handle = createUWebSocketsHandler(app);

App()
  .ws(
    "/*",
    createUWebSocketsBehavior(handle, { maxPayloadLength: 1024 * 1024 }),
  )
  .any("/*", handle)
  .listen(3000, () => {});
```

- **A request for a WebSocket goes to the behavior**, which runs it as the route would, with the same hooks, the same route, and the same adapter. The handler's response is written as usual, and a response from `@bartokjs/ws` creates the connection.
- **Without the behavior**, such a request arrives at the route, which can't upgrade it. The request gets a 501, and the error is reported.
- **The limits belong to the behavior**, and they're the same for every connection that it accepts. They go in the second argument, or in the `webSocket` option of `serve()`: `maxPayloadLength` (16 KiB by default), `maxBackpressure` (64 KiB), `idleTimeout`, and `compression`. A hub's `maxMessageBytes` and `maxBufferBytesPerClient` can only be lower than the behavior's limits. To let a client fall as far behind as a hub allows by default (1 MiB), raise `maxBackpressure` to that. The library drops a message for a client that's further behind than `maxBackpressure`, and `@bartokjs/ws` then closes the connection.
- **Your own WebSockets** are other calls of `ws()`, for other patterns, as before.

## Options of the handler

- **`scheme`**: `"https"` for an `SSLApp`. Without the option, it's `"http"`. The library doesn't say which of the two an app is, so your program has to.
- **`origin`** and **`proxy`** are for a server behind a proxy. With them, a request has the public scheme, the public host, and the client's address. Every Bartok adapter has these two options, and Bartok's documentation explains them under "Behind a proxy".
- **`unixSocket: true`** is for an app that listens on a Unix domain socket (`listen_unix()`). A peer on a socket has no address, and with this option, `proxy` trusts it as the first proxy. `serve()` sets it when it's given `unix`.
- **`onUnhandledError`**, **`waitUntil`**, and **`closingSignal`** are the same as in every Bartok adapter. `serve()` provides all three, and the `scheme`. An error is reported in one place: An error during a run goes to the handler's `onUnhandledError`, and an error while a response is being sent goes to this one. If only one of the two was given, it gets both kinds.

## What is different on uWebSockets.js

All of Bartok works as it does on its other servers. These are the things that the library decides:

- **`ctx.request.adapter`** has the `name` `"uwebsockets"`, and the library's `res` and `req`. `req` is only valid until the handler's first `await`, because the library only keeps it for the duration of its own call. Bartok's request has a copy of everything that's in it. Writing to `res` takes the response away from Bartok, which will still try to write its own.
- **A request's body is read before its response is sent, or not at all.** A body that wasn't read by then is skipped, and reading it afterwards fails with a `TypeError`.
- **`request.remoteAddress` is `null` after the response was sent**, unless it was read before. The library can only provide the address while its response object exists.
- **The library responds to some requests itself, with a 400**, and the app never sees them: a request target that's an absolute URL, a non-ASCII byte in the path, a `Host` header that's missing, empty, or not a valid host, and an HTTP/1.0 request.
- **No pipelining behind a slow response.** When a second request arrives on a connection whose first request hasn't been answered in full, the library closes the connection, and neither request gets a response. The first one ends as if its client had disconnected (`request.aborted`, the abort signal). A response is slow in this sense when its handler awaits anything, or when its body is a stream or a file. Clients that wait for a response before they send the next request, as browsers, `fetch`, and proxies do, never run into this.
- **A response has a `Date` and a `uWebSockets` header** that the library adds.
- **A stream is sent with chunked encoding, or with its length when the response has a `content-length`.** If the body produces more than the `content-length`, it's cut off at that length. If it produces less, the connection is broken, so that no client takes what it received for the whole body. A file is sent with its length.

See [the changelog](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/CHANGELOG.md) for each version's changes, with the breaking changes first. Read it before you upgrade. All of Bartok's packages have the same version and one changelog, which the `bartokjs` package includes: `node_modules/bartokjs/CHANGELOG.md` in an app.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartokjs/graphs/contributors).
