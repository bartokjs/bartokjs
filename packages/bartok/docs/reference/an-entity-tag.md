# An entity tag

`etag()` gives the responses of the routes after it an `ETag`, and answers a request that has what it asks for already with a 304, which has no body. `cache()` does this by itself for what it keeps: this is for the routes that have no cache.

```ts
import { bartok, json } from "bartokjs";
import { etag } from "bartokjs/etag";

const app = bartok()
  .use(etag())
  .get("/books/{id}", (ctx) => json(db.book(ctx.params.id)));
```

- **A response with the status 200 to a `GET` or a `HEAD`** is given a tag made of its body, unless it has one. Then the tag is looked for in the `If-None-Match` of the request, weak or not, and where the request has no tag, the `Last-Modified` of the response is held against its `If-Modified-Since`. Nothing else is touched.
- **The 304** has the headers of the response but for those that are about a body (`content-type`, `content-length`, `content-encoding`, `content-language`, `content-range`, `transfer-encoding`): its tag, its `cache-control`, its cookies.
- **It saves what is sent, not what is done.** The handler has run and the body is made by the time there is something to compare. A handler that knows a version of what it gives before it makes it saves the work too, by asking itself:

  ```ts
  app.get("/books/{id}", async (ctx) => {
    const tag = `"${await db.versionOf(ctx.params.id)}"`;
    if (ctx.request.headers.get("if-none-match") === tag) {
      return empty({ status: 304, headers: { etag: tag } });
    }

    return json(await db.book(ctx.params.id), { headers: { etag: tag } });
  });
  ```

  With `etag()` before it, the tag of such a route is left as it is and compared for the requests that name it in another way: as a weak one, or among others.

- **A tag costs a hash of the body, for every response**: about half a microsecond for 1 kB and 3 µs for 10 kB. With the headers that the response then has, a route that returns 1 kB of text takes about 800 ns in place of 110, on Node.
- **`weakTag(body)`** makes the tag, of a string or of bytes: `W/"5-2b2444a0db91def7"` for `"hello"`, which is the length of the body and 64 bits of MurmurHash3. It is weak because a body may be sent in more than one way, compressed or not, and only a weak tag may stay the same for those. It is no cryptographic hash and need not be one: a tag tells two versions of what one URL gives apart, and two of them have the same one by chance once in 2^64 times. Someone who writes both versions can make them collide, and gains that a client keeps the older of the two. Where that matters, make the tag of a hash that holds against it, here and for `cache()`:

  ```ts
  import { createHash } from "node:crypto";

  etag({
    tag: (body) => `"${createHash("sha256").update(body).digest("base64url")}"`,
  });
  ```

- **`tag: false`** makes no tags, and compares those that the routes set.
- **A body that is a stream is left alone**: it would have to be held back whole before its first byte could go. `collect: 65536` does that for the streams of up to so many bytes, and one that turns out larger is sent on from where it was, without a tag. Never a stream of events, a file (`file()` and `serveStatic()` answer for theirs), or a connection that is taken over. A tag that a route set for a stream is compared all the same.
- **With a cache**, `etag()` belongs before it, for the routes that the cache does not keep. After the cache it would make a 304 where the cache looks for a response to keep, and a 304 is never kept.
