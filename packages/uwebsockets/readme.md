# @bartokjs/uwebsockets

Runs a [Bartok](https://github.com/bartokjs/bartok) app on [uWebSockets.js](https://github.com/uNetworking/uWebSockets.js), a server for Node that is written in C++.

## Install

uWebSockets.js is not on npm. It is installed from GitHub, by the tag of a version:

```sh
npm install @bartokjs/bartok @bartokjs/uwebsockets "uWebSockets.js@github:uNetworking/uWebSockets.js#v20.72.0"
```

It has to be version 20.62.0 or later, and one that has a binary for the version of Node that runs it. It runs on Node alone.

## Use

```ts
import { bartok, text } from "@bartokjs/bartok";
import { createUWebSocketsHandler } from "@bartokjs/uwebsockets";
import { App } from "uWebSockets.js";

const app = bartok().get("/", () => text("Hello"));

App()
  .any("/*", createUWebSocketsHandler(app.createHandler()))
  .listen(3000, (socket) => {
    if (!socket) throw new Error("Could not listen on port 3000");
  });
```

`createUWebSocketsHandler` makes of a handler what a route of uWebSockets.js takes. The app of uWebSockets.js is the program's own: its WebSockets, its other routes, how it listens and how it closes stay with the program. There is no `serve()` for it.

## WebSockets

The WebSockets of [`@bartokjs/ws`](../ws/readme.md) are made by the library itself here. It upgrades a request in a behavior and not in a route, so the program adds one beside the route, made of the same handler:

```ts
import {
  createUWebSocketsBehavior,
  createUWebSocketsHandler,
} from "@bartokjs/uwebsockets";

const handle = createUWebSocketsHandler(app.createHandler());

App()
  .ws(
    "/*",
    createUWebSocketsBehavior(handle, { maxPayloadLength: 1024 * 1024 }),
  )
  .any("/*", handle)
  .listen(3000, () => {});
```

- **A request that asks for a WebSocket goes to the behavior**, which runs it as the route would: the hooks, the route, the adapter are the same. What the handler answers is written as it always is, and a response of `@bartokjs/ws` makes the connection.
- **Without the behavior** such a request comes by the route, where nothing can be upgraded: it is answered with a 501, and reported.
- **The limits are the behavior's**, the same for every connection that it takes, and go in the second argument: `maxPayloadLength` (16 KiB unless told), `maxBackpressure` (64 KiB), `idleTimeout`, `compression`. A hub's `maxMessageBytes` and `maxBufferBytesPerClient` can only be lower limits than the behavior's: for a client to be let as far behind as a hub lets one by default (1 MiB), `maxBackpressure` is to be raised to that. A message for a client that is further behind than `maxBackpressure` is dropped by the library, and `@bartokjs/ws` closes the connection for it.
- **The program's own WebSockets** are other calls of `ws()`, for other patterns, as before.

## Options

- **`scheme`**: `"https"` for an `SSLApp`, and `"http"` without the option. The library does not say which of the two an app is, so the program has to.
- **`origin`** and **`proxy`** are for a server with a proxy in front of it: with them a request says the scheme, the host and the client's address that the public sees. They are those of every adapter of Bartok, and its readme has what they mean ("Behind a proxy").
- **`onUnhandledError`**, **`waitUntil`** and **`closingSignal`** are those of every adapter of Bartok. An error goes to one place: what goes wrong in a run to the `onUnhandledError` of the handler, what goes wrong while a response is sent to this one, and each to the other when its own was not given.

## What is different on uWebSockets.js

Everything of Bartok works as on its other servers. These are the things that the library decides.

- **`ctx.request.adapter`** has the `name` `"uwebsockets"`, and the `res` and `req` of the library. `req` is good until the handler first waits for something, and no longer: the library keeps it for the time of its own call alone. Everything that it says is on the request of Bartok, which copies it. Writing to `res` takes the response away from Bartok, which will still try to write its own.
- **The body of a request is read before its response is sent, or not at all.** What was not read by then is let through unread, and a read after it fails with a `TypeError`.
- **`request.remoteAddress` is `null` once the response was sent**, unless it was read before. The library answers for as long as its response is there.
- **The library answers some requests itself, with a 400**, and the app is not asked: a target that is a whole URL, a byte above ASCII in the path, a `Host` header that is missing, empty or no host, and a request of HTTP/1.0.
- **No pipelining behind a response that takes time.** When a second request comes on a connection whose first has not been answered in full, the library closes the connection, and neither is answered: the first is ended as if its client had left (`request.aborted`, the abort signal). A response takes time when its handler waits for anything, and when its body is a stream or a file. Clients that wait for a response before they send the next request, as browsers, `fetch` and proxies do, never see it.
- **A response has a `Date` and a `uWebSockets` header** that the library adds.
- **A stream is sent in chunks, and with its length when the response says one.** A response with a `content-length` whose body gives more is cut at that length, and one whose body gives fewer has its connection broken, so that no client takes what it got for the whole. A file is sent with its length.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartok/graphs/contributors).
