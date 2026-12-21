# Vercel

**Tested:** the function below was called as a function, on Node, by the tests of the repository. **Not yet:** Vercel itself. Above all, which path the function is given for a request that was rewritten to it, on which everything here depends.

A function of Vercel can be an object with a `fetch` that takes a `Request` and answers with a `Response`, which is what [`createFetchHandler`](reference/adapters.md#a-function-of-the-fetch-api) makes of an app. There is no adapter of its own.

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

- **The rewrite sends every path to the one function** that is not a file of `public`, which Vercel serves itself.
- **Vercel gives a function nothing beside the request.** The address of the client and `waitUntil` come from its package, `@vercel/functions`: without the two lines a request has no address, and what was given to `request.waitUntil()` is not waited for.
- **`supportsCancellation`** is what makes the signal of a request say that the client went away.
- **Deploy to production to try it from outside**: other deployments are behind Vercel's own login unless the project says otherwise.
- **Vercel builds the function when it deploys.** The tests of the repository give it one that was already made one file, `api/index.mjs` ([bundling.md](bundling.md), `platform: "node"`); then that is the name in `vercel.json` too.

## Files

The files of `public` are Vercel's to serve, before the function is asked. `serveStatic()` is not for it.

## Uploads

**A function has no disk to keep uploaded files on.** It can write to `/tmp`, and what it writes there isn't there for the next instance. Store them somewhere else: [`s3Storage()`](reference/forms.md#files-that-are-not-to-be-in-memory) works with any service that has S3's API.

**A request body is 4.5 MB at most** unless the project is set up for more, by [Vercel's limits](https://vercel.com/docs/functions/limitations#request-body-size), and Vercel answers a larger one with a 413 before the function is asked. For larger files, Vercel's documentation recommends that the browser sends them directly to Vercel Blob, with a token that a route of the app creates. That's done with Vercel's own package, and it wasn't tried with Bartok. With a bucket that has S3's API, [Uploads that go straight to the bucket](recipes/uploads-straight-to-the-bucket.md) does the same.

## What a request says

By Vercel's documentation the `Host` header is the domain as the client asked for it, and Vercel writes the headers that say the client's address itself, over what a client sent. So nothing but the line for `remoteAddress` is to be set.

## To be seen on a deployment

- **The path of a rewritten request.** If the function is given `/api` in place of the path that the client asked for, no route but that one answers, and `vercel.json` needs another way to send everything to the function.
- The URL of the `Request`: its scheme and host. If they are not the public ones, `createFetchHandler` takes `origin`: see [behind-a-proxy.md](behind-a-proxy.md).
- The same under `vercel dev`.
