# Tests of the pages, in a browser

[Bartok Pages](../../packages/pages) as a reader meets them: one app, built for each renderer ([React](../../packages/react) and [Preact](../../packages/preact)), run in Vite's development server and built, asked with `fetch` and looked at in a browser. It is a port of the tests of Rakkas's kitchen sink, for what the pages have of it.

```sh
pnpm build                                              # the app imports the built packages
pnpm exec playwright install --only-shell chromium     # once: the browser, which installing does not download
pnpm --filter @bartokjs/tests-pages test:unit
```

Without the browser the tests are skipped, with a line that says so. `TEST_RENDERERS` (`react`, `preact`) and `TEST_MODES` (`dev`, `built`) name what to run, with commas; unless they say otherwise it is all four. Each run starts a server of its own on a free port: `vite serve`, or `vite build --app` and then the built server.

- `ci.test.ts`: the tests. What a test needs of the app is a page of its own, so the two are read together.
- `src/routes/`: the pages. They are written for React. Built for Preact, `react` is `preact/compat` (Preact's preset for Vite does that) and `@bartokjs/react` is `@bartokjs/preact` (an alias in `vite.config.ts`), so both renderers are given the same pages, and the checker reads them as React's.
- `src/routes.react.gen.ts`, `src/routes.preact.gen.ts` and the two `*.client.gen.ts`: the written routes, which name their renderer, so each renderer has its own (`RENDERER` chooses, in `vite.config.ts`). They are committed, as an app's are. The tests of development write pages and take them away again, and the files with them.
- `src/entry.server.*.ts`, `src/entry.client.*.ts`: an entry for each renderer, which import its written routes. The server itself is `src/server.ts`.
- `src/shared.ts`: what the app has before its pages: a hook that redirects one path and rewrites another.
- `src/hold.ts`: a load that waits until the tests ask `/release`, so that a page on its way can be looked at.

What was not ported, and why, is in the decision record of the port. Two tests are skipped until something is decided: a hook of the app's before the pages that goes by the path does not see the path of a page when the browser asks for the page's data.

`pnpm dev` and `pnpm build` in this folder run the app for React; `RENDERER=preact` before either for Preact.
