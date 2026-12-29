# Bartok on Cloudflare Workers

A small API that runs as a Cloudflare Worker: a link shortener that only reads its links, so there's nothing to set up. [`cf`](https://developers.cloudflare.com/workers/), Cloudflare's CLI, builds the worker with Vite and runs it in workerd on your machine.

```sh
pnpm install
pnpm dev
```

With pnpm 12, a plain `pnpm install` ends with `ERR_PNPM_IGNORED_BUILDS`: `workerd` has an install script, and pnpm runs one only when the project allows it. Everything is installed by then, and workerd works without its script. `pnpm install '--allow-build=!workerd'` writes that choice into a `pnpm-workspace.yaml`, and the error doesn't come back.

`pnpm dev` prints the address of the local worker.

```sh
curl localhost:5173/
curl localhost:5173/links
curl -i localhost:5173/docs
```

| Route         | What it does                                                       |
| ------------- | ------------------------------------------------------------------ |
| `GET /`       | Returns a line of text with the name of the adapter.               |
| `GET /links`  | Lists the links as JSON.                                           |
| `GET /{slug}` | Redirects to the link's URL, or returns a 404 for an unknown slug. |

- `src/app.ts` is the app, and `src/links.ts` has its links.
- `src/worker.ts` is the worker. `createCloudflareHandler()` makes its `fetch` function from the app.
- `cloudflare.config.ts` names the worker, its entry file, and its compatibility date. A binding, such as a KV namespace, goes there too.
- `vite.config.ts` has Cloudflare's Vite plugin.

## Deploy

```sh
pnpm run deploy
```

`cf deploy` builds the worker and deploys it to your Cloudflare account. It asks you to log in the first time.

[Cloudflare Workers](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/cloudflare-workers.md) explains bindings, static assets, WebSockets, and what Cloudflare's network does to requests and responses.

`pnpm test` type-checks the app.
