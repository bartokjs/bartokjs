# Bartok Pages on Cloudflare Workers

A small app with pages, rendered with React, that runs as a Cloudflare Worker. Vite builds it with [Cloudflare's Vite plugin](https://developers.cloudflare.com/workers/vite-plugin/), which also runs the worker in workerd during development. The app is a link shortener that only lists its links, so there's nothing to set up.

```sh
pnpm install
pnpm dev
```

With pnpm 12, a plain `pnpm install` ends with `ERR_PNPM_IGNORED_BUILDS`: `workerd` has an install script, and pnpm runs one only when the project allows it. Everything is installed by then, and workerd works without its script. `pnpm install '--allow-build=!workerd'` writes that choice into a `pnpm-workspace.yaml`, and the error doesn't come back.

`pnpm dev` starts Vite's development server on port 5173.

| Page            | What it shows                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------ |
| `/`             | A prerendered page. The build renders it once, and Cloudflare serves it as a static asset.       |
| `/links`        | A page that the worker renders for every request, with a filter that runs in the browser.        |
| `/links/{slug}` | A page with a parameter. For a slug that doesn't exist, it's a 404 with the page's own boundary. |
| Any other path  | A 404 from the catch-all page.                                                                   |

- `vite.config.ts` has three plugins: React's, `pages()` from `@bartokjs/react/vite`, and Cloudflare's. The worker's name, entry file, and compatibility date are in Cloudflare's plugin's `config` option.
- `src/entry.worker.ts` is the worker. It's a Bartok app that uses the pages, and `createCloudflareHandler()` makes its `fetch` handler.
- `src/entry.client.tsx` is the browser entry. It hydrates the page that the server rendered.
- `src/routes` has the pages and the root layout. `pages()` generates `src/routes.gen.ts` and `src/routes.client.gen.ts` from them. Both are committed.
- `src/links.ts` has the links, which stand in for a database.
- `public/robots.txt` is a file that's served as it is.

## Build and deploy

```sh
pnpm build
pnpm preview              # the built worker, in workerd
npx cf deploy --prebuilt
```

`pnpm build` builds the worker and the browser's files into `.cloudflare/output`. Then it prerenders the home page: It starts `vite preview` on port 4173, requests `/` and the page's data, and writes both into the static assets. Add a path to `prerender` in `vite.config.ts` to prerender another page.

Cloudflare serves a static asset before it invokes the worker. So the home page, `robots.txt`, and the files in `/_app/assets` never reach the worker. `headersFile: true` in `vite.config.ts` writes a `_headers` file that makes the files in `/_app/assets` immutable, since each has a hash of its content in its name. Cloudflare sends the other assets with `cache-control: public, max-age=0, must-revalidate` and an `ETag`. The home page is the exception on a `workers.dev` address: Cloudflare sends an HTML file without an `ETag` there.

[Bartok Pages' documentation](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/README.md) covers pages, layouts, and the plugin's options, and [Cloudflare Workers](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/cloudflare-workers.md) explains bindings and what Cloudflare's network does to requests and responses.

`pnpm test` type-checks the app.
