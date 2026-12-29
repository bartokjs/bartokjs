# Cache

`cache()` caches the responses of the routes after it, and serves them from the cache. `computeCached()` does the same for a value that a route computes.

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

- **The hooks before `cache()` in the chain run for every request. The hooks and the handler after it don't run for a request that's answered from the cache.** So an authentication check belongs before it, like `authentication` above, and so does `cors()`. If a response differs from one client to the next, the key has to include what it depends on, or the response must not be cached at all.
- **A response is cached** when it answers a `GET` and its status is 200. A `HEAD` request is answered from the entry that a `GET` stored, and stores nothing itself. Every other method passes through untouched. `shouldCache(response, ctx)` replaces the check of the status: It decides which responses are cached.
- **Some responses are never cached**, whatever `shouldCache` returns: a response that sets a cookie, a response whose `Cache-Control` has `no-store` or `private`, a response whose `Vary` names a header that isn't in the cache's `vary` option, a partial response (206), a 304, a file, and a response whose body is larger than `maxSize` (1 MiB by default).
- **`ttl`** is the number of seconds that a response is fresh. **`swr`** is the number of seconds after that during which the stale response is still served: The first request that finds it stale has a new one computed, and nobody waits for that. **`xfetchBeta`** has a response computed again shortly before it becomes stale. Each request draws at random, and the probability rises as the expiry comes near, and with the time that the response took to compute. `1` is the usual setting. This way, a response that many clients request doesn't expire for all of them at once.
- **A response is refreshed in the background.** The request that triggers the refresh, because of `swr` or of `xfetchBeta`'s draw, is answered with the cached response, like every other request. The new response is computed after that answer, by the same request and with its context, the way the handler would have run anyway.
  - The hooks before the cache see the response that was sent, so [a log](request-log.md) has that response and its duration. The handler and the hooks after the cache run for a response that isn't sent to anybody: Its body is read so that it can be cached, and `onResponse` doesn't see it.
  - The [cleanup](cleanup.md) of a hook before the cache runs when the background run has ended.
  - The work is passed to `request.waitUntil()`: A server that's shutting down waits for it, and a worker stays alive for it. Where `waitUntil()` delays the response, as in an AWS Lambda function that returns a complete response, the client waits anyway.
  - A route that responds without awaiting anything has computed the new response before the old one could be sent. In that case, the new response is sent.
  - **On Deno, the handler is told that its client disconnected**, as it is after every response there: A request's signal is aborted once a response has been sent, unless Deno runs with `--unstable-no-legacy-abort`. A handler that stops on `abortSignal` computes nothing in the background.
