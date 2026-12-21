# Server-sent events

A source sends events to any number of clients. Its `handler` is a route handler:

```ts
import { ServerSentEventsSource } from "bartokjs/sse";

const events = new ServerSentEventsSource({
  open(peer) {
    peer.sendMessage("welcome");
  },
});

app.get("/events", events.handler);

// From anywhere:
events.broadcast({ event: "tick", data: String(Date.now()) });
```

An event has `data`, and it can have a name (`event`), an `id`, and a `retry` time. A peer is a single client, with the methods `peer.send(event)`, `peer.sendMessage(data)`, and `peer.close()`. `source.peers` is the set of the open peers, and `broadcast(event, filter?)` sends an event to all of them, or to the ones that pass the filter.

**`upgrade(ctx)`** runs for each request, before the stream exists. Its return value becomes the peer's `data`. If it returns a response, that response is sent instead of the stream:

```ts
const events = new ServerSentEventsSource<User, BaseContext & { user?: User }>({
  upgrade: (ctx) => ctx.user ?? text("Who are you?", { status: 401 }),
  open: (peer) => peer.sendMessage(`hello ${peer.data.name}`),
});

events.broadcast({ data: "for the admins" }, (peer) => peer.data.admin);
```

The second type parameter declares what `upgrade` needs from the context: Using the handler in a route whose context doesn't have it is a type error. `upgrade` is also where you detect a client that's reconnecting. Such a client sends the last `id` that it received in the `Last-Event-ID` header, and it's up to your program to send the events that it missed.

A source has these other options:

- **`close(peer)`** is called when a stream ends, whichever side ended it. A client that disconnects is detected on every runtime, because its stream is cancelled.
- **`shutdown(peer)`** is called for each open peer when the server starts to shut down, so that you can send a last event. The peer is closed after it. Without `shutdown`, the peers are just closed. In both cases, a server that's shutting down doesn't wait for the clients to disconnect. A stream that starts after the server has begun to shut down (because its `upgrade` was still pending) is opened, gets the same `shutdown` call, and is closed.
- **`pingInterval`** sends a comment to each peer at that interval (in milliseconds), for a [proxy](#events-behind-a-proxy) that closes an idle connection. Bun's own idle timeout (`idleTimeout`) is disabled for the request of a stream.
- **`maxBufferBytesPerClient`** (64 KiB) limits how much data can be buffered for a client that isn't reading. A client that would fall further behind is closed, and the events that were buffered for it are dropped. It can reconnect if it wants to. An event that's larger than the limit is still sent to a client that keeps up, because an event is always accepted when the buffer is empty.
- **`headers`** are added to the response's own headers, and take precedence over them. The response's own headers are `content-type: text/event-stream`, `cache-control: no-cache, no-transform`, and `x-accel-buffering: no` for an [nginx](#events-behind-a-proxy) in front of the server.

A stream starts when the response is being sent, not when it's created. That's when `open` is called. If `open` sends nothing, a comment is sent, so that the client receives the response and knows that it's connected. A response that never gets that far (for a `HEAD` request, or when a hook returns a different response) doesn't open a peer.

For a stream that belongs to a single request, use `serverSentEvents(request, { onOpen, onClose, onShutdown, ... })`, which returns the response:

```ts
import { serverSentEvents } from "bartokjs/sse";

app.get("/clock", ({ request }) => {
  let timer: ReturnType<typeof setInterval>;
  return serverSentEvents(request, {
    onOpen(peer) {
      timer = setInterval(() => peer.sendMessage(String(Date.now())), 1000);
    },
    onClose() {
      clearInterval(timer);
    },
  });
});
```

Instead of those options, it can take its events from an **async generator**:

```ts
import { setTimeout as sleep } from "node:timers/promises";

app.get("/clock", ({ request }) =>
  serverSentEvents(request, async function* (signal) {
    while (!signal.aborted) {
      yield { data: String(Date.now()) };
      await sleep(1000, undefined, { signal });
    }
  }),
);
```

- **The generator only advances when the client can receive an event.** Nothing is buffered in between, so a slow client slows its generator down, and no event is dropped. You can also pass an async iterable directly, without a function.
- **The signal is aborted when the stream ends.** When the client disconnects or the server starts to shut down, the response ends immediately, and the generator's `return()` is called, which runs its `finally` blocks. That happens immediately if the generator is suspended at a `yield`, and at its next `yield` otherwise. The signal lets you cancel whatever the generator is awaiting in the meantime, and an `AbortError` that the generator throws then isn't reported.
- **When the generator finishes, the response ends**, and an `EventSource` client reconnects. To stop it from reconnecting, respond with a status other than 200, such as a 204. An error that the generator throws breaks the connection and is reported.
- **The options** are `headers` and `pingInterval`, in the third argument. There's no last event for a server that's shutting down. Use `onShutdown` above if you need one.
- **Nothing runs for a response that isn't sent.** The function is called when the stream starts, and the first thing that's sent is a comment, as described above.

An event without `data` is sent like any other event, but a browser's `EventSource` doesn't dispatch it. An event that a page should see needs data.

To read such a stream with the typed client, use [its event stream reader](the-typed-client.md).

## Events behind a proxy

A stream needs two things from a proxy: that it forwards data as soon as the data arrives, and that it keeps an idle connection open. This was tested with a browser's `EventSource` behind nginx, Caddy, HAProxy, Apache, and Traefik, each one configured to forward requests and nothing else:

- **nginx buffers a response when it speaks HTTP/1.0 to the server**, which was its default before 1.29.7 (March 2026). The client would get nothing until the stream ended, and an `EventSource` wouldn't open until then. So a stream sends `x-accel-buffering: no`, which disables the buffering for that response without any change to nginx's configuration. Other proxies ignore the header. The other four forward events as they arrive, and so does nginx from 1.29.7 on.
- **An idle stream is closed** after 60 seconds by nginx (`proxy_read_timeout`) and by Apache (`ProxyTimeout`), and by HAProxy after its `timeout server`. The client reconnects, and it has missed the events that were sent in between, unless your program sends them again (`Last-Event-ID`). A `pingInterval` below that timeout keeps the stream open. Caddy and Traefik leave an idle stream open.
- **Anything that compresses the response on the way holds events back** until it has enough data to send, or until the stream ends. So a stream sends `no-transform`, which is HTTP's directive for leaving a response unchanged. Node's `compression` middleware respects it. This was tested in front of Bartok: Without the directive, the first event arrived together with the last one. How each proxy and CDN treats the directive wasn't tested.
- **Apache doesn't report that a client disconnected** until it has forwarded data to that client a few times. So `close` is called a few pings later, or, without pings, when Apache closes the idle stream. The other proxies close the server's side immediately.
