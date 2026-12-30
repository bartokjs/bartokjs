# Vercel

A Vercel function can be an object with a `fetch` method that takes a `Request` and returns a `Response`. [`createFetchHandler`](reference/adapters.md#a-fetch-api-handler) turns an app into such a function, so Vercel needs no adapter of its own.

```ts
// api/index.ts
import { createFetchHandler } from "bartokjs/fetch";
import { ipAddress, waitUntil } from "@vercel/functions";
import { app } from "../src/app.ts";

export default {
  fetch: createFetchHandler(app, {
    remoteAddress: (request) => ipAddress(request) ?? null,
    waitUntil,
  }),
};
```

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "rewrites": [{ "source": "/(.*)", "destination": "/api" }],
  "functions": {
    "api/index.ts": { "supportsCancellation": true }
  }
}
```

```sh
npx vercel dev                 # on your machine
npx vercel deploy --prod
```

- **The rewrite sends every request to the function**, except for the files in `public`, which Vercel serves itself.
- **Vercel passes nothing but the request to a function.** The client's address and `waitUntil` come from Vercel's package, `@vercel/functions`. Without those two lines, a request has no address, and Vercel doesn't wait for the promises that are given to `request.waitUntil()`.
- **`supportsCancellation`** makes a request's `abortSignal` fire when the client disconnects.
- **`vercel dev` needs a Vercel account.** It asks you to log in and to link the folder to a project the first time. To run the app without one, start it with `serve()` from a second entry file, such as `src/dev.ts` with `serve(app)`, and run it with `node --watch src/dev.ts`. See [The server](server.md) for `serve()`.
- **Deploy to production to try it from outside.** Other deployments are behind Vercel's own login, unless the project's settings say otherwise.
- **An import that ends in `.ts` needs an option in `tsconfig.json`**: `"rewriteRelativeImportExtensions": true`. Vercel compiles each TypeScript file to a `.js` file and leaves the imports as they're written, so without the option the function looks for `src/app.ts` after the build, where there's only `src/app.js`, and every request gets a 500 (`ERR_MODULE_NOT_FOUND` in the function's log).
- **Vercel builds the function when it deploys.** You can also give it a function that's already bundled into one file, `api/index.mjs`, with `platform: "node"` ([Bundling](bundling.md)). In that case, `vercel.json` has to name that file too.

## Files

Vercel serves the files in `public` itself, before it invokes the function, so don't use `serveStatic()` for them.

## Uploads

**A function has no disk to keep uploaded files on.** It can write to `/tmp`, but the next instance doesn't have those files. Store uploads in an external service: [`s3Storage()`](reference/forms.md#storing-uploaded-files) works with any S3-compatible service.

**A request body can't be larger than 4.5 MB** unless the project is configured for more, according to [Vercel's limits](https://vercel.com/docs/functions/limitations#request-body-size). Vercel responds to a larger one with a 413 before it invokes the function. For larger files, Vercel's documentation recommends that the browser sends them directly to Vercel Blob, with a token that a route of the app creates. That requires Vercel's own package. [Uploads that go straight to the bucket](recipes/uploads-straight-to-the-bucket.md) shows how to do the same with an S3-compatible bucket.

## Scheme, host, and client address

A request has the public scheme and host, and `ipAddress()` returns the client's address. An `X-Forwarded-For`, `X-Forwarded-Host`, or `X-Forwarded-Proto` header that the client sent changes none of them. So the `remoteAddress` line is the only thing to configure.

## What Vercel does

Vercel's network is in front of the function. This is what it does to requests and responses:

- **The function receives the path that the client requested**, and not `/api`, so the rewrite in `vercel.json` works as shown.
- **A path with `//` in it is redirected** to the same path with a single slash, with a 308. The function never sees the double slash.
- **The query string is rewritten.** Escapes that aren't needed are decoded (`%41` arrives as `A`), and a `%` that doesn't start an escape is dropped (`%zz` arrives as `zz`). `%2F` stays as it is.
- **No response has a `Content-Length`**, not even the response to a `HEAD`. Vercel sends every response of a function in chunks.
- **Vercel compresses responses**, with Brotli or gzip, as the client accepts and for the content types that it compresses, so the app doesn't need [`compress()`](reference/compress.md). A body that the app compressed itself, with a `Content-Encoding` header, is passed on as it is. See [Compression](https://vercel.com/docs/how-vercel-cdn-works/compression) in Vercel's docs for the content types.
- **A streamed response arrives while it's produced**, so server-sent events work. They aren't compressed.
- **A response whose body fails halfway looks complete to the client.** On a server, the connection is cut off, and the client can tell. Here, the client gets the part that was sent, and a normal end.
- **A request body over the limit gets a 413 from Vercel**, with the code `FUNCTION_PAYLOAD_TOO_LARGE`, and the function isn't invoked.
- **After a client disconnects in the middle of a streamed response, the instance's memory is gone.** The next requests are answered by an instance that knows nothing of the ones before. Don't keep anything in memory that you'd miss, which is true on every platform that runs functions.
- **WebSockets don't work.** Bartok has no way to upgrade a connection in a Vercel function.
