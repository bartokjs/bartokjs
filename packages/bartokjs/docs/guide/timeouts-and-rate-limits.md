# Timeouts and rate limits

Both of these are usually added after the first incident. One slow query holds every connection until the server stops answering, or somebody's script requests the same page a thousand times a second, and `express-rate-limit` goes in the same afternoon. They're in this chapter together because they're the same kind of thing: a limit that protects everybody else from one request, or one client, that takes too much.

## Timeouts

`timeout(ms)` answers a request that takes too long. When the time is up, the client gets a 503:

```ts
import { bartok, json, meta } from "bartokjs";
import { timeLimit, timeout } from "bartokjs/timeout";
import { slowReport } from "./links.ts";

const app = bartok()
  .use(timeout(5_000))
  .get("/report", async (ctx) =>
    json(await slowReport({ signal: ctx.timeout.signal })),
  )
  .get("/export", meta(timeLimit, 60_000), async (ctx) =>
    json(await slowReport({ signal: ctx.timeout.signal })),
  );
```

Every route after it has 5 seconds. A route that needs longer sets its own limit with `meta(timeLimit, ms)`, and `Infinity` means no limit.

There's one thing about timeouts that surprises people, in every framework: **Nothing can stop a handler that's running.** JavaScript has no way to interrupt a function from the outside. When the time is up, the client is answered, and the handler goes on with a response that nobody will see, holding the same database connection it held before.

That's what `ctx.timeout.signal` is for. It's an `AbortSignal` that's aborted when the time is up. Give it to whatever your handler waits for, like a `fetch` or a query, and that work stops too. Without it, a timeout only improves what the client sees, and the server is as busy as before. The work that was stopped throws a `TimeoutError`, which is [reported](errors.md#reporting) like anything else that nobody handled, so your error log doubles as a list of the routes that are too slow.

More things to know:

- **What's timed is the handler and the hooks after the timeout**, until there's a response. A body that's streamed afterwards isn't timed, so server-sent events and downloads aren't cut off.
- **Put it after what every response needs**, like CORS and the log, so the 503 gets its headers and its line. Put it before everything that can be slow.
- **A client that disconnects doesn't abort `ctx.timeout.signal`.** `ctx.request.abortSignal` is the signal for that. See [Errors](errors.md#when-the-client-disconnects) for what happens to such a request.
- **The 503 goes by the name `timeout`** in your [error map](errors.md#errors-by-name), if you'd like it to have a body. It's also in the types of the routes, so the typed client knows that it can happen.

## Rate limits

`rateLimit()` limits how often a client can send requests, and answers the rest with a 429:

```ts
import { bartok, text } from "bartokjs";
import {
  memoryRateLimitStore,
  rateLimit,
  rateLimitOptions,
} from "bartokjs/rate-limit";

const storage = memoryRateLimitStore();

const app = bartok()
  .use(rateLimit({ storage, limit: 100, window: 60 }))
  .get("/links", () => text("All your links"))
  .get("/health", rateLimitOptions(false), () => text("OK"))
  .post("/export", rateLimitOptions({ cost: 10 }), () => text("Exported"))
  .post(
    "/login",
    rateLimitOptions({ name: "login", limit: 5, window: 900 }),
    () => text("Welcome"),
  );
```

That's 100 requests a minute for each client. The window slides, so there's no moment when the count starts over and twice the limit gets through. A 429 has a `Retry-After` header that says how many seconds to wait.

A route can change the rule for itself with `rateLimitOptions`:

- **`false`** takes it out. The health check shouldn't count.
- **`{ cost: 10 }`** makes a request count as ten, for something expensive.
- **`{ name, limit, window }`** gives it a limit of its own, counted separately. Five tries in fifteen minutes is plenty for a login.

### Who's being counted

By default, a client is an address: `ctx.request.remoteAddress`. That has a consequence that you'll want to know before you deploy. **Behind a proxy, every request comes from the proxy's address**, so all your users are one client, and the hundredth request of the minute locks everybody out. Tell `serve()` about the proxy, and the address is the real one. [Security](security.md#behind-a-proxy) shows how.

When you know who the user is, count by user. `key` says who the client is, and the limiter has to come after whatever finds that out:

```ts
import { bartok, text } from "bartokjs";
import {
  byAddress,
  memoryRateLimitStore,
  rateLimit,
} from "bartokjs/rate-limit";
import { findUser } from "./users.ts";

const app = bartok()
  .derive("user", (ctx) => findUser(ctx.request))
  .use(
    rateLimit({
      storage: memoryRateLimitStore(),
      limit: (ctx) => (ctx.user?.role === "admin" ? 1000 : 100),
      window: 60,
      key: (ctx) => ctx.user?.name ?? byAddress(ctx),
    }),
  )
  .get("/links", () => text("All your links"));
```

`byAddress` is the default key, to fall back on for someone who isn't signed in. `limit` can be a function too, for users who get more.

A limiter that's created inside the app's `use()` call gets the type of `ctx` from the app. A limiter that's created anywhere else (in a variable, in a chain's `use()` call, or in a route's arguments) declares what it reads from the context in its type argument, like any [chain](splitting-up-your-app.md#hooks-to-share): `rateLimit<BaseContext & { user: User | null }>({ … })`.

Which one comes first, the limiter or the authentication, depends on what you count by. A limiter that counts by address goes before authentication, so that guessing passwords is counted. One that counts by user has to go after it.

### More than one server

`memoryRateLimitStore()` counts in the memory of one process. With two servers behind a load balancer, each one lets the whole limit through, and on a platform that starts an instance per request, there's hardly a limit at all. For those, `redisRateLimitStore(client)` counts in Redis or Valkey, where all your servers see the same numbers.

A database that you already have can do the same, with [a store of your own](../extending/writing-a-store.md#a-rate-limit-store).

If the store fails, requests pass. A rate limiter that takes your site down when Redis has a bad moment would be worse than none.

### Things that aren't a request

Sometimes what you want to limit isn't requests. It's failed logins for an account, or emails to an address. `rateLimiter` is the same counter without the hook, for you to call in a handler:

```ts
import { bartok, empty, parseJson } from "bartokjs";
import { memoryRateLimitStore, rateLimiter } from "bartokjs/rate-limit";
import { z } from "zod";
import { checkPassword } from "./users.ts";

const failedLogins = rateLimiter({
  storage: memoryRateLimitStore(),
  name: "failed-login",
  limit: 5,
  window: 900,
});

const Login = z.object({ name: z.string(), password: z.string() });

const app = bartok().post("/login", parseJson(Login), async (ctx) => {
  const { name, password } = ctx.body;

  const state = await failedLogins.check(name);
  if (!state.allowed) return empty({ status: 429 });

  const user = await checkPassword(name, password);
  if (!user) {
    await failedLogins.hit(name);
    return empty({ status: 401 });
  }

  await failedLogins.reset(name);
  return empty();
});
```

`check` looks without counting, `hit` counts, and `reset` clears the count. Here the count is by account and not by address, so an attacker who comes from a thousand addresses still gets five tries.

## Summary

1. `timeout(ms)` answers with a 503 when a request takes too long. The handler isn't stopped unless you pass `ctx.timeout.signal` on.
2. `rateLimit()` answers with a 429 when a client sends too many requests. `rateLimitOptions` changes the rule for a route.
3. Clients are counted by address, which is the proxy's address until `serve()` knows about the proxy.
4. More than one server needs a shared store, like Redis.
5. `rateLimiter()` counts things that aren't requests.
