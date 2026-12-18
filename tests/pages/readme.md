# Tests of the pages, in a browser

[Bartok Pages](../../packages/pages) as a reader meets them: one app, built for each renderer ([React](../../packages/react) and [Preact](../../packages/preact)), run in Vite's development server and built, asked with `fetch` and looked at in a browser. Built, it runs on Node, on Bun and on Deno, each with its own server, and as a Cloudflare Worker in workerd. In development it also runs as a service of Fastly Compute, in Fastly's local server, and as a worker with Cloudflare's plugin for Vite, which builds and runs it too. It is a port of the tests of Rakkas's kitchen sink, for what the pages have of it.

```sh
pnpm build                                              # the app imports the built packages
pnpm exec playwright install --only-shell chromium     # once: the browser, which installing does not download
pnpm --filter @bartokjs/tests-pages test:unit
```

Without the browser the tests are skipped, with a line that says so. `TEST_RENDERERS` (`react`, `preact`) and `TEST_MODES` (`dev`, `dev-bun`, `dev-deno`, `dev-fastly`, `dev-cloudflare`, `built`, `bun`, `deno`, `workerd`, `cloudflare`) name what to run, with commas; unless they say otherwise it is all twenty. Each run starts a server of its own on a free port: `vite serve`, or what `vite build --app` made. `dev` and `built` are on Node. `dev-bun` and `dev-deno` have Bun and Deno run Vite, with the app listening by itself beside it (`APP_PORT`, a second free port): vavite hands on to it what Vite does not answer (its entries of the kind "runnable-server"), so the app is asked through `Bun.serve` and `Deno.serve`, and not as a listener of Node inside Vite's server, which is what `dev` has. For that `vite.config.ts` tells Vite which runtime's entry to take of what is left outside (`ssr.resolve.externalConditions`): by itself it takes Node's. A test in every run asks the app for the name of its adapter. `bun` and `deno` run the same built server as `built` does: the build leaves `bartokjs` outside the bundle, so the `serve()` is the one of the runtime that runs it; without the runtime those are skipped, with a line that says so. `workerd` runs a build of its own (`TARGET=workerd`: one bundle with everything in it, React told that it is in production, in `dist/<renderer>-workerd`) through Miniflare (`workerd.ts`), with the client's files as the worker's static assets.

`dev-fastly` is the app in development as a service of Fastly Compute (`TARGET=fastly`), through [vite-plugin-fastly](https://github.com/cyco130/vite-plugin-fastly): the plugin starts Fastly's local server with the Fastly CLI (`fastly compute serve`, on `FASTLY_PORT`, a second free port), in which a module runner asks Vite for the app's modules, and Vite hands on to it what it does not answer. It needs the Fastly CLI, without which it is skipped, with a line that says so; the compiler of `@fastly/js-compute` is a development dependency. What is different there, each said where it is done:

- Every request has a program of its own, with its own memory: a load that waits for the tests goes on by itself after a time (`src/hold.ts`).
- There is no `AsyncLocalStorage`: `node:async_hooks` is `src/no-async-hooks.ts`, and the tests of the request's context are left out.
- A request has 128 MB, which React's development build is over as Vite makes it ready by itself: `vite.config.ts` has what brings it under.
- The plugin's runner wants a function that gives the response, and Bartok's adapter is a listener of Fastly's `fetch` event: `src/entry.fastly.*.ts` has one made of the other.

`dev-cloudflare` and `cloudflare` are the app with [Cloudflare's plugin for Vite](https://developers.cloudflare.com/workers/vite-plugin/) (`TARGET=cloudflare`), which runs the same entry of the worker in workerd: in development, with Vite giving it the modules, and built by the plugin and run by its `vite preview`. There is no file of configuration: `vite.config.ts` says the worker to the plugin, and that it has nothing of an account. What it builds is in `.cloudflare/output`, one place for both renderers, so the tests build right before they run it. Everything passes there as it is, the request's context too. One thing is said in `vite.config.ts` for it: the dependencies that Vite finds only when the app runs are named, since finding one while the worker starts loads it again and can stop Vite.

Fastly has only development: `vite build --app` stops with `TARGET=fastly`, since the plugin compiles the service when the server's files are written, and those import the manifest of the browser's files, which is written after both.

- `ci.test.ts`: the tests. What a test needs of the app is a page of its own, so the two are read together.
- `src/routes/`: the pages. They are written for React. Built for Preact, `react` is `preact/compat` (Preact's preset for Vite does that) and `@bartokjs/react` is `@bartokjs/preact` (an alias in `vite.config.ts`), so both renderers are given the same pages, and the checker reads them as React's.
- `src/routes.react.gen.ts`, `src/routes.preact.gen.ts` and the two `*.client.gen.ts`: the written routes, which name their renderer, so each renderer has its own (`RENDERER` chooses, in `vite.config.ts`). They are committed, as an app's are. The tests of development write pages and take them away again, and the files with them.
- `src/entry.server.*.ts`, `src/entry.client.*.ts`: an entry for each renderer, which import its written routes. The server itself is `src/server.ts`. The server's entry starts its server again where an edit has ended it without the entry being run again (two updates in a row can, in Vite's runner): see the comment there.
- `src/shared.ts`: what the app has before its pages: a hook that redirects one path and rewrites another, and asks which page a request is for (`pagePathOf`), since the browser asks for a page's data at another path. And a middleware around it that runs the request inside a store of `AsyncLocalStorage`.
- `src/request-context.ts`: that store, and `requestContext()`, as the readme of `bartokjs` has them under its middleware. A page's load asks a function there where it is, without handing it the context.
- `src/custom-routes/`: a page and two layouts that are no files of `src/routes`. A plugin in `vite.config.ts` gives them (`api.bartokPages`), as the file routes give theirs.
- `src/hold.ts`: a load that waits until the tests ask `/release`, so that a page on its way can be looked at. It looks again every few milliseconds: a worker does not let one request settle the promise of another.
- `src/app.ts`: the app, which `src/server.ts` (Node, Bun, Deno, and Vite's development server) and `src/worker.ts` (a Cloudflare Worker) each make something to run of; `src/entry.worker.*.ts` is the worker's entry for a renderer, and `src/entry.fastly.*.ts` the one of the service of Fastly Compute.

What was not ported, and why, is in the decision record of the port.

`pnpm dev` and `pnpm build` in this folder run the app for React; `RENDERER=preact` before either for Preact.
