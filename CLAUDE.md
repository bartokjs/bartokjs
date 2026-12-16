# CLAUDE.md

Project context for Claude Code and other agents. Keep this file focused on things that are **not** obvious from reading the repo — anything you can grep for in five seconds doesn't belong here.

Markdown in this repo is not manually wrapped. Write one paragraph per line and let the editor soft-wrap.

## Layout

- `packages/*` — publishable libraries. Built with tsdown, published to npm.
- `packages/bartok/docs/` — a page for each platform on how to deploy there, shipped in the package (`files`). Each begins with what was tested and where, and ends with what is still to be seen on a deployment: correct both when a platform has been tried. Their snippets were type-checked and run when they were written, and nothing checks them since.
- `packages/uwebsockets` is checked and tested against the core's source beside it, not its build: `paths` in its `tsconfig.json` (the build uses `tsconfig.build.json`, without them), aliases in its `vitest.config.ts`, and a resolve hook (`src/fixture-hooks.mjs`) for the server that its tests start, which serves the app of the core's own adapter suite (`packages/bartok/src/adapter-fetch/suite.ts`). Its `serve()` is made of the core's server base (`@bartokjs/bartok/server-base`, an entry for that) and is tested with the suite that the core tests each of its own with (`packages/bartok/src/serve/suite.ts` and the checks of `fixture-main.ts`, which know it as the runtime `"uwebsockets"`), in a fixture started with the same hook, and with checks of its own (`src/fixture-serve-checks.ts`). uWebSockets.js is installed from GitHub (it is not on npm) and has a binary for each version of Node.
- `packages/ws` is WebSockets, shaped as the server-sent events of the core are. The core knows of them only what an adapter needs: a body that is marked with `UPGRADE` is not sent, and its function is called (the listener for `upgrade` of the Node adapter, `bunWebSocket` of Bun's). Everything else is here, with a driver for each platform, of which only Node's loads the `ws` library, when the first client connects. It is checked and tested against the core's source, as `packages/uwebsockets` is: its tests start a fixture on Node (a resolve hook, `src/fixture-hooks.mjs`), on Bun (which reads the `paths` of its `tsconfig.json`) and on Deno (an import map, `src/fixture-deno.json`), and each runs the same checks with the client of its runtime. `packages/uwebsockets` runs those checks too, in its own tests, against a server of the library. The driver for Cloudflare Workers is tested in `tests/e2e`, in workerd.
- `examples/*` — consumers of the packages. Not published. Designed to be cloned standalone (e.g. via `degit`), so **dependencies on workspace packages must use real version pins, never `workspace:*`**. The `./version` script keeps those pins in sync with the latest package versions; pnpm still links them locally during dev because of `linkWorkspacePackages: true` in [pnpm-workspace.yaml](pnpm-workspace.yaml).
- `tests/*` — private workspace members for tests and benchmarks that span packages. They depend on workspace packages with `workspace:*` and import the built output, so run `pnpm build` first. `tests/speed` compares Bartok with other frameworks; see its readme. `tests/realworld` is the RealWorld (Conduit) API on Bartok with its API tests, and the same API on Fastify (`fastify/`), on Hono (`hono/`) and on Elysia (`elysia/`), which pass the same tests, to compare the four. `tests/integrations` is Bartok with the libraries that it is meant to be used with, mounted as handlers of the Fetch API (Better Auth, a Hono app, GraphQL Yoga), Bartok as a middleware of Express and Connect, `compression` around it, in Connect and as the middleware of `serve()`, and other middleware of Node (`helmet`, `morgan`, `express-rate-limit`, `serve-static`, `http-proxy-middleware`) as the middleware of `serve()`, on HTTP/2 too, pino as the logger of the request log, `tracing()` with the API and the SDK of OpenTelemetry (`opentelemetry.test.ts`; the core's own tests of it have a made-up API), and what the readme's sections on testing and on tokens say, as tests (`testing.test.ts`, and `tokens.test.ts`, with jose for the JWT: correct each together with its section); its tests start servers with `serve()`, and `pnpm run on-bun` runs them on Bun's server. `tests/e2e` has what needs a tool or a platform to run, in two kinds. The suite of the core's adapters in workerd (through Miniflare) and the Fastly adapter in Viceroy run the core's source, by relative path. The testbed (`src/testbed`, ported from Hattip's) is one app with an entry for each platform and tests that use `fetch` and a `WebSocket` alone: it names the package as a program does and runs what was built, on every platform that can be started locally, or against a deployment with `TEST_HOST` and `TEST_PLATFORM`. What is deployed has a build and the configuration of its platform's tool in `deploy/` (`pnpm run build-for <platform>`); nothing deploys by itself, and what a deployed platform is said to lack in `src/testbed/platforms.ts` is a guess until the tests have run there. See its readme. Its `tsconfig.json` has `paths` to the core's source for the checker alone; Bun and Rolldown read those when they run or bundle, so both are given `tsconfig.run.json` in its place. `platform-types/` there is checked by itself (`test:typecheck-platforms`), with the types of Node, Bun and Deno together and against the types that were built: the third argument of the `serve()` of a runtime is typed by the runtime's own types where a program has them, and every other package here is checked without Bun's and Deno's.
- `playground/` — a place to try ideas for rendering pages on Bartok (a page with its data route, layouts, client-side navigation), which may become packages of their own. A private workspace member that depends on the packages with `workspace:*`. A Vite app run through vavite (the server entry runs inside Vite's dev server), rendered with Preact. What is being tried is in `src/lib/`; the rest is a small app that uses it. `src/lib/vite/` has plugins for Vite that the app does not use yet, with tests that run them in a Vite of their own: the playground's `vitest.config.ts` is there so that the tests do not load the app's `vite.config.ts`. Unlike everything else here it is bundled, so its `tsconfig.json` has the DOM and JSX. See its readme.
- `packages/_template/` and `examples/_template/` — scaffolds. They're real workspace members named `@<projname>/template-package` and `@<projname>/template-example` (both `private: true`) so Renovate keeps their deps current. Both `src/` files are stubs (a single `console.log`) — they don't import or export anything, on purpose: a real working consumer would break the moment the package's API changes. The example template still **declares** a dep on the main published package (`@<projname>/<pkg>`) — `init` rewrites this dep when bootstrapping — so degit-cloned starters arrive with the dep wired up. Common scripts (`dev`/`build`/`test`/`ci`) filter the templates out via `!@<projname>/template-*` so they don't fan into normal work.

The root `readme.md` is a symlink into the primary package's readme. Edit the symlink target, not the symlink.

## Adding a new package

1. Copy `packages/_template` to `packages/<name>`.
2. In its `package.json`: rename `@<projname>/template-package` to `@<projname>/<name>`, drop `"private": true`, and update `description`/`keywords`/`repository` (repoint `repository.directory` to `packages/<name>`).
3. In its `readme.md`: resolve the `# TODO: package title` heading and the `TODO:` description paragraph.
4. `pnpm install` from the root.

Claude Code users: `/new-package <name>` does all of this in one step.

Do not start a new package by copying an existing one — `_template` is the canonical scaffold and stays current.

**Naming convention:** every package is scoped under `@<projname>/`, where `<projname>` is the npm scope / project name. `init` takes two args — `./init <projname> <pkg>` — and creates the first package as `@<projname>/<pkg>`; by convention `<pkg>` is often the same as `<projname>` (`./init acme acme` → `@acme/acme`), but it doesn't have to be (`./init acme core` → `@acme/core`). Bare unscoped names are avoided because they're rarely available on npm. Don't introduce a bare-named package without a good reason.

## Stack invariants

These are deliberate. Don't change them without a reason.

- **ESM only.** No CJS output, no `"type": "commonjs"`. tsdown is configured for `format: ["esm"]` and `platform: "node"`.
- **Strict TS** with `nodenext` module resolution, `noUncheckedIndexedAccess`, and `noImplicitOverride`.
- **Relative imports use `.ts` extensions**, not `.js`. Lint enforces this; tsconfigs allow it via `allowImportingTsExtensions`. The point is that source runs natively under Node's TS support and Deno, no transpile step required.
- **Tabs, 80 cols.** Markdown and `package.json` use 2-space indent (see [.prettierrc](.prettierrc)). Don't reformat with spaces.
- **Node**: published source in `packages/*/src/` targets the lowest `engines.node` major (every LTS plus every Current Node release that's still maintained upstream). Dev tooling, build configs, and scripts (e.g. `init`, `tsdown.config.ts`) can assume the latest minor of the most recent LTS — features that landed in recent LTS minors are fair game there; Current-only features aren't. Off-limits inside `packages/*/src/`.
- **ESLint config** comes from `@cyco130/eslint-config/node`. Lint rules live there, not in-repo.

## Commands

Run from the repo root unless noted.

- `pnpm dev` — watch-build all packages in parallel.
- `pnpm build` — build all packages.
- `pnpm test` — runs every script matching `test:*` (uses pnpm's `/^test:/` pattern syntax). Adding a new `test:foo` script auto-joins the suite — no test runner registry to update.
- `pnpm run ci` — per-package CI script (each package decides what its CI pipeline runs). Note: bare `pnpm ci` is the clean-install command, not this script.
- `pnpm format` — Prettier write across the repo.

Inside a package, `pnpm test` similarly fans out to `test:unit` (vitest), `test:typecheck` (`tsc --noEmit`), `test:lint` (eslint), and `test:package` (publint).

The tests of the S3 storage run against an S3 in memory (`packages/bartok/src/s3-storage/fake-s3.ts`). To run them against real S3-compatible services as well, name those in the environment variable `BARTOK_TEST_S3`, as JSON: its shape is at the top of `packages/bartok/src/s3-storage/fixture-main.ts`. They have been run against MinIO and Versity Gateway.

The store of the rate limiter for Redis or Valkey (`packages/bartok/src/rate-limit/redis-store.ts`) counts with a script, which made-up clients cannot run. Its tests run the checks of every store (`store-checks.ts`) against a database that is named in `BARTOK_TEST_REDIS` as `host:port`, through a client of their own (`fixture-resp.ts`), and are skipped without it. They have been run against Redis 7.4 in Docker (`docker run -p 127.0.0.1::6379 redis`).

The core's own tests need nothing but a runtime: what needs a tool is in `tests/e2e`. There the adapter for Cloudflare Workers is tested inside workerd, through Miniflare: the suite of the Fetch adapters runs against a worker (`src/cloudflare/worker.ts`) that `src/cloudflare/runner.ts` bundles and starts. The same runner starts the worker of the cache's tests (`src/cloudflare/cache-worker.ts`), where the store of the Web Cache API has the platform's own `caches`. And the worker of the tests of static assets (`src/cloudflare/assets-worker.ts`), which it gives the folder `src/cloudflare/assets/` as its assets, with the binding `ASSETS`, asked before the worker or after it. And the worker of the tests of WebSockets (`src/cloudflare/ws-worker.ts`), which names `@bartokjs/ws` and the core as a program does and so runs what was built: one app in the worker and in a Durable Object (under `/room`), since a connection of a worker can be spoken to by its own request alone. And the worker of the tests of the proxy (`src/cloudflare/proxy-worker.ts`), which is told in a header of each request which server of the tests to ask. The adapter for Fastly Compute has a test there that compiles a service, with the compiler of `@fastly/js-compute` (a development dependency, whose install script downloads Wasmtime), and runs it in Viceroy, which is not on npm: it is found on the PATH or where the Fastly CLI keeps its own, and the tests are skipped without it (`tests/e2e/src/fastly/viceroy.ts`). The adapter for AWS Lambda is tested through a stand-in for a function URL (`fixture.ts` in `packages/bartok/src/adapter-aws-lambda`, with a fake of the runtime's `awslambda` in `fixture-awslambda.ts`), against which the same suite runs twice, for the handler that answers with a whole response and for the one that streams: nothing of AWS is run there. In `tests/e2e` the testbed runs both functions in Lambda's own runtime for Node.js, in the container image that AWS publishes (`public.ecr.aws/lambda/nodejs:24`, pulled when it is missing), behind the same stand-in for a function URL and a Runtime API of the tests' own (`src/lambda/docker.ts`); without Docker those are skipped.

## Versioning and publishing

- `./version <semver-arg>` (e.g. `./version patch`, `./version 1.2.0`) bumps every package in `packages/*` and rewrites `examples/*` deps to drop the `workspace:` protocol so they pin to the new version. Run this from a clean tree — it edits `package.json` files and the lockfile.
- Don't hand-edit versions across packages.
- Publishing is wired up in [.github/workflows/publish.yml](.github/workflows/publish.yml).

## Tooling around the edges

- **husky + lint-staged** run on pre-commit. If a commit is being blocked, fix the underlying lint/format issue rather than bypassing the hook.
- **Renovate** config lives at [.github/renovate.json](.github/renovate.json).
- **VSCode** recommended extensions and settings live in `.vscode/`.
