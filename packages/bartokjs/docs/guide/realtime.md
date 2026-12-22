# Realtime

When a page has to hear from the server without polling, most people reach for `socket.io`, or for `ws` with a server of its own next to the app. That second server is where the trouble starts: None of your middleware runs there, so you find yourself reading the session cookie by hand to learn who connected. In Bartok, a stream of events or a WebSocket is **the response of a route like any other**. The hooks before it have run, and what they put in the context is there.

There are two ways to do it, and the first question is which one you need.

## Server-sent events or WebSockets?

**Server-sent events** are a response that doesn't end. The server writes events to it for as long as the client listens. They only go one way, they're plain HTTP, and the browser's `EventSource` reconnects by itself when the connection drops.

**WebSockets** go both ways, over a connection that stops being HTTP once it's open.

Server-sent events are enough more often than people think. Notifications, progress, a live feed, a dashboard: The server talks and the client listens, and when the client has something to say, an ordinary `POST` does the job. You need a WebSocket when the client talks a lot too, and fast, like in a game or when two people edit the same text.

## A stream of events for one client

`serverSentEvents` makes the response. The simplest way to feed it is an async generator:

```ts
import { setTimeout as sleep } from "node:timers/promises";
import { bartok } from "bartokjs";
import { serverSentEvents } from "bartokjs/sse";

const app = bartok().get("/clock", (ctx) =>
  serverSentEvents(ctx.request, async function* (signal) {
    while (!signal.aborted) {
      yield { data: new Date().toISOString() };
      await sleep(1000, undefined, { signal });
    }
  }),
);
```

In the browser, that's three lines:

```js
const events = new EventSource("/clock");
events.onmessage = (event) => console.log(event.data);
```

Each thing you `yield` is an event. It has `data`, and it can have a name (`event`) and an `id`. The `signal` is aborted when the client disconnects or the server shuts down, which is how the loop above ends, and how the `sleep` is cut short.

The next event is only pulled from the generator when the client can take it. A slow client slows its own generator down, and nothing piles up in memory.

### Picking up where the stream broke off

An `EventSource` connects again by itself when the stream breaks. What it missed in between is lost, unless your events have an `id`. The browser remembers the last one it saw, and sends it in the `Last-Event-ID` header when it reconnects:

```ts
import { bartok } from "bartokjs";
import { serverSentEvents } from "bartokjs/sse";
import { visitsSince } from "./links.ts";

const app = bartok().get("/visits", (ctx) => {
  const last = Number(ctx.request.headers.get("last-event-id") ?? 0);

  return serverSentEvents(ctx.request, async function* (signal) {
    for await (const visit of visitsSince(last, signal)) {
      yield { id: String(visit.id), data: JSON.stringify(visit) };
    }
  });
});
```

The ID has to be something that you can continue from, like a row's ID or a position in a log. A counter that starts at zero with every connection won't do.

### Reading the stream without a browser

Outside a browser there's no `EventSource`, and parsing the stream by hand is tedious. The [typed client](the-typed-client.md) has a reader for it, which makes the body of the result an async iterable of events:

```ts
import {
  createClient,
  eventStreamReader,
  type ClientOptions,
  type EventStream,
} from "bartokjs/client";
import type { app } from "./server.ts";

const options = {
  baseUrl: "http://localhost:3000",
  readers: { "text/event-stream": eventStreamReader({ reconnect: true }) },
} satisfies ClientOptions;

const client = createClient<typeof app, typeof options>(options);

const { body } = await client.get("/visits");

for await (const event of body as EventStream) {
  console.log(event.event, event.data, event.lastEventId);
}
```

It reads the way an `EventSource` does. An event without a name is a `message`, and with `reconnect` it connects again when the stream breaks, with the last ID in `Last-Event-ID`, until the server answers with a 204. Leaving the loop closes the connection.

The `as EventStream` is there because a route doesn't say in its type yet that it answers with a stream.

## The same events for many clients

A generator belongs to one request. When something happens that everybody should hear about, you want a place that knows all the clients. That's a `ServerSentEventsSource`:

```ts
import { bartok, empty, parseJson } from "bartokjs";
import { ServerSentEventsSource } from "bartokjs/sse";
import { createLink } from "./links.ts";
import { NewLink } from "./schemas.ts";

const feed = new ServerSentEventsSource({
  open(peer) {
    peer.sendMessage("Connected");
  },
});

const app = bartok()
  .get("/feed", feed.handler)
  .post("/links", parseJson(NewLink), async (ctx) => {
    const link = await createLink(ctx.body);
    feed.broadcast({ event: "link", data: JSON.stringify(link) });

    return empty({ status: 201 });
  });
```

