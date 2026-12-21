# Hooks

A hook is a function that runs for requests to the routes that come after it in the chain. Hooks are for everything that isn't a route: identifying the user, a database connection, a permission check, a header on every response, a log.

```ts
import { bartok, json, text } from "bartokjs";

const app = bartok()
  .decorate("db", createDb())
  .derive("user", (ctx) => ctx.db.users.byRequest(ctx.request))
  .beforeHandler((ctx) => {
    if (ctx.user?.banned) return text("No", { status: 403 });
  })
  .afterSerialization((response) => {
    response.headers.set("x-frame-options", "DENY");
  })
  .get("/me", (ctx) => json({ name: ctx.user?.name ?? null }));
```

These hooks run before the handler, in the order they were added:

| Hook                          | What it does                                                   |
| ----------------------------- | -------------------------------------------------------------- |
| `decorate(key, value)`        | Adds a value to the context that's the same for every request. |
| `derive(key, (ctx) => value)` | Adds a value to the context that's computed for each request.  |
| `refine(key, (ctx) => value)` | Narrows the type of a key that's already in the context.       |
| `beforeHandler((ctx) => …)`   | Inspects the request, for a check.                             |

These hooks run after the handler, and the last one added runs first:

| Hook                                       | What it does                                                                            |
| ------------------------------------------ | --------------------------------------------------------------------------------------- |
| `afterHandler((response, ctx) => …)`       | Receives the handler's typed response, and can change it or return another.             |
| `onError((error, ctx) => …)`               | Receives an error that was thrown after it, and can return a response for it.           |
| `afterSerialization((response, ctx) => …)` | Receives the response as it will be sent, whatever created it.                          |
| `onCleanup((ctx) => …)`                    | Always runs, and runs last, to release what a hook acquired. See [Cleanup](cleanup.md). |

`wrap`, `wrapDerive`, and `wrapRefine` are for a hook that has both halves: The function runs before the handler, and it returns the hooks that run after the handler, which share its variables.

```ts
import { chain } from "bartokjs";

const requestLog = chain().wrap((ctx) => {
  const started = performance.now();
  return {
    afterSerialization(response) {
      const ms = (performance.now() - started).toFixed(1);
      console.log(
        `${ctx.request.method} ${ctx.request.path} ${response.status} ${ms} ms`,
      );
    },
  };
});
```

- **Forward only.** A hook applies to the routes that are added after it, and not to the routes before it.
- **The chain types the context.** After `derive("user", …)`, every later hook and handler has `ctx.user`, with the type that the function returns (or that its promise resolves to). When a key is defined again, it has its new type from that point on.
- **A hook that runs before the handler can respond.** When it returns a response, the handler doesn't run, and the response goes through the hooks after the handler, as a handler's response does. Its type is added to the responses of the routes after it. Such a hook can also decline or rewrite; see [Declining a request](declining-a-request.md) and [Rewrites](rewrites.md).
- **`afterHandler` is for typed responses, and `afterSerialization` is for all responses.** [Responses](responses.md) explains the difference, and lists the responses that never reach `afterHandler`.

## Requests that no route matches

**Hooks only run for a request that matches a route.** Bartok finds the route first, and then runs its hooks. A request for a path that no route has, or with a method that its path has no route for, gets an empty 404 or 405, and no hook runs for it: No hook logs it or adds a header to its response, no rate limit counts it, and its response has no CORS headers. Many of the requests that a server on the public internet receives are like this.

`onNoRoute` handles such requests. It behaves like a route for every request that nothing else responds to. Like a route, it runs inside the hooks that were added before it, so its position decides which hooks apply to such a request:

```ts
const app = bartok()
  .use(requestLog)
  .use(securityHeaders)
  // After the log and the headers: what no route takes has both.
  .onNoRoute((miss, ctx) => {
    if (miss.status === 404) {
      return json(
        { error: "not_found", path: ctx.request.path },
        { status: 404 },
      );
    }
    // Nothing returned: the plain answer, a 405 or a 400, still inside the hooks above.
  })
  .use(authentication)
  .get("/notes", listNotes);
```

`miss` is `{ status: 404 }`, `{ status: 405, allow }` with the methods that the path has routes for, or `{ status: 400 }`. Without a handler, `onNoRoute()` only applies the hooks: Every such request gets the default response, inside the hooks before it. An app that's used under a prefix can have its own `onNoRoute`, for the paths under that prefix.

## Guards

A hook that only rejects requests leaves no trace in the types:

```ts
const membersOnly = chain<{ user: User | null }>().beforeHandler((ctx) => {
  if (!ctx.user) return fail(ctx, "unauthorized", 401);
});
```

Whether a route is behind it depends on where the route is written, and on whether an app or a plugin was used in between, which may be decided in another file. When that changes, everything still compiles, and a route is left unprotected.

So make a guard prove something, and make the routes use what it proves:

