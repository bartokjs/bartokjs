# Bartok Pages

Pages for a [Bartok](../bartok) app: pages with layouts, rendered on the server and hydrated in the browser, with their data from the server, their styles and scripts in the document, a head that each page and layout says, and gone between in the browser without loading a document. It knows no UI library: a renderer is a package of its own: there is one for [Preact](../preact) and one for [React](../react).

It is a preliminary version, not published, and what it is tried in is the [playground](../../playground).

## In an app

An app is built with Vite. Its config has the plugins of this package and of a renderer, and something that runs the server's entry in development (the playground has [vavite](https://github.com/cyco130/vavite)):

```ts
import { fsRoutes, routes } from "@bartokjs/pages/vite";
import { preactRenderer } from "@bartokjs/preact/vite";

export default defineConfig({
  plugins: [preactRenderer(), fsRoutes(), routes()],
});
```

`routes()` writes two files from the pages of `src/routes`, which are committed: `src/routes.gen.ts`, which the server's entry uses (`bartok().use(pages)`), and `src/routes.client.gen.ts`, which the browser's entry gives to `start()` of `@bartokjs/pages/client`. The app's `tsconfig.json` has `"@bartokjs/pages/env"` among its `types`, for the imports that the server's file has.

How a page is rendered for a request is said in the context, as `renderOptions`, by a hook as any other: of the app before the pages, or of a layout or a page (`serverHooks`), with `decorate`, `derive` or `refine`. The page's renderer is given what is there when the page is rendered. The pages themselves know `stream`: `false` for a page that may not be sent bit by bit. It is sent whole then, when all of it has been rendered, with a head that has what all of it said, which is what a reader that runs no scripts should have:

```ts
import { isbot } from "isbot";
import type { RenderOptions } from "@bartokjs/pages";

bartok()
  .derive("renderOptions", (ctx): RenderOptions => ({
    stream: !isbot(ctx.request.headers.get("user-agent")),
  }))
  .use(pages);
```

A layout with hooks has its pages ask the server on every navigation, so what is true of every page is better said in the app, as here.

What the app puts into the context before the pages (a session, the `renderOptions` above) is there for every level when it runs. For it to be in their types, the app has it in a chain of a module of its own, and `routes()` is told of the chain:

```ts
// src/shared.ts
export const shared = chain<BaseContext>().use(cookies()).use(session());

// src/entry.server.ts: once, for the pages and for everything else after it
bartok().use(shared).use("/api", api).use(pages);

// vite.config.ts
routes({ context: { module: "src/shared.ts", export: "shared" } });
```

The written routes import the type of that chain, every level begins with it (`Levels["layout"]["ctx"].session`), and `pages` requires it: an app that uses the pages without the chain before them does not compile. A string names a module whose default export is the chain. The module must not import the written routes. What the pages alone need can be a hook of the root layout (`serverHooks`) in its place, which needs none of this.

What the package has for whom:

- `@bartokjs/pages`: for the pages and layouts (`loaded()`, `redirect()`, `refused()`, the types), and for the written routes.
- `@bartokjs/pages/client`: for the browser's entry.
- `@bartokjs/pages/vite`: the plugins.
- `@bartokjs/pages/renderer`: for a renderer, which is a UI library's side of all this.

The core is a part of what Vite builds for the server (`ssr.noExternal`, which the plugin sets): it reads the name of the build there. Bartok is a peer, of which an app has one.

## A page or a layout

A file of `src/routes` is a page (`*.page.*`) or a layout (`layout.*`). It may export:

