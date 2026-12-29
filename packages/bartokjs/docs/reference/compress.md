# Compression

`compress()` compresses the responses of the routes after it, with Zstandard, Brotli, or gzip, as the request's `Accept-Encoding` allows. It's what `compression` is for Express, `@fastify/compress` for Fastify, and `compress()` for Hono.

```ts
import { bartok, json } from "bartokjs";
import { compress } from "bartokjs/compress";
import { listLinks } from "./links.ts";

const app = bartok()
  .use(compress())
  .get("/links", async () => json(await listLinks()));
```

## Where you need it

Some platforms compress responses themselves, and an app doesn't need `compress()` there:

| Where the app runs                            | Who compresses                                                                                                        |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Node, Bun, uWebSockets.js                     | `compress()`, or the proxy or CDN in front of the server, if it's configured to                                       |
| Deno                                          | `compress()`, or [Deno's own option](../server.md#on-each-runtime)                                                    |
| AWS Lambda, Google Cloud Run, Azure Functions | `compress()`, or a CDN in front (CloudFront, Cloud CDN, Front Door), if it's configured to                            |
| Cloudflare Workers, Vercel, Netlify           | The platform                                                                                                          |
| Fastly Compute                                | The platform, for a response that has the header [`x-compress-hint: on`](../fastly-compute.md#what-fastlys-edge-does) |

`compress()` requires `node:zlib`, which Node, Bun, and Deno have. It leaves a response alone that already has a `Content-Encoding`, so a body that a route compressed itself isn't compressed twice.

## What it does

- **Add `compress()` before the plugins that read the body**, like `etag()` and `cache()`. The `afterSerialization` hook that was added first runs last. So `etag()` computes its tag from the body before it's compressed, and the cache stores one body, which is compressed again for each client that it's sent to. With `etag()` first, each encoding of a response has a tag of its own.
- **After `cache()`, `compress()` requires `vary: ["accept-encoding"]` in the cache's options.** The cache then stores the compressed bodies, and a response from the cache isn't compressed again. On Node, a response from the cache then takes about 6 µs for 13 kB of JSON, where it takes 60 to 90 µs when it's compressed each time. The cache has an entry for each set of encodings that clients accept, so the handler runs once for each of those, where it runs once in the other order. Without the option, the cache stores nothing: `compress()` adds `Vary: Accept-Encoding`, and the cache doesn't store a response whose `Vary` names a header that isn't in its `vary`. See [Cache](cache.md) for what the key has.
- **A response is compressed when all of these are true**:
  - Its body is at least 1024 bytes (`threshold`). A string is measured by its length.
  - Its content type is text, JSON, JavaScript, XML, WebAssembly, a type that ends in `+json` or `+xml` (SVG is one), or a font or image format that isn't compressed already. `compressible(contentType)` is that test.
  - It has no `Content-Encoding`, no `Cache-Control: no-transform`, and its status isn't 206.
  - The request isn't a `HEAD`, and its `Accept-Encoding` names one of the encodings. A request without the header gets the body as it is.
- **The encoding** is the one that the client prefers. Among the encodings that the client accepts equally, which is all of them for a browser, it's the first of `encodings`. The default is `["zstd", "br", "gzip"]`: On Node, Zstandard compresses 300 kB of JSON in about a quarter of the time that gzip takes, to the same size. Brotli is next, a little smaller and a little faster than gzip. Zstandard is left out on a version of Node whose `node:zlib` doesn't have it (before 22.15).
- **`levels`** sets the compression level of each encoding: `compress({ levels: { br: 6 } })`. The defaults are 3 for Zstandard, 4 for Brotli, and 6 for gzip. A higher level makes a smaller body and takes longer, for every response.
- **Headers.** A response that could be compressed gets `Vary: Accept-Encoding`, whether this client's copy is compressed or not, so that a cache keeps the copies apart. A compressed response loses its `Content-Length` (the adapter sends the new length) and its `Accept-Ranges`. A strong `ETag` becomes a weak one, because the tag now belongs to more than one sequence of bytes. The tags of `etag()`, `cache()`, and `file()` are weak already.
- **A body under 8 kB is compressed on the main thread**, and a larger one on the runtime's thread pool. A small body takes less time than handing it to another thread would: 11 µs for 1 kB of JSON with gzip, and 43 µs for 10 kB, on Node.
- **A streamed body is compressed chunk by chunk**, and each chunk is sent on as soon as it's compressed. A page that streams still arrives piece by piece. That's `streams: "flush"`, the default.
- **`streams: "buffer"`** reads a streamed body to its end and compresses it once. That takes less time and produces a smaller body, and the client gets nothing until the stream ends. Use it where the platform holds the response back anyway: AWS Lambda without response streaming, and Azure Functions without HTTP streams.
- **A stream of events is left alone.** A response of `serverSentEvents()` says `no-transform`, and `text/event-stream` isn't among the types.
- **A file is compressed as it's read**, for every request. For the files of a build, [`precompressed`](files.md#precompressed-files) is the better choice: The build compresses each file once, and `compress()` leaves those responses alone, because they have a `Content-Encoding`.
- **`filter`** decides in place of the content type. It gets the response and the context, for a response that has a body, no `Content-Encoding`, and no `no-transform`:

  ```ts
  compress({
    filter: (response) => {
      const type = response.headers.get("content-type");
      return compressible(type) || type === "application/x-protobuf";
    },
  });
  ```

## Options

| Option      | Default                       | What it sets                                                   |
| ----------- | ----------------------------- | -------------------------------------------------------------- |
| `encodings` | `["zstd", "br", "gzip"]`      | The encodings, in the server's order of preference             |
| `levels`    | `{ zstd: 3, br: 4, gzip: 6 }` | The compression level of each encoding                         |
| `threshold` | `1024`                        | The smallest body that's compressed, in bytes                  |
| `streams`   | `"flush"`                     | Whether a streamed body is sent on chunk by chunk, or buffered |
| `filter`    | `compressible()` of the type  | Which responses are compressed                                 |

<!-- snippets
import { compress, compressible } from "bartokjs/compress";
-->
