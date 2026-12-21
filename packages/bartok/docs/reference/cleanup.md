# Cleanup

A hook that acquires something before the handler (a transaction, a lock, a connection) has to release it however the request ends. `afterSerialization` isn't the place for that, because it doesn't run for a route that declines or rewrites. `onCleanup` always runs.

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

The transaction is committed in `afterSerialization` and not in `afterHandler`, because a response that isn't typed never reaches `afterHandler`: A route that responds with a file or a stream would be neither committed nor rolled back there. An unhandled error is already a 500 at that point, and it's rolled back. So is a 404 from `fail`. The app decides which statuses count as failures. A route that declines or rewrites gets neither a commit nor a rollback, so `release` has to handle a transaction that's still open.

`onCleanup` is one of the hooks that `wrap`, `wrapDerive`, and `wrapRefine` can return. It's also a hook of the chain, which receives the context:

```ts
const app = bartok()
  .derive("span", (ctx) => tracer.start(ctx.request.path))
  .onCleanup((ctx) => ctx.span.end());
```

- **When.** After every `afterSerialization` hook, and the last one added runs first. It runs after a response, after an error, and after `NO_MATCH` or a rewrite.
- **Once for each run of the chain.** A request that moves on to another route runs the chain's hooks again, and that route starts when the cleanups of the first run are done. So `onCleanup` belongs to one run, not to the request: Don't release there what you keep for the whole request.
- **Only for the hooks that the run reached.** A cleanup that was added after the hook that stopped the run doesn't run. In the second example, the span isn't ended if `derive` threw before it created one.
- **It isn't told how the run ended**, and it can't change the response. It may return a promise, which is awaited.
- **It runs before a streamed body is sent.** The run is over when there's a response, and a streamed body is read after that, while it's being sent. So such a body must not read from something that a cleanup releases: The rows of a query would be read from a connection that was already released. For the same reason, a span that's ended in a cleanup measures the time until the response was created, not until its body was sent. There's no hook for the moment when a response has been sent: Where Bartok hands the platform a `Response`, the platform doesn't tell it what happened to that response. On Node, [a middleware can wait for it](adapters.md#when-the-response-has-been-sent).
- **An error that it throws** is reported as an unhandled error. The other cleanups still run, and the response stays as it was.

A stream acquires what it needs itself, and releases it in its `finally` block, which runs when the body has been sent, and also when the client disconnects before that:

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
