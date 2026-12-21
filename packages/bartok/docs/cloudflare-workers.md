# Cloudflare Workers

**Tested:** in workerd, the runtime of Workers, through Miniflare, by the tests of the repository: a worker that was bundled beforehand ([bundling.md](bundling.md)), its bindings, static assets that are asked before the worker and after it, and WebSockets in the worker and in a Durable Object. The app of [Plugins on Workers](#plugins-on-workers) was run there by hand, with KV namespaces of Miniflare. **Not yet:** a deployment, and a worker that Wrangler bundles from the entry. What Cloudflare's edge does in front of a worker was not there.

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

- **Wrangler makes one module of the entry by itself.** `main` can also name a file that was bundled beforehand, which is what the tests of the repository run.
- **`enable_request_signal`** is the flag by which the signal of a request says that the client went away.
- **No `nodejs_compat`.** Bartok needs nothing of Node in a worker. Add the flag when something else that the app imports does.
- **The address of the client and the scheme** are the platform's to say, and the adapter takes them from it: nothing is to be set.

## Bindings

What the configuration gives a worker (a KV namespace, a D1 database, a secret) is on the context of every route after `bindings()`:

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

`npx wrangler types` writes the `Env` of a configuration. Nothing checks that the type is right. An app with `bindings()` runs on Workers alone; one that is to run elsewhere too reads them from `ctx.request.adapter.env`, after a look at `adapter.name`.

A KV namespace can keep sessions and what is cached, and the platform's own cache can keep the second: [Plugins on Workers](#plugins-on-workers) below shows how.

## Files

A worker has no disk, so `file()` and `serveStatic()` are not for it. The files of a site are given to Cloudflare, as the static assets of the worker:

```jsonc
"assets": { "directory": "./public" }
```

As this stands, a request for a file that is there never reaches the worker: no hook of the app runs for it, and a guard in the app does not guard it. To have the app asked first, and to hand on what no route takes, see [Static assets](reference/adapters.md#static-assets) in the reference.

## WebSockets

[`@bartokjs/ws`](https://github.com/bartokjs/bartok/tree/main/packages/ws) makes them, with a `WebSocketPair`, and the worker needs nothing for it. A connection of a worker belongs to the request that made it, so what sends from one client to another runs in a Durable Object: `createCloudflareHandler(handler)` is called in the object's `fetch` as it is in the worker's, with the object's `env` and its state in the place of the context. The readme of the package has the entry.

## Plugins on Workers

Most plugins need nothing special on a worker. A few are set up differently here, because a worker has no memory or disk that outlives it, and because Cloudflare already provides some of what they need. This app has four of them:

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

- **[`requestId()`](reference/a-request-id.md)** takes the ID from `cf-ray`, the header that Cloudflare adds to a request that passes through it. Your log lines then have the ID that Cloudflare's own logs have. In workerd on your machine there's no such header, and a request gets a generated ID.
- **[`requestLog()`](reference/a-log.md)** needs no option. It writes a line of JSON to the console, which is what Cloudflare collects when the worker's logs are enabled (`"observability": { "enabled": true }` in the configuration). The `ms` of a line only counts the time that the request spent waiting for something: A worker's clock doesn't advance while its code runs, so a handler that waits for nothing has `"ms":0`.
- **[Sessions](reference/sessions.md)** are in a KV namespace with `KvSessionStore`. The namespace is a binding, which comes with each request, so the store gets it from the context with `getStore`. The type argument of the store says that it reads `ctx.env`, and `bindings<Env>()` has to come before the session, or the app doesn't compile. `UnsafeMemorySessionStore` keeps the sessions of one isolate, and a visitor's next request may reach another one.
- **[`cache()`](reference/a-cache.md)** has two stores here. `webCacheStore()` is Cloudflare's own cache, `caches.default`: It only stores responses, so it isn't for `computeCached()`, and what it stores is local to one data center. `kvCacheStore()` is a KV namespace, which every location shares. It's created for each request from the binding, which is why `storage` is a function and `cache` is told the type of the context that it needs. KV stores nothing for less than a minute, and a change can take up to a minute to reach other locations. `memoryCacheStore()` is the cache of one isolate.

Three more things are different, and aren't in the app:

- **A cookie store needs its secret when the module is loaded**, and a worker's secrets are bindings. `cloudflare:workers` has them outside of a request:

  ```ts
  import { env } from "cloudflare:workers";
  import { SignedCookieStore } from "bartokjs/session";

  const keys = await SignedCookieStore.generateKeysFromSecrets([
    env.SESSION_SECRET,
  ]);
  ```

  `npx wrangler types` writes the type of that `env` too.

- **[`rateLimit()`](reference/a-rate-limit.md) has no store that counts for a whole worker.** `memoryRateLimitStore()` counts in one isolate, so every isolate lets the whole limit through. KV can't count: It has no way to read a number and add to it in one step. `redisRateLimitStore()` needs `ioredis`, `iovalkey`, or `redis` as its client, and none of them was tried in a worker. A store of your own is an object with one method, `hit()`, which could count in a Durable Object. Cloudflare's rate limiting rules, which run before the worker, are the other way.
- **Uploads are in memory unless you give `parseFormData()` a storage**, and a worker has 128 MB of it. `diskStorage()` isn't for a worker. [`s3Storage()`](reference/forms.md#files-that-are-not-to-be-in-memory) stores them in R2 through its S3 API, with `region: "auto"`, `endpoint: "https://<account>.r2.cloudflarestorage.com"`, and the credentials of an R2 API token.

## What is different

The whole list is under [Cloudflare Workers](reference/adapters.md#cloudflare-workers) in the reference. In short: no file from a disk, no `closingSignal`, and no `compileRouteMatcher`, since a worker cannot make code of strings: the default matcher of routes needs none, and the faster one can be written into a file when the worker is built (`writeRouteMatcher()`, [A faster matcher](reference/routes.md#a-faster-matcher)). `request.waitUntil()` is the worker's own, and does not hold the response back.

## To be seen on a deployment

- What the edge does with a request whose first line is no URL, before the worker is asked.
- Whether a client that goes away is told to the worker as it is in workerd.
- What the edge keeps of a static asset, and for how long.
- A WebSocket through the edge: the handshake, and how long a connection is kept in a worker and in a Durable Object.
- Whether every request has a `cf-ray`, and what the edge does with one that a client sent.
- What `caches.default` stores for a worker on a `workers.dev` address, and on a domain of your own.
- The lines of `requestLog()` in Cloudflare's logs: whether the fields of a line can be searched there, and its level.
- `s3Storage()` against R2. It was run against MinIO and Versity Gateway.
- [`tracing()`](reference/tracing.md) in a worker, and the stores for Redis with a client that runs in one.
