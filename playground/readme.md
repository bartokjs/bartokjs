# Playground

A place to try ideas for rendering pages on Bartok: a page with its data route, layouts, client-side navigation, and renderers for more than one UI library. It is not a package and not the project's website. What works here may become packages later.

It is a Vite app run through [vavite](https://github.com/cyco130/vavite) and rendered with [Preact](https://preactjs.com). `@bartokjs/bartok` is linked from the workspace.

```sh
pnpm build                                   # the app imports the built package
pnpm --filter @bartokjs/playground dev       # the Vite dev server, with the app in it
pnpm --filter @bartokjs/playground build     # the client and the server into dist/
pnpm --filter @bartokjs/playground start     # the built server, on port 3000
```

- `src/lib/`: what is being tried: pages with layouts, rendered on the server and hydrated in the browser. There is no client-side navigation yet, and a built page has no script (nothing reads the manifest of the client's build).
  - `pages.ts`: `page({ pattern, id, layouts, page, chain })`, a plugin with the route of a page and the route of its data, at `/_app/data<path>/data.json`. A request for either goes through the hooks and the before-loads of the page's levels (its layouts from the outside in, then the page), and then the loads of all levels run together. A page is rendered inside its layouts, each with its own data and that of the levels outside it. Where a level refuses or throws, the nearest `Boundary` from there outward is rendered in its place, inside the layouts that did load.
  - `outcome.ts`: what a load and a before-load return besides data: `loaded(props, { common, status, headers })`, `redirect(to)`, `refused(status, data)`, and Bartok's `NO_MATCH` and `rewrite()`.
  - `payload.ts`: what the server tells the browser of a page, in a script in the document and as the data route's answer, written with [devalue](https://github.com/sveltejs/devalue): the build (`rakkas`, which is also how the answer is told from anything else that may come in its place), the page that was rendered (`route`) and its parameters, the data of each level, the common part, and a failure if a level had one. And what both sides make of it (`propsAt`).
  - `tree.ts`: a page inside its layouts as an element of Preact, from the modules and a payload. The server renders it to a string and the browser hydrates it, so both show the same.
  - `document.ts`: the HTML document around a page. A fixed one for now: no head and no styles. `clientEntry(src)` gives it the script of the browser.
  - `client.ts`: the browser's side, without a renderer and without the DOM. `createClient({ routes, find, origin, reload })` takes the page that the server rendered (`adopt`), and puts the page of a URL together (`load`): the modules, and at the same time the data if a level of the page needs the server. A redirect is followed; when the answer names another page than the path's first (a level declined or rewrote), that one's modules are taken. Whatever it cannot do itself is loaded in full (`reload`): a path that no page has, an answer that is not a payload or is another build's, a request or an import that fails.
  - `browser.ts`: the binding to Preact and to the document. `start({ routes, find })` reads the payload, hydrates once, and renders whatever the client shows after that.
  - `index.ts`: what a page, a layout and the server's written routes import. The browser's entry imports `browser.ts`.
  - `vite/`: plugins for Vite, with their tests (`pnpm --filter @bartokjs/playground test:unit`).
    - `routes.ts`: `routes()` collects the pages that plugins give and writes two files from them, when Vite starts and again when the pages change. Both are real and committed, so the type checker reads them without Vite having run. An export that a page or a layout does not have (`loader`) fails a build. A plugin for Vite gives pages with `api.rakkas`: `routes(config)`, `watch(changed, server)` and `routesResolved(all)`.
      - `src/routes.gen.ts`, for the server: the chain of each level, the routes as a plugin (`pages`), and `Levels`, the types of what each page and layout is given (`Levels["todo/(todo).page"]["props"]`).
      - `src/routes.client.gen.ts`, for the browser: what imports each page and its layouts, whether the server has to be asked for the page (a level has hooks, a before-load or a load), and `find`, which finds the page of a path. `find` is the code that Bartok's route compiler generates for the patterns, written out, so the browser matches as the server does and nothing is made from a string there. A page is at the place in `routes` that the server's file gives it as its `id`.
      - It also takes `serverHooks`, `serverBeforeLoad` and `serverLoad` out of the pages and the layouts in the client's build, with what only they used, and names the build: `import.meta.env.RAKKAS_BUILD_ID`, from the option `buildId` or the environment variable of that name, made up otherwise, and `"dev"` in development.
    - `fs-routes.ts`: `fsRoutes()`, the pages of `src/routes` by the names of their files, given through `api.rakkas` like any other plugin's. `*.page.*` is a page and `layout.*` or `*.layout.*` a layout of its folder and the folders inside; `[id]` is a parameter, `[...rest]` the rest of the path, and a name in parentheses is not in the path.
    - `fixture/`: pages with hooks and before-loads at several levels, and the two files that are written for them. The tests check that they are what the generator writes (`vitest -u` writes them again) and ask the server's routes for pages; the type checker reads the server's with the pages, and `types.ts` there says what each level has and has not. The client's tests (`src/lib/client.test.ts`) run the client against those routes, and compare what it would render with what the server rendered.
    - `module-id.ts` (**used by nothing**: the written routes know each module's path already): `moduleId({ include, exclude })` gives a module the export `$moduleId`, on the server alone: its path from Vite's root, which is its key in the manifest of the client's build and, after a slash, its URL in development.
    - `remove-exports.ts` (used by `routes()`): `removeExports({ include, exclude, remove })`, or with `keep` for all but those, takes exports out of a module with what only they used (imports, functions, variables). Which environment it is for is said where it is used: `{ ...removeExports(…), applyToEnvironment: (environment) => environment.name === "client" }`. It reads the code with Vite's own parser (Oxc) and tells names apart with `eslint-scope`; `removeExportsFrom(code, file, selection)` is the same without Vite.
- `src/entry.server.tsx`: the server, which is `bartok().use(pages)`. In development vavite runs it inside Vite's dev server; built, it listens by itself.
- `src/entry.client.tsx`: what the browser runs: `start({ routes, find })` with the written routes of the browser. In development the server puts it into every page; built, nothing does yet.
- `src/routes/`: the app's pages and layouts. A file there may export:
  - `default`: the component. A layout's is optional, and gets `children`.
  - `serverLoad(ctx)`: the level's data. It returns the props, or `loaded()` to say more, or another outcome.
  - `serverBeforeLoad(ctx)` (a layout's alone): runs before the levels further in, and what it returns is in their `ctx.locals`.
  - `serverHooks`: a chain of Bartok, for the routes of the pages under it.
  - `common`: what the level takes from the common part that any level's load may set (`loaded(props, { common })`), with what it is when none does.
  - `Boundary`: what is rendered when the level, or one further in without its own, refuses or fails.
- `src/routes.gen.ts` and `src/routes.client.gen.ts`: the routes, written by the plugin. Not formatted (`.prettierignore`) and not linted.
- `src/components/` and `src/crud.ts` are the rest of the app.
