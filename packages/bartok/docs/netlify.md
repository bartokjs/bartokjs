# Netlify

**Tested:** The repository's tests call the two functions below directly, on Node and on Deno, with a stand-in for the context object that Netlify passes along with a request. The repository's test app was also deployed to Netlify on 2026-12-21, first as a function and then as an edge function, and its tests ran against both deployments: requests and responses, streamed bodies, the site's files, request bodies, cookies and sessions, server-sent events, the cache, CORS, and `waitUntil()`. [On a deployment](#on-a-deployment) lists what Netlify does differently from a server. Both were bundled into one file beforehand. **Not yet tested on a deployment:** a function that Netlify bundles from its source, and `netlify dev`.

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
- **A request whose path has a route, but not for its method, is passed on too**, so the app doesn't respond to it with a 405. Netlify does.
- **To deploy a single file**, bundle with `external: [/^node:/]` ([Bundling](bundling.md)).

## Files

A function can't read the site's folder. Netlify serves those files itself, from `publish`, so don't use `serveStatic()` for them.

## Uploads

**A function has no disk to keep uploaded files on.** Store uploads in an external service: [`s3Storage()`](reference/forms.md#storing-uploaded-files) works with any S3-compatible service. Netlify's own storage is Netlify Blobs, which has its own package and wasn't tried with Bartok.

Netlify also limits the size of a request to a function, to about 4.7 MB on the deployment that was tested, so the browser has to send a large file to the storage directly. [Uploads that go straight to the bucket](recipes/uploads-straight-to-the-bucket.md) shows how to do that with an S3-compatible bucket.

## On a deployment

This is what the deployed test app showed. Netlify does all of it, before a function is invoked or after it has responded.

Both kinds of function:

- **The function receives the public URL and the public `Host` header.** You don't need `origin`. A client's `X-Forwarded-Host` changes nothing.
- **Take the client's address from the context object**, as the examples do. It was the real address in every test. Don't read it from a header: `X-Forwarded-For` begins with whatever the client sent in that header, and a client's `X-Real-IP` reaches the function unchanged.
- **A path with `//` in it arrives with a single slash**, without a redirect.
- **No response has a `Content-Length`**, not even the response to a `HEAD`.
- **A response without a `Content-Type` gets one**: `text/plain; charset=utf-8`.
- **A streamed response arrives while it's produced**, so server-sent events work.
- **WebSockets don't work.** Bartok has no way to upgrade a connection in a function, and no connection opened to the edge function.

A function:

- **A client can choose the scheme of the URL.** A request that's sent with `X-Forwarded-Proto: http` reaches the function with a URL that begins with `http://`. Netlify redirects plain HTTP to HTTPS before it invokes a function, so every request to a deployed function really came over HTTPS. If your app uses `request.scheme` or `request.url`, pass `scheme: "https"` to `createFetchHandler` in the deployed function. Under `netlify dev`, requests come over HTTP.
- **The query string arrives as it was sent.**
- **A response whose body fails halfway looks complete to the client.** On a server, the connection is cut off, and the client can tell. Here, the client gets the part that was sent, and a normal end.
- **The function isn't notified when a client disconnects.** `request.abortSignal` never fired, and a streamed body was produced to its end after the client was gone.
- **An instance handles one request at a time.** A request that arrived while another was still being answered went to a second instance, which has its own memory. Don't keep anything in memory that every request needs to see.
- **The largest request body is about 4.7 MB.** A body of 4,700,000 bytes arrived, in one piece. For a body of 4,720,000 bytes, Netlify responded with a 413 and an empty body.

An edge function:

- **A client can't choose the scheme.** `X-Forwarded-Proto` changes nothing there.
- **The request's headers include Netlify's own**, and `x-nf-purge-api-token` and `x-nf-blobs-info` are among them. Netlify sets their values, and replaces what a client sends under those names. Treat them as secrets: Don't send all of a request's headers back to the client, and when you pass a request on with [`proxy()`](reference/proxy.md), set those headers to `null` in its `headers` option.
- **The query string is rewritten.** A parameter whose value has a `%` that doesn't start an escape is dropped (`y=%zz` doesn't arrive at all), and escapes that aren't needed are decoded (`%41` arrives as `A`). `%2F` stays as it is.
- **A response whose body fails halfway is cut off**, as on a server, so the client can tell.
- **The function is notified when a client disconnects.** `request.abortSignal` fires, and a streamed body ends.
- **A large request body arrives in pieces, while it's sent.** A body of 30 MB arrived. No limit was looked for beyond that.
- **Netlify responds to a request that the function passes on.** A path without a route gets the site's 404 page, and a route that's asked with another method gets a 405 with a body of Netlify's.

## Not verified on a deployment yet

- `scheme: "https"` in a deployed function. The option is tested, but the test app was deployed without it.
- A function that Netlify bundles from its source, as this page shows it.
- The same two functions under `netlify dev`.
