# Cloudflare Workers

```ts
// src/worker.ts
import { createCloudflareHandler } from "bartokjs/cloudflare";
import { app } from "./app.ts";

export default {
  fetch: createCloudflareHandler(app),
};
```

```ts
// cloudflare.config.ts
import { defineConfig } from "cf/config";
import * as entrypoint from "./src/worker.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "my-app",
    compatibilityDate: "2026-12-01",
    entrypoint,
  },
});
```

```sh
npx cf dev      # on your machine, in workerd
npx cf deploy
```

- **`cf` is Cloudflare's CLI, and it builds the worker with Vite.** `npx cf init` creates a project: a `cloudflare.config.ts`, a `vite.config.ts` with Cloudflare's plugin for Vite, a `tsconfig.json`, and a worker in `src/index.ts`. Replace that worker with yours, or name your own file in the configuration.
- **The configuration imports the entry file with the attribute `type: "cf-worker"`.** `cf` takes the file's path and the types of its exports from that import, and it doesn't run the file.
- **A request's `abortSignal` fires when the client disconnects**, with a compatibility date of 2026-11-17 or later. With an earlier date, it needs a flag: `compatibilityFlags: ["enable_request_signal"]`.
- **`nodejs_compat` isn't needed.** Bartok doesn't use any Node API in a worker. Add the flag if one of the app's other dependencies needs it.
- **The client's address and the scheme** come from the platform, and the adapter reads them. There's nothing to configure.
- **A project that uses Wrangler** has a `wrangler.jsonc` in place of the `cloudflare.config.ts`, and no Vite. [With Wrangler](#with-wrangler) below has what's different there.

## Bindings

The configuration declares the worker's bindings (KV namespaces, D1 databases, secrets, and so on):

```ts
// cloudflare.config.ts
import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/worker.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "my-app",
    compatibilityDate: "2026-12-01",
    entrypoint,
    env: {
      NOTES: bindings.kv(),
    },
  },
});
```

`.use(bindings<Env>())` makes them available on `ctx.env`:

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

`npx cf workers types` generates the `Env` type from your configuration, as a global type, so you can leave the interface out. Bartok doesn't check that the type matches the actual bindings.

`cf deploy` creates a KV namespace that the configuration declares and your account doesn't have yet.

An app that uses `bindings()` only runs on Workers. If the app has to run on other platforms too, check `ctx.request.adapter.name`, and read the bindings from `ctx.request.adapter.env` when it's a worker.

You can store sessions and cached responses in a KV namespace, and cached responses in Cloudflare's own cache as well. [Plugins on Workers](#plugins-on-workers) below shows how.

## Files

A worker has no file system, so `file()` and `serveStatic()` don't work there. Cloudflare serves your site's files as the worker's static assets instead. Those are the files in the project's `public` folder: Vite copies them into the build, and there's nothing to configure.

A request for a file that exists never reaches the worker: None of the app's hooks run for it, so an authentication check in the app doesn't protect the file. [Static assets](reference/adapters.md#static-assets) in the reference shows how to run the app first, and how to pass the requests that no route matches on to the assets.

## WebSockets

[`@bartokjs/ws`](https://github.com/bartokjs/bartokjs/tree/main/packages/ws) creates WebSocket connections with a `WebSocketPair`, and the worker needs no configuration for it.

In a worker, a connection belongs to the request that created it. Code that sends messages from one client to another, like a chat room, has to run in a Durable Object. The object's class extends Cloudflare's `DurableObject`. In its `fetch`, you call the function that `createCloudflareHandler(handler)` returns, as the worker's `fetch` does, and you pass it the object's `env` and its state (`this.env` and `this.ctx`) instead of the execution context. The package's readme has an example.

## Plugins on Workers

Most plugins need nothing special on a worker. A few are set up differently here, because a worker has no disk and its memory isn't persistent, and because Cloudflare already provides some of what they need. This app has four of them:

```ts
import { bartok, json, text, type BaseContext } from "bartokjs";
import { cookie } from "bartokjs/cookie";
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

- **[`requestId()`](reference/request-id.md)** takes the ID from `cf-ray`, the header that Cloudflare adds to a request that passes through it. Your log lines then have the ID that Cloudflare's own logs have, the ray ID. Those logs name it `rayId`, and what they name `requestId` is another ID, of their own. The `cf-ray` header of the response has the code of the data center after it (`…-FRA`), and the request's header doesn't. In workerd on your machine there's no such header, and a request gets a generated ID.
- **[`requestLog()`](reference/request-log.md)** needs no option. It writes a line of JSON to the console, which is what Cloudflare collects when the worker's logs are enabled (`observability: { enabled: true }` in the configuration). Cloudflare reads the JSON, so the fields of a line (`status`, `route`, `ms`, and the others) are fields of the log entry, and you can filter by them in the dashboard. The `ms` of a line only counts the time that the request spent waiting for something: A worker's clock doesn't advance while its code runs, so a handler that waits for nothing has `"ms":0`.
- **[Sessions](reference/sessions.md)** are in a KV namespace with `KvSessionStore`. The namespace is a binding, which comes with each request, so the store gets it from the context with `getStore`. The type argument of the store says that it reads `ctx.env`, and `bindings<Env>()` has to come before the session, or the app doesn't compile. `UnsafeMemorySessionStore` only keeps sessions within one isolate, and a visitor's next request may reach another isolate.
- **[`cache()`](reference/cache.md)** has two stores here. `webCacheStore()` is Cloudflare's own cache, `caches.default`: It only stores responses, so it can't be used with `computeCached()`, and its content is local to one data center. `kvCacheStore()` is a KV namespace, which every location shares. It's created for each request from the binding, which is why `storage` is a function and `cache` is told the type of the context that it needs. KV stores nothing for less than a minute, and a change can take up to a minute to reach other locations. `memoryCacheStore()` only caches within one isolate.

Three more things are different on Workers, and the app above doesn't show them:

- **A cookie store needs its secret when the module is loaded**, and a worker's secrets are bindings (`SESSION_SECRET: bindings.secret()` in the configuration). The `cloudflare:workers` module gives you access to them outside of a request:

  ```ts
  import { env } from "cloudflare:workers";
  import { SignedCookieStore } from "bartokjs/session";

  const keys = await SignedCookieStore.generateKeysFromSecrets([
    env.SESSION_SECRET,
  ]);
  ```

  `npx cf workers types` generates the type of that `env` too.

- **[`rateLimit()`](reference/rate-limit.md) has no store that counts for a whole worker.** `memoryRateLimitStore()` counts in one isolate, so every isolate lets the whole limit through. KV can't count: It has no way to read a number and add to it in one step. `redisRateLimitStore()` needs `ioredis`, `iovalkey`, or `redis` as its client, and those are libraries for Node. You can write your own store, which is an object with a single method, `hit()`, and which could count in a Durable Object. The alternative is Cloudflare's rate limiting rules, which run before the worker.
- **Uploads are in memory unless you give `parseFormData()` a storage**, and a worker has 128 MB of memory. `diskStorage()` doesn't work in a worker. [`s3Storage()`](reference/forms.md#storing-uploaded-files) stores them in R2 through its S3 API, with `region: "auto"`, `endpoint: "https://<account>.r2.cloudflarestorage.com"`, and the credentials of an R2 API token.

## With Wrangler

Wrangler is Cloudflare's other CLI. It reads a `wrangler.jsonc` in place of the `cloudflare.config.ts`, and it bundles the worker itself, without Vite:

```jsonc
// wrangler.jsonc
{
  "name": "my-app",
  "main": "src/worker.ts",
  "compatibility_date": "2026-12-01",
  "assets": { "directory": "./public" },
  "kv_namespaces": [{ "binding": "NOTES" }],
}
```

```sh
npx wrangler dev      # on your machine, in workerd
npx wrangler deploy
```

- **`main` can also point to a file that you bundled beforehand** ([Bundling](bundling.md)).
- **The static assets need the name of their folder**, `assets.directory`. Wrangler doesn't take the `public` folder by itself.
- **The other options of this page have these names there:** `"compatibility_flags": ["enable_request_signal"]`, `"observability": { "enabled": true }`, and for the assets `"binding": "ASSETS"`, `"run_worker_first": true`, and `"not_found_handling"`.
- **`npx wrangler types` generates the `Env` type.**
- **`wrangler deploy` creates a KV namespace that has no `id`**, and it writes the ID into the file.
- **A Durable Object is a binding there.** The configuration names the class and a migration for it, `"durable_objects": { "bindings": [{ "name": "ROOM", "class_name": "Room" }] }` and `"migrations": [{ "tag": "v1", "new_sqlite_classes": ["Room"] }]`, and the worker reaches the object as `env.ROOM`.
- **`npx cf migrate` turns a Wrangler project into a `cf` project.** It writes the `cloudflare.config.ts` from the `wrangler.jsonc`. The project keeps Wrangler's bundler, and the worker's code stays as it is.

## What's different

[Cloudflare Workers](reference/adapters.md#cloudflare-workers) in the reference has the full list. In short:

- Files can't be read from a disk.
- There's no `closingSignal`.
- `compileRouteMatcher` doesn't work, because Workers doesn't allow generating code from strings. The default route matcher doesn't generate code. The faster one can be written to a file when the worker is built, with `writeRouteMatcher()` ([A faster matcher](reference/routes.md#a-faster-matcher)).
- `request.waitUntil()` calls the worker's own `waitUntil()`, and it doesn't delay the response.

## What Cloudflare's network does

Cloudflare's network is in front of every deployed worker, and `cf dev` runs the worker without it. This is what the network does to requests and responses:

- **The worker is told when a client disconnects**: The request's `abortSignal` fires, and a body that's being streamed is ended. The worker's invocation ends then. A streamed response that has something to release should release it in a listener on `ctx.request.abortSignal`, and pass work that takes longer to `ctx.request.waitUntil()`. See [Cloudflare's documentation of `Request`](https://developers.cloudflare.com/workers/runtime-apis/request/) for the signal.
- **A response keeps its `Content-Length`**, and a streamed one arrives while it's produced.
- **Cloudflare compresses responses**, with Zstandard, Brotli, or gzip, as the client accepts and for the content types that it compresses, so the app doesn't need [`compress()`](reference/compress.md). A streamed response is compressed too, and still arrives while it's produced. A response with `Cache-Control: no-transform` is left alone, and so are server-sent events. A compressed response can arrive with a weak `ETag` where the app sent a strong one. A body that the app compressed itself, with a `Content-Encoding` header, is passed on as it is. See [Content compression](https://developers.cloudflare.com/speed/optimization/content/compression/) in Cloudflare's docs for the content types and for what a zone can change.
- **A response whose body fails halfway looks complete to the client.** On a server, the connection is cut off, and the client can tell. Here, the client gets the part that was sent, and a normal end.
- **The path and the query string arrive as the client sent them**, including a `//` and a `%` that doesn't start an escape in the query. Two things are changed on the way: `.` and `..` segments are resolved, and a space that a client sent without encoding it arrives as `%20`.
- **Some requests never reach the worker.** Cloudflare answers them itself, with a page of its own: a 400 for a path with an invalid escape like `%zz`, for a request without a `Host` header, and for a request line without a path (`CONNECT`, `OPTIONS *`). A request that names another host in its request line gets a 403.
- **Every request has a `cf-ray` header**, and one that the client sent is replaced. So `requestId({ from: "cf-ray" })` can't be given an ID from outside.
- **The client's address can't be forged.** The adapter reads it from `cf-connecting-ip`, and Cloudflare answers a request that brings that header itself with a 403. An `X-Forwarded-For` header from the client reaches the worker as it was sent, so don't read the address from there.
- **A WebSocket in the worker stays open while nothing is sent**, for 200 seconds at least.
- **A static asset is sent with `cache-control: public, max-age=0, must-revalidate` and an `ETag`**, so a browser asks again every time and gets a 304 when nothing changed. An HTML file can arrive without the `ETag`, and a browser then downloads it again every time. A `workers.dev` address sends HTML without one. On a custom domain, a zone setting that rewrites HTML can remove it. [ETag headers](https://developers.cloudflare.com/cache/reference/etag-headers/) in Cloudflare's docs names such settings.
