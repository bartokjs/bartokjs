# ETags

`etag()` adds an `ETag` to the responses of the routes after it. When a request already has the response that it asks for, `etag()` answers it with a 304, which has no body. `cache()` does this by itself for the responses that it caches, so `etag()` is for the routes that have no cache.

```ts
import { bartok, json } from "bartokjs";
import { etag } from "bartokjs/etag";

const app = bartok()
  .use(etag())
  .get("/books/{id}", (ctx) => json(db.book(ctx.params.id)));
```

- **A response with the status 200 to a `GET` or a `HEAD`** gets a tag that's computed from its body, unless it already has one. `etag()` then looks for the tag in the request's `If-None-Match`, as a weak tag or a strong one. If the request has no tag, it compares the response's `Last-Modified` with the request's `If-Modified-Since`. It doesn't touch any other response.
- **The 304** has the response's headers, including its tag, its `cache-control`, and its cookies. Only the headers that describe a body are left out: `content-type`, `content-length`, `content-encoding`, `content-language`, `content-range`, and `transfer-encoding`.
- **It saves bandwidth, not work.** By the time there's a tag to compare, the handler has run and the body exists. A handler that knows the version of its data before it creates the response can save the work too, by checking the request itself:

  ```ts
  app.get("/books/{id}", async (ctx) => {
    const tag = `"${await db.versionOf(ctx.params.id)}"`;
    if (ctx.request.headers.get("if-none-match") === tag) {
      return empty({ status: 304, headers: { etag: tag } });
    }

    return json(await db.book(ctx.params.id), { headers: { etag: tag } });
  });
  ```

  With `etag()` before it, the tag of such a route is left as it is. `etag()` still compares it for the requests that send the tag in another form: as a weak tag, or in a list of tags.

- **A tag costs a hash of the body, for every response**: about half a microsecond for 1 kB, and 3 µs for 10 kB. Together with the headers that the response then has, a route that returns 1 kB of text takes about 800 ns instead of 110, on Node.
- **`weakTag(body)`** computes the tag, from a string or from bytes. For `"hello"`, it's `W/"5-2b2444a0db91def7"`: the length of the body, and 64 bits of MurmurHash3. The tag is weak because a body can be sent in more than one encoding, compressed or not, and only a weak tag may stay the same for all of them. MurmurHash3 isn't a cryptographic hash, and it doesn't have to be: A tag distinguishes two versions of the response of one URL, and two versions get the same tag by chance once in 2^64 times. Someone who writes both versions can make them collide, and the gain is that a client keeps the older of the two. Where that matters, compute the tag from a hash that resists collisions, here and for `cache()`:

  ```ts
  import { createHash } from "node:crypto";

  etag({
    tag: (body) => `"${createHash("sha256").update(body).digest("base64url")}"`,
  });
  ```

- **`tag: false`** computes no tags. `etag()` then only compares the tags that the routes set.
- **A streamed body is left alone**, because all of it would have to be buffered before its first byte could be sent. `collect: 65536` buffers streams of up to that many bytes. A stream that turns out to be larger is sent on from the point that it reached, without a tag. Three kinds of bodies are never buffered: an event stream, a file (`file()` and `serveStatic()` handle the conditional requests for their own files), and an upgraded connection. A tag that a route set for a streamed body is compared anyway.
- **With a cache**, `etag()` belongs before the cache, for the routes whose responses the cache doesn't store. After the cache, `etag()` would turn a response into a 304 before the cache could store it, and a 304 is never cached.
