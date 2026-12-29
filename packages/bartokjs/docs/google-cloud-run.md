# Google Cloud Run

There are two ways to run an app on Cloud Run:

|            | The entry file uses  | Use it for                                                                                                                                           |
| ---------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| A function | `createNodeListener` | A project that deploys Cloud Run functions, which were called Cloud Functions until 2024. Google's Functions Framework is in front of the app.       |
| A service  | `serve()`            | Everything else. The app is the server, so request bodies are streamed, WebSockets work, and nothing reads or rejects a request before the app does. |

## A function

Google runs a function inside its [Functions Framework](https://github.com/GoogleCloudPlatform/functions-framework-nodejs), which is an Express app. An HTTP function takes Node's request and response objects, and that's what [`createNodeListener`](reference/adapters.md) returns. So a function needs no adapter of its own.

```ts
// src/function.ts
import { http } from "@google-cloud/functions-framework";
import { createNodeListener } from "bartokjs/node";
import { app } from "./app.ts";

http("app", createNodeListener(app, { proxy: 1 }));
```

```json
{
  "type": "module",
  "main": "src/function.ts",
  "dependencies": {
    "@google-cloud/functions-framework": "^5.0.0",
    "bartokjs": "^0.11.0"
  }
}
```

```sh
npx functions-framework --target=app      # on your machine, on port 8080
gcloud run deploy my-app --source . --function app \
  --base-image nodejs24 --region europe-west1 --allow-unauthenticated
```

- **`http("app", …)` registers the function under a name.** `--target` and `--function` take that name.
- **`main` names the entry file**, and the framework imports it. Node runs TypeScript files directly from 22.18 on, so the function needs no build step. If `package.json` has a `build` script, Google's build runs it, according to [Google's page on the Node.js runtime](https://docs.cloud.google.com/run/docs/runtimes/nodejs).
- **`proxy: 1` trusts Google's front end** for the scheme and the client's address. [Scheme, host, and client address](#scheme-host-and-client-address) below explains the option.
- **`--allow-unauthenticated` makes the function public.** Anyone who has its URL can call it. That's what a public site needs, and it's wrong for anything else.
- **In a bundle, `@google-cloud/functions-framework` must stay external.** Google starts the copy of the framework that's in `node_modules`, and a function that's registered with a second copy inside the bundle isn't found: The framework exits with `Function 'app' is not defined in the provided module`.

### What the Functions Framework does

The framework handles each request before it calls the function:

- **It reads the whole request body into memory**, whatever the content type is. Bartok's body parsers read that copy, and `request.stream` yields it as a single chunk. A parser's `maxSize` still applies, and a body over the limit still gets a 413, but the body is in memory by then. So `maxSize` doesn't protect a function's memory from a large upload.
- **It parses a JSON body itself, and it's stricter than `parseJson()`.** A body with the content type `application/json` has to be an object or an array. The framework rejects a string, a number, `true`, `false`, `null`, and invalid JSON with a 400 and an HTML page of its own. The app isn't called, so its hooks don't run, and the client doesn't get the app's error response. A URL-encoded form with more than 1,000 fields gets a 413 the same way.
- **It responds to `/favicon.ico` and `/robots.txt` with an empty 404**, and doesn't call the function. Set the `IGNORED_ROUTES` environment variable to an empty string to get those two requests in the app.
- **WebSockets don't work in a function.** The framework's server gives a function no way to upgrade a connection. They work in a service.

`ctx.request.adapter.name` is `"node-http"` in a function, and `ctx.request.adapter.req` is Express's request object.

## A service

A service is a container with a server in it. Use the entry file of [A server on Node, Bun, or Deno](server.md), which calls `serve()`, and its Dockerfile. When the folder has a Dockerfile, Cloud Run builds the container from it:

```sh
gcloud run deploy my-app --source . --region europe-west1 --allow-unauthenticated \
  --set-env-vars TRUST_PROXY=1
```

- **Cloud Run sets the `PORT` environment variable**, and `serve()` listens on that port, on every address of the container. That's what [Cloud Run's container contract](https://docs.cloud.google.com/run/docs/container-contract) requires. The `EXPOSE` line of the Dockerfile changes nothing here.
- **`TRUST_PROXY=1` trusts Google's front end**, as `proxy: 1` does in a function.
- **Cloud Run stops an instance with SIGTERM, and kills it 10 seconds later**, according to the container contract. `serve()` gives the requests in progress 10 seconds as well. Set `gracefulShutdown` to less, like `8000`, so that the server exits before Cloud Run kills it.
- **WebSockets work without configuration**, but Cloud Run ends a connection when the service's request timeout is over. See [Google's page on WebSockets](https://docs.cloud.google.com/run/docs/triggering/websockets) for the timeout, and [`@bartokjs/ws`](https://github.com/bartokjs/bartokjs/tree/main/packages/ws) for the package.

## What Google's front end does

Google's front end is in front of every instance. This is what it can do to requests and responses:

- **A response without a `Content-Type` gets `text/html`.**
- **A streamed body that fails after its first chunk can end normally.** The app breaks its connection to the front end, and the front end ends the response as it ends a complete one. So the client can't tell that the body is incomplete. The error is reported as on any server.
- **A response can reach the client uncompressed**, whatever the client accepts. Add [`compress()`](reference/compress.md) to the app to compress it there. A body that the app compressed is passed on as it is.
- **The app isn't notified when a client disconnects.** The request's `abortSignal` isn't aborted, `aborted` stays `false`, and a streamed body is produced to its end after the client is gone.

Paths and query strings arrive as the client sent them. A response keeps its `Content-Length`, and a streamed body is sent while it's produced.

## Files

Google deploys the whole folder, so a function or a service can serve files from it with `serveStatic()`:

```ts
import { bartok } from "bartokjs";
import { serveStatic } from "bartokjs/static";
import { app } from "./app.ts";

const appWithFiles = bartok()
  .use(app)
  .use(serveStatic(new URL("../public", import.meta.url)));
```

The URL is relative to the file that the code is in. From `src/function.ts`, `../public` is the `public` folder next to `src`.

**Serving files from the instance is a reasonable setup on Cloud Run.** An instance handles many requests at the same time, so a request for a file doesn't need an instance of its own, as it does in a function of AWS Lambda. See [Google's page on concurrency](https://docs.cloud.google.com/run/docs/about-concurrency) for the setting. A 1st gen function is different: An instance there handles one request at a time, according to [Google's comparison of the two](https://docs.cloud.google.com/run/docs/functions/comparison), so a site's files belong on a CDN.

Cloud Run has no CDN, though. Every file is sent from the service's region, and nothing caches it on the way. For a site with a lot of traffic, or with visitors far from that region, Google has two ways to put the files on a CDN:

- **[Firebase Hosting](https://firebase.google.com/docs/hosting/cloud-run)** serves a folder of files from its CDN, and its rewrite rules send the other paths to the Cloud Run service. A request that goes through Firebase Hosting has 60 seconds to respond, according to that page.
- **An external Application Load Balancer with [Cloud CDN](https://docs.cloud.google.com/cdn/docs/setting-up-cdn-with-serverless)** can send the files' paths to a Cloud Storage bucket and everything else to the service.

Both are proxies in front of the app. See [Scheme, host, and client address](#scheme-host-and-client-address) for the `proxy` option.

## Uploads

**Store uploaded files in a bucket, not on the instance's disk.** An instance's file system is in memory, according to [Cloud Run's container contract](https://docs.cloud.google.com/run/docs/container-contract): A file that's written there uses the instance's memory, other instances don't have it, and it's gone when the instance stops. [`s3Storage()`](reference/forms.md#storing-uploaded-files) works with any S3-compatible service.

**A request can't be larger than 32 MiB over HTTP/1**, according to [Cloud Run's quotas](https://docs.cloud.google.com/run/quotas). In a function, every body is also read into memory before the app is called. For large files, the browser can send the file to the bucket itself, with a presigned URL that a route of the app creates. [Uploads that go straight to the bucket](recipes/uploads-straight-to-the-bucket.md) shows how.

## An app with pages

An app with [Bartok Pages](https://github.com/bartokjs/bartokjs/tree/main/packages/pages) runs in a function as well. The function has an entry file of its own, which registers the handler where the server entry calls `serve()`:

```ts
// src/entry.function.ts
import { http } from "@google-cloud/functions-framework";
import { bartok } from "bartokjs";
import { createNodeListener } from "bartokjs/node";
import { staticFiles } from "@bartokjs/pages/static";
import { pages } from "./routes.gen.ts";

const handler = bartok()
  .use(staticFiles(new URL("../client", import.meta.url)))
  .use(pages)
  .createHandler();

http("app", createNodeListener(handler, { proxy: 1 }));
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

Pages, their data, server forms with files, mutations, and queries work as they do on a server. A site's `/favicon.ico` and `/robots.txt` are never served unless `IGNORED_ROUTES` is set to an empty string, because the Functions Framework responds to both paths itself.

## Scheme, host, and client address

Google's front end terminates TLS and connects to the instance over HTTP. It reports the scheme in `X-Forwarded-Proto` and the client's address in `X-Forwarded-For`, as [Google's page on request headers](https://docs.cloud.google.com/functions/docs/reference/headers) describes. Without configuration, every request has `http` as its scheme and the front end's address as the client's address. The front end appends the client's address to the `X-Forwarded-For` that the client sent, and it replaces the client's `X-Forwarded-Proto`.

`proxy: 1` in a function and `TRUST_PROXY=1` in a service trust one proxy, which is the front end. If the app has a single public address, you can also set `origin` (`ORIGIN` in a service), which makes the scheme and the host constants. A load balancer in front of Cloud Run adds its own entries to `X-Forwarded-For`, so the number is higher there. [Behind a proxy](behind-a-proxy.md) explains both options, and [Checking what the server sees](behind-a-proxy.md#checking-what-the-server-sees) shows how to verify the number of proxies on a deployment.

## Work after the response

By default, Cloud Run only gives an instance CPU while it handles a request, according to [Google's page on billing settings](https://docs.cloud.google.com/run/docs/configuring/billing-settings). So work that's given to `request.waitUntil()` may not finish once the response has been sent. With instance-based billing (`--no-cpu-throttling`), an instance has CPU for as long as it exists.
