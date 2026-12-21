# Netlify

**Tested:** the two functions below were called as functions, on Node and on Deno, with a stand-in for what Netlify gives beside a request, by the tests of the repository. **Not yet:** Netlify itself, and `netlify dev`. What a function is given as the URL and the `Host` of a request there is not known from these tests.

A function of Netlify takes a `Request` and a context and answers with a `Response`, which is what [`createFetchHandler`](reference/adapters.md#a-function-of-the-fetch-api) makes of an app. There is no adapter of its own.

## A function

A site of static files, with the app behind it for every path that is not one of them:

```ts
// netlify/functions/app.ts
import { createFetchHandler } from "bartokjs/fetch";
import { app } from "../../src/app.ts";

interface Context {
  ip: string;
  waitUntil(promise: Promise<unknown>): void;
}

export default createFetchHandler<Context>(app.createHandler(), {
  remoteAddress: (_request, context) => context.ip,
});

export const config = { path: "/*", preferStatic: true };
```

```toml
# netlify.toml
[build]
publish = "public"

[functions]
directory = "netlify/functions"
```

```sh
npx netlify-cli dev               # on your machine
npx netlify-cli deploy --prod
```

- **`remoteAddress` says where the address of the client is**: in the context, which the function is given as its second argument. Without the line a request has no address.
- **`request.waitUntil()` is the context's**, for each request its own. Nothing is to be set for it.
- **`preferStatic: true`** has the files of the site answered first, and the function asked for the rest. Without it the function is asked first, for the path of a file too.
- **Netlify reads `config` out of the text of the file**, so write it as a plain object, as it stands here.
- **Netlify bundles the function when it deploys.** The tests of the repository give it one that was already made one file ([bundling.md](bundling.md), `platform: "node"`), with the line of `config` at its end. A function with its imports, as above, is what Netlify's documentation describes, and was not tried.

## An edge function

An edge function runs in front of the site, on Deno, for every path that its `config` names. Here the app answers what it has a route for and hands the rest on to the site:

```ts
// netlify/edge-functions/app.ts
import { createFetchHandler } from "bartokjs/fetch";
import { app } from "../../src/app.ts";

interface Context {
  ip: string;
  waitUntil(promise: Promise<unknown>): void;
}

export default createFetchHandler<Context>(app.createHandler(), {
  remoteAddress: (_request, context) => context.ip,
  onNoRoute: () => undefined,
});

export const config = { path: "/*" };
```

- **`onNoRoute: () => undefined`** returns nothing for a request that no route takes, which Netlify takes for "carry on": the site answers it, with a file or with its own 404.
- **A method that a path's routes do not have is handed on as well**, so the 405 for it is not the app's there.
- **For one file**, bundle with `external: [/^node:/]` ([bundling.md](bundling.md)).

## Files

A function has no folder of the site to read: the files are Netlify's to serve, from `publish`. `serveStatic()` is not for it.

## Uploads

**A function has no disk to keep uploaded files on.** Store them somewhere else: [`s3Storage()`](reference/forms.md#files-that-are-not-to-be-in-memory) works with any service that has S3's API. Netlify's own storage is Netlify Blobs, which has a package of its own and wasn't tried with Bartok.

Netlify also limits the size of a request to a function, so a large file has to go from the browser to the storage directly.

## To be seen on a deployment

- The URL and the `Host` header that a function and an edge function are given: the public ones, or something of the inside. If they are not the public ones, `createFetchHandler` takes `origin`, as a server does: see [behind-a-proxy.md](behind-a-proxy.md).
- Whether a function hears of a client that goes away.
- How large a request to a function can be, and what a client gets for a larger one.
- The same two under `netlify dev`.
