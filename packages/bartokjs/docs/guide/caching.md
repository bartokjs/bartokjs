# Caching

Express and Fastify don't come with a cache. Hono's `cache()` stores responses in the platform's Cache API, so it does nothing on Node, which has none. Many apps write their own, starting with a `Map`. A cache like that soon needs a time to live, a size limit, a store that several servers can share, and protection against a cache stampede, which is what happens when a popular entry expires and many requests recompute it at the same time. Bartok has a cache for responses and one for values, and both come with all four.

## Caching responses

`cache()` caches the responses of the routes after it, and responds from the cache:

```ts
import { bartok, empty, json } from "bartokjs";
import { cache, memoryCacheStore } from "bartokjs/cache";
import { countLinks } from "./links.ts";

const storage = memoryCacheStore();

const app = bartok()
  .use(cache({ storage, ttl: 60 }))
  .get("/stats", async () => json({ links: await countLinks() }))
  .post("/links", () => {
    storage.removeItem("/stats");
    return empty({ status: 201 });
  });
```

The first `GET /stats` runs the handler. For the next 60 seconds, the others get the same response without the handler running, with an `Age` header that says how old it is. `removeItem` removes a response before it expires, which the `POST` does here because the number has changed.

What's cached, and what isn't:

- **Only a `GET` with a 200** is cached, unless you say otherwise with `shouldCache`. Other methods pass through.
- **The key is the path and the query string.** `/stats` and `/stats?x=1` are two entries.
- **Some responses are never cached:** one that sets a cookie, one whose `Cache-Control` says `private` or `no-store`, a file, and a body that's larger than 1 MiB.
- **Requests that come at the same time for something that isn't cached yet** wait for the first one and share its response. The handler runs once.

## What comes before it and what comes after

A cache is a hook like the others, so its place in the chain matters, and it matters more than for most:

- **What's before the cache runs for every request.**
- **What's after it doesn't run when the response comes from the cache.**

So authentication goes before the cache. After it, the guard would be skipped for every response that was cached, and your private routes would be open for a minute at a time.

That's half of it. The other half is the key. Look at this:

```ts
import { bartok, json } from "bartokjs";
import { cache, memoryCacheStore } from "bartokjs/cache";
import { authenticated } from "./auth.ts";

const app = bartok()
  .use(authenticated)
  .use(cache({ storage: memoryCacheStore(), ttl: 60 }))
  // Everybody gets the links of whoever asked first
  .get("/links", (ctx) => json({ owner: ctx.user.name }));
```

Everyone is authenticated, and everyone gets the links of whoever asked first, because the key is `/links` for all of them. **What makes a response differ from one user to the next has to be in the key**:

```ts
import { bartok, json } from "bartokjs";
import { cache, memoryCacheStore } from "bartokjs/cache";
import { authenticated } from "./auth.ts";

const app = bartok()
  .use(authenticated)
  .use(
    cache({
      storage: memoryCacheStore(),
      ttl: 60,
      key: (ctx) => `${ctx.user.name}:${ctx.request.path}`,
    }),
  )
  .get("/links", (ctx) => json({ owner: ctx.user.name }));
```

A cache that's created inside the app's `use()` call gets the type of `ctx` from the app. A cache that's created anywhere else (in a variable, in a chain's `use()` call, or in a route's arguments) declares what the `key` function needs from the context in its type argument, like any [chain](splitting-up-your-app.md#hooks-to-share): `cache<BaseContext & { user: User }>({ … })`. For a header that changes the response, like `Accept-Language`, there's the `vary` option.

A cache for responses works best for what's the same for everybody. For the rest, caching the expensive value inside the handler is often simpler, and that's next.

## Caching a value

`computeCached` is the same cache for a value that a handler computes:

```ts
import { bartok, json } from "bartokjs";
import { computeCached, memoryCacheStore } from "bartokjs/cache";
import { countLinks } from "./links.ts";

const storage = memoryCacheStore();

const app = bartok().get("/stats", async (ctx) => {
  const links = await computeCached({
    ctx,
    storage,
    key: "link-count",
    ttl: 60,
    compute: () => countLinks(),
  });

  return json({ links });
});
```

The value has the type of what `compute` returns. `ctx` is the context of the request, or `null` when you call it outside of one.