- **`background: false` makes that one request wait** for the new response, and answers it with the new response. Every request that arrives in the meantime gets the old one. Nothing runs in the background then.
- **The cache is a hook, or a [middleware](hooks.md#middleware) when it has to be.** Only a middleware can send a response and let the rest of the chain continue, and a request that passes through a middleware costs about 25 to 50 ns more than one that passes through a hook. So the cache is only a middleware when a response can be refreshed in the background: with `swr` or `xfetchBeta`, and without `background: false`.
- **The key** is the path and the query string, or the return value of `key(ctx)`. The path is used as it arrived, so `/books/1` and `/books/1/` are separate entries. The client controls the query string. Where the query string doesn't change the response, leave it out of the key, so that a client can't fill the store.
- **`vary`** names the request headers that a response depends on, such as `["accept-language"]`. Their values become part of the key, as they arrived, and a response whose `Vary` names one of them can be cached. A `cors()` after the cache adds `Vary: Origin` to the response that the cache sees: Put it before the cache, or add `origin` to `vary`.
- **`vary: ["accept-encoding"]` is for a [`compress()`](compress.md) that comes after the cache.** The cache then stores the compressed body, and a response from the cache isn't compressed again. For this header, the key doesn't have the value as it arrived. It has the codings that the value accepts among `zstd`, `br`, `gzip`, and `deflate`, so `gzip` and `gzip;q=0.5` share an entry, and a client can't fill the store with spellings of the header. A request gets what was stored for another request that accepts the same codings, even where it prefers another of them. A response with any other `Content-Encoding` isn't cached.
- **A streamed body is cached while it's sent.** The client reads the body, and the cache keeps a copy of the chunks that the client reads, up to `maxSize`. Nothing is read for the cache's sake, and nothing is cached when the client disconnects before the end. The next response from the cache has the complete body.
- **Concurrent requests for an entry that isn't cached** wait for the request that's computing it, and are answered with its response. If that response couldn't be cached, they compute it themselves. This works within one process. `coalesce: false` turns it off.
- **A request that already has the cached response gets a 304**, which has no body. A response with the status 200 is cached with an `ETag` that's computed from its body, unless its route set one. A request that sends the tag in `If-None-Match` is answered with a 304 instead of the response. The 304 has the response's headers, except for the headers that describe a body. If a response has a `Last-Modified` header, a request without a tag is checked by its `If-Modified-Since`.
  - The tag is computed once, when the response is cached, and the response that was just computed has it too. Computing it takes about 3 µs for a body of 10 kB. It's a weak tag, from a hash that isn't cryptographic ([`weakTag()`](etag.md)). `etag: (body) => …` computes it another way.
  - The tag is computed from the body alone. So a response that's computed again and turns out the same keeps its tag, and a client that has it keeps getting a 304.
  - The first response with a streamed body has no tag, because its headers are sent before its end is known. The cached entry has one.
  - `onResponse` sees the 304.
  - For a response from the cache, this costs one read of a request header, which is negligible on Node and on Deno. **On Bun, the first read of any request header costs 0.7 to 1.9 µs**, and more when there are more headers, because Bun creates the headers at that point. Under load, a cached route answered 9% fewer requests when nothing else had read a header, and no fewer when something else had (a session's cookie, `cors()`, the cache's own `vary`).
  - **`etag: false`** turns all of this off: No tag is computed, and no request is checked by its `If-None-Match` or `If-Modified-Since`, not even against a tag that a route set.
- **A response from the cache** has the headers of the cached response, and an `Age` header in seconds. `onResponse(response, { hit, stale }, ctx)` sees every response that passed through the cache. Use it to add a header that says where the response came from, or to count. Its changes to a response apply to that request only, and aren't cached.
- **`storage.removeItem(key)`** removes a response before it expires, as the `DELETE` route above does.
- **Measure before you cache.** A response from the memory store costs about 350 ns on Node, and a route that returns a small JSON object from data that it already has costs about 110. A cache in front of that route makes it slower. A remote store costs every request a round trip. A cache pays off when computing the response costs more than reading it from the store.
- **A store that fails doesn't fail a request.** If a read fails, the cache treats the entry as missing. If a write fails, the store is left without the response. Both are reported as unhandled errors.
- **`storage`** can be a function that returns the store for a context. That's for a store that comes with the request, like a worker's binding. The type parameter says what the function needs from the context: `cache<BaseContext & { env: Env }>({ storage: (ctx) => kvCacheStore(ctx.env.CACHE), ttl: 60 })`, after `bindings<Env>()`. A cache that's created inside an app's `use()` call doesn't need the type parameter: see [Chains, plugins, and apps](chains-plugins-and-apps.md).

The stores:

| Store                           | Where the responses are stored                    |                                                                                                                                                                                                              |
| ------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `memoryCacheStore()`            | In the process's memory.                          | At most `maxEntries` entries (1,000) and about `maxSize` bytes (64 MiB). The least recently used entry is evicted first. Each process has its own store.                                                     |
| `redisCacheStore(client)`       | In Redis or Valkey, as bytes.                     | It takes the clients that the session store takes: ioredis, iovalkey, or node-redis from version 4. Keys are prefixed with `cache:` (`prefix`). See [Bodies in Redis and in KV](#bodies-in-redis-and-in-kv). |
| `kvCacheStore(namespace)`       | In Cloudflare Workers KV, as bytes.               | It's created for each request, from the binding. KV keeps a key for at least a minute, and a change takes a while to reach every location. Keys are prefixed with `cache:`.                                  |
| `webCacheStore()`               | In the platform's cache (`caches`), as responses. | Cloudflare Workers (`caches.default`, or a named cache with `name`), Netlify's functions, and Deno. It only works with `cache()`. A body is passed on as a stream, and isn't read into memory.               |
| `diskCacheStore({ directory })` | In a directory on disk, as files.                 | From `bartokjs/disk-cache`, on Node, Bun, and Deno. It only works with `cache()`. A body is sent as a file, and isn't read into memory. See [Caching on disk](#caching-on-disk).                             |

- **A platform's cache is local to one location.** On Cloudflare and on Netlify, it's the cache of a data center or a region, and `removeItem` only removes an entry from that one. On Netlify, a deployment empties the cache. Deno keeps the cache on a disk and never evicts an entry by itself: The store deletes an expired entry when it's requested, and an entry that nobody requests again stays.
- **One client, several caches.** The prefix belongs to the store, so two stores on one client with two prefixes are two caches. Give the responses and the values of `computeCached` different prefixes when they share a client, because a path can be a key in both.
- **A custom store** is an object with `getItem(key)`, `setItem(key, value, ttl)`, and `removeItem(key)` if the store can remove. The names are those of the Web Storage API and of [unstorage](https://unstorage.unjs.io). The store is told how many milliseconds to keep a value, and it may drop the value sooner or later than that, because every cached entry records its own expiry time. A store that can't keep an object writes an entry with `encodeCached()` and reads it with `decodeCached()` if it keeps bytes, or with `stringifyCached()` and `parseCached()` if it only keeps strings. All four are JSON functions that preserve the body of a cached response, which is a `Uint8Array` when the response was streamed. See [Writing a store](../extending/writing-a-store.md) for an example.

### Bodies in Redis and in KV

`redisCacheStore()` and `kvCacheStore()` write an entry as bytes: its JSON, followed by the body of the response as it is. A cached image takes as much space in the database as the image has bytes. A response without a body is plain JSON, and so is a value of `computeCached()` that isn't a string or a `Uint8Array`.

- **`redisCacheStore()` requires a client that can read bytes**: ioredis, iovalkey, or node-redis from version 5. With any other client, it writes every entry as a string, and a body that isn't valid UTF-8 text is written in Base64, which takes a third more space and has to be decoded on every read. Nothing warns you about it. The clients that get strings are node-redis 4, a client that reaches the database over HTTP, and an object of your own that only has `get`, `setex`, and `del`.
- **Use one client library for the stores that share a prefix.** A store whose client reads bytes also reads the entries that a store with a strings-only client wrote. A store whose client reads strings can't read an entry that the other kind of store wrote with a body. It throws, so the cache reports the error and treats the entry as missing.
- **`kvCacheStore()` requires a namespace that takes and returns bytes**, as a Workers KV namespace does: `put(key, bytes, options)` and `get(key, "arrayBuffer")`. Its type, `KvCacheNamespace`, says so, and a namespace that only keeps strings is a type error. That's a difference from `KvSessionStore`, which keeps strings.
- **Neither store has an option for the format.** A store can't tell a response from a value, so an option there would also change how a response is written. See [Serializing a value](#serializing-a-value) for how to choose the format of a value.

### Caching on disk

`diskCacheStore()` is for responses that are costly to compute and too large or too many to keep in memory, such as resized images. It's in an entry of its own, `bartokjs/disk-cache`, because it needs a file system. The responses survive a restart, and several processes can share the directory.

```ts
import { bartok } from "bartokjs";
import { cache } from "bartokjs/cache";
import { diskCacheStore } from "bartokjs/disk-cache";

const images = diskCacheStore({
  directory: "./.cache/images",
  maxSize: 1024 * 1024 * 1024,
});

void images.sweep();
setInterval(() => void images.sweep(), 60 * 60 * 1000).unref();

const app = bartok()
  .use(
    cache({
      storage: images,
      ttl: 30 * 24 * 60 * 60,
      maxSize: 10 * 1024 * 1024,
    }),
  )
  .get("/images/{name}", (ctx) => resized(ctx.params.name));
```

- **A response is stored as two files.** A JSON file has its status, its headers, and its expiry time. The other file is the body and nothing else. A response from the cache has a body that's marked as that file, as the body of [`file()`](files.md) is, so an adapter sends it in the most efficient way that its runtime has.
- **The store doesn't remove anything by itself.** A response whose time is up isn't returned, and its files stay in the directory. `sweep()` removes them, along with the files that a crashed program left behind, and returns the number of responses that it removed. Bartok never calls `sweep()` for you. Call it when the program starts, and periodically after that.
- **`maxSize` limits the total size of the stored bodies**, in bytes. `sweep()` enforces it: After it has removed the expired responses, it removes the responses that were stored longest ago until the rest fits. That's the oldest response, and not the least recently used one. Between two sweeps, the directory can grow beyond the limit. Without `maxSize`, `sweep()` only removes expired responses.
- **A response that's replaced gets a new file for its body.** The old file is removed a minute later. A request that was already given the old response is still sent its complete body.
- **`cache()` has a `maxSize` of its own** for the body of a single response, which is 1 MiB by default. Raise it for larger responses, as the example does.
- **It doesn't work with `computeCached()`**, because it only stores responses.

## Caching a value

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

- **`ttl`, `swr`, and `xfetchBeta`** work as they do in `cache()`, and nobody waits here either: A value that's stale, or that the draw picks, is returned as it is, and the new value is computed in the background (`request.waitUntil()`). A value has no `background: false`.
- **`ctx`** is required: the request's context, or `null` outside of a request. With `null`, nothing waits for the background work, and its errors are printed.
- **`inflightMap`** is a `Map` that you keep between the calls, at the top level of a module. With it, concurrent calls for the same key share one `compute`.
- **The type** of the value is the return type of `compute`. It's a claim about what the store returns, and it isn't checked.
- **A memory store returns the value itself**, not a copy: If one caller changes it, the next caller gets the changed value. `serialization` can copy it.

### Serializing a value

By default, `computeCached()` gives the value to the store as it is. The memory store keeps the object itself. The Redis and KV stores write it as JSON: A `Date` comes back as a string, a `Map` or a `Set` as an empty object, and a `Uint8Array` inside the value as a plain object. So the call that computed a value returns it with its `Date`, and every call after it returns a string in its place. A value that is itself a string or a `Uint8Array` is stored as it is.

`serialization` is a pair of functions. `serialize(value)` runs before the store is given the value, and `deserialize(stored)` runs on what the store returned:

```ts
import * as v8 from "node:v8";
import { computeCached } from "bartokjs/cache";

app.get("/stats", async (ctx) => {
  const stats = await computeCached({
    ctx,
    storage,
    key: "stats",
    compute: () => db.computeStats(),
    ttl: 60,
    serialization: v8,
  });

  return json({ since: stats.since.getTime(), visits: stats.visits });
});
```

- **`node:v8`** has both functions by those names, so the module itself is the option. It keeps what `structuredClone()` keeps: a `Date`, a `Map`, a `Set`, a `BigInt`, `undefined`, and typed arrays. It's available on Node, Bun, and Deno, and not on Cloudflare Workers or Fastly Compute. For a value that JSON keeps whole, the default is faster: On Node, `node:v8` takes about two and a half times as long to write a thousand small objects, and one and a half times as long to read them.
- **Bun writes a different format than Node and Deno.** A value that one of them wrote can't be read by the other, so don't share a database between a server on Bun and a server on Node or Deno with this option.
- **`{ serialize: structuredClone, deserialize: structuredClone }`** copies a value on its way into the memory store and out of it. A caller that changes its value doesn't change anyone else's. A copy costs about a millisecond for a thousand small objects on Node.
- **Any pair of functions works**, such as those of [devalue](https://github.com/sveltejs/devalue). The Redis and KV stores keep the string or the `Uint8Array` that `serialize` returns as it is, and bytes come back as a `Uint8Array`. Either function can return a promise.
- **If `deserialize` throws, the value is treated as missing** and computed again, and the error is reported. That's what happens to a value in a format that a newer version of your program no longer reads. If `serialize` throws, the caller still gets the value, the store is left without it, and the error is reported.
- **The call that computed a value returns that value**, and not a copy of it.
- **`cache()` has no such option.** A response is always stored with its body's bytes.
