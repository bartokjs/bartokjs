# A timeout

`timeout(ms)` answers a request that takes too long: when the time is up, the client gets a 503, and the handler is told.

```ts
import { bartok, cors, json, meta } from "bartokjs";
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

- **What is timed** is what comes after it: the hooks on the way in, the handler and the way back, until there is a response. A body that is streamed is not timed, so a stream, server-sent events and a WebSocket are not cut. A body that a parser reads is, so a route for uploads says a longer time.
- **Nothing stops a handler that is running.** It is a [middleware](hooks.md#middleware) that does not wait: the client is answered, and the handler and the hooks after the timeout run on, for a response that nobody is sent and whose body is closed. The cleanups of the request wait until that has ended.
- **`ctx.timeout` tells the handler.** `signal` is a signal that aborts when the time is up, with a `TimeoutError` as that of `AbortSignal.timeout()`: give it to what can be stopped, a `fetch()` or a query. It is made when it is first read, so a request that does not read it pays nothing for it. `expired` says the same without a signal, for a loop that looks between its steps, and `ms` is the time that the request has.
- **Where to put it**: after what every response needs (the headers of CORS, the security headers, the log), which is before it in the chain and so sees the 503; and before everything that can be slow, which only then is timed.
- **A transaction** goes after the timeout, with the signal given to its queries. Then waiting for a connection counts, and a handler that is late throws where it next asks the database, so the transaction is rolled back. Without the signal the handler ends as if nothing had happened, and what it did is committed after the client was told otherwise.
- **The answer** is the failure `timeout`: an entry of that name in the [error map](errors.md) says what it looks like, and is given `{ ms }`. Without one it is an empty 503. It is among the responses of the routes in the types, so the typed client knows of it.
- **The time of one route** is in its meta: `meta(timeLimit, ms)`, with `Infinity` for none. `timeout(Infinity)` is for where only such routes are to have one.
- **The time counts from where what follows first waits** for something: what runs before that could not be interrupted anyway, and a request that never waits gets no timer. A request that goes on to another route (`NO_MATCH`, a rewrite) has the time again for that route.
