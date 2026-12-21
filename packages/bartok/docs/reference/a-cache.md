# A cache

`cache()` keeps the responses of the routes after it and answers with what it kept. `computeCached()` does the same for a value that a route works out.

```ts
import { bartok, empty, json } from "bartokjs";
import { cache, memoryCacheStore } from "bartokjs/cache";

const storage = memoryCacheStore();

const app = bartok()
  .use(authentication)
  .use(cache({ storage, ttl: 60, swr: 600 }))
  .get("/books/{id}", (ctx) => json(db.book(ctx.params.id)))
  .delete("/books/{id}", async (ctx) => {
    await db.remove(ctx.params.id);
    storage.removeItem(`/books/${ctx.params.id}`);
    return empty();
  });
```

- **What is before it in the chain runs for every request, and what is after it does not run for a request that is answered from the cache.** So a guard belongs before it, as `authentication` above, and so does `cors()`. What makes a response differ from one client to the next has to be in the key, or the response must not be kept at all.
- **What is kept** is the answer to a `GET` with the status 200. A `HEAD` is answered from what a `GET` left and leaves nothing itself; every other method goes through untouched. `shouldCache(response, ctx)` says which responses are kept in place of those with a 200.
- **What is never kept**, whatever `shouldCache` says: a response that sets a cookie; one whose `Cache-Control` says `no-store` or `private`; one whose `Vary` names a header that the cache was not told of; a part of something (206) and a 304; a file; a body that is larger than `maxSize` (1 MiB unless you say).
- **`ttl`** is for how many seconds a response is fresh. **`swr`** is for how many more seconds it is still given when it is no longer fresh: the first request that finds it so has a new one made, and nobody waits for that. **`xfetchBeta`** has a response made again a little before it stops being fresh, by a draw at each request whose odds rise as the end comes near and with the time that the response took to make; `1` is the usual setting. So a response that many ask for does not run out for all of them at once.
- **A response is made again behind an answer.** The request that has it made, by `swr` or by the lot of `xfetchBeta`, is answered with the response that is kept, as everybody else is, and the new one is made behind that answer: by the same request, with its context, as the handler would have made it anyway.
  - The hooks before the cache see the response that was given, so [a log](a-log.md) has that one and its time. The handler and the hooks after the cache run for a response that nobody is sent: its body is read to be kept, and `onResponse` does not see it.
  - What a hook before the cache gives back in a [cleanup](cleanup.md) is given back when the run behind the answer has ended.
  - The work is given to `request.waitUntil()`: a server that closes waits for it, and a worker goes on for it. Where `waitUntil()` holds a response back, as in a function of AWS Lambda that answers with a whole response, the client waits all the same.
  - A route that answers without waiting for anything has made the new response before the old one could be given: then the new one is the answer.
  - **On Deno the handler is told that its client left**, as after every response there: the signal of a request is aborted when a response has been sent, unless Deno runs with `--unstable-no-legacy-abort`. A handler that stops by `abortSignal` makes nothing behind an answer.
