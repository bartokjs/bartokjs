# Cloudflare Workers

**Tested:** The repository's tests run in workerd, the Workers runtime, through Miniflare. They cover a worker that was bundled beforehand ([Bundling](bundling.md)), its bindings, static assets that are served before the worker and after it, and WebSockets in the worker and in a Durable Object. The app in [Plugins on Workers](#plugins-on-workers) was run there by hand, with Miniflare's KV namespaces. The repository's test app was also deployed to a `workers.dev` address on 2026-12-21, as a worker that was bundled beforehand, and its tests ran against that deployment: requests and responses, streamed bodies, static assets, request bodies, cookies and sessions, server-sent events, CORS, `waitUntil()`, a client that disconnects, and a WebSocket in the worker. [On a deployment](#on-a-deployment) lists what Cloudflare's network does in front of a worker. **Not yet tested on a deployment:** a worker that Wrangler bundles from the entry file, bindings (KV, a Durable Object), `caches.default`, and a custom domain.

```ts
// src/worker.ts
import { createCloudflareHandler } from "bartokjs/cloudflare";
import { app } from "./app.ts";

export default {
  fetch: createCloudflareHandler(app.createHandler()),
};
```

```jsonc
// wrangler.jsonc
{
  "name": "my-app",
  "main": "src/worker.ts",
  "compatibility_date": "2026-07-01",
  "compatibility_flags": ["enable_request_signal"],
}
```

```sh
npx wrangler dev      # on your machine, in workerd
npx wrangler deploy
```

- **Wrangler bundles the entry file itself.** `main` can also point to a file that you bundled beforehand, which is what the repository's tests do.
- **`enable_request_signal`** is the compatibility flag that makes a request's `abortSignal` fire when the client disconnects.
- **`nodejs_compat` isn't needed.** Bartok doesn't use any Node API in a worker. Add the flag if one of the app's other dependencies needs it.
- **The client's address and the scheme** come from the platform, and the adapter reads them. There's nothing to configure.

## Bindings

`.use(bindings<Env>())` makes the worker's bindings (KV namespaces, D1 databases, secrets, and so on) available on `ctx.env`:

```ts
import { bartok, json } from "bartokjs";
import { bindings } from "bartokjs/cloudflare";

interface Env {
  NOTES: KVNamespace;
}

export const app = bartok()
  .use(bindings<Env>())
  .get("/notes/{id}", async (ctx) =>
    json({ note: await ctx.env.NOTES.get(ctx.params.id) }),
  );
```

`npx wrangler types` generates the `Env` type from your configuration. Bartok doesn't check that the type matches the actual bindings.

An app that uses `bindings()` only runs on Workers. If the app has to run on other platforms too, check `ctx.request.adapter.name`, and read the bindings from `ctx.request.adapter.env` when it's a worker.

You can store sessions and cached responses in a KV namespace, and cached responses in Cloudflare's own cache as well. [Plugins on Workers](#plugins-on-workers) below shows how.

## Files

A worker has no file system, so `file()` and `serveStatic()` don't work there. Let Cloudflare serve your site's files as the worker's static assets:

```jsonc
"assets": { "directory": "./public" }
```