- `default`: the component. A layout's is optional, and gets `children`.
- `serverLoad(ctx)`: the level's data. It returns the props, or `loaded()` to say more, or another outcome.
- `serverBeforeLoad(ctx)` (a layout's alone): runs before the levels further in, and what it returns is in their `ctx.locals`.
- `serverHooks`: a chain of Bartok, for the routes of the pages under it. A plugin that knows nothing of pages can be used as it is (`src/auth.ts`, which the members' layout uses). What a hook answers a request with is read so:
  - An error by name (`fail(ctx, "unauthenticated", 401, details)`) is a failure of the level: its `Boundary` is given the status and, as its data, `{ name, details }` (`NamedFailure`), for a page and for its data alike. Both are sent to the browser, so the details are what a visitor may see, and what devalue can write. The headers of the error are kept.
  - A redirect (a typed response with a status of 301, 302, 303, 307 or 308 and a `location`) is one for a page. The data route says it in its body, with the other headers kept, and the browser goes there without loading a document.
  - Anything else is the hook's own answer (a 429, a `Response`), for a page and for its data; the browser, which asked for data and got none, loads the page in full and is given the same.
  - An error map (`errorMap()`) in the hooks says what a name is answered with in place of the failure: a redirect to a login page, say, which is then a redirect as above.
  - A before-load and a load may return a response too, and it means the same.
- `common`: what the level takes from the common part that any level's load may set (`loaded(props, { common })`), with what it is when none does. It is no component, and a refresh of components need not mind it: in development an edit of it is shown without loading the document, and an edit of the component beside it keeps the state (see `hot.ts` below). The same holds for `head` and `boundaryHead`.
- `Boundary`: what is rendered when the level, or one further in without its own, refuses or fails.
- `head`: what the level says of the document's head: an object (`{ title, description, canonical, "og:title", htmlAttributes, bodyAttributes, htmlClassNames, bodyClassNames, elements }`), or a function that gives one from the props of the level's component and from where the page is, `(props, { url, params }) => ({ title: props.name })`. It is no component and calls no hooks: the server and the browser both call it, with the same data, before anything is rendered. `Levels["…"]["head"]` is its type for a level, with the level's props and the parameters of its path; `HeadOf` is the type without them. The inner level's is over the outer's, tag by tag.
- `boundaryHead`: the same for the level's `Boundary`, while that is shown: its props are the boundary's (`{ status, data }`). The levels outside the one that failed say their `head` as ever; those from it inward say nothing. Its type is `BoundaryHead`.

## What is in `src/`

- `pages.ts`: `page({ pattern, id, renderer, layouts, page, chain })`, a plugin with the route of a page and the route of its data, at `/_app/data<path>/data.json`. A request for either goes through the hooks and the before-loads of the page's levels (its layouts from the outside in, then the page), and then the loads of all levels run together. A page is rendered inside its layouts, each with its own data and that of the levels outside it. Where a level refuses or throws, the nearest `Boundary` from there outward is rendered in its place, inside the layouts that did load.
- `outcome.ts`: what a load and a before-load return besides data: `loaded(props, { common, status, headers })`, `redirect(to)`, `refused(status, data)`, and Bartok's `NO_MATCH` and `rewrite()`. Or a response, with the meaning it has from a hook (see `serverHooks` below).
- `payload.ts`: what the server tells the browser of a page, in a script in the document and as the data route's answer, written with [devalue](https://github.com/sveltejs/devalue): the build (`pages`, which is also how the answer is told from anything else that may come in its place), the page that was rendered (`route`) and its parameters, the data of each level, the common part, and a failure if a level had one. And what both sides make of it (`propsAt`).
- `plan.ts`: a page as a list of parts, from the modules and a payload: each layout's component and then the page's, from the outside in, each with its props. Where a level failed, the nearest `Boundary` is the last part. It knows no UI library: the server and the browser both make the list, and hand it to a renderer. `headOf()` is beside it, and goes by the same rule: what the levels that are shown say of the head (`head`), from the outside in, and what goes with the boundary that is shown (`boundaryHead`).
- `renderer.ts`: what stands between the pages and a UI library. On the server `{ Boundary, render(parts, { navigation }, { stream }, scripts) }`, which gives a string or a stream; in the browser `{ Boundary, mount(element, source, { navigation }) }`, which takes over what the server rendered into the element and follows the source (the parts now, a way to hear of a change, and `committed(parts)` to call when they are on the screen) in whatever way its library does. The navigation is for the renderer's own hooks and links to reach. `Boundary` is the plain one, for a failure where the app has none. A renderer has nothing to do with the document's head. One that gives a stream gives it when what may fail the page has been rendered (the status is sent then), and has it cancelled with an `AbortError` when the reader of the page leaves. The third argument is the context's `renderOptions`, as it is, or `{}`. Where its `stream` is `false` the page may not be sent bit by bit: a renderer waits for all of it then, and a stream that it gives all the same is read to its end before anything is sent. `scripts.take()` gives the modules that the page runs in the browser and makes them the renderer's to write: one that gives a stream has them run when the first part of it is in the browser, so that part is taken over while the rest is on its way. Left alone, they are tags at the end of the document.
- `document.ts`: the HTML document around a page: what was rendered, the payload, and what `assets.ts` made of the page's levels. When the renderer gave a stream the document is one too, with the data before the root and not after it, for what takes the page over meanwhile: what is before the root is sent at once, and the rest when the stream ends. Its head has what the page's components said of it (`head.ts`), then a mark, then the assets.
- `head.ts`: the head of a page, with no UI library and no DOM. What the levels say (`head`, in the shape of Rakkas's `useHead`) is made one list: a tag with a key takes the place of the earlier tag of that key (the title, a `<meta>` with a `name`, the canonical link and the named ones of Open Graph have one by themselves, any tag can be given one), `null` or `{ key, remove: true }` takes one away, and tags without a key are all there, those that are written the same being one (two levels that ask for one stylesheet). The inner level's call is over the outer's. The tags are sorted by what they are, so that a page shows soonest. Nothing is there unless said but the charset and the viewport: no title and no `lang`. There is no `<base>` (the navigation has it). The class of `<html>` and of `<body>` is not an attribute here but names (`htmlClassNames: { app: true, wide: false }`): the names of all levels are there together, `false` takes away one that a level further out gave, and `class` among `htmlAttributes` is a type error and is left out. The head is made of the page's data alone, so the server writes it before anything is rendered (a stream has all of it), and it is not in the payload: the browser makes it again from the same data (`createHead(host).show(calls)`), when a page is on the screen and before a navigation counts as over. After the head's tags the document has `<meta name="bartok-pages-head-end">`: the browser takes the elements before it that are tags the levels say (by key, or by being the same), and changes only those and what it adds, so a stylesheet that stays is never made again and what somebody else put in the head is left alone. So are the attributes of `<html>` and `<body>` that no level names, and the names in their classes that no level gave: a script that sets `dark` on `<html>` before the first paint keeps its name. There is no hook: what a component deep in a page, or the state of the browser, would say of the head has no way into it yet.
- `assets.ts`: what a page needs in its document beside what was rendered. The server learns it by importing: `import("./routes/layout.tsx?assets")` is a module that the plugin answers (`vite/assets.ts`), with the scripts, the modules to fetch early, the style sheets, and in development the styles to write into the document. `page({ assets })` takes one such import for the entry of the browser and one for each level, imports them when a page is asked for (not for its data), and `renderAssets()` writes each thing once, in the order of the levels. `assetsFromManifest()` is what a built answer is made with.
- `client.ts`: the browser's side, without a renderer and without the DOM. `createClient({ routes, find, origin, reload })` takes the page that the server rendered (`adopt`), and puts the page of a URL together (`load`): the modules, and at the same time the data if a level of the page needs the server. A redirect is followed; when the answer names another page than the path's first (a level declined or rewrote), that one's modules are taken. Whatever it cannot do itself is loaded in full (`reload`): a path that no page has, an answer that is not a payload or is another build's, a request or an import that fails. `prepare()` is `load` that says so in its answer and loads nothing, for the navigation to decide. `prefetch(url, data)` imports a page's modules early, and with `data` asks for its data and keeps it for the next `prepare` of that URL: one URL's, once, for ten seconds.
- `navigation.ts`: going from page to page without loading a document, with no renderer and no DOM (a `Host` is what it needs of a browser). `navigate(to, { replace, scroll })` changes the address at once and shows the page when it is ready; in between, `location()` has it as `pending`, and the document's `<base>` is still the address of the page that is shown, so what is relative there goes where it says. Each entry of the history has a name, under which its scroll is kept for as long as the tab (`sessionStorage`): a page that is come back to, or loaded again, is where it was left, and a new one is at its top or at its fragment, with the focus where a new document has it. `scroll: false` leaves both alone, for what is one page to its reader. A fragment of the page that is shown asks for nothing. What is no page of the app is loaded in full. `block(held)` holds every navigation to another page back and tells `held`, with what lets it go on; for back and forward, where the browser has gone already, the address is put back by as many entries as it went. `stillNavigation(url)` is what the server renders with.
- `link.ts`: what a link does, without a renderer: `followed(event)` says whether a click is the app's (a plain one, on a link without `target`, `download` or `rel="external"`), `follow()` navigates for it, and `watchLink(element, when, run)` says when it is time to ask for a link's page early (`"eager"`, `"viewport"`, `"idle"`, `"hover"`, `"tap"`, `"never"`).
- `browser.ts`: the client in a document. `start({ routes, find, renderer })` reads the payload, has the renderer take over the root element once, and gives it the parts of whatever the client shows after that, with the navigation. When the renderer says that a page is on the screen, the head is made what the page's levels say. `browserHost()` is the window as the navigation needs it, and `browserHeadHost()` the document's head as the head does. In development a page without a title is warned of once, in the console.
- `hot.ts`: for development alone, how an edited export of a level that is no component (`common`, `head`, `boundaryHead`) gets to the page that is shown. A refresh of components (React's, Preact's) takes the edited module in the place of the old one and tells nobody who imported it, so the pages would go on reading the old export. `routes()` therefore adds a few lines to every level's module in Vite's development server, for the browser: the module says which one it is (an export, `__bartokPagesModule`) and gives its next self to the client, which keeps the components it has, takes the exports that are no components from the new module, says the head again, and if what the data is made with (`common`) changed puts the page together again (with its data, where the server gives any) and shows it, without loading the document. `hotExportsOf(id)` tells a renderer which exports of a module its refresh is to leave alone: React's gives a module up for an export that is no component, and is told with it.
- `index.ts`: what a page, a layout and the server's written routes import. `entry-client.ts` is what the browser's entry imports (`@bartokjs/pages/client`), and `entry-renderer.ts` what a renderer does (`@bartokjs/pages/renderer`).

### `src/vite/`: the plugins

`pnpm build` comes before their tests: `routes.ts` imports Bartok's route compiler as it was built. The tests run the plugins in a Vite of their own, and Preact's renderer is what their pages are rendered with: it is the source beside this package, by `paths` in `tsconfig.json` and aliases in `vitest.config.ts`.

- `routes.ts`: `routes()` collects the pages that plugins give and writes two files from them, when Vite starts and again when the pages change. Both are real and committed, so the type checker reads them without Vite having run. An export that a page or a layout does not have (`loader`) fails a build. A plugin for Vite gives pages with `api.bartokPages`: `routes(config)`, `watch(changed, server)` and `routesResolved(all)`. And a renderer, as `api.bartokPages.renderer`: `{ name, server, browser, preamble }`, the two modules as paths of files or as what a package is imported by, and when the library's tools need one, a module that the browser's file imports before anything else (React's fast refresh has one). A page may name its renderer (`renderer: "preact"` on what `routes()` returns); without a name it has the only one there is. The server's file imports each page's renderer and gives it to `page()`, so pages of different renderers are possible there, as long as the pages of a layout share one. The browser's file exports one for all the pages, and refuses more than one for now.
  - `src/routes.gen.ts`, for the server: the chain of each level, the routes as a plugin (`pages`), and `Levels`, the types of what each page and layout is given (`Levels["todo/(todo).page"]["props"]`).
  - `src/routes.client.gen.ts`, for the browser: what imports each page and its layouts, whether the server has to be asked for the page (a level has hooks, a before-load or a load), and `find`, which finds the page of a path. `find` is the code that Bartok's route compiler generates for the patterns, written out, so the browser matches as the server does and nothing is made from a string there. A page is at the place in `routes` that the server's file gives it as its `id`.
  - It also takes `serverHooks`, `serverBeforeLoad` and `serverLoad` out of the pages and the layouts in the client's build, with what only they used, and names the build: `import.meta.env.BARTOK_PAGES_BUILD_ID`, from the option `buildId` or the environment variable of that name, made up otherwise, and `"dev"` in development.
  - It brings `assets()` with it, and has the server's file import the assets of the browser's entry (the option `clientEntry`, `src/entry.client.tsx` unless said) and of every level. `clientEntry: false` is for pages of the server alone: no script and no style.
- `assets.ts`: `assets({ clientEntry, runtime })` answers the imports that end in `?assets`. In development with the CSS that the module reaches through what it imports at its top (each module is transformed on the way, and the list is made again when one of them changes), each as `{ id, css }`: the id that Vite's client knows the module by, and an import of its text (`?inline`). A page has them as `<style data-vite-dev-id>`, which Vite's client takes over, so nothing flashes and nothing is there twice. The entry also has Vite's client and itself as scripts. In a build the answer is the module's part of the client's manifest: the plugin builds the server and then the client (`buildApp`), and writes the manifest beside the server's files (`bartok-pages-client-manifest.js`), where the server's import of it was pointed. What a module imports only when it wants to (`import()`) is left out in both.
- `fs-routes.ts`: `fsRoutes({ dir, renderer })`, the pages of `src/routes` by the names of their files, given through `api.bartokPages` like any other plugin's. `*.page.*` is a page and `layout.*` or `*.layout.*` a layout of its folder and the folders inside; `[id]` is a parameter, `[...rest]` the rest of the path, and a name in parentheses is not in the path.
- `fixture/`: pages with hooks and before-loads at several levels, and the two files that are written for them. The tests check that they are what the generator writes (`vitest -u` writes them again) and ask the server's routes for pages; the type checker reads the server's with the pages, and `types.ts` there says what each level has and has not. The client's tests (`src/client.test.ts`) run the client against those routes, and compare what it would render with what the server rendered.
- `module-id.ts` (**used by nothing**: the written routes know each module's path already): `moduleId({ include, exclude })` gives a module the export `$moduleId`, on the server alone: its path from Vite's root, which is its key in the manifest of the client's build and, after a slash, its URL in development.
- `remove-exports.ts` (used by `routes()`): `removeExports({ include, exclude, remove })`, or with `keep` for all but those, takes exports out of a module with what only they used (imports, functions, variables). Which environment it is for is said where it is used: `{ ...removeExports(…), applyToEnvironment: (environment) => environment.name === "client" }`. It reads the code with Vite's own parser (Oxc) and tells names apart with `eslint-scope`; `removeExportsFrom(code, file, selection)` is the same without Vite.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartok/graphs/contributors).
