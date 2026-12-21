# Hooks

A hook is a function that runs for the requests of the routes that come after it in the chain. This is where everything that is not a route goes: who is asking, a connection to a database, a check, a header for every response, a log.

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

On the way to the handler, in the order they were added:

| Hook                          | What it does                                                     |
| ----------------------------- | ---------------------------------------------------------------- |
| `decorate(key, value)`        | Puts a value in the context that is the same for every request.  |
| `derive(key, (ctx) => value)` | Puts a value in the context that is worked out for each request. |
| `refine(key, (ctx) => value)` | Gives a key that is there a narrower type.                       |
| `beforeHandler((ctx) => …)`   | Looks at the request, for a check.                               |

On the way back, the last one added first:

| Hook                                       | What it does                                                                 |
| ------------------------------------------ | ---------------------------------------------------------------------------- |
| `afterHandler((response, ctx) => …)`       | Sees the typed response of the handler, and may change it or return another. |
| `onError((error, ctx) => …)`               | Sees what was thrown after it, and may return a response for it.             |
| `afterSerialization((response, ctx) => …)` | Sees the response as it will be sent, whatever made it.                      |
| `onCleanup((ctx) => …)`                    | Runs always, last, to give back what a hook took. See [Cleanup](cleanup.md). |

`wrap`, `wrapDerive` and `wrapRefine` are for a hook with both halves: the function runs on the way in, and returns the hooks of the way back, which share its variables.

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

- **Forward only.** A hook applies to the routes that are added after it, and not to the ones before.
- **The context is typed by the chain.** After `derive("user", …)`, every later hook and handler has `ctx.user`, with the type of what the function returns (or of what its promise resolves to). A key that is defined again has its new type from there on.
- **A hook on the way in can answer.** When it returns a response, the handler does not run, and the response goes the way back like a handler's. Its type is added to the responses of the routes behind it. It can also decline or rewrite; see [Routes that decline](routes-that-decline.md) and [Rewrites](rewrites.md).
- **`afterHandler` is for typed responses, `afterSerialization` for all of them.** See [Responses](responses.md) for which is which, and for what never reaches `afterHandler`.

## A request that no route takes

**Hooks run for a request that a route takes, and for no other.** The route is found first, and then its hooks run. So a path that nothing has, or a method that its path does not have, is answered with the empty 404 or 405 and runs nothing: it is not logged by a hook, gets no header from one, passes no rate limit, and has no CORS headers. Much of what a server on the open internet is sent is of this kind.

`onNoRoute` is what takes such a request. It behaves like a route for everything that nothing else answers, and like a route it runs inside the hooks that were added before it, so its place decides what such a request gets:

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

`miss` is `{ status: 404 }`, `{ status: 405, allow }` with the methods that the path has, or `{ status: 400 }`. Without a handler, `onNoRoute()` is for the hooks alone: every such request gets the plain answer, inside the hooks before it. An app that is used under a prefix can have one of its own, for the paths under that prefix.

## Guards

A hook that only refuses leaves nothing in the types:

```ts
const membersOnly = chain<{ user: User | null }>().beforeHandler((ctx) => {
  if (!ctx.user) return fail(ctx, "unauthorized", 401);
});
```

Whether a route is behind it depends on where the route is written, and on whether what was used in between was an app or a plugin, which may be decided in another file. Nothing stops compiling when that changes, and a route is open.

So have a guard prove something, and have the routes use what it proves:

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

Without `loggedIn` before it, `ctx.user.id` does not compile: the user may be `null` there. A guard for something that is not in the context yet does the same with `derive`: it puts what it has checked in the context (the session, the role, the tenant), and the routes read it from there and from nowhere else.

## Middleware

A middleware is a function around everything that comes after it: `use` with a function. It is for what has to happen inside a function that somebody else calls, which no hook can do: a store of `AsyncLocalStorage`, a span, a transaction of a library that takes a function.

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

It is given the context, `next`, which runs what follows, and `current`, which gives the context as it is where the request has got to, with what later hooks added.

A middleware that has something for the context is given to `useDerive`, with the key. It is `use` and `derive` in one: a `derive` returns its value, and here the value exists only inside the function of somebody else, so the middleware gives it to `next`, and what follows has it under the key.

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

- **A hook where a hook will do.** A middleware costs more than a hook does: functions that are made for each request, and a promise where it waits. A library that gives `begin` and `commit` needs none; see [Cleanup](cleanup.md). An app without a middleware pays nothing for there being such a thing.
- **`next()` runs what follows**: the later hooks on the way in, the handler, every `afterHandler` and `onError` of the chain, serialization, and the `afterSerialization` hooks that were added after the middleware. It gives the response as it will be sent. What was thrown and not answered is a 500 by then, so `next()` does not reject for it: look at the status. It gives a promise only where something in there gave one. It can be called once, and not after the middleware has ended.
- **What it returns** goes on to the `afterSerialization` hooks that were added before it: what `next()` gave, or another response. Without a call to `next()`, what it returns is the answer, as from `beforeHandler`. The types of its own responses are added to the responses of the routes behind it.
- **The type of the value has to be said**, on `next` (`Next<Tx>`) or as type arguments (`useDerive<"tx", Tx>(…)`): TypeScript does not find it from the call inside the function. Without it, `next(tx)` does not compile. The `next` of `use` takes nothing.
- **The key is defined as by `derive`.** One that is there is defined again, with its new type from there on, and the hooks before the middleware keep what they had. There is no such form for `refine`.
- **It runs where a hook in its place would.** So for the requests of the routes that come after it, and for a request that no route takes only where an `onNoRoute` comes after it. This is not the middleware of Express or Hono, which sees every request.
- **A route that declines.** `next()` rejects with `DECLINED` (an export), so that a transaction is rolled back. The request goes on to another route when the middleware has ended, whatever it returns or throws, and the middleware runs again for that route, as every hook of the chain does.
- **Wait for `next()`.** Return what it gave, or wait for it and return another response. A middleware that returns nothing is a type error; one that answers while what `next()` started is still running compiles, and leaves it running, since nothing can stop a function that runs. The hooks that were added before the middleware see what it answered and are done. The handler and the hooks after the middleware go on for a response that nobody is sent: an `afterSerialization` there that commits a transaction commits it. The cleanups of the run wait until that has ended, so that nothing is given back while it is in use, and for a handler that never ends they never run. Few things have a reason to do this. [A timeout](a-timeout.md) is one, and owes the handler a signal to stop by. [A cache](a-cache.md) is another: within `swr` it answers with what it kept, and keeps what the handler makes behind that.
