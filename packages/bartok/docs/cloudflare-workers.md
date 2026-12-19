# Cloudflare Workers

**Tested:** in workerd, the runtime of Workers, through Miniflare, by the tests of the repository: a worker that was bundled beforehand ([bundling.md](bundling.md)), its bindings, static assets that are asked before the worker and after it, and WebSockets in the worker and in a Durable Object. **Not yet:** a deployment, and a worker that Wrangler bundles from the entry. What Cloudflare's edge does in front of a worker was not there.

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

A KV namespace can keep [sessions](../readme.md#sessions) and [what is cached](../readme.md#a-cache), and the platform's own cache can keep the second.

## Files

A worker has no disk, so `file()` and `serveStatic()` are not for it. The files of a site are given to Cloudflare, as the static assets of the worker:

```jsonc
"assets": { "directory": "./public" }
```

As this stands, a request for a file that is there never reaches the worker: no hook of the app runs for it, and a guard in the app does not guard it. To have the app asked first, and to hand on what no route takes, see [Static assets](../readme.md#static-assets) in the readme.

## WebSockets

[`@bartokjs/ws`](https://github.com/bartokjs/bartok/tree/main/packages/ws) makes them, with a `WebSocketPair`, and the worker needs nothing for it. A connection of a worker belongs to the request that made it, so what sends from one client to another runs in a Durable Object: `createCloudflareHandler(handler)` is called in the object's `fetch` as it is in the worker's, with the object's `env` and its state in the place of the context. The readme of the package has the entry.

## What is different

The whole list is under [Cloudflare Workers](../readme.md#cloudflare-workers) in the readme. In short: no file from a disk, no `closingSignal`, and no `compileRouteMatcher`, since a worker cannot make code of strings: the default matcher of routes needs none, and the faster one can be written into a file when the worker is built (`writeRouteMatcher()`, [A faster matcher](../readme.md#a-faster-matcher)). `request.waitUntil()` is the worker's own, and does not hold the response back.

## To be seen on a deployment

- What the edge does with a request whose first line is no URL, before the worker is asked.
- Whether a client that goes away is told to the worker as it is in workerd.
- What the edge keeps of a static asset, and for how long.
- A WebSocket through the edge: the handshake, and how long a connection is kept in a worker and in a Durable Object.
