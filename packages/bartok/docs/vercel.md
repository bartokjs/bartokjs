# Vercel

**Tested:** The repository's tests call the function below directly, on Node. **Not yet tested:** Vercel itself. The most important open question is which path a function receives for a request that was rewritten to it, because everything on this page depends on that.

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

According to Vercel's documentation, the `Host` header is the domain that the client requested, and Vercel overwrites the headers that carry the client's address, whatever the client sent in them. So the `remoteAddress` line is the only thing to configure.

## Not verified on a deployment yet

- **The path of a rewritten request.** If the function receives `/api` instead of the path that the client requested, only the route for `/api` matches, and `vercel.json` needs a different way to send every request to the function.
- The URL of the `Request`: its scheme and host. If they aren't the public ones, `createFetchHandler` accepts `origin`. [Behind a proxy](behind-a-proxy.md) explains the option.
- The same function under `vercel dev`.