- **`background: false` has that one request wait** for the new response, and answers it with that; everybody who comes meanwhile gets the old one. Nothing runs behind an answer then.
- **The cache is a hook, or a [middleware](hooks.md#middleware) where it has to be.** Only a middleware can answer and let the rest run on, and it costs a request that goes through it some 25 to 50 ns more than a hook. So the cache is one only where a response can be made again behind an answer: with `swr` or `xfetchBeta`, and without `background: false`.
- **The key** is the path and the query string, or what `key(ctx)` returns. The path is as it came, so `/books/1` and `/books/1/` are kept apart. A query string is the client's to write: where it does not matter, leave it out of the key, so that a client cannot fill the store.
- **`vary`** names the headers of a request that a response depends on, such as `["accept-language"]`. Their values become part of the key, as they came, and a response whose `Vary` names one of them can be kept. `cors()` after the cache adds `Vary: Origin` to what the cache sees: put it before, or name `origin`.
- **A body that is a stream is kept while it is sent.** The client reads it, and what it reads is put aside, up to `maxSize`. Nothing is read for the sake of the cache, and nothing is kept when the client leaves before the end. The next answer has the body whole.
- **Requests at the same time for what is not kept** wait for the one that is making it and are answered with what it made, or make it themselves when that one had nothing to keep. This is within one process. `coalesce: false` turns it off.
- **A request that has what is kept already gets a 304**, which has no body. A response with the status 200 is kept with an `ETag` made of its body, unless its route set one, and a request that names the tag (`If-None-Match`) is answered with a 304 in the place of the response: with the headers that the response had, but for those that are about a body. Where a response has a `Last-Modified`, a request without a tag is asked by its `If-Modified-Since`.
  - The tag is made once, when the response is kept, and is on the response that is made as well: about 3 µs for a body of 10 kB. It is a weak one, of a hash that is no cryptographic one ([`weakTag()`](an-entity-tag.md)); `etag: (body) => …` makes it of another.
  - It is made of the body alone. So a response that is made again and comes out the same has the tag that it had, and a client that has it goes on getting a 304.
  - The first response of a body that is a stream has no tag: its headers have gone before its end is known. What is kept has one.
  - `onResponse` sees the 304.
  - It costs an answer from the cache one read of a header of the request, which is nothing to speak of on Node and on Deno. **On Bun the first read of any header of a request costs 0.7 to 1.9 µs**, the more the more headers there are, since Bun makes them then: under load a cached route answered 9% fewer requests where nothing else had read a header, and no fewer where something had (the cookie of a session, `cors()`, the cache's own `vary`).
  - **`etag: false`** turns all of it off: nothing has a tag made, and no request is asked what it has, also not for a tag that a route set.
- **An answer from the cache** has the headers that the response had, and an `Age` in seconds. `onResponse(response, { hit, stale }, ctx)` sees every response that went through the cache, for a header that says which it was, or a count; what it does to a response is for that request and is not kept.
- **`storage.removeItem(key)`** takes a response out before its time, as the route for `DELETE` does above.
- **Measure before you cache.** An answer from the store in memory costs about 350 ns on Node, and a route that returns a small JSON of what it has at hand about 110: a cache in front of that one makes it slower. A store that is somewhere else costs every request a trip there. A cache pays where making the response costs more than asking the store for it.
- **A store that fails does not fail a request.** One that cannot be read is taken to have nothing, a write that fails leaves the store without the response, and both are reported as unhandled errors.
- **`storage`** may be a function of the context that gives the store, for one that comes with the request, as a binding of a worker does. What the function needs of the context is said as the type parameter: `cache<BaseContext & { env: Env }>({ storage: (ctx) => kvCacheStore(ctx.env.CACHE), ttl: 60 })`, after `bindings<Env>()`.

The stores:

| Store                     | Where the responses are                                              |                                                                                                                                                                        |
| ------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `memoryCacheStore()`      | In the memory of the process.                                        | No more than `maxEntries` (1,000) and about `maxSize` bytes (64 MiB): what was asked for longest ago goes first. Each process has its own.                             |
| `redisCacheStore(client)` | In Redis or Valkey, as strings.                                      | The client of the session store: ioredis, iovalkey, or node-redis from version 4. Keys have `cache:` before them (`prefix`).                                           |
| `kvCacheStore(namespace)` | In Cloudflare Workers KV, or what has its `get`, `put` and `delete`. | Made for each request, of the binding. KV keeps nothing for less than a minute, and a change is seen everywhere only after a while. Keys have `cache:` before them.    |
| `webCacheStore()`         | In the cache of the platform (`caches`), as responses.               | Cloudflare Workers (`caches.default`, or one by `name`), the functions of Netlify, Deno. For `cache()` alone. A body is given on as a stream and not read into memory. |

- **The cache of a platform is that of one place.** On Cloudflare and on Netlify it is the cache of a data center or a region, and so is what `removeItem` takes away. On Netlify a deployment empties it. Deno outside Deno Deploy keeps it on a disk and drops nothing by itself: the store drops what is too old when it is asked for, and what nobody asks for again stays.
- **One client, several caches.** The prefix belongs to the store: two stores on one client with two prefixes are two caches. Give the responses and the values of `computeCached` different ones when they share a client, since a path can be a key of both.
- **A store of your own** is an object with `getItem(key)`, `setItem(key, value, ttl)` and, where it can, `removeItem(key)`, by the names of the Web Storage API and of [unstorage](https://unstorage.unjs.io). It is told for how many milliseconds to keep a value, and may forget it sooner or later: what is kept says itself until when it is good. One that keeps strings writes a value with `stringifyCached()` and reads it with `parseCached()`, which are JSON that keeps bytes, as the body of a response that was a stream is.

## A value

```ts
import { computeCached } from "bartokjs/cache";

app.get("/stats", async (ctx) => {
  const stats = await computeCached({
    ctx,
    storage,
    key: "stats",
    compute: () => db.computeStats(),
    ttl: 60,
    swr: 300,
  });

  return json(stats);
});
```

- **`ttl`, `swr` and `xfetchBeta`** are those of `cache()`, and nobody waits here either: a value that is no longer fresh, or that draws the lot, is given as it is, and the new one is made behind it (`request.waitUntil()`). There is no `background: false` for a value.
- **`ctx`** has to be said: the context of the request, or `null` outside one. With `null` the work behind a value is nobody's to wait for, and what goes wrong is printed.
- **`inflightMap`** is a `Map` that is kept between the calls, at the top of a module, by which calls for the same key at the same time share one `compute`.
- **The type** of the value is that of `compute`. It is a claim about what the store gives back, which is not checked.
- **A store in memory gives the value itself**, not a copy: who changes it changes what the next one gets.
