# A rate limit

`rateLimit()` lets a client ask the routes after it only so often, and answers what is over with a 429. `rateLimiter()` is the same count for what is not one request, to ask in a handler.

```ts
import { bartok } from "bartokjs";
import {
  memoryRateLimitStore,
  rateLimit,
  rateLimitOptions,
} from "bartokjs/rate-limit";

const storage = memoryRateLimitStore();

const app = bartok()
  .use(rateLimit({ storage, limit: 100, window: 60 }))
  .get("/articles", listArticles)
  .get("/health", rateLimitOptions(false), health)
  .post("/export", rateLimitOptions({ cost: 10 }), exportAll)
  .post(
    "/login",
    rateLimitOptions({ name: "login", limit: 5, window: 900 }),
    login,
  );
```

- **`limit` requests in `window` seconds**, in a window that slides: what a window counted is forgotten evenly in the course of the next. So no more than the limit ever passes at once, where a count that starts again every minute lets twice the limit through around the full minute.
- **Who is counted** is the address of the client, `request.remoteAddress`. An IPv6 address is counted with its network, the first 64 bits, since a subscriber has at least that many addresses to come from. A request without an address is not counted. Behind a proxy the address is the proxy's, and everybody is one client, until the server is told that it stands [behind a proxy](a-server.md#behind-a-proxy).
- **`key`** says who is asking in place of the address, for a limiter after what knows the user. `null` is not counted. `byAddress` is the key that is used without one, to fall back on, and `limit` may be a function of the context as well:

  ```ts
  rateLimit<BaseContext & { user: User | null }>({
    storage,
    limit: (ctx) => (ctx.user?.plan === "paid" ? 1000 : 100),
    window: 60,
    key: (ctx) => ctx.user?.id ?? byAddress(ctx),
  });
  ```

- **What is over** is answered with the failure `tooManyRequests`: an empty 429 with `Retry-After`, the seconds after which a request would pass. An entry of that name in the [error map](errors.md) gives it a body, is given `{ name, limit, retryAfter }`, and its answer has the `Retry-After` too unless it says its own. The 429 is among the responses of the routes in the types. What is refused is not counted, so a client that goes on asking is let in again when one that waited would be.
- **`ctx.rateLimit`** tells the handlers what the limiter knows: `limit`, `remaining`, `reset` (in how many seconds nothing is counted any more) and the `name` of the limit. It is `undefined` for a request that was not counted.
- **The only header is `Retry-After`.** The `RateLimit` headers are a draft whose form has changed from version to version, and the `X-RateLimit-*` ones are nobody's standard. `onResponse(response, state, ctx)` sees every response of a request that was counted or refused, for the headers that your clients read:

  ```ts
  rateLimit({
    storage,
    limit: 100,
    window: 60,
    onResponse(response, state) {
      response.headers.set("x-ratelimit-limit", String(state.limit));
      response.headers.set("x-ratelimit-remaining", String(state.remaining));
    },
  });
  ```

- **A route says otherwise** in its [meta](meta.md), with `rateLimitOptions()`: `false` for no limit; `{ cost }` for a request that counts as more than one; or a limit of its own, `{ name, limit, window }`, which is counted apart under its name, and together with the other routes that say the same name.
- **Two limits at once**, as ten in a second and a hundred in a minute, are two limiters, each with a `name` when they share a store. A request that the second refuses was counted by the first.
- **A store that fails does not fail a request**: the request passes, and the error is reported as an unhandled error.
- **What no route takes is not counted**, as with every hook, unless [`onNoRoute`](hooks.md#a-request-that-no-route-takes) comes after the limiter. Much of what a scanner sends is of that kind.
- **Where to put it**: after `cors()` and [the log](a-log.md), so that a 429 has their headers and its line. Before authentication when it counts by address, so that guessing passwords is counted; after it when the key is the user. Before [a cache](a-cache.md) it counts every request, and after it only those that the cache did not answer.
- **`storage`** may be a function of the context that gives the store, for one that comes with the request.

The stores:

| Store                         | Where it counts               |                                                                                                                                                                                                                                                                        |
| ----------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `memoryRateLimitStore()`      | In the memory of the process. | No more than `maxKeys` clients (100,000): beyond that the oldest are forgotten, and can start again. It answers without a promise, so a request that does not wait stays so.                                                                                           |
| `redisRateLimitStore(client)` | In Redis or Valkey.           | Every server that asks the same database counts together. The client is ioredis, iovalkey, or node-redis from version 4. It is asked once for each request, with a script, and the windows are by the clock of the database. Keys have `rate:` before them (`prefix`). |

- **A store in memory is the limit of one process.** Behind a balancer every server lets the whole limit through, and so does every isolate of a worker. A limit that is to hold for all of them needs a store that they share.
- **The store in Redis was run against Redis 7.4** by its tests, with a client of their own. The libraries were not there: how each of them is asked to run a script is by their documentation.
- **A store of your own** is an object with `hit(key, { limit, window, cost })`, which counts and answers in one step: `{ allowed, remaining, retryAfter, reset }`, the last two in seconds. It may have `reset(key)`. A cost of `0` counts nothing and says whether one more would pass. How it counts is its own business; `slidingWindow()` is the arithmetic of the store in memory, for one that keeps the counts of two windows somewhere else. What it has to be able to do is to add to a count in one step for everybody who asks: a store that is the same everywhere only after a while lets more through than the limit, without a word. The checks that the package tests its own stores with are an entry of it, for a store that counts with `slidingWindow()`: `rateLimitStoreChecks({ make })` of `bartokjs/store-checks` gives them by name, each a function that rejects with an error of `node:assert`, and they wait on the clock unless they are given one that a test moves (`goTo`, `forward`). See [Writing a store](../extending/writing-a-store.md#running-bartoks-checks-on-your-store).

## By hand

```ts
import { rateLimiter } from "bartokjs/rate-limit";

const failedLogins = rateLimiter({
  storage,
  limit: 5,
  window: 900,
  name: "failed-login",
});

app.post("/login", parseJson(Login), async (ctx) => {
  const { email, password } = ctx.body;

  const state = await failedLogins.check(email);
  if (!state.allowed) return fail(ctx, "tooManyAttempts", 429);

  const user = await logIn(email, password);
  if (!user) {
    await failedLogins.hit(email);
    return fail(ctx, "wrongPassword", 401);
  }

  await failedLogins.reset(email);
  // …
});
```

- **`hit(key, cost?)`** counts, 1 unless said, and says whether there was room. **`check(key)`** counts nothing and says whether one more would pass. **`reset(key)`** forgets what was counted, where the store can.
- **The key is anything**: an account, an address to send mail to, a user whose requests cost what they turn out to cost. The `name` is before every key in the store.
- **What the store throws is thrown**: here the handler decides what a store that fails means.
