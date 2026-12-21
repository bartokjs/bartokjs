# Server-sent events

A source sends events to any number of clients. Its `handler` is the handler of a route:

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

An event has `data`, and may have a name (`event`), an `id` and a `retry` time. A peer is one client: `peer.send(event)`, `peer.sendMessage(data)`, `peer.close()`. `source.peers` is the set of the open ones, and `broadcast(event, filter?)` sends to all of them, or to those that the filter lets through.

**`upgrade(ctx)`** runs for each request before there is a stream. What it returns is the peer's `data`, unless it is a response, which is then the answer in place of the stream:

```ts
const events = new ServerSentEventsSource<User, BaseContext & { user?: User }>({
  upgrade: (ctx) => ctx.user ?? text("Who are you?", { status: 401 }),
  open: (peer) => peer.sendMessage(`hello ${peer.data.name}`),
});

events.broadcast({ data: "for the admins" }, (peer) => peer.data.admin);
```

The second type parameter is what `upgrade` needs of the context: a route whose context does not have it is a type error. `upgrade` is also where a client that connects again is seen: it says the last `id` that it got in the `Last-Event-ID` header, and what it missed is the program's to send.

The other parts of a source:

- **`close(peer)`** is called when a stream is over, whichever side ended it. A client that goes away is noticed by its stream being given up, on every runtime.
- **`shutdown(peer)`** is called for each open peer when the server starts to close, for a last event; the peer is closed after it. Without it the peers are just closed. Either way a server that closes does not wait for the clients to leave. A stream that starts when the server has begun to close (its `upgrade` was still waited for) is opened, gets the same last word, and is closed.
- **`pingInterval`** sends a comment to each peer that often (in milliseconds), for a [proxy](#events-behind-a-proxy) that closes a silent connection. Bun's own limit for that (`idleTimeout`) is turned off for the request of a stream.
- **`maxBufferBytesPerClient`** (64 KiB) is how much may wait for a client that does not read. One that would be further behind is closed, and what waited for it is dropped; it connects again if it wants. An event that is larger than the limit is still sent to a client that keeps up: it is taken when nothing waits before it.
- **`headers`** are added to the response's own, and come before them: `content-type: text/event-stream`, `cache-control: no-cache, no-transform`, and `x-accel-buffering: no` for an [nginx](#events-behind-a-proxy) in front.

A stream starts when the response is being sent, not when it is made: `open` is called then, and if it sends nothing a comment is sent, so that the client has the response and knows that it is connected. A response that never gets that far (a HEAD, a hook that answers something else) opens no peer.

For a stream that belongs to one request there is `serverSentEvents(request, { onOpen, onClose, onShutdown, ... })`, which returns the response:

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

Or it takes the events of an **async generator**, in place of those options:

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

- **The generator is asked for an event when the client can take one.** Nothing waits in between, so a client that is slow slows its generator down, and nothing is dropped. What is given can also be an async iterable as it is, without a function.
- **The signal is aborted when the stream is over.** When the client goes away or the server starts to close, the response ends at once and the generator is told with `return()`, which runs its `finally` blocks: at once when it waits at a `yield`, and when it next yields otherwise. The signal is what cuts short what it waits for meanwhile, and an `AbortError` that it throws then is not reported.
- **When the generator ends, so does the response**, and a client that is an `EventSource` connects again: what stops it is an answer that is not a 200, such as a 204. What the generator throws breaks the connection and is reported.
- **The options** are `headers` and `pingInterval`, in the third place. There is no last word for a server that closes: for that there is `onShutdown` above.
- **Nothing runs for a response that is not sent**: the function is called when the stream starts, and the first that is sent is a comment, as above.

An event without `data` is sent like any other, and a browser's `EventSource` gives it to nobody: what a page is to see has data.

To read such a stream with the typed client, see [its reader of events](the-typed-client.md).

## Events behind a proxy

A stream asks two things of a proxy: that it passes on what comes when it comes, and that it leaves a connection open on which nothing is said. Tried with the `EventSource` of a browser behind nginx, Caddy, HAProxy, Apache and Traefik, each set up to pass requests on and nothing else:

- **nginx holds a response back where it speaks HTTP/1.0 to the server**, which it did by default before 1.29.7 (March 2026): the client would get nothing until the stream ends, and an `EventSource` would not be open until then. So a stream says `x-accel-buffering: no`, which turns that off for the response, with nginx as it is; it means nothing to anything else. The other four pass events on as they come, and so does nginx from 1.29.7.
- **A stream on which nothing is said is cut** after 60 seconds by nginx (`proxy_read_timeout`) and by Apache (`ProxyTimeout`), and by HAProxy after its `timeout server`. The client connects again, and has missed what was sent in between unless the program sends it after (`Last-Event-ID`). A `pingInterval` under that time keeps the stream. Caddy and Traefik leave it open.
- **What compresses on the way keeps events** until it has enough of them to send, or until the stream ends. So a stream says `no-transform`, which is HTTP's word for leaving a response as it is. The `compression` middleware of Node goes by it (tried in front of Bartok: without it the first event came with the last); what each proxy and CDN makes of it was not tried.
- **Apache does not say that a client left** until it has passed something on to it a few times: `close` is called some pings later, and without pings when Apache cuts the stream. The others end the server's side at once.