`feed.handler` is the handler of the route. Every client that requests `/feed` becomes a peer, and `broadcast` sends an event to all of them, from anywhere in your program.

### Who's listening

Since the stream is a route, the hooks before it apply. `upgrade` runs for each request before the stream starts, with the context. What it returns is kept as the peer's `data`, unless it's a response, which is then sent in place of the stream:

```ts
import { bartok, text, type BaseContext } from "bartokjs";
import { ServerSentEventsSource } from "bartokjs/sse";
import { findUser, type User } from "./users.ts";

const feed = new ServerSentEventsSource<
  User,
  BaseContext & { user: User | null }
>({
  upgrade: (ctx) => ctx.user ?? text("Sign in first", { status: 401 }),
  open: (peer) => peer.sendMessage(`Hello, ${peer.data.name}`),
});

const app = bartok()
  .derive("user", (ctx) => findUser(ctx.request))
  .get("/feed", feed.handler);

// Somewhere else:
feed.broadcast({ data: "The admins should know" }, (peer) => {
  return peer.data.role === "admin";
});
```

The two type arguments are the type of a peer's `data`, and what `upgrade` needs from the context. If you add `feed.handler` to an app that has no `user`, it doesn't compile.

The second argument of `broadcast` is a filter, for events that aren't for everybody.

### Good to know

- **A client that doesn't read is dropped** once 64 KiB are waiting for it, so one stuck connection can't eat your memory. It reconnects when it can.
- **Proxies close quiet connections**, often after a minute. `pingInterval: 30_000` sends a ping every 30 seconds to keep the stream open.
- **Proxies also buffer and compress**, and either would hold your events back. The response says `X-Accel-Buffering: no` for nginx and `Cache-Control: no-transform` for whatever compresses, so there's usually nothing to set up. If the first event arrives together with the last one, look at what's between the server and the browser.
- **A broadcast reaches the clients of this process.** If you run several servers, each one has its own peers, and you need something between them, like Redis pub/sub, to pass each event on to the others.
- **When the server shuts down, the streams are closed**, and the clients reconnect to whatever comes up next.

## WebSockets

WebSockets live in a package of their own, `@bartokjs/ws`, and they're shaped like the events above: a function for one connection, and a hub for many.

```sh
npm install @bartokjs/ws
```

```ts
import { bartok } from "bartokjs";
import { webSocket } from "@bartokjs/ws";

const app = bartok().get("/echo", (ctx) =>
  webSocket(ctx.request, {
    onOpen(peer) {
      peer.send("Welcome");
    },
    onMessage(peer, data) {
      peer.send(data);
    },
  }),
);
```

A message is a string when the client sent text, and a `Uint8Array` when it sent bytes. `peer.send` takes either.

The request is an ordinary one until the handler returns, so a guard before the route keeps strangers out, and a handler that doesn't like what it sees returns another response. `serve()` needs no setup for any of this, and the same code runs on Node, Bun, Deno, and Cloudflare Workers. On Workers, a connection can only be used from the request that opened it, so a hub belongs in a Durable Object there.

For many clients, a `WebSocketHub` is to WebSockets what the source is to events, with `upgrade`, `open`, `message`, `close`, and `broadcast`:

```ts
import { bartok, text, type BaseContext } from "bartokjs";
import { WebSocketHub } from "@bartokjs/ws";
import { findUser, type User } from "./users.ts";

const chat = new WebSocketHub<User, BaseContext & { user: User | null }>({
  upgrade: (ctx) => ctx.user ?? text("Sign in first", { status: 401 }),
  message(peer, data) {
    chat.broadcast(`${peer.data.name}: ${String(data)}`);
  },
});

const app = bartok()
  .derive("user", (ctx) => findUser(ctx.request))
  .get("/chat", chat.handler);
```

## Summary

1. A stream of events and a WebSocket are responses of a route, so your hooks apply to them.
2. Server-sent events go one way and reconnect by themselves. WebSockets go both ways.
3. `serverSentEvents(ctx.request, generator)` is a stream for one client.
4. A `ServerSentEventsSource` knows all its clients, and `broadcast` reaches them.
5. `@bartokjs/ws` has `webSocket()` for one connection and `WebSocketHub` for many.
