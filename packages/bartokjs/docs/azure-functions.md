# Azure Functions

`bartokjs/azure-functions` is the adapter for the [Node.js programming model v4](https://learn.microsoft.com/azure/azure-functions/functions-reference-node) of Azure Functions. An HTTP function there takes Azure's `HttpRequest` and returns the parts of a response, and `createAzureHandler()` creates that function from the app's handler. One function with a catch-all route receives every request:

```ts
// src/function.ts
import { app as azure } from "@azure/functions";
import { createAzureHandler } from "bartokjs/azure-functions";
import { app } from "./app.ts";

azure.setup({ enableHttpStream: true });

azure.http("app", {
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
  authLevel: "anonymous",
  route: "{*path}",
  handler: createAzureHandler(app.createHandler()),
});
```

The function app needs a `host.json` and a `package.json` next to `src`:

```json
{
  "version": "2.0",
  "extensions": { "http": { "routePrefix": "" } }
}
```

```json
{
  "type": "module",
  "main": "src/function.ts",
  "dependencies": {
    "@azure/functions": "^4.17.0",
    "bartokjs": "^0.4.0"
  }
}
```

```sh
func start                               # on your machine, on port 7071
func azure functionapp publish my-app    # to a function app that exists
```

`func` is the Azure Functions Core Tools. On your machine, the Core Tools read the language from a `local.settings.json`, which isn't deployed:

```json
{
  "IsEncrypted": false,
  "Values": { "FUNCTIONS_WORKER_RUNTIME": "node" }
}
```

- **`route: "{*path}"` sends every path to the function**, and `routePrefix: ""` removes the `/api` prefix that Azure Functions puts in front of every route. The Functions host keeps the paths under `/admin` and `/runtime` for itself, so the app can't have routes there, according to [Microsoft's page on the HTTP trigger](https://learn.microsoft.com/azure/azure-functions/functions-bindings-http-webhook-trigger).
- **`methods` lists the methods that the function accepts.** The host responds to a request with any other method with a 404, and the app isn't called.
- **`authLevel: "anonymous"` makes the function public.** Anyone who has its URL can call it. That's what a public site needs, and it's wrong for anything else.
- **`main` names the entry file**, and Azure's worker for Node.js imports it. Node runs TypeScript files directly from 22.18 on, so the function needs no build step.
- **`enableHttpStream: true` turns on HTTP streams** for the whole function app. [HTTP streams](#http-streams) below explains what they change.
- **In a bundle, `@azure/functions-core` must stay external.** `@azure/functions` imports that module, and the worker provides it.

## HTTP streams

Without HTTP streams, the Functions host reads a whole request before it invokes the function, and it waits for the whole response before it sends anything. With them, the app reads a request body while it arrives, and a response body is sent while it's produced. An app needs HTTP streams for server-sent events, for a page that streams, and for large bodies.

- **Without HTTP streams, a request body that's sent with chunked transfer encoding can arrive empty.** The host passes on a body that has a `Content-Length`. A `fetch()` with a stream as its body sends chunks, and so do some proxies.
- **HTTP streams need `@azure/functions` 4.3.0, version 4.28 of the Functions runtime, and Core Tools 4.0.5530**, or later versions, according to [Microsoft's guide to Node.js](https://learn.microsoft.com/azure/azure-functions/functions-reference-node).
- **A streamed request body can have 100 MB by default.** The `FUNCTIONS_REQUEST_BODY_SIZE_LIMIT` app setting changes the limit, according to the same guide.
- **An HTTP function has 230 seconds to respond**, whatever the function app's timeout is, according to [Microsoft's page on hosting options](https://learn.microsoft.com/azure/azure-functions/functions-scale).

## Cookies

Azure's library sends one header for each name. When a response has several `Set-Cookie` headers, only the last one reaches the client. So the adapter gives Azure the cookies the way Azure expects them, as a list beside the headers:

- **A response that sets one cookie keeps its `Set-Cookie` header**, and the cookie arrives as the app wrote it.
- **A response that sets two or more cookies has them parsed**, and Azure writes them again. Azure percent-encodes every value: A value that was percent-encoded arrives as it was, and any other value arrives encoded (`a+b` as `a%2Bb`). A cookie that's read with [`cookie()`](reference/cookies.md) is decoded, so the app gets the value that it set.
- **Azure writes the attributes that it knows:** `Domain`, `Path`, `Expires`, `Max-Age`, `Secure`, `HttpOnly`, and `SameSite`. Any other attribute, like `Partitioned`, isn't sent.
- **Without HTTP streams, the host can add `Path=/`** to a cookie that has no path.

## What the Functions host does

The Functions host is in front of the function, on Azure and on your machine. This is what it can do to requests and responses:

- **It rejects some requests itself**, with a 400: a `Host` header that isn't a host, a path with bytes that aren't ASCII, a fragment in the request line. The app isn't called.
- **With HTTP streams, an encoded slash in a path can arrive encoded twice.** `/files/a%2Fb` arrives as `/files/a%252Fb`, so a path parameter has `a%2Fb` where the client sent an encoded `a/b`. A `%` in the query string that doesn't start an escape arrives as `%25`. Other escapes arrive as they were sent.
- **Without HTTP streams, an encoded percent sign in a path can arrive decoded.** `/files/a%252Fb` arrives as `/files/a%2Fb`.
- **A response has no `Content-Length`.** The host sends it in chunks. The response to a `HEAD` has the length that the `GET` would have, which the adapter sets.
- **A status has its standard reason phrase**, whatever the response's `statusText` is.
- **A streamed body that fails after its first chunk ends there.** The client gets the part that was produced, and a normal end, so it can't tell that the body is incomplete. The error is reported before that. A body that fails before its first chunk gets a bare 500.
- **The function isn't notified when a client disconnects.** A request has no `abortSignal`, `aborted` stays `false`, and a streamed body is produced to its end after the client is gone. There's no `closingSignal`.
- **WebSockets don't work.** A function has no connection to upgrade.

`ctx.request.adapter.name` is `"azure-functions"`. `ctx.request.adapter.request` is Azure's `HttpRequest`, which has the signed-in user of App Service Authentication (`user`), and `ctx.request.adapter.context` is the `InvocationContext`. Cast them to the types of `@azure/functions` to use those properties.

## Files

A function app's file system has the files that were deployed with it, so the function can serve files from the folder with `serveStatic()`:

```ts
import { bartok } from "bartokjs";
import { serveStatic } from "bartokjs/static";
import { app } from "./app.ts";

const appWithFiles = bartok()
  .use(app)
  .use(serveStatic(new URL("../public", import.meta.url)));
```

The URL is relative to the file that the code is in. From `src/function.ts`, `../public` is the `public` folder next to `src`.

Every request for a file invokes the function. That's fine for a few small files and for a site with little traffic. For anything else, put the files in a storage account or behind a CDN, and send only the other paths to the function.

## An app with pages

An app with [Bartok Pages](https://github.com/bartokjs/bartokjs/tree/main/packages/pages) runs in a function as well. The function has an entry file of its own, which registers the function where the server entry calls `serve()`:

```ts
// src/entry.function.ts
import { app as azure } from "@azure/functions";
import { bartok } from "bartokjs";
import { createAzureHandler } from "bartokjs/azure-functions";
import { staticFiles } from "@bartokjs/pages/static";
import { pages } from "./routes.gen.ts";

const handler = bartok()
  .use(staticFiles(new URL("../client", import.meta.url)))
  .use(pages)
  .createHandler();

azure.setup({ enableHttpStream: true });

azure.http("app", {
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
  authLevel: "anonymous",
  route: "{*path}",
  handler: createAzureHandler(handler),
});
```

Add the file to the server build in `vite.config.ts`, and name the built file in `package.json` (`"main": "dist/server/entry.function.js"`):

```ts
export default defineConfig({
  plugins: [react(), pages(), vavite()],
  environments: {
    ssr: {
      build: {
        rolldownOptions: {
          input: { "entry.function": "/src/entry.function.ts" },
        },
      },
    },
  },
});
```

Pages, their data, server forms with files, mutations, and queries work as they do on a server. A page that streams needs HTTP streams: Without them, the whole page arrives at once.

## Uploads

**Store uploaded files outside the function app.** An instance's disk is temporary and belongs to one instance: Other instances don't have the file, and it's gone when Azure removes the instance. See [Microsoft's service limits](https://learn.microsoft.com/azure/azure-functions/functions-scale#service-limits) for the storage that each plan has. [`s3Storage()`](reference/forms.md#storing-uploaded-files) works with any S3-compatible service. For a service with another API, like Azure Blob Storage, you can write a storage: see [The storage interface](reference/forms.md#the-storage-interface).

For large files, the browser can send the file to the storage service itself, with a presigned URL that a route of the app creates. [Uploads that go straight to the bucket](recipes/uploads-straight-to-the-bucket.md) shows how.

## Scheme, host, and client address

The scheme and the host come from the request's URL, which Azure Functions creates, and from the `Host` header. The client's address is `null`: Azure Functions passes no address to a function.

Azure's front end is a proxy, and a proxy reports the client's address in a header. `createAzureHandler()` accepts `origin` and `proxy`, as a server does:

```ts
createAzureHandler(app.createHandler(), { proxy: 1 });
```

`proxy: 1` trusts one proxy for the scheme and the client's address. If the app has a single public address, you can also set `origin`, which makes the scheme and the host constants. [Behind a proxy](behind-a-proxy.md) explains both options, and [Checking what the server sees](behind-a-proxy.md#checking-what-the-server-sees) shows how to verify the number of proxies on a deployment. Verify it before you rely on the address, for a rate limit for example: On your machine nothing is in front of the function, and with `proxy: 1` the address is whatever the client's own `X-Forwarded-For` says.

## Work after the response

`request.waitUntil()` doesn't delay the response, and nothing waits for the work. An invocation ends when the function returns its response, and Azure can remove an instance that has no invocation in progress. So work that's given to `waitUntil()` may not finish. For work that has to finish, send a message to a queue and do the work in a function that the queue triggers.
