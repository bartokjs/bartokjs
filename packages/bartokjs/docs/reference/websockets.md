# WebSockets

WebSockets are in a separate package, [`@bartokjs/ws`](https://github.com/bartokjs/bartokjs/tree/main/packages/ws), with the same shape as server-sent events: A route returns `webSocket(request, { onOpen, onMessage, onClose })`, and a `WebSocketHub` handles many clients. It runs on Node (with the `ws` library), Bun, Deno, Cloudflare Workers, and uWebSockets.js.

```ts
import { webSocket } from "@bartokjs/ws";

app.get("/echo", ({ request }) =>
  webSocket(request, { onMessage: (peer, data) => peer.send(data) }),
);
```

`serve()` needs no configuration for WebSockets. A program that starts its own server has to give that server what the platform requires: on Node, a listener for the server's `upgrade` event (`createNodeUpgradeListener(handler)` from `bartokjs/node`), and on Bun, the WebSocket handlers (`websocket: bunWebSocket` from `bartokjs/bun`). The package's readme shows both. On Bun, the WebSocket limits are options of the server, and `serve()` takes them in its `webSocket` option.

The core has one thing for WebSockets. A response whose body is marked with `UPGRADE` isn't sent. Instead, the adapter calls the function that the mark carries, at the point where it would send the response, with the request and with the response as the hooks left it. That function takes over the connection. Until then, an upgrade request is a request like any other, so hooks, guards, and routes work for it as they do for every other request.
