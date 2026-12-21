# WebSockets

WebSockets are in a package of their own, [`@bartokjs/ws`](https://github.com/bartokjs/bartok/tree/main/packages/ws), shaped as the server-sent events are: `webSocket(request, { onOpen, onMessage, onClose })` as the answer of a route, and a `WebSocketHub` for many clients. It runs on Node (with the `ws` library), Bun, Deno, Cloudflare Workers and uWebSockets.js.

```ts
import { webSocket } from "@bartokjs/ws";

app.get("/echo", ({ request }) =>
  webSocket(request, { onMessage: (peer, data) => peer.send(data) }),
);
```

`serve()` needs nothing for it. A program that starts its own server gives it what the platform wants: on Node a listener for the server's `upgrade` event (`createNodeUpgradeListener(handler)` of `bartokjs/node`), on Bun the functions for its WebSockets (`websocket: bunWebSocket` of `bartokjs/bun`). The readme of the package has both. On Bun the limits of WebSockets are the server's, and `serve()` takes them as its option `webSocket`.

What the core has of this is one thing. A response whose body is marked with `UPGRADE` is not sent: the adapter calls the function of the mark in the place where it would send, with the request and the response as every hook left it, and the function does with the connection what it will. A request that asks for an upgrade is a request like any other until then, so the hooks, the guards and the routes are what they are for everything else.