With this configuration, a request for a file that exists never reaches the worker: None of the app's hooks run for it, so an authentication check in the app doesn't protect the file. [Static assets](reference/adapters.md#static-assets) in the reference shows how to run the app first, and how to pass the requests that no route matches on to the assets.

## WebSockets

[`@bartokjs/ws`](https://github.com/bartokjs/bartok/tree/main/packages/ws) creates WebSocket connections with a `WebSocketPair`, and the worker needs no configuration for it.

In a worker, a connection belongs to the request that created it. Code that sends messages from one client to another, like a chat room, has to run in a Durable Object. There, you call the function that `createCloudflareHandler(handler)` returns in the object's `fetch`, as the worker's `fetch` does, and you pass it the object's `env` and its state instead of the execution context. The package's readme has an example.

## Plugins on Workers

Most plugins need nothing special on a worker. A few are set up differently here, because a worker has no disk and its memory isn't persistent, and because Cloudflare already provides some of what they need. This app has four of them:

```ts
import { bartok, cookie, json, text, type BaseContext } from "bartokjs";
import { cache, kvCacheStore, webCacheStore } from "bartokjs/cache";
import { bindings } from "bartokjs/cloudflare";
import { requestLog } from "bartokjs/log";
import { requestId } from "bartokjs/request-id";
import { KvSessionStore, session } from "bartokjs/session";

interface Env {
  SESSIONS: KVNamespace;
  CACHE: KVNamespace;
}

export const app = bartok()
  .use(bindings<Env>())
  .use(requestId({ from: "cf-ray" }))
  .use(requestLog())
  .use(cookie())
  .use(
    session({
      store: new KvSessionStore<BaseContext & { env: Env }>({
        getStore: (ctx) => ctx.env.SESSIONS,
      }),
      defaultData: { visits: 0 },
      maxAge: 86400,
    }),
  )
  .get("/", (ctx) => text(`Visit ${++ctx.session.data.visits}`))
  .get("/prices", cache({ storage: webCacheStore(), ttl: 60 }), () =>
    json({ at: Date.now() }),
  )
  .get(
    "/rates",
    cache<BaseContext & { env: Env }>({
      storage: (ctx) => kvCacheStore(ctx.env.CACHE),
      ttl: 60,
    }),
    () => json({ at: Date.now() }),
  );
```

- **[`requestId()`](reference/request-id.md)** takes the ID from `cf-ray`, the header that Cloudflare adds to a request that passes through it. Your log lines then have the ID that Cloudflare's own logs have. In workerd on your machine there's no such header, and a request gets a generated ID.
- **[`requestLog()`](reference/request-log.md)** needs no option. It writes a line of JSON to the console, which is what Cloudflare collects when the worker's logs are enabled (`"observability": { "enabled": true }` in the configuration). The `ms` of a line only counts the time that the request spent waiting for something: A worker's clock doesn't advance while its code runs, so a handler that waits for nothing has `"ms":0`.
- **[Sessions](reference/sessions.md)** are in a KV namespace with `KvSessionStore`. The namespace is a binding, which comes with each request, so the store gets it from the context with `getStore`. The type argument of the store says that it reads `ctx.env`, and `bindings<Env>()` has to come before the session, or the app doesn't compile. `UnsafeMemorySessionStore` only keeps sessions within one isolate, and a visitor's next request may reach another isolate.
- **[`cache()`](reference/cache.md)** has two stores here. `webCacheStore()` is Cloudflare's own cache, `caches.default`: It only stores responses, so it can't be used with `computeCached()`, and its content is local to one data center. `kvCacheStore()` is a KV namespace, which every location shares. It's created for each request from the binding, which is why `storage` is a function and `cache` is told the type of the context that it needs. KV stores nothing for less than a minute, and a change can take up to a minute to reach other locations. `memoryCacheStore()` only caches within one isolate.

Three more things are different on Workers, and the app above doesn't show them:

- **A cookie store needs its secret when the module is loaded**, and a worker's secrets are bindings. The `cloudflare:workers` module gives you access to them outside of a request:

  ```ts
  import { env } from "cloudflare:workers";
  import { SignedCookieStore } from "bartokjs/session";

  const keys = await SignedCookieStore.generateKeysFromSecrets([
    env.SESSION_SECRET,
  ]);
  ```

  `npx wrangler types` generates the type of that `env` too.

- **[`rateLimit()`](reference/rate-limit.md) has no store that counts for a whole worker.** `memoryRateLimitStore()` counts in one isolate, so every isolate lets the whole limit through. KV can't count: It has no way to read a number and add to it in one step. `redisRateLimitStore()` needs `ioredis`, `iovalkey`, or `redis` as its client, and none of them was tried in a worker. You can write your own store, which is an object with a single method, `hit()`, and which could count in a Durable Object. The alternative is Cloudflare's rate limiting rules, which run before the worker.
- **Uploads are in memory unless you give `parseFormData()` a storage**, and a worker has 128 MB of memory. `diskStorage()` doesn't work in a worker. [`s3Storage()`](reference/forms.md#storing-uploaded-files) stores them in R2 through its S3 API, with `region: "auto"`, `endpoint: "https://<account>.r2.cloudflarestorage.com"`, and the credentials of an R2 API token.

## What's different

[Cloudflare Workers](reference/adapters.md#cloudflare-workers) in the reference has the full list. In short:

- Files can't be read from a disk.
- There's no `closingSignal`.
- `compileRouteMatcher` doesn't work, because Workers doesn't allow generating code from strings. The default route matcher doesn't generate code. The faster one can be written to a file when the worker is built, with `writeRouteMatcher()` ([A faster matcher](reference/routes.md#a-faster-matcher)).
- `request.waitUntil()` calls the worker's own `waitUntil()`, and it doesn't delay the response.

## On a deployment

This is what the deployed test app showed, on a `workers.dev` address:

- **The worker is told when a client disconnects**, with the `enable_request_signal` flag: The request's `abortSignal` fires, and a body that was being streamed is ended.
- **A response keeps its `Content-Length`**, and a streamed one arrives while it's produced.
- **A response whose body fails halfway looks complete to the client.** On a server, the connection is cut off, and the client can tell. Here, the client gets the part that was sent, and a normal end.
- **The path and the query string arrive as the client sent them**, including a `//` and a `%` that doesn't start an escape in the query. Two things are changed on the way: `.` and `..` segments are resolved, and a space that a client sent without encoding it arrives as `%20`.
- **Some requests never reach the worker.** Cloudflare answers them itself, with a page of its own: a 400 for a path with an invalid escape like `%zz`, for a request without a `Host` header, and for a request line without a path (`CONNECT`, `OPTIONS *`). A request that names another host in its request line gets a 403.
- **Every request has a `cf-ray` header**, and one that the client sent is replaced. So `requestId({ from: "cf-ray" })` can't be given an ID from outside.
- **The client's address can't be forged.** The adapter reads it from `cf-connecting-ip`, and Cloudflare answers a request that brings that header itself with a 403. An `X-Forwarded-For` header from the client reaches the worker as it was sent, so don't read the address from there.
- **A WebSocket in the worker stays open while nothing is sent.** One was left silent for 200 seconds, and it answered the message that came after that. Longer than that wasn't tried.
- **A static asset is sent with `cache-control: public, max-age=0, must-revalidate` and an `ETag`**, so a browser asks again every time and gets a 304 when nothing changed.

## Not verified on a deployment yet

- A worker that Wrangler bundles from the entry file, as this page shows it. The deployed one was bundled beforehand.
- The app in [Plugins on Workers](#plugins-on-workers), with real KV namespaces.
- A WebSocket in a Durable Object.
- What `caches.default` stores for a worker on a `workers.dev` address, and on a custom domain.
- How the lines of `requestLog()` appear in Cloudflare's logs: whether their fields can be searched there, and which level they get.
- `s3Storage()` with R2. It was tested with MinIO and Versity Gateway.
- [`tracing()`](reference/tracing.md) in a worker, and the Redis stores with a client that runs in a worker.
