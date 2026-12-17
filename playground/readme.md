# Playground

A place to try ideas for rendering pages on Bartok: a page with its data route, layouts, client-side navigation, and renderers for more than one UI library. It is not a package and not the project's website. What works here may become packages later.

It is a Vite app run through [vavite](https://github.com/cyco130/vavite) and rendered with [Preact](https://preactjs.com). `@bartokjs/bartok` is linked from the workspace.

```sh
pnpm build                                   # the app imports the built package
pnpm --filter @bartokjs/playground dev       # the Vite dev server, with the app in it
pnpm --filter @bartokjs/playground build     # the client and the server into dist/
pnpm --filter @bartokjs/playground start     # the built server, on port 3000
```

- `src/lib/`: what is being tried: pages of the server, with layouts. Nothing runs in the browser yet.
  - `pages.ts`: `page({ pattern, layouts, page, chain })`, a plugin with the route of a page and the route of its data, at `/_app/data<path>/data.json`. A request for either goes through the hooks and the before-loads of the page's levels (its layouts from the outside in, then the page), and then the loads of all levels run together. A page is rendered inside its layouts, each with its own data and that of the levels outside it. Where a level refuses or throws, the nearest `Boundary` from there outward is rendered in its place, inside the layouts that did load.
  - `outcome.ts`: what a load and a before-load return besides data: `loaded(props, { common, status, headers })`, `redirect(to)`, `refused(status, data)`, and Bartok's `NO_MATCH` and `rewrite()`.
  - `document.ts`: the HTML document around a page, with the page's data in a script as [devalue](https://github.com/sveltejs/devalue) writes it. A fixed one for now: no head, no scripts, no styles.
  - `index.ts`: what a page, a layout and the written routes import.
  - `vite/`: plugins for Vite, with their tests (`pnpm --filter @bartokjs/playground test:unit`).
    - `routes.ts`: `routes()` collects the pages that plugins give and writes `src/routes.gen.ts` from them: the chain of each level, the routes as a plugin (`pages`), and `Levels`, the types of what each page and layout is given (`Levels["todo/(todo).page"]["props"]`). The file is real and committed, so the type checker reads it without Vite having run. It is written when Vite starts and again when the pages change. An export that a page or a layout does not have (`loader`) fails a build. A plugin for Vite gives pages with `api.rakkas`: `routes(config)`, `watch(changed, server)` and `routesResolved(all)`.
    - `fs-routes.ts`: `fsRoutes()`, the pages of `src/routes` by the names of their files, given through `api.rakkas` like any other plugin's. `*.page.*` is a page and `layout.*` or `*.layout.*` a layout of its folder and the folders inside; `[id]` is a parameter, `[...rest]` the rest of the path, and a name in parentheses is not in the path.
    - `fixture/`: pages with hooks and before-loads at several levels, and the file that is written for them. The tests check that it is what the generator writes (`vitest -u` writes it again) and ask its routes for pages; the type checker reads it with the pages, and `types.ts` there says what each level has and has not.
    - **The next two are not in `vite.config.ts` yet**: they are for the client's build.
    - `module-id.ts`: `moduleId({ include, exclude })` gives a module the export `$moduleId`, on the server alone: its path from Vite's root, which is its key in the manifest of the client's build and, after a slash, its URL in development.
    - `remove-exports.ts`: `removeExports({ include, exclude, remove })`, or with `keep` for all but those, takes exports out of a module with what only they used (imports, functions, variables). Which environment it is for is said where it is used: `{ ...removeExports(…), applyToEnvironment: (environment) => environment.name === "client" }`. It reads the code with Vite's own parser (Oxc) and tells names apart with `eslint-scope`; `removeExportsFrom(code, file, selection)` is the same without Vite.
- `src/entry.server.tsx`: the server, which is `bartok().use(pages)`. In development vavite runs it inside Vite's dev server; built, it listens by itself.
- `src/entry.client.tsx`: empty, for the client's build to have an input.
- `src/routes/`: the app's pages and layouts. A file there may export:
  - `default`: the component. A layout's is optional, and gets `children`.
  - `serverLoad(ctx)`: the level's data. It returns the props, or `loaded()` to say more, or another outcome.
  - `serverBeforeLoad(ctx)` (a layout's alone): runs before the levels further in, and what it returns is in their `ctx.locals`.
  - `serverHooks`: a chain of Bartok, for the routes of the pages under it.
  - `common`: what the level takes from the common part that any level's load may set (`loaded(props, { common })`), with what it is when none does.
  - `Boundary`: what is rendered when the level, or one further in without its own, refuses or fails.
- `src/routes.gen.ts`: the routes, written by the plugin. Not formatted (`.prettierignore`) and not linted.
- `src/components/` and `src/crud.ts` are the rest of the app.
