# Playground

A place to try ideas for rendering pages on Bartok: the app that [Bartok Pages](../../packages/pages) and its renderer for [Preact](../../packages/preact) are tried in. It is not a package and not the project's website. What is tried is in those two packages, which were this app's `src/lib/` before they had a name; their readmes say what is in them and what a page or a layout may export.

It is a Vite app run through [vavite](https://github.com/cyco130/vavite) and rendered with [Preact](https://preactjs.com). The packages are linked from the workspace. Of the two for pages the app has the source and not what was built, so a change in one shows at once (`resolve.alias` in `vite.config.ts`, `paths` in `tsconfig.json`); their plugins for Vite are what was built, since the config is read before that.

```sh
pnpm build                                   # the app imports the built packages
pnpm --filter @bartokjs/playground dev       # the Vite dev server, with the app in it
pnpm --filter @bartokjs/playground build     # the client and the server into dist/
pnpm --filter @bartokjs/playground start     # the built server, on port 3000
```

- `src/entry.server.tsx`: the server, which is `bartok().use(pages)`. In development vavite runs it inside Vite's dev server; built, it listens by itself and sends the files of the client's build (`dist/client`) too, with `staticFiles()`.
- `src/entry.client.tsx`: what the browser runs: `start({ routes, find, renderer, hooks })` with the written routes of the browser. Every page has a script for it.
- `src/routes/`: the app's pages and layouts. The members' layout has a plugin of Bartok that knows nothing of pages as its `serverHooks` (`src/auth.ts`). The head is what they export as `head`: an object in the root layout, a function of the page's data in the todo page, and a `boundaryHead` in the members' layout for when its boundary is shown.
- `src/routes/lazy`: a page with parts that wait, with the `Suspense` of `preact/compat`: a component in a module of its own (`lazy()`) and a value (`use()`). `pages({ suspense: true })` in `vite.config.ts` is for it.
- `src/routes.gen.ts` and `src/routes.client.gen.ts`: the routes, written by the plugin. Not formatted (`ignorePatterns` in the root's `.oxfmtrc.json`) and not linted.
- `src/components/` and `src/crud.ts` are the rest of the app. `Nav.tsx` has the links: `<Link href="/todo">` is an `<a>` that goes there without loading a document, and says `aria-current="page"` when it leads to the page that is shown and `data-pending` while its page is on its way. `prefetch` says when its page's modules are imported early (`"hover"` unless said) and `preload` whether the data is asked for then too. The todo page holds navigations back while something is typed and not added (`useNavigationBlocker`), and asks.
