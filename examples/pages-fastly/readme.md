# Bartok Pages on Fastly Compute

A small app with pages, rendered with React, that runs as a Fastly Compute service. Vite builds it with [vite-plugin-fastly](https://github.com/cyco130/vite-plugin-fastly), which also runs the service in Fastly's local server during development. A Compute service has no file system, so [Fastly's static publisher](https://github.com/fastly/compute-js-static-publish) puts the client build's files into a KV Store, and the service serves them from there. The app is a link shortener that only lists its links.

```sh
pnpm install
pnpm dev
```

With pnpm 12, a plain `pnpm install` ends with `ERR_PNPM_IGNORED_BUILDS`: `@fastly/js-compute` and `esbuild` have install scripts, and pnpm runs one only when the project allows it. The script of `@fastly/js-compute` downloads Wasmtime, which Fastly's compiler runs. `pnpm install --allow-build=@fastly/js-compute --allow-build=esbuild` allows both, and writes that choice into a `pnpm-workspace.yaml`.

`pnpm dev` starts Vite's development server on port 5173. It needs the [Fastly CLI](https://www.fastly.com/documentation/reference/cli/), and it doesn't need a Fastly account.

| Page            | What it shows                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------ |
| `/`             | A prerendered page. The build renders it once, and the service serves it from the KV Store.      |
| `/links`        | A page that the service renders for every request, with a filter that runs in the browser.       |
| `/links/{slug}` | A page with a parameter. For a slug that doesn't exist, it's a 404 with the page's own boundary. |
| Any other path  | A 404 from the catch-all page.                                                                   |

- `vite.config.ts` has three plugins: React's, `fastly()`, and `pages()` from `@bartokjs/react/vite`. It also has two settings that keep React under the memory limit of Fastly's local server.
- `src/entry.fastly.ts` is the service. It's a Bartok app that uses the pages. The built service looks for a file in the KV Store before it runs the app, and sets the file's `cache-control`.
- `src/entry.client.tsx` is the browser entry. It hydrates the page that the server rendered.
- `src/routes` has the pages and the root layout. `pages()` generates `src/routes.gen.ts` and `src/routes.client.gen.ts` from them. Both are committed.
- `src/links.ts` has the links, which stand in for a database.
- `public/robots.txt` is a file that's served as it is.
- `fastly.toml` describes the service and its KV Store. `static-publish.rc.js` and `publish-content.config.js` configure the static publisher: the KV Store's name, the folder to publish, and how a path is matched to a file.

## Build and preview

```sh
pnpm build
pnpm preview
```

`pnpm build` runs three steps:

1. Vite builds the browser's files into `dist/client` and the service into `dist/server`, and the plugin compiles the service to `dist/server/app.wasm`.
2. The build prerenders the home page. It publishes the client build's files to a KV Store on your machine, starts the compiled service in Fastly's local server on port 4173, requests `/` and the page's data, and writes both into `dist/client`. Add a path to `prerender` in `vite.config.ts` to prerender another page.
3. The static publisher publishes `dist/client` again, with the prerendered page.

`pnpm preview` runs the compiled service in Fastly's local server, on port 7676.

The service sends each kind of file with its own `cache-control`: The files in `/_app/assets` are immutable, the prerendered home page and its data are revalidated on every request, and `robots.txt` is cached for an hour. The static publisher compresses every file with Brotli and gzip when it publishes, and the service adds `vary: accept-encoding` to a file's response.

## Deploy

```sh
pnpm build
fastly compute pack -w ./dist/server/app.wasm
fastly compute deploy
FASTLY_API_TOKEN=$(fastly auth token) pnpm exec compute-js-static-publish publish-content
```

The first `fastly compute deploy` creates the service and the KV Store that `fastly.toml` declares. The service responds with a 500 until the files are published, so the availability check that ends the first deploy fails after some seconds. The service is deployed all the same, and `--status-check-off` skips the check. `publish-content` uploads the client build's files to that KV Store, and it needs a Fastly API token that can write to it. After a new build, deploy the service and publish the files again: The service names the client build's files by the hashes in their names.

The two steps aren't atomic. Between them, the new service names files that the KV Store doesn't have yet, so a page can load without its scripts and styles for a moment. The static publisher's collections close that gap: Publish each build to a collection of its own (`--collection-name`) before you deploy, and have the service read that collection (`setActiveCollectionName()`).

[Bartok Pages' documentation](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/README.md) covers pages, layouts, and the plugin's options, and [Fastly Compute](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/fastly-compute.md) explains what a service can't do and what Fastly does to requests and responses.

`pnpm test` type-checks the app.