```ts
import { chain, fail } from "bartokjs";

/** Lets only a user through. After it, `ctx.user` is a user. */
const loggedIn = chain<{ user: User | null }>().refine(
  "user",
  (ctx) => ctx.user ?? fail(ctx, "unauthorized", 401),
);

const app = bartok()
  .derive("user", (ctx): User | null => findUser(ctx.request))
  .use(loggedIn)
  .delete("/notes/{id}", (ctx) => {
    removeNote(ctx.params.id, ctx.user.id);
    return empty();
  });
```

Without `loggedIn` before it, `ctx.user.id` doesn't compile, because the user may be `null` there. A guard for something that isn't in the context yet does the same with `derive`: It adds what it checked to the context (the session, the role, the tenant), and the routes only read it from there.

## Middleware

A middleware is a function that wraps everything that comes after it. You add one by passing a function to `use`. It's for work that has to happen inside a callback that another library calls, which a hook can't do: an `AsyncLocalStorage` store, a span, or a transaction of a library that takes a callback.

```ts
import { AsyncLocalStorage } from "node:async_hooks";
import { bartok, json, type BaseContext } from "bartokjs";

const store = new AsyncLocalStorage<() => BaseContext>();

/** The context of the request that is being answered, from anywhere. */
export const requestContext = () => store.getStore()?.();

const app = bartok()
  .use((ctx, next, current) => store.run(current, next))
  .get("/", () => json({ path: requestContext()?.request.path }));
```

A middleware receives the context, `next`, and `current`. `next` runs what follows. `current` returns the context as it is at the point that the request has reached, with what later hooks added to it.

A middleware that has a value for the context is passed to `useDerive`, with the key. `useDerive` is `use` and `derive` in one. A `derive` returns its value. Here, the value only exists inside another library's callback, so the middleware passes it to `next`, and everything that follows has it under the key.

```ts
import {
  chain,
  type Next,
  type SerializedResponse,
} from "bartokjs";

const ROLL_BACK = new Error("Roll back");

const transaction = chain().useDerive(
  "tx",
  async (ctx, next: Next<Tx>) => {
    let response: SerializedResponse | undefined;
    try {
      return await db.transaction(async (tx) => {
        response = await next(tx);
        // The library rolls back for what is thrown, and an answer is not.
        if (response.status >= 400) throw ROLL_BACK;
        return response;
      });
    } catch (error) {
      if (error === ROLL_BACK) return response!;
      throw error;
    }
  },
);

const orders = bartok()
  .use(transaction)
  .post("/orders", async (ctx) => json(await ctx.tx.insert(…)));
```

- **Use a hook when a hook is enough.** A middleware costs more than a hook: It creates functions for each request, and a promise where it waits. A library that has `begin` and `commit` doesn't need one; see [Cleanup](cleanup.md). An app without a middleware pays nothing for the feature.
- **`next()` runs what follows**: the later hooks that run before the handler, the handler, every `afterHandler` and `onError` hook of the chain, serialization, and the `afterSerialization` hooks that were added after the middleware. It returns the response as it will be sent. An unhandled error is already a 500 at that point, so `next()` doesn't reject for it: Check the status. `next()` only returns a promise when something that it ran returned one. It can be called once, and not after the middleware has returned.
- **Its return value** goes on to the `afterSerialization` hooks that were added before it. It can be the response that `next()` returned, or another response. If the middleware doesn't call `next()`, its return value is the response, as with `beforeHandler`. The types of its own responses are added to the responses of the routes after it.
- **The type of the value has to be given**, on `next` (`Next<Tx>`) or as type arguments (`useDerive<"tx", Tx>(…)`), because TypeScript can't infer it from the call inside the function. Without it, `next(tx)` doesn't compile. The `next` of `use` takes no argument.
- **The key is defined as `derive` defines it.** A key that already exists is defined again, with its new type from that point on, and the hooks before the middleware keep what they had. There's no such form for `refine`.
- **It runs where a hook in its position would run.** That means for requests to the routes that come after it, and for a request that matches no route only when an `onNoRoute` comes after it. This is different from the middleware of Express or Hono, which sees every request.
- **A route that declines.** `next()` rejects with `DECLINED` (an export), so that a transaction is rolled back. The request moves on to another route when the middleware has returned, whatever it returns or throws. The middleware runs again for that route, as every hook of the chain does.
- **Wait for `next()`.** Return what it returned, or wait for it and return another response. A middleware that returns nothing is a type error. A middleware that responds while the work that `next()` started is still running compiles, and that work keeps running, because a running function can't be stopped. The hooks that were added before the middleware receive the middleware's response, and they're done. The handler and the hooks after the middleware continue for a response that nobody receives: An `afterSerialization` hook there that commits a transaction still commits it. The cleanups of the run wait until that work has ended, so that nothing is released while it's in use, and they never run for a handler that never ends. Few things have a reason to do this. [Timeout](timeout.md) is one, and it has to give the handler a signal to stop by. [Cache](cache.md) is another: Within `swr`, it responds with what it stored, and it stores what the handler produces in the background.
