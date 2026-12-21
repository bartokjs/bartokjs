# Cleanup

A hook that takes something on the way in (a transaction, a lock, a connection) has to give it back however the request ends. `afterSerialization` is not the place: it does not run for a route that declines or rewrites. `onCleanup` always runs.

```ts
import { bartok } from "bartokjs";

const app = bartok().wrapDerive("tx", async () => {
  const tx = await db.begin();
  return {
    value: tx,
    afterSerialization: (response) =>
      response.status < 400 ? tx.commit() : tx.rollback(),
    onCleanup: () => tx.release(),
  };
});
```

The transaction is committed in `afterSerialization` and not in `afterHandler`, which a response that is not typed never reaches: a route that answers with a file or a stream would be neither committed nor rolled back there. What was thrown and not answered is a 500 by then, and is rolled back; so is a 404 from `fail`, and which statuses count as failed is the app's to say. A route that declines or rewrites gets neither, so `release` has to cope with a transaction that is still open.

It is one of the hooks that `wrap`, `wrapDerive` and `wrapRefine` can return, and a hook of the chain, which is given the context:

```ts
const app = bartok()
  .derive("span", (ctx) => tracer.start(ctx.request.path))
  .onCleanup((ctx) => ctx.span.end());
```

- **When.** After every `afterSerialization` hook, the last one added first. It runs after a response, after an error, and after `NO_MATCH` or a rewrite.
- **Once for each run of the chain.** A request that goes on to another route runs the hooks of the chain again, and that route starts when the cleanups of the first run are done. So `onCleanup` is about one run, not about the request: do not give back there what you keep for the whole request.
- **Only for what the run got to.** A cleanup that was added after the hook that stopped the run does not run. In the second example the span is not ended when `derive` threw before there was one.
- **It is not told how the run ended**, and it cannot change the response. It may return a promise, which is waited for.
- **It runs before a body that is streamed is sent.** The run is over when there is a response, and a body that is a stream is read after that, while it is sent. So such a body must not read from what a cleanup gives back: the rows of a query would be read from a connection that was released. For the same reason a span that is ended in a cleanup has the time until the response was made, not until its body was sent. There is no hook for the moment when a response has been sent: where a server is given a `Response`, it is not told what became of it. On Node [a middleware can wait for it](adapters.md#when-a-response-has-been-sent).
- **An error from it** is reported as an unhandled error. The other cleanups still run, and the response stays what it was.

A stream takes what it needs itself, and gives it back in its `finally`, which runs when the body has been sent and also when the client goes away before that:

```ts
app.get("/export", () => {
  async function* rows() {
    const connection = await pool.connect();
    try {
      yield* connection.query("select …");
    } finally {
      connection.release();
    }
  }

  return new BartokResponse(rows(), {
    headers: { "content-type": "text/csv" },
  });
});
```
