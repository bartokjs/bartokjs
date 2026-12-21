# Vercel

**Tested:** The repository's test app was deployed to Vercel on 2026-12-21, and its tests ran against that deployment: requests and responses, streamed bodies, files in `public`, request bodies, cookies and sessions, server-sent events, the cache, CORS, and `waitUntil()`. [On a deployment](#on-a-deployment) lists what Vercel does differently from a server. That function was bundled into one file beforehand. **Not yet tested:** a function that Vercel builds from `api/index.ts`, as this page shows it, and `vercel dev`.

A Vercel function can be an object with a `fetch` method that takes a `Request` and returns a `Response`. [`createFetchHandler`](reference/adapters.md#a-fetch-api-handler) turns an app into such a function, so Vercel needs no adapter of its own.

```ts
// api/index.ts
import { createFetchHandler } from "bartokjs/fetch";
import { ipAddress, waitUntil } from "@vercel/functions";
import { app } from "../src/app.ts";

export default {
  fetch: createFetchHandler(app.createHandler(), {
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
- **Deploy to production to try it from outside.** Other deployments are behind Vercel's own login, unless the project's settings say otherwise.
- **Vercel builds the function when it deploys.** The repository's tests give it a function that's already bundled into one file, `api/index.mjs`, with `platform: "node"` ([Bundling](bundling.md)). In that case, `vercel.json` has to name that file too.

## Files

Vercel serves the files in `public` itself, before it invokes the function, so don't use `serveStatic()` for them.

## Uploads

**A function has no disk to keep uploaded files on.** It can write to `/tmp`, but the next instance doesn't have those files. Store uploads in an external service: [`s3Storage()`](reference/forms.md#storing-uploaded-files) works with any S3-compatible service.

**A request body can't be larger than 4.5 MB** unless the project is configured for more, according to [Vercel's limits](https://vercel.com/docs/functions/limitations#request-body-size). Vercel responds to a larger one with a 413 before it invokes the function. For larger files, Vercel's documentation recommends that the browser sends them directly to Vercel Blob, with a token that a route of the app creates. That requires Vercel's own package, which wasn't tried with Bartok. [Uploads that go straight to the bucket](recipes/uploads-straight-to-the-bucket.md) shows how to do the same with an S3-compatible bucket.

## Scheme, host, and client address

A request has the public scheme and host, and `ipAddress()` returns the client's address. An `X-Forwarded-For`, `X-Forwarded-Host`, or `X-Forwarded-Proto` header that the client sent changes none of them. So the `remoteAddress` line is the only thing to configure.

## On a deployment

This is what the deployed test app showed. All of it happens in Vercel's network, before the function is invoked or after it has answered:

- **The function receives the path that the client requested**, and not `/api`, so the rewrite in `vercel.json` works as shown.
- **A path with `//` in it is redirected** to the same path with a single slash, with a 308. The function never sees the double slash.
- **The query string is rewritten.** Escapes that aren't needed are decoded (`%41` arrives as `A`), and a `%` that doesn't start an escape is dropped (`%zz` arrives as `zz`). `%2F` stays as it is.
- **No response has a `Content-Length`**, not even the response to a `HEAD`. Vercel sends every response of a function in chunks.
- **A streamed response arrives while it's produced**, so server-sent events work.
- **A response whose body fails halfway looks complete to the client.** On a server, the connection is cut off, and the client can tell. Here, the client gets the part that was sent, and a normal end.
- **A request body over the limit gets a 413 from Vercel**, with the code `FUNCTION_PAYLOAD_TOO_LARGE`, and the function isn't invoked.
- **After a client disconnects in the middle of a streamed response, the instance's memory is gone.** The next requests were answered by an instance that knew nothing of the ones before. Whether Vercel ends the instance or the function crashed there wasn't determined. Either way, don't keep anything in memory that you'd miss, which is true on every platform that runs functions.
- **WebSockets don't work.** Bartok has no way to upgrade a connection in a Vercel function.

## Not verified on a deployment yet

- A function that Vercel builds itself from `api/index.ts`. The deployed one was bundled beforehand.
- The same function under `vercel dev`.
- Why an instance loses its memory after a client disconnects, and whether `supportsCancellation` has a part in it. The function's logs would tell.
