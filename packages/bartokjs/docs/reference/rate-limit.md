# Rate limit

`rateLimit()` limits how often a client can send requests to the routes after it, and answers a request over the limit with a 429. `rateLimiter()` is the same counter for things that aren't a single request, and you call it in a handler.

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

- **`limit` requests in `window` seconds**, with a sliding window: The count of one window fades out evenly in the course of the next window. So the limiter never lets more than the limit through at once. A counter that starts again every minute lets twice the limit through around the full minute.
- **The limiter counts by the client's address**, `request.remoteAddress`. An IPv6 address is counted by its network, the first 64 bits, because a subscriber has at least that many addresses to send requests from. A request without an address isn't counted. Behind a proxy, the address is the proxy's, and all clients count as one, until the server is configured for being [behind a proxy](serve.md#behind-a-proxy).
- **`key`** replaces the address as the identity of the client, for a limiter that comes after the hook that knows the user. A request whose key is `null` isn't counted. `byAddress` is the default key, which you can fall back on. `limit` can be a function of the context as well:

  ```ts
  rateLimit<BaseContext & { user: User | null }>({
    storage,
    limit: (ctx) => (ctx.user?.plan === "paid" ? 1000 : 100),
    window: 60,
    key: (ctx) => ctx.user?.id ?? byAddress(ctx),
  });
  ```

  The type argument says what the two functions read from the context. A limiter that's created inside an app's `use()` call doesn't need it: see [Chains, plugins, and apps](chains-plugins-and-apps.md).

- **A request over the limit** is answered with the failure `tooManyRequests`: an empty 429 with `Retry-After`, which is the number of seconds after which a request would pass. An entry with that name in the [error map](errors.md) gives the 429 a body. The entry is given `{ name, limit, retryAfter }`, and its response gets the `Retry-After` too, unless it sets its own. The 429 is one of the routes' responses in the types. A refused request isn't counted, so a client that keeps sending requests is let in again at the same time as a client that waited.
- **`ctx.rateLimit`** gives the handlers the limiter's state: `limit`, `remaining`, `reset` (the number of seconds until the count is back at zero), and the `name` of the limit. It's `undefined` for a request that wasn't counted.
- **The only header is `Retry-After`.** The `RateLimit` headers are a draft whose format has changed from version to version, and the `X-RateLimit-*` headers aren't a standard at all. `onResponse(response, state, ctx)` sees every response to a request that was counted or refused. Use it to add the headers that your clients read:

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

- **A route overrides the limiter's options** in its [meta](meta.md), with `rateLimitOptions()`. `false` means no limit. `{ cost }` makes a request count as more than one. `{ name, limit, window }` is a limit of the route's own, which is counted separately under its name, together with the other routes that use the same name.
- **Two limits at once**, like ten requests in a second and a hundred in a minute, are two limiters. Each one needs a `name` when they share a store. A request that the second limiter refuses was already counted by the first.
- **A store that fails doesn't fail a request.** The request passes, and the error is reported as an unhandled error.
- **A request that no route matches isn't counted**, as with every hook, unless [`onNoRoute`](hooks.md#requests-that-no-route-matches) comes after the limiter. Much of the traffic from scanners is of that kind.
- **Where to put it**: after `cors()` and [the log](request-log.md), so that a 429 has the CORS headers and a log line. Put it before authentication when it counts by address, so that attempts to guess a password are counted. Put it after authentication when the key is the user. Before [a cache](cache.md), the limiter counts every request, and after the cache, it only counts the requests that the cache didn't answer.
- **`storage`** can be a function that returns the store for a context, for a store that comes with the request.

The stores:

| Store                         | Where it counts          |                                                                                                                                                                                                                                                                                             |
| ----------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `memoryRateLimitStore()`      | In the process's memory. | At most `maxKeys` clients (100,000). Beyond that, the oldest clients are dropped, and their counts start again. It returns its results synchronously, so a request that doesn't await anything stays synchronous.                                                                           |
| `redisRateLimitStore(client)` | In Redis or Valkey.      | All the servers that use the same database count together. The client is ioredis, iovalkey, or node-redis from version 4. The store makes one call to the database for each request, with a script, and the windows follow the database's clock. Keys are prefixed with `rate:` (`prefix`). |

- **A memory store limits one process.** Behind a load balancer, every server lets the whole limit through, and so does every isolate of a worker. A limit that applies to all of them needs a store that they share.
- **A custom store** is an object with `hit(key, { limit, window, cost })`, which counts and answers in one step. It returns `{ allowed, remaining, retryAfter, reset }`, the last two in seconds. It can also have `reset(key)`. A cost of `0` counts nothing, and tells whether one more request would pass. The store decides how it counts. `slidingWindow()` is the arithmetic of the memory store, for a store that keeps the counts of two windows somewhere else. The store has to increment a count atomically for all of its clients: An eventually consistent store lets more requests through than the limit, without any error. The checks that Bartok runs on its own stores are exported from `bartokjs/store-checks`, for a store that counts with `slidingWindow()`. `rateLimitStoreChecks({ make })` returns them by name, and each check is a function that rejects with a `node:assert` error. The checks wait for real time to pass, unless you give them a clock that the test moves (`goTo`, `forward`). See [Writing a store](../extending/writing-a-store.md#running-bartoks-checks-on-your-store).

## Limiting inside a handler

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
  if (!state.allowed) {
    return json({ error: "too_many_attempts" }, { status: 429 });
  }

  const user = await logIn(email, password);
  if (!user) {
    await failedLogins.hit(email);
    return json({ error: "wrong_password" }, { status: 401 });
  }

  await failedLogins.reset(email);
  // …
});
```

- **`hit(key, cost?)`** counts, 1 by default, and tells whether there was room. **`check(key)`** counts nothing, and tells whether one more would pass. **`reset(key)`** clears the count, if the store can.
- **The key can be anything**: an account, an email address that mail is sent to, or a user whose requests cost whatever they turn out to cost. The store prefixes every key with the `name`.
- **An error that the store throws is thrown to the caller.** Here, the handler decides what a failing store means.