A memory store returns the object that `compute` returned. A store in a database returns what JSON keeps of it, so a `Date` comes back as a string. The `serialization` option changes how the value is stored. See [Serializing a value](../reference/cache.md#serializing-a-value) for what you can pass to it.

## When everything expires at once

With a `ttl` alone, a response is there, and then it isn't. Everybody who comes in the moment after waits for a new one. Two options take the edge off that:

```ts
import { bartok, json } from "bartokjs";
import { cache, memoryCacheStore } from "bartokjs/cache";
import { countLinks } from "./links.ts";

const app = bartok()
  .use(cache({ storage: memoryCacheStore(), ttl: 60, swr: 600, xfetchBeta: 1 }))
  .get("/stats", async () => json({ links: await countLinks() }));
```

- **`swr`**, for "stale while revalidate", is how many more seconds an old response is still served. The first request that finds it stale has a new one made, and nobody waits for it, not even that request.
- **`xfetchBeta`** has a response made again a little before it goes stale, at random. The odds go up as the end gets closer, so a busy entry is renewed by one request while the others still get the old one. This is XFetch, the algorithm of the paper [Optimal Probabilistic Cache Stampede Prevention](https://www.vldb.org/pvldb/vol8/p886-vattani.pdf), and the option is its one parameter, β. `1` is the paper's default. A higher value renews entries earlier, and so does a response that took long to make, since the algorithm scales with that time. Wikipedia has [a shorter description](https://en.wikipedia.org/wiki/Cache_stampede#Probabilistic_early_expiration).

Both do their work behind a response that's already been sent, with [`waitUntil`](the-server.md#work-that-goes-on-after-the-response), so a server that's shutting down waits for it.

## Where it's kept

| Store                     | Where                          | Good to know                                   |
| ------------------------- | ------------------------------ | ---------------------------------------------- |
| `memoryCacheStore()`      | In the memory of the process   | Limited to 1,000 entries and 64 MiB by default |
| `redisCacheStore(client)` | In Redis or Valkey             | For more than one server                       |
| `kvCacheStore(namespace)` | In Cloudflare Workers KV       | Keeps nothing for less than a minute           |
| `webCacheStore()`         | In the platform's own `caches` | Cloudflare Workers, Netlify, Deno              |
| `diskCacheStore(options)` | In a directory on disk         | For large responses, like resized images       |

`diskCacheStore` comes from `bartokjs/disk-cache`, since it needs a file system, and the others from `bartokjs/cache`. It never removes anything by itself, so you call its `sweep()` on a timer. See [Caching on disk](../reference/cache.md#caching-on-disk) for how it stores a response and how to limit its size.

`redisCacheStore` and `kvCacheStore` store a response's body as bytes, at its own size. With a Redis client that can't read bytes, such as node-redis 4, `redisCacheStore` stores a binary body in Base64, which is a third larger. See [Bodies in Redis and in KV](../reference/cache.md#bodies-in-redis-and-in-kv) for the clients that can.

For anywhere else, [a store of your own](../extending/writing-a-store.md#a-cache-store) is three small functions.

A store that fails doesn't fail your request. If Redis is down, the handler runs as if nothing was cached, and the error is [reported](errors.md#reporting).

**Measure before you cache.** Reading from the cache isn't free, and reading from Redis is a round trip over the network. A handler that returns something it already has in memory gets slower with a cache in front of it.

## Not caching, but not sending either

A cache saves the work. Sometimes the work is cheap, and it's the sending that you'd like to skip. `etag()` gives each response a tag made from its body. A client that already has that body sends the tag with its request, and gets an empty 304:

```ts
import { bartok, json } from "bartokjs";
import { etag } from "bartokjs/etag";

const app = bartok()
  .use(etag())
  .get("/links", () => json([{ slug: "docs" }]));
```

The handler still runs every time. What's saved is the bytes on the wire, which is worth having on a slow connection. `cache()` does the same for what it caches, so you only need `etag()` for the routes that have no cache.

## Summary

1. `cache()` caches the 200 responses of `GET` routes for `ttl` seconds.
2. Authentication goes before the cache, and whatever makes a response different for each user goes in the key.
3. `computeCached()` caches a value inside a handler.
4. `swr` and `xfetchBeta` keep a popular entry from expiring for everybody at once.
5. `etag()` saves sending a body that the client already has.
