# Netlify

**Tested:** The repository's tests call the two functions below directly, on Node and on Deno, with a stand-in for the context object that Netlify passes along with a request. **Not yet tested:** Netlify itself, and `netlify dev`. These tests can't show which URL and which `Host` header Netlify gives a function.

A Netlify function takes a `Request` and a context object, and returns a `Response`. [`createFetchHandler`](reference/adapters.md#a-fetch-api-handler) turns an app into such a function, so Netlify needs no adapter of its own.

## A function

This example is a site of static files, where the app handles every path that isn't a file:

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

- **`remoteAddress` tells Bartok where the client's address is.** It's in the context object, which the function receives as its second argument. Without this line, a request has no address.
- **`request.waitUntil()` calls the `waitUntil()` of each request's context.** There's nothing to configure for it.
- **`preferStatic: true`** makes Netlify serve the site's files first, and invoke the function for everything else. Without it, Netlify invokes the function first, even for the path of a file.
- **Netlify reads `config` by parsing the source of the file**, so write it as a plain object literal, as shown here.
- **Netlify bundles the function when it deploys.** The repository's tests give it a function that's already bundled into one file with `platform: "node"` ([Bundling](bundling.md)), with the `config` line at its end. A function that still has its imports, like the one above, is what Netlify's documentation describes, but it wasn't tried.

## An edge function

An edge function runs on Deno, in front of the site, for every path that its `config` names. In this example, the app handles the requests that it has a route for, and passes the other requests on to the site:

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

- **`onNoRoute: () => undefined`** returns nothing for a request that no route matches. Netlify then continues with the site, which responds with a file or with its own 404.
- **A request whose path has a route, but not for its method, is passed on too**, so the app doesn't respond to it with a 405.
- **To deploy a single file**, bundle with `external: [/^node:/]` ([Bundling](bundling.md)).

## Files

A function can't read the site's folder. Netlify serves those files itself, from `publish`, so don't use `serveStatic()` for them.

## Uploads

**A function has no disk to keep uploaded files on.** Store uploads in an external service: [`s3Storage()`](reference/forms.md#storing-uploaded-files) works with any S3-compatible service. Netlify's own storage is Netlify Blobs, which has its own package and wasn't tried with Bartok.

Netlify also limits the size of a request to a function, so the browser has to send a large file to the storage directly. [Uploads that go straight to the bucket](recipes/uploads-straight-to-the-bucket.md) shows how to do that with an S3-compatible bucket.

## Not verified on a deployment yet

- The URL and the `Host` header that a function and an edge function receive: the public ones, or internal ones. If they aren't the public ones, `createFetchHandler` accepts `origin`, as a server does. [Behind a proxy](behind-a-proxy.md) explains the option.
- Whether a function is notified when a client disconnects.
- The largest request that a function accepts, and what a client receives for a larger one.
- The same two functions under `netlify dev`.
