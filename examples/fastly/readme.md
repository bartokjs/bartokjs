# Bartok on Fastly Compute

A small API that runs as a Fastly Compute service: a link shortener that only reads its links, so there's nothing to set up. It needs the [Fastly CLI](https://www.fastly.com/documentation/reference/cli/).

```sh
pnpm install
pnpm dev
```

With pnpm 12, a plain `pnpm install` ends with `ERR_PNPM_IGNORED_BUILDS`: `@fastly/js-compute` and `esbuild` have install scripts, and pnpm runs one only when the project allows it. The script of `@fastly/js-compute` downloads Wasmtime, which Fastly's compiler runs. `pnpm install --allow-build=@fastly/js-compute --allow-build=esbuild` allows both, and writes that choice into a `pnpm-workspace.yaml`.

`pnpm dev` builds the service and runs it in Fastly's local server, on port 7676. It doesn't need a Fastly account.

```sh
curl localhost:7676/
curl localhost:7676/links
curl -i localhost:7676/docs
```

| Route         | What it does                                                       |
| ------------- | ------------------------------------------------------------------ |
| `GET /`       | Returns a line of text with the name of the adapter.               |
| `GET /links`  | Lists the links as JSON.                                           |
| `GET /{slug}` | Redirects to the link's URL, or returns a 404 for an unknown slug. |

- `src/app.ts` is the app, and `src/links.ts` has its links.
- `src/service.ts` is the service. `createFastlyListener()` makes the listener of its `fetch` event from the app.
- `build.ts` bundles the service into one file, with Rolldown. Fastly's compiler, `js-compute-runtime`, compiles that file to WebAssembly.
- `fastly.toml` describes the service, and its `[scripts]` has the build command that the CLI runs.

## Deploy

```sh
pnpm run deploy
```

`fastly compute publish` builds the service and deploys it to your Fastly account. The first time, it creates the service, asks for its domain, and writes the service's ID into `fastly.toml`.

[Fastly Compute](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/fastly-compute.md) explains files, uploads, the features that a service doesn't have, and what Fastly's edge does to requests and responses.

`pnpm test` type-checks the app.
