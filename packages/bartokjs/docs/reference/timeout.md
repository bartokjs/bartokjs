# Timeout

`timeout(ms)` answers a request that takes too long: When the time is up, the client gets a 503, and the handler is notified.

```ts
import { bartok, json, meta } from "bartokjs";
import { cors } from "bartokjs/cors";
import { timeLimit, timeout } from "bartokjs/timeout";

const app = bartok()
  .use(cors())
  .use(timeout(5_000))
  .get("/report", async (ctx) =>
    json(await db.report({ signal: ctx.timeout.signal })),
  )
  // An upload has longer, and a route may have no limit at all.
  .post("/files", meta(timeLimit, 60_000), upload)
  .get("/export", meta(timeLimit, Infinity), exportAll);
```

- **The time limit covers everything after `timeout()`**: the hooks before the handler, the handler, and the hooks after it, until there's a response. A streamed body isn't timed, so a stream, server-sent events, and a WebSocket aren't cut off. A body that a parser reads is timed, so a route for uploads needs a longer time limit.
- **Nothing stops a handler that's running.** `timeout()` is a [middleware](hooks.md#middleware) that doesn't wait for the handler: The client gets its response, and the handler and the hooks after the timeout keep running. Their response isn't sent to anybody, and its body is closed. The request's cleanups wait until that run has ended.
- **`ctx.timeout` notifies the handler.** `signal` is an `AbortSignal` that aborts when the time is up, with a `TimeoutError` like the one of `AbortSignal.timeout()`. Pass it to anything that can be cancelled, like a `fetch()` or a database query. The signal is created when it's first read, so a request that doesn't read it pays nothing for it. `expired` gives the same information without a signal, for a loop that checks between its steps. `ms` is the time limit of the request. The signal isn't aborted when the client disconnects: `ctx.request.abortSignal` is the signal for that.
- **Where to put it**: after the hooks that every response needs (CORS headers, security headers, the log), and before everything that can be slow. The hooks before `timeout()` in the chain see the 503. Only what comes after it is timed.
- **A transaction** goes after the timeout, and its queries get the signal. Waiting for a connection then counts towards the time limit, and a late handler throws at its next query, so the transaction is rolled back. Without the signal, the handler finishes as if nothing had happened, and its changes are committed after the client was told that the request failed.
- **The response** is the failure `timeout`. An entry with that name in the [error map](errors.md) defines the response, and is given `{ ms }`. Without an entry, the response is an empty 503. It's one of the routes' responses in the types, so the typed client knows about it.
- **A route's own time limit** is in its meta: `meta(timeLimit, ms)`, with `Infinity` for no limit. `timeout(Infinity)` is for an app where only such routes have a time limit.
- **The timer starts when the code after `timeout()` first awaits something.** The code that runs before that point couldn't be interrupted anyway, and a request that never awaits gets no timer. A request that continues to another route (`NO_MATCH`, a rewrite) gets the full time again for that route.
