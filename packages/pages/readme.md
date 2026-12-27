# Bartok Pages

Bartok Pages is a metaframework (think Next.js, React Router, or TanStack Start) built on top of [Bartok](https://github.com/bartokjs/bartokjs/tree/main/packages/bartokjs) and [Vite](https://vite.dev). It has:

- **Pages and nested layouts.** File-system routing is the default, and a Vite plugin can provide the routes instead.
- **A rendering mode for each page**: server-rendered and hydrated, client-rendered, or prerendered when the app is built. With React, a server-rendered page is streamed. An app can also be a single-page app, with no server at all.
- **Data loading** on the server (`serverLoad`), in the browser (`clientLoad`), or both, with types for each page's props.
- **Server functions**: forms that work without JavaScript, mutations, and queries.
- **Client-side navigation**, with prefetching and scroll restoration.
- **A typed `head` export** for each page's title and tags.
- **Bartok's hooks as guards.** A layout's `serverHooks` is a Bartok chain, so a Bartok plugin works for pages the same way it works for an API.
- **Plugins.** A Vite plugin can add routes, hooks before every page, a component around every page, and HTML to a document while it streams.
- **A choice of UI library.** The package doesn't depend on one. A renderer is a separate package, and there's one for [React](https://github.com/bartokjs/bartokjs/tree/main/packages/react) and one for [Preact](https://github.com/bartokjs/bartokjs/tree/main/packages/preact).
- **A choice of runtime**: Node, Bun, Deno, Cloudflare Workers, and Fastly Compute.

It's a preliminary version. There's an example app to copy for [Node](https://github.com/bartokjs/bartokjs/tree/main/examples/pages-node), for [a custom server](https://github.com/bartokjs/bartokjs/tree/main/examples/pages-custom-server) (Bun's, Deno's, or uWebSockets.js), for [Cloudflare Workers](https://github.com/bartokjs/bartokjs/tree/main/examples/pages-cloudflare), for [Fastly Compute](https://github.com/bartokjs/bartokjs/tree/main/examples/pages-fastly), and for [a single-page app](https://github.com/bartokjs/bartokjs/tree/main/examples/pages-spa) with no server.

## Setup

The quickest start is a copy of an example:

```sh
npx giget@latest gh:bartokjs/bartokjs/examples/pages-node my-app
```

To set an app up by hand, install Bartok Pages, a renderer, the UI library, and Vite with its plugins:

```sh
npm install bartokjs @bartokjs/pages @bartokjs/react react react-dom
npm install -D vite @vitejs/plugin-react vavite
```

The Vite config has three plugins: the UI library's Vite plugin, the renderer's `pages()`, and a plugin that runs the server entry. [vavite](https://github.com/cyco130/vavite) runs the server entry on Node, Bun, and Deno. It runs the app inside Vite's development server, or it proxies to a server that the app starts itself; see [The runtime's own server in development](#the-runtimes-own-server-in-development). On Cloudflare Workers and Fastly Compute, the platform's Vite plugin replaces vavite; see [On Cloudflare Workers](#on-cloudflare-workers) and [On Fastly Compute](#on-fastly-compute).

```ts
// vite.config.ts
import { pages } from "@bartokjs/react/vite";
import react from "@vitejs/plugin-react";
import { vavite } from "vavite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), pages(), vavite()],
});
```

The server entry adds the pages to a Bartok app:

```ts
// src/entry.server.ts
import { bartok } from "bartokjs";
import { createNodeListener, serve } from "bartokjs/node";
import { staticFiles } from "@bartokjs/pages/static";
import { pages } from "./routes.gen.ts";

const built = import.meta.env.COMMAND === "build";

// The built server serves the client build's files. In development, Vite's
// server does that.
const handler = built
  ? bartok()
      .use(staticFiles(new URL("../client", import.meta.url)))
      .use(pages)
      .createHandler()
  : bartok().use(pages).createHandler();

// vavite calls this listener in Vite's development server.
export default createNodeListener(handler);

// The built server listens on `PORT`, or on 3000.
if (built) serve(handler);

if (import.meta.hot) import.meta.hot.accept();
```

The browser entry starts the pages in the browser:

```tsx
// src/entry.client.tsx
import { start } from "@bartokjs/pages/client";
import { find, hooks, renderer, routes } from "./routes.client.gen.ts";

void start({ routes, find, renderer, hooks });
```

`hooks` has the hooks that plugins have for the browser. It's an empty array in an app without such a plugin. See [Writing a plugin](#writing-a-plugin) for what a plugin can add.

`start()` returns a promise of the app's navigation. See [Navigating outside a component](#navigating-outside-a-component) for what it's used for.

With file-system routing, a page is a file in `src/routes`:

```tsx
// src/routes/(home).page.tsx
import type { Levels } from "../routes.gen.ts";

export function serverLoad() {
  return { renderedAt: new Date().toISOString() };
}

export default function HomePage(props: Levels["(home).page"]["props"]) {
  return <h1>Rendered at {props.renderedAt}</h1>;
}
```

`vite` starts the development server. `vite build` builds the client and the server, and `node dist/server/entry.server.js` starts the built server.

`pages()` generates two files from the app's pages: `src/routes.gen.ts`, which the server entry imports, and `src/routes.client.gen.ts`, which the browser entry imports. Vite writes them when it starts and when the pages change, so run `vite` or `vite build` once before the first type check. Commit both files, so that the type checker can read them in a fresh checkout. Exclude `*.gen.ts` from the app's formatter, because a formatter would format them differently: Add the pattern to `.prettierignore` for Prettier, or to `ignorePatterns` in `.oxfmtrc.json` for Oxfmt.

The app's `tsconfig.json` needs these options:

```json
{
  "compilerOptions": {
    "noEmit": true,
    "allowImportingTsExtensions": true,
    "types": ["vite/client", "@bartokjs/pages/env"],
    "jsx": "react-jsx"
  }
}
```

- `allowImportingTsExtensions` allows an import path that ends with `.ts` or `.tsx`. The generated files import the pages that way, and so does an import of `./routes.gen.ts`. TypeScript only accepts the option together with `noEmit` or `emitDeclarationOnly`.
- `"@bartokjs/pages/env"` has the types of the `?assets` imports in `src/routes.gen.ts`.

### Working with a coding agent

A coding agent that hasn't read this readme writes what it knows from Next.js or React Router: a `page.tsx` in a folder, or a `loader` export. In Bartok Pages, a page is a file whose name ends with `.page.tsx`, and it loads its data in a `serverLoad` or a `clientLoad`. This readme is installed with the package, and so are the renderer's readme and Bartok's docs. Add this to your project's `AGENTS.md`, or to the instructions file that your agent reads:

```md
This app is built with Bartok Pages and React. Read `node_modules/@bartokjs/pages/readme.md` before you write or change a page or a layout, and see `node_modules/@bartokjs/react/readme.md` for the hooks and the link component.

`src/routes.gen.ts` and `src/routes.client.gen.ts` are generated from the files in `src/routes`. Don't edit them. Vite writes them again when it starts and when the pages change.

The server is a Bartok app, built with the `bartokjs` package. Read `node_modules/bartokjs/llms.txt` before you write or change a route. It lists how Bartok differs from other frameworks, and every page of the docs. The pages are in `node_modules/bartokjs/docs`.
```

With Preact, the renderer's readme is `node_modules/@bartokjs/preact/readme.md`. Your agent then reads the docs for the versions that you installed. Each of the example apps has an `AGENTS.md` like this.

### Render options

A page has several levels: its layouts, and the page itself. Each level can export `renderOptions`, which controls how the page is rendered for a request. It's an object, or a function that takes the request's context and returns one, possibly as a promise. The levels' options are merged into one object, key by key, with an inner level overriding an outer one, and the page's renderer receives the result. Bartok Pages itself reads one option, `stream`. Set it to `false` for a page that must not be streamed. Such a page is sent in one piece, after all of it has been rendered. A client that runs no scripts, like a crawler, needs that:

```ts
// src/routes/layout.tsx
import { isbot } from "isbot";
import type { RenderOptions } from "@bartokjs/pages";

export function renderOptions(ctx: Levels["layout"]["ctx"]): RenderOptions {
  return { stream: !isbot(ctx.request.headers.get("user-agent")) };
}
```

`renderOptions` is server-only, and it isn't in the browser's copy of the module. It's only called when a document is rendered. So unlike a layout's hook, it doesn't make the pages under it send a request to the server on every navigation. If a hook creates something that the rendering needs, the hook puts it into the context under a name of its choice, and the function reads it from there. The nonce of a content security policy isn't a render option; see [Content security policy](#content-security-policy).

### The app's context in the pages' types

Everything that the app adds to the context before the pages, like a session, is available to every level at run time. To have it in the levels' types as well, put those hooks in a chain, export the chain from a separate module, and pass the module's path to `pages()`:

```ts
// src/shared.ts
export const shared = chain<BaseContext>().use(cookies()).use(session());

// src/entry.server.ts: once, for the pages and for everything else after it
bartok().use(shared).use("/api", api).use(pages);

// vite.config.ts
pages({ context: { module: "src/shared.ts", export: "shared" } });
```

A hook in that chain may depend on the request's path, like a redirect from old URLs or a guard for everything under `/admin`. Such a hook sees two kinds of requests for a page: the request for the page itself, and the request for its data, which the browser sends to another path when it navigates there by a link (`/_app/data/admin/users/data.json`). `pagePathOf(ctx.request)` returns the page's path for both. A guard is better written as a hook of the layout whose pages it protects (`serverHooks`), because that hook runs for those pages and for their data, and doesn't have to check the path. When a hook of the app responds to a data request, its response isn't page data, so the browser does a full page load, and gets the same response again.

The generated routes import the type of that chain. Every level's context starts with it (`Levels["layout"]["ctx"].session`), and `pages` requires it: An app that uses `pages` without the chain before it doesn't compile. `context` can also be a string, which names a module whose default export is the chain. That module must not import the generated routes. If only the pages need something, a hook of the root layout (`serverHooks`) can provide it instead, and none of this is necessary.

### The package's entries

The package has five entries:

- `@bartokjs/pages` exports the functions and the types that pages and layouts use (`loaded()`, `redirect()`, `refused()`, `refusal()`, `serverForm()`, `serverMutation()`, `serverQuery()`), and the functions that the generated routes call.
- `@bartokjs/pages/client` exports `start()`, which the browser entry calls.
- `@bartokjs/pages/static` exports `staticFiles()`, which serves the client build's files on a server with a file system.
- `@bartokjs/pages/vite` exports the Vite plugins.
- `@bartokjs/pages/renderer` exports the types and the functions that a renderer package uses. A renderer connects a UI library to Bartok Pages.

The plugin sets `ssr.noExternal` for this package, so Vite bundles it into the server build, where it reads the build ID. Bartok is a peer dependency, so an app has one copy of it.

### Vite config defaults

`pages()` sets seven parts of Vite's config, each only when the app's own config doesn't set it (a single-page app has fewer; see [Single-page apps](#single-page-apps)):

- `appType` is `"custom"`: The app responds to every request, and Vite serves no `index.html`. Vite's `transformIndexHtml` hooks don't run for a page either, so a plugin that injects tags into an HTML file adds nothing to a page. A page's `head` export adds tags to its document.
- The client build's input is the browser entry, `src/entry.client.tsx`, or the file that the `clientEntry` option names.
- `build.assetsDir` is `_app/assets`, so the built scripts and style sheets are under `/_app`, next to the app's data and server function addresses. A file in `/_app/assets` has a hash of its content in its name, so it can be cached forever.
- The client build's `outDir` is `dist/client`, and the server build's `outDir` is `dist/server`. A `build.outDir` at the top of the app's config applies to both builds instead.
- The server build's `build.copyPublicDir` is `false`. The `public` folder's files are in the client build, and the server build doesn't get a copy.
- The client build's `build.manifest` is `true`. The server reads each page's scripts and style sheets from Vite's manifest of the client build. `vite build` copies the manifest into the server build and then deletes `.vite/manifest.json` from the client build, because a host that serves every file in `dist/client` would serve the manifest too, and the manifest lists the path of every module in the app's source. If the app's config sets `build.manifest` for the client build, the manifest stays in the client build.

`pages()` also defines two values for the app's code, in every environment. They have the names and the values that vavite defines, so an app can have both plugins:

- `import.meta.env.COMMAND` is `"serve"` in Vite's development server and `"build"` in the built app. A server entry uses it to listen only when it's built: `if (import.meta.env.COMMAND === "build") serve(handler);`.
- `import.meta.env.ENVIRONMENT` is the name of the module's Vite environment: `"client"`, `"ssr"`, or the name that a platform's plugin gives its environment.

The renderer package exports `pages()`. It combines three plugins from `@bartokjs/pages/vite`: one that registers the renderer, `fsRoutes()`, and `routes()`. It takes the options of `routes()`, the `mode` option of `fsRoutes()`, and the renderer's options. `fsRoutes: false` turns file-system routing off, for an app whose pages all come from another plugin.

## Pages and layouts

### File names

A file in `src/routes` is a page (`*.page.*`) or a layout (`layout.*`, or with a name before it, as in `app.layout.*`). A page's path comes from its folders and its file name:

- `users/[id].page.tsx` is at `/users/{id}`, and `docs/[...rest].page.tsx` is a catch-all for the rest of a path under `/docs`.
- A name in parentheses isn't part of the path: `(home).page.tsx` is the index page of its folder, and `(app)/settings.page.tsx` is at `/settings`.
- Two dashes stand for a slash: `project--[id].page.tsx` is at `/project/{id}`, and it needs no folder. A path that has two dashes in it can't be written as a file name. Writing a dash as `%2D` would do it, because Bartok decodes a pattern as it decodes a path, where `%2D` is a dash, and the built app works that way. But Vite's development server doesn't serve a module with a `%` in its name to a browser. Such a page has to come from configuration, where it can have any pattern.
- A name doesn't have to be ASCII: `ürün/[şehir].page.tsx` is at `/ürün/{şehir}`, and it also matches a request that has the path percent-encoded. A letter with a diacritic can be written as one character, or as the letter followed by a combining mark (Unicode's composed and decomposed forms, NFC and NFD), and a file system may store a name in the decomposed form without anybody having chosen that. So a file name is normalized to NFC for its path, the form that a browser sends for a URL that was typed or linked. A request's path isn't normalized: A request with a decomposed path doesn't match the page, and a parameter keeps the form that it was sent in.
- Two pages at the same path are a conditional page and its fallback: `(member)/(home).page.tsx` and `(visitor)/(home).page.tsx` are both at `/`. The first page, in the order of the file names, can decline a request: Its `serverLoad`, its `serverBeforeLoad`, or one of its hooks returns Bartok's `NO_MATCH`, or a layout that only that page has returns it. The next page then responds, both for a document and for a navigation in the browser. The first page must have one of those in a level that the next page isn't behind as well. Otherwise the next page could never be reached, and the routes are rejected when they're generated. Either of the two pages can be client-rendered (see [Rendering modes](#rendering-modes)). If the first one is, its shell is the document for every visitor, because no code of a page runs for a shell, and the condition is evaluated when the page's data is requested. So the status of that document says nothing about who the page is for. File names can also express one path in two ways by mistake (`a/b.page.tsx` and `a--b.page.tsx`, or `[id].page.tsx` and `[slug].page.tsx` in one folder), and this rule catches such a mistake.
- A page or a layout can have any extension but a style sheet's: `docs.page.mdx` is a page when the app has a Vite plugin that compiles MDX, and `layout.css` isn't a layout. A file that isn't a `.js`, `.jsx`, `.ts`, or `.tsx` file can only export its component, as its default export. The build fails when it exports anything else that a page can export, such as `head` or `serverLoad`. For an MDX page with a `head`, give the MDX file a name without `.page`, and write a page file beside it: `export { default } from "./docs.mdx";` and the `head` in `docs.page.tsx`. A TypeScript app also needs a declaration for the format's modules, such as `@types/mdx`.
- A layout applies to the pages in its folder and in the folders inside it. The outermost layout comes first, and the layouts of one folder are ordered by name. Folders decide this, and paths don't: A group in parentheses can have a layout of its own, and `admin--stats.page.tsx` isn't behind the layout of the `admin` folder.

### Exports

A page or a layout can only export the names in this list, and types. Any other export fails the build, and the error lists the names that the file can export. Move a value that another module needs, such as a constant or a helper function, into a module of its own.

A page or a layout can export:

- `default`: the component. A layout's component is optional, and it receives `children`.
- `serverLoad(ctx)`: loads the level's data. It returns the props, or `loaded()` to return more than the props, or another outcome.
- `clientLoad(context)`: loads the level's data in the browser. Its return value replaces the server's data. See [Loading data in the browser](#loading-data-in-the-browser).
- `clientBeforeLoad(context)` (layouts only): the browser's before-load function. It runs in the browser before the request to the server, and before any load function. See [Loading data in the browser](#loading-data-in-the-browser).
- `serverBeforeLoad(ctx)` (layouts only): runs before the inner levels. Its return value is in their `ctx.locals`.
- `serverHooks`: a Bartok chain for the routes of the pages under the level. A Bartok plugin that wasn't written for pages works here unchanged, if it's a chain. A plugin with a [route hook](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/route-hooks.md), such as `cors()`, isn't a chain. Use it in the app, before `pages`. A hook's response is handled like this:
  - A refusal (`refusal(401, data)`, from `@bartokjs/pages`) is a failure of the level, as `refused(401, data)` is when a load function returns it. A hook can only stop a request with a response, so `refused()` doesn't work in a hook, and `refusal()` returns a response. The level's `Boundary` receives the status and the data, both for a page and for its data. The data is sent to the browser, so it has to be something that a visitor may see, and something that devalue can serialize. `refusal()` takes the response's headers as its third argument, and the page's response has them. On a route that isn't a page's, a refusal is an empty response with that status and those headers.
  - A named error (`fail(ctx, "tooManyRequests", 429, details)`) is a failure of the level too. Bartok's own plugins and plugins from packages respond with named errors, because they weren't written for pages. The level's `Boundary` receives the status and, as its data, `{ name, details }` (`NamedFailure`). Both are sent to the browser, so the details have to be something that a visitor may see, and something that devalue can serialize. The error's headers are kept. A hook that you write for your pages can return `refusal()` instead, which needs no name.
  - A redirect (a typed response with a status of 301, 302, 303, 307, or 308, and a `location`) is an ordinary redirect for a page. The data route reports it in its body and keeps the other headers, and the browser navigates there without a full page load.
  - Anything else, like a 429 or a `Response`, is sent unchanged, for a page and for its data. The browser requested data and didn't get any, so it does a full page load, and receives the same response.
  - An error map (`errorMap()`) in the hooks can replace the failure for a name with a response, for example with a redirect to a login page. That response is then handled as a redirect, as above. An error map doesn't change a refusal.
  - A before-load function and a load function can return a response too, and it's handled the same way. They usually refuse with `refused()`.
- `renderOptions`: how the level's pages are rendered. See [Render options](#render-options). A level whose hooks, before-load function, or load function failed contributes no options, and neither do the levels inside it.
- `common`: the values that the level reads from the common data, which any level's load function can set (`loaded(props, { common })`), with their defaults for when no level sets them. It isn't a component, so component refresh doesn't have to handle it: In development, an edit to it is shown without reloading the document, and an edit to the component next to it keeps the component's state (see `hot.ts` in [`src/readme.md`](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/src/readme.md)). The same is true of `head` and `boundaryHead`.
- `Boundary`: the component that's rendered when the level refuses or fails, or when an inner level that has no `Boundary` of its own does.
  - **In the browser**, it's also the error boundary for a level that throws while it's rendered: its component, or anything inside it that none of the app's own error boundaries catches. The layouts outside the level stay as they are, the boundary receives the thrown value as `error` along with the status 500, and the level is rendered again when the page is shown again, by a navigation or after a form. The error is reported the way a browser reports an uncaught error (`reportError`), so the app's error tracking sees it. If a boundary throws too, the next boundary outward takes over, and after the last of them, the renderer's plain boundary.
  - **On the server**, `Boundary` is used for such a level too, and the page is rendered again for it. Nothing tells the server which level threw, so the page is rendered again with the page's own level as failed. If that throws as well, it's rendered with the layout around it as failed, and so on outward, until a render succeeds. The status is 500, the boundary receives no `error` (the thrown value stays on the server, where it's reported once), and no data of the inner levels is sent, as when a load function throws. A page that doesn't throw is rendered once.
  - **An error inside a `<Suspense>` of a page that streams** isn't handled this way: The response has already started by then, and the browser renders that part.
  - **In development, the browser is told what was thrown on the server**, and shows it over the page in the error overlay of Vite's client. It shows the message and the stack trace, with the locations in the original source files, for a hook, a before-load function, a load function, a component that the server renders, a server form, a mutation, and a query. (When Vite itself runs on Bun or on Deno, the stack trace has the lines of Vite's transformed code, unless Vite's module runner is told to map them itself: `sourcemapInterceptor: "prepareStackTrace"` in the `runnerOptions` of the server's environment. Otherwise the module runner leaves the mapping to the runtime, and those two don't do it.) The page under the overlay is the boundary, as it will be in the built app, where the thrown value never leaves the server.
- `head`: the title and the tags that the level adds to the document's head. It's an object (`{ title, description, canonical, "og:title", htmlAttributes, bodyAttributes, htmlClassNames, bodyClassNames, elements }`), or a function that returns one from the props of the level's component and from the page's location: `(props, { url, params }) => ({ title: props.name })`. It isn't a component, and it can't call hooks: The server and the browser both call it, with the same data, before anything is rendered. `Levels["…"]["head"]` is its type for a level, with the level's props and the parameters of its path. `HeadOf` is the type without them. An inner level's head overrides an outer level's, tag by tag. A script in its `elements` is written unchanged, and before the style sheets if it has no `async`, `defer`, or `type`. See [Running a script before the first paint](#running-a-script-before-the-first-paint).
- `boundaryHead`: the same for the level's `Boundary`, while the boundary is shown. Its props are the boundary's (`{ status, data }`, and `error` for a value that was thrown in the browser). The levels outside the failed level add their `head` as usual, and the levels from the failed one inward add nothing. Its type is `BoundaryHead`.

## Running a script before the first paint

When the browser keeps the choice of a dark mode (in `localStorage`, or as the system's preference), the page has to know it before the first paint, or a visitor sees the other theme for a moment. That takes an inline script in the document's head, which a browser runs as soon as it parses it, before any of the body exists. A layout adds the script in its `head`:

```tsx
// src/routes/layout.tsx
const THEME = `(function () {
  var chosen = null;
  try { chosen = localStorage.getItem("theme"); } catch (error) {}
  var dark = chosen
    ? chosen === "dark"
    : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.classList.toggle("dark", dark);
})();`;

export const head: Levels["layout"]["head"] = {
  elements: [{ tagName: "script", key: "theme", textContent: THEME }],
};
```

- **The script owns the class**, and the app's own code changes it afterwards (`classList.toggle("dark")` in a button's handler, which also writes the choice to `localStorage`). The head only adds and removes the class names that it was given in `htmlClassNames`, so the two don't conflict. Don't name `dark` in a `head` as well.
- **Write it as an object**, and not as a function. The shell of a client-rendered page has the `head` of each level whose `head` is an object, so the script is there before the first paint for those pages too. A function waits for the page's data, which a shell doesn't have.
- **It runs once per document.** The browser doesn't touch the script that the server wrote, and navigating between the pages under the layout doesn't run it again. When the browser's head adds the script (after a navigation from a page outside the layout), it runs at that point, like any script that's inserted into a document.
- **With a `Content-Security-Policy`**, an inline script has to be allowed, as anywhere. This script never changes, so its hash in the policy is enough. In an app whose policy has a nonce, the script gets the nonce, and needs no hash; see [Content security policy](#content-security-policy).
- **A choice that's kept in a cookie** needs no script. A layout's `serverLoad` reads the cookie, and its `head` sets the class from the props (`(props) => ({ htmlClassNames: { dark: props.theme === "dark" } })`). The head owns the class in that case, and a shell without the page's data doesn't have it.

The script runs while the document is being parsed, before the first paint, for a server-rendered page and for both kinds of shell.

## Loading data in the browser

A level's `clientLoad` only runs in the browser. It's for data that only a browser has, like something that it stored or a cache of the app's own, and for data that doesn't need a request to the server:

```tsx
import type { Levels } from "../routes.gen.ts";

type Level = Levels["inbox.page"];

export function serverLoad(ctx: Level["ctx"]) {
  return { messages: messagesOf(ctx.user) };
}

export async function clientLoad({ serverData }: Level["client"]) {
  return { ...(await serverData()), draft: localStorage.getItem("draft") };
}

export default function Inbox(props: Level["props"]) {
  // The server rendered without the draft.
  return <Compose draft={"draft" in props ? props.draft : null} />;
}
```

- **Its return value is the level's data**, and it replaces what `serverLoad` returned. A level without a `clientLoad` behaves like a level whose `clientLoad` returns `serverData()` unchanged. A `clientLoad` can return `redirect()` and `refused()`, as a `serverLoad` can. If it throws, the level fails with a 500, and the error is reported the way a browser reports an uncaught error.
- **Its argument** (`Levels["…"]["client"]`) has `params`, `url`, a `signal` that's aborted when the page isn't going to be shown after all, `locals` (what the browser's before-load functions returned, see `clientBeforeLoad` below), `serverData()`, which returns a promise of what the level's `serverLoad` returned (with nothing in it for a level without one), and `served`, which is the same data when it's already in the browser.
- **A component reads the path parameters with the renderer's `useParams()` hook**: `const { id } = useParams<{ id: string }>();`. A load function has them in its argument: `params` in a `clientLoad`, and `ctx.params` in a `serverLoad`. A parameter is already percent-decoded, so don't decode it again.
- **A load function for both sides** is a pair that calls the same function: `serverLoad` for a document, and a `clientLoad` that doesn't send a request to the server for a navigation. `served` keeps the pair from loading the same data twice. It's the level's server data for the page that the server rendered, for a shell that came with data, and after a form (whose response has the page's data). It's `undefined` for a navigation and for a refetch. For example: `clientLoad: (c) => c.served ?? getPosts(c.params.tag)`. When the `serverLoad` returned nothing, `served` is an empty object.
- **The server gets one request** for all of a page's levels, as always. A `clientLoad` doesn't wait for that request unless it calls `serverData()`, so whatever it fetches itself is fetched in parallel, and the load functions of a page's levels run concurrently.
- **The server gets no request at all** when every level of the page that has something on the server (hooks, a before-load function, or a load function) has a `clientLoad` too, and none of them calls `serverData()`. A load function that already has its data, in its own cache, shows the page without a request to the server. The request is sent when the first of them calls `serverData()`. Nothing on the server runs for a navigation that sends no request, not even a hook that guards the page: A `clientLoad` on the layout that has the guard opts into that. When a level has something on the server and no `clientLoad`, the request is sent at once, as before.
- **On the server**, the page is rendered with what `serverLoad` returned, and the browser hydrates it with the same data. `clientLoad` runs right after that, with `serverData()` resolved from the document, and the page is rendered again with what it returned (unless that's the server's data unchanged). So a level's props are one or the other, and their type says so: `Levels["…"]["props"]` is the server's data or the browser's, and a component must treat a value that only the browser adds as optional.
- **A client-rendered page** (see [Rendering modes](#rendering-modes)) has the `clientLoad`'s data from its first render, because there's nothing to hydrate. Its `props` type is the type of the `clientLoad`'s data alone.
- **When the server responds with something else** (a redirect, a level that refused, another page), the browser does what the response says, and the `clientLoad`s' return values are discarded.
- **A refetch** (`useRefetch()`) and a submitted form run `clientLoad` again, as they send a request to the server again.
- **`clientLoad` is removed from the server build**, along with the imports that only it used, just as `serverLoad` is removed from the browser build.
- **Not available in a `clientLoad`**: The options of `loaded()` (`common`, a status, headers) only apply on the server, and they aren't read from a `clientLoad`. `NO_MATCH` and `rewrite()` are server-only too.

A layout's `clientBeforeLoad` is the browser's before-load function. Use it for values that the load functions under it share, and for decisions that don't need the server:

```tsx
export function clientBeforeLoad({
  url,
}: Levels["app/layout"]["clientBefore"]) {
  const session = readSession();
  if (!session) return redirect(`/login?from=${url.pathname}`);
  return { cache: cacheFor(session) };
}
```

- **When it runs**: every time the browser loads a page under the layout, after the `clientBeforeLoad`s of the layouts outside, before any `clientLoad`, and before the request to the server. For the page that the server rendered, it runs once the browser has hydrated the page, just before the `clientLoad`s.
- **Its return value** is in the `locals` of the inner layouts, and of every `clientLoad` from its own level inward, typed by the generated routes. These `locals` are the browser's. The `ctx.locals` that `serverBeforeLoad` returns are the server's, and neither side has the other's.
- **`redirect()`** sends the browser to another URL, and the server gets no request for the page. **`refused()`**, or an error that it throws, is a failure of its level: The levels from it inward load nothing, and the layouts outside are shown with their data, which is requested from the server as for any page. (The server may refuse an outer level, and that's what's shown then.)
- **The server's hooks and before-load functions still guard the page's data.** `clientBeforeLoad` only decides what the browser shows, with what the browser knows.
- **The request for the server's data waits for it**, for the pages under a layout that has a `clientBeforeLoad`. The request is no longer sent at the same time as the request for the page's modules.

## Server, static site, or single-page app

An app with pages is deployed in one of three ways. The first question is whether a server runs when a visitor requests a page:

| At run time                                  | Setup                                                                                                                                                                                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A server                                     | The default. A page is server-rendered and hydrated, or client-rendered; see [Rendering modes](#rendering-modes). Pages that are the same for every visitor can be prerendered; see [Prerendering pages](#prerendering-pages). |
| No server, and some or all pages prerendered | A static site: every page is in `prerender.paths`, and the server entry only runs while the app is built; see [Static sites](#static-sites). A page that only the browser renders has the mode `"client"`.                     |
| No server, and no page prerendered           | A single-page app: `pages({ spa: true })`, with Vite's `index.html` and no server entry; see [Single-page apps](#single-page-apps).                                                                                            |

An app that prerenders its landing page and client-renders everything else is a static site, and not a single-page app, because `spa` doesn't support `prerender`.

## Rendering modes

The server renders a page and the browser hydrates it, unless the page's mode is `"client"`, which makes it a client-rendered page. You set the mode with the `mode` option of `pages()`, a function that's called for each page when the routes are collected:

```ts
// vite.config.ts
pages({
  mode: (route) =>
    route.pattern.startsWith("/app")
      ? "client"
      : route.pattern.startsWith("/dev") &&
          process.env.NODE_ENV === "production"
        ? "none"
        : undefined,
});
```

`mode: () => "client"` makes every page client-rendered. An app that uses the plugins of `@bartokjs/pages/vite` directly gives the same option to `fsRoutes()`.

The function receives the page's `pattern`, its file (`page`), and its `layouts`. It runs where Vite's config runs, so the command and the environment are available. It can return:

- `"hydrate"`, or nothing: The page is rendered on the server and hydrated.
- `"client"`: The page's document is a shell, and it's the same for every visitor (apart from the nonce of a [content security policy](#content-security-policy), if the app has one): an empty root element, the style sheets and the modules of the page's levels, and the browser entry. No code of the page runs for it: no hook, no before-load function, and no load function. Its head has the tags that the levels declare without the page's data, which means a `head` that's an object. A `head` that's a function isn't in it. The browser calls that one when the page is loaded. So the tags of a `head` object are sent to every visitor, as the modules are. The browser finds the page by its path, as it does for a link, requests the page's data if a level has anything on the server, and renders. So a guard of the page responds to the request for the data, and not to the request for the document: A redirect is followed in the browser, a refusal shows the level's `Boundary` there, and the document's own status is 200.
- `{ mode: "client", data: true }`: a shell that has the page's data and its head in it. The hooks, the before-load functions, and the load functions run for the document, as they do for any page's. So the status and the headers are the page's, a redirect redirects the document, the head is in the response, and the browser doesn't request anything before it renders.
- `"none"`: The file isn't a page of the app. This is mostly for pages that only exist in development. A server function in the file has no route either; see [Server functions in a build](#server-functions-in-a-build).

The consequences:

- **The server build has no component of a client-rendered page**, and none of a layout whose pages are all client-rendered. `default` and `Boundary` are removed from the server's copy of the module, along with the code that only they used. So a client-rendered page can import things that only a browser can load, at the top of its module. A layout that also has a server-rendered page is complete on both sides.
- **A form on a client-rendered page** is submitted by the script, to the page's data URL. There's no form before the script runs, so the page accepts no form at its own URL.
- **The browser doesn't reload the document for something that it can't show at the document's URL**, because it would get the same shell again. When the server responds to the data request with something that isn't page data (a hook's own 403, an error page of a hosting platform), the browser shows the renderer's plain boundary with that status, or with 500.
- **A client-rendered page is found by its path.** If a hook of the app before the pages rewrites a request to a `client` page that has no server data, the rewrite isn't followed: The browser doesn't know any page for the path that it's at.
- A plugin that provides pages sets the mode in each page's entry: `{ pattern, page, layouts, mode: "client", data: true }`. It provides a file that isn't a page too, with `mode: "none"`, so that the server functions under the file's layouts are known to have no page.

Not available yet: a mode for a page that only the server renders, something to show in the root element before the script has run (the app's own CSS can do that for now, with `#root:empty::before`), layouts that the server renders around a page that it doesn't render, and a single load function that runs on both sides (a `serverLoad` and a `clientLoad` that call the same function do that for now).

## Prerendering pages

`pages({ prerender })` writes pages as files when the app is built. Use it for a page that's the same for every reader, such as a home page or a pricing page.

```ts
// vite.config.ts
pages({ prerender: ["/", "/pricing"] });
```

After the server and the client are built, the build starts the built server, requests each path and the page's data, writes the responses into the client build's directory, and stops the server:

- `/` is written as `index.html`, `/pricing` as `pricing.html`, and a path with a trailing slash, such as `/docs/`, as `docs/index.html`.
- A page's data is written to the path that the browser requests when a reader navigates to the page: `_app/data/pricing/data.json`. A page without server data has no data file.
- A response that isn't an HTML document with the status 200 fails the build, and the error names the path and the status. A redirect fails the build too.
- A client-rendered page's shell has the status 200 for every path that the page matches. If the app has a client-rendered catch-all page, a mistyped path in the list is written as that page's shell, and the build doesn't fail. With `notFound`, the build warns about a path whose document is the same as `404.html`.
- The build doesn't follow links. It writes the paths in the list and nothing else.
- A path in the list can't have a query string or a hash. A prerendered file is the same for every query string, and its content is what the server rendered for the path alone. A page that depends on the query string must read it in the browser, in a `clientLoad`. If the page has nothing worth showing before the `clientLoad` has run, make it client-rendered; see [Rendering modes](#rendering-modes).

The list can also be a function. The build calls it once with the app's pages, and it returns the paths. Each page has its `pattern`, which is the page's path in Bartok's notation (`/links/{slug}`), its file (`page`), its `layouts`, and its `mode`. The function can be `async`.

```ts
// vite.config.ts
pages({
  // Every page without a path parameter.
  prerender: (routes) =>
    routes
      .map((route) => route.pattern)
      .filter((pattern) => !pattern.includes("{")),
});
```

The server is started with `node` and the server build's entry (`node dist/server/entry.server.js`), on a free port. The process has two more environment variables: `PORT`, which `serve()` reads when it's called without a `port`, and `BARTOK_PAGES_PRERENDER`, which is `"1"`. Pass an object to start the server another way:

```ts
pages({
  prerender: {
    paths: ["/", "/pricing"],
    command: "bun dist/server/entry.server.js",
    url: "http://localhost:4000",
  },
});
```

- `command` runs in a shell, in the app's root. It can be a package script or a platform's local server.
- With Cloudflare's Vite plugin, the command is `vite preview`, which runs the built worker in workerd: `command: "vite preview --port 4173 --strictPort"`, with `url: "http://localhost:4173"`. A worker doesn't have the process's environment variables, so it doesn't see `BARTOK_PAGES_PRERENDER`.
- `url` is the address where the server responds, and `PORT` is its port. A command that doesn't read `PORT` needs its own port option, and `url` must have the same port.
- A server that listens on `localhost` listens on one of its two addresses. When `url` has the host `localhost`, the build requests `127.0.0.1` and `[::1]` as well, and uses the address that responds.
- `command: false` starts nothing. The build requests the pages from a server that's already running at `url`.
- `timeout` is how long the build waits for the server's first response, in milliseconds. The default is 30 seconds.
- `notFound: true` writes `404.html`, for a static file host; see [Static sites](#static-sites).

On a server with a file system, `staticFiles()` serves the prerendered files; see [Serving the client build's files](#serving-the-client-builds-files). A worker on Cloudflare doesn't need anything: Cloudflare serves a static asset before it invokes the worker, and it serves `pricing.html` at `/pricing`. It redirects `/pricing.html` and `/pricing/` to `/pricing`.

## Static sites

An app whose pages are all prerendered can be deployed to a static file host, with no server at run time. `dist/client` is the complete site: the prerendered pages, their data files, the scripts and style sheets, and the `public` folder's files.

```ts
// vite.config.ts
pages({
  prerender: {
    paths: (routes) => [
      // Every page without a path parameter.
      ...routes
        .map((route) => route.pattern)
        .filter((pattern) => !pattern.includes("{")),
      ...slugs.map((slug) => `/links/${slug}`),
    ],
    notFound: true,
  },
});
```

- **The app still needs a server entry.** The build starts the built server to request the pages, and nothing runs the server after the build. The server entry from [Setup](#setup) works unchanged. `staticFiles()` is optional in it, because the host serves the files.
- **Every page must be in `paths`,** and a page with a parameter in its path must be there once for each value. A path that isn't in the list has no file, so the host can't serve the page at its URL. The function above returns the pattern of each page without a parameter, which is that page's path, so a new page is prerendered without a change to the config. Vite's config can import the module that has a parameter's values, as `slugs` above.
- **A `serverLoad` runs when the app is built.** Its data is in the page's file and in the page's data file. Server forms, mutations, and queries need a server, so they don't work on a static site.
- **Pages can be hydrated or client-rendered.** By default, a page's file has the HTML that the server rendered. With `mode: () => "client"`, every file is a shell, and the browser renders the page; see [Rendering modes](#rendering-modes).
- **`notFound: true` writes `404.html`.** The build requests `/404` and writes the response as `404.html`. The response must be an HTML document, with the status 404 or 200. Add a catch-all page at the root, `[...notFound].page.tsx`, to respond at that path, or name a page's path with `notFound: "/not-found"`. Hosts such as [Cloudflare Pages](https://developers.cloudflare.com/pages/configuration/serving-pages/) and [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-custom-404-page-for-your-github-pages-site) send `404.html` for a path that has no file.
- **With hydrated pages, `404.html` has the catch-all page as the server rendered it.** Every URL without a file shows that page.
- **With client-rendered pages, `404.html` is a shell,** and the browser renders the page that matches the URL that it's at: the catch-all page, or a page with a parameter (`/links/nope` matches `links/[slug].page.tsx`). That page must have nothing on the server in any of its levels, such as a `serverLoad`. A URL without a file has no data file either, so the browser can't get the page's data, and it shows the renderer's plain boundary with the status 404. A page with a parameter that loads its data in a `clientLoad` must handle a value that doesn't exist.
- **A page that's rendered from `404.html` has the status 404.** A browser shows the page all the same, but a link preview or a monitor sees a missing page. For the status 200, add a rewrite on the host from the page's paths to a prerendered shell. A shell without data renders the page that matches the URL, whichever page the shell was written for. On Cloudflare Pages and on Netlify, a rewrite is a line with the status 200 in `public/_redirects`, such as `/links/* /links 200`; see [Redirects](https://developers.cloudflare.com/pages/configuration/redirects/) and [Rewrites and proxies](https://docs.netlify.com/routing/redirects/rewrites-proxies/).
- **`vite preview` doesn't serve a static site.** It doesn't send `pricing.html` at `/pricing`, or `404.html` for a path without a file. Use the host's local server to look at the build, such as `wrangler pages dev dist/client` for Cloudflare Pages.

An app whose pages need no server at all can be built without a server entry; see [Single-page apps](#single-page-apps). Not available yet: a check that every page is in `paths`.

## Single-page apps

`pages({ spa: true })` builds the app as a single-page app (SPA), with no server. Vite's own `index.html` is the document of every page, as in any Vite app, and the browser renders every page. The build is a folder of files for a static file host. There's no server entry, and no plugin that runs one:

```ts
// vite.config.ts
import { pages } from "@bartokjs/react/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), pages({ spa: true })],
});
```

```html
<!-- index.html -->
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>My app</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/entry.client.tsx"></script>
  </body>
</html>
```

The packages are those of [Setup](#setup), without vavite, and so is the browser entry. See [the `pages-spa` example](https://github.com/bartokjs/bartokjs/tree/main/examples/pages-spa) for a whole app. `vite` starts Vite's development server, and `vite build` writes the site to `dist`.

- **Every page is client-rendered.** A level loads its data in `clientLoad`, and a layout guards its pages in `clientBeforeLoad`; see [Loading data in the browser](#loading-data-in-the-browser). The build fails for anything that needs a server: `serverLoad`, `serverBeforeLoad`, `serverHooks`, or `renderOptions` in a page or a layout, a server form, a mutation, or a query, and a `mode` that's anything but `"client"` or `"none"`.
- **Every page has the same document.** The browser finds the page by its path, runs its load functions, renders it, and then updates the head to what the page's levels declare.
- **The head of `index.html` is the page's head.** The plugin adds the head's end marker (`<meta name="bartok-pages-head-end">`) at the end of the head that `index.html` has, so the title and the tags there are part of the managed head: A page's `title` replaces the title of `index.html`. A tag that's after the marker, like what Vite adds for the build, is left alone. Vite's `transformIndexHtml` hooks run for `index.html`, so a plugin that adds tags to it works.
- **A script that must run before the first paint**, like the dark mode script of [Running a script before the first paint](#running-a-script-before-the-first-paint), goes into the head of `index.html`.
- **The host must send `index.html` for every path that has no file.** This is called a fallback or a rewrite. Vite's development server and `vite preview` do it. On Cloudflare Workers, set the static assets' `not_found_handling` to `"single-page-application"`; see [Single Page Application (SPA)](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/) for the configuration. On Netlify, add the line `/* /index.html 200` to a `_redirects` file in the `public` folder; see [History pushState and single-page apps](https://docs.netlify.com/routing/redirects/rewrites-proxies/#history-pushstate-and-single-page-apps). Without a fallback, only `/` has a page, and a reload anywhere else gets the host's 404.
- **A path that no page matches** shows the catch-all page, if the app has one (`[...notFound].page.tsx`), and the renderer's plain boundary with the status 404 otherwise. The document's own status is the host's, which is 200 with a fallback.
- **`src/routes.gen.ts` is still generated**, because the pages and the layouts import their types from it (`Levels`). Nothing imports it at run time, so it isn't in the build.
- **`pages()` sets less of Vite's config.** It sets `appType` to `"spa"`, which makes Vite serve `index.html`, and `build.assetsDir` to `_app/assets`. It sets no input and no output folder: Vite builds `index.html` into `dist`, as usual. `spa` doesn't support `prerender` and `clientEntry`.

## Navigating outside a component

A component navigates with the renderer's `Link` and `useNavigate()`. Code that isn't a component, such as a handler for a keyboard shortcut, uses the navigation that `start()` returns:

```tsx
// src/entry.client.tsx
import { start } from "@bartokjs/pages/client";
import { find, hooks, renderer, routes } from "./routes.client.gen.ts";

const navigation = await start({ routes, find, renderer, hooks });

addEventListener("keydown", (event) => {
  if (event.key === "?") void navigation.navigate("/help");
});
```

- `navigate(url, options)` navigates like a clicked `Link`, with the options `replace` and `scroll`. It returns a promise of whether the page was shown.
- `location()` returns `current`, the URL of the page that's shown, and `pending`, the URL of the page that's being navigated to.
- `subscribe(listener)` calls the listener when the location changes, and returns a function that unsubscribes.
- `prefetch(url)` imports the modules of a URL's page before a navigation.

The promise resolves when the first page's modules and data are loaded, and the renderer has the page.

## Coming from a Vite single-page app

An app that was built with Vite and a client-side router changes in these places:

- **`index.html` is gone**, unless the app stays a single-page app; see [Single-page apps](#single-page-apps). The server writes each page's document. The tags that `index.html` had for every page go into the root layout's `head`: links and other tags in `elements`, and the language in `htmlAttributes`. CSS that must apply before the style sheets load is a `style` element there. A layout needs no component for this:

  ```tsx
  // src/routes/layout.tsx
  import type { Levels } from "../routes.gen.ts";
  import "./global.css";

  export const head: Levels["layout"]["head"] = {
    htmlAttributes: { lang: "en" },
    elements: [
      { tagName: "link", rel: "icon", href: "/favicon.svg" },
      { tagName: "style", textContent: "html { background: #000; }" },
    ],
  };
  ```

- **The root element is `<div id="root">`.** CSS that selected another element, such as `#app`, must select `#root`.
- **A plain `<a>` loads a document.** Some routers, such as preact-iso, navigate in the browser for every link on the page. Bartok Pages does that for the renderer's `Link`, and for the links inside a `LinkContainer`. A link that wasn't converted still works, with a full page load, so everything that the app kept in memory is lost on it.
- **`useParams()` comes from the renderer** (`@bartokjs/react` or `@bartokjs/preact`), and returns the path parameters of the component's page. A load function has them in its argument. See [Loading data in the browser](#loading-data-in-the-browser).
- **A layout stays mounted** while the visitor navigates between its pages. State that must survive a navigation between pages belongs in a layout's component.
- **`vite build` builds the client and the server.** `pages()` sets Vite's `builder` option, which is what `vite build --app` does. A single-page app (`spa: true`) only has the client build.
- **The client build is in `dist/client`**, and not in `dist`. A deploy script that uploaded `dist` must upload `dist/client`. The build doesn't delete the files that an earlier build left in `dist` itself.

## Serving the client build's files

On Node, Bun, and Deno, the server serves the client build's files itself. `staticFiles()` from `@bartokjs/pages/static` does that. Use it before the pages:

```ts
// src/entry.server.ts
import { bartok } from "bartokjs";
import { staticFiles } from "@bartokjs/pages/static";
import { pages } from "./routes.gen.ts";

const handler = bartok()
  .use(staticFiles(new URL("../client", import.meta.url)))
  .use(pages)
  .createHandler();
```

`staticFiles()` is Bartok's `serveStatic()` with the options that an app with pages needs. It reads the directory once, at startup. Every file is sent with an `ETag`, and each kind of file has its own `cache-control`:

| Files                                                        | `cache-control`                       | Option   |
| ------------------------------------------------------------ | ------------------------------------- | -------- |
| The files that Vite built, in `_app/assets`                  | `public, max-age=31536000, immutable` | `assets` |
| Prerendered pages, their data files, and any other HTML file | `public, max-age=0, must-revalidate`  | `pages`  |
| Everything else, which is the content of the `public` folder | `public, max-age=3600`                | `public` |

```ts
staticFiles(new URL("../client", import.meta.url), {
  cacheControl: { public: "public, max-age=86400", pages: false },
});
```

- A value in `cacheControl` replaces the default for that kind, and `false` sends no `cache-control`.
- A prerendered page is sent at its path (`pricing.html` at `/pricing`), and its data file at the path that the browser requests. Each of these files has a route of its own, so the page's route doesn't handle it.
- A file of the `public` folder has a route of its own too. Without one, a page with a parameter in its path, such as `/[page]`, would handle `/robots.txt`.
- `assetsDir` names the folder of the files that Vite built, for an app whose config sets `build.assetsDir`.
- `precompressed` is the option of `serveStatic()`.

When the platform serves the files, the app's headers don't apply to them. Cloudflare sends a worker's static assets with `cache-control: public, max-age=0, must-revalidate` and an `ETag`, which suits a prerendered page's data and the `public` folder. An HTML file can arrive without the `ETag`: A `workers.dev` address sends none, and a zone setting that rewrites HTML can remove it on a custom domain. A browser then downloads a prerendered page again on every visit. `pages({ headersFile: true })` writes a `_headers` file into the client build, with one rule that makes the files in `_app/assets` immutable. Cloudflare reads that file. When the app's `public` folder has a `_headers` file, the build keeps its content and adds the rule after it.

## The runtime's own server in development

With `vavite()` and no options, the server entry exports a listener, and Vite's development server calls it for every request. That server is Node's `http` server, also when Bun or Deno runs Vite. To develop with Bun's server, Deno's server, or uWebSockets.js, the entry starts its server itself, and vavite's entry type `runnable-server` makes Vite's server proxy to it:

```ts
// vite.config.ts
vavite({
  entries: [
    {
      entry: "/src/entry.server.ts",
      type: "runnable-server",
      proxyOptions: { target: "http://localhost:3000" },
    },
  ],
});
```

```ts
// src/entry.server.ts
import { bartok } from "bartokjs";
import { serve } from "bartokjs/bun";
import { pages } from "./routes.gen.ts";

const last = import.meta.hot?.data.server as
  | ReturnType<typeof serve>
  | undefined;
await last?.close({ force: true });

const server = serve(bartok().use(pages).createHandler());

if (import.meta.hot) {
  import.meta.hot.data.server = server;
  import.meta.hot.accept();
}
```

- **The runtime runs Vite**: `bun --bun vite`, or `deno run -A npm:vite`. For uWebSockets.js, Node runs Vite, and `serve()` comes from `@bartokjs/uwebsockets`.
- **The entry closes the server that its last run started.** After an edit, Vite runs the entry again in the same process, and the old server still has the port. The entry keeps its server in `import.meta.hot.data` and doesn't close it in `dispose`, because a full reload doesn't call `dispose`; see [Hot reloading on the server](#hot-reloading-on-the-server).
- **`bartokjs/serve` needs a setting in development.** That entry selects the runtime's `serve()` by the package's export conditions, and Vite resolves a dependency of the server with Node's conditions. Name the runtime's condition in `ssr.resolve.externalConditions`: `["bun", "node"]`, or `["deno", "node"]`. An import of `bartokjs/bun` or `bartokjs/deno` needs no setting.

[`examples/pages-custom-server`](https://github.com/bartokjs/bartokjs/tree/main/examples/pages-custom-server) is an app with this setup, on Bun.

## On Cloudflare Workers

[Cloudflare's Vite plugin](https://developers.cloudflare.com/workers/vite-plugin/) runs the app as a worker in workerd, in development and in `vite preview`. It takes vavite's place in the Vite config, and the server entry is a worker:

```ts
// vite.config.ts
import { pages } from "@bartokjs/react/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    react(),
    pages({
      prerender: {
        paths: ["/"],
        command: "vite preview --port 4173 --strictPort",
        url: "http://localhost:4173",
      },
      headersFile: true,
    }),
    cloudflare({
      config: (loaded) => ({
        ...loaded,
        worker: {
          ...loaded.worker,
          name: "my-app",
          entrypoint: "src/entry.worker.ts",
          compatibilityDate: "2026-12-01",
        },
      }),
    }),
  ],
});
```

```ts
// src/entry.worker.ts
import { bartok } from "bartokjs";
import { createCloudflareHandler } from "bartokjs/cloudflare";
import { pages } from "./routes.gen.ts";

export default {
  fetch: createCloudflareHandler(bartok().use(pages)),
};
```

- **The worker's configuration** is in the plugin's `config` option here. Version 2 of the plugin also reads a `cloudflare.config.ts`. It doesn't read a `wrangler.jsonc`.
- **The build goes to `.cloudflare/output`**, whatever `build.outDir` says. `vite preview` runs the built worker from there, and `cf deploy --prebuilt` deploys it.
- **The client build's files are the worker's static assets.** Cloudflare serves a static asset before it invokes the worker, so the worker doesn't use `staticFiles()`. `headersFile: true` makes the files in `/_app/assets` immutable; see [Serving the client build's files](#serving-the-client-builds-files).
- **Prerendering uses `vite preview`** as its command, as in the config above. [Prerendering pages](#prerendering-pages) describes the options.
- **A worker that imports `node:async_hooks`**, for `AsyncLocalStorage`, needs the `nodejs_compat` compatibility flag: `compatibilityFlags: ["nodejs_compat"]` in the worker's configuration. Bartok Pages and its renderers don't import it.
- **Name the dependencies that Vite finds late.** Cloudflare's plugin pre-bundles the worker's dependencies before the worker starts. Vite finds most of them by scanning the app's source, and it finds the others when the worker first runs (`new dependencies optimized` in Vite's log). The worker is reloaded then. A reload while the worker is still starting can load a package twice, and Vite exits with `error when starting dev server`. Dependencies that are named in `environments.ssr.optimizeDeps.include` are pre-bundled at the start. With Preact's preset, name `preact/debug`, `preact/devtools`, and `preact/jsx-dev-runtime`.

[`examples/pages-cloudflare`](https://github.com/bartokjs/bartokjs/tree/main/examples/pages-cloudflare) is an app with this setup.

## On Fastly Compute

[vite-plugin-fastly](https://github.com/cyco130/vite-plugin-fastly) runs the app as a Compute service in Fastly's local server during development, and compiles it to a Wasm binary in a build. It takes vavite's place in the Vite config:

```ts
// vite.config.ts
import { pages } from "@bartokjs/react/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { fastly } from "vite-plugin-fastly";

export default defineConfig({
  environments: {
    ssr: {
      build: { rolldownOptions: { input: "src/entry.fastly.ts" } },
      keepProcessEnv: false,
      optimizeDeps: { rolldownOptions: { output: { minify: true } } },
    },
  },
  plugins: [react(), fastly(), pages()],
});
```

```ts
// src/entry.fastly.ts
import { bartok } from "bartokjs";
import { createFastlyHandler } from "bartokjs/fastly";
import { PublisherServer } from "@fastly/compute-js-static-publish";
import { command } from "vite-plugin-fastly:environment";
import rc from "../static-publish.rc.js";
import { pages } from "./routes.gen.ts";

const handler = createFastlyHandler(bartok().use(pages));

export default handler;

if (command === "build") {
  const files = PublisherServer.fromStaticPublishRc(rc);

  addEventListener("fetch", (event) => {
    event.respondWith(
      files
        .serveRequest(event.request, { fallback: false, healthCheck: false })
        .then((file) => file ?? handler(event)),
    );
  });
}
```

- **The entry's default export returns the response.** In development, the plugin's module runner calls it for every request. `createFastlyHandler()` makes that function. `createFastlyListener()` makes a listener for Fastly's `fetch` event, which responds through the event.
- **A service has no file system**, so `staticFiles()` doesn't work there. [Fastly's static publisher](https://github.com/fastly/compute-js-static-publish) puts the client build's files into a KV Store (`compute-js-static-publish publish-content`, after `vite build`), and its `PublisherServer` serves them. The service must look for a file before it runs the app: A prerendered page is a file, and its page's route would respond otherwise. In the publisher's config, `autoExt: [".html"]` serves `pricing.html` at `/pricing`, and `staticItems: ["/_app/assets/"]` gives Vite's files a long `max-age`. `PublisherServer` sends a compressed file without `vary: accept-encoding`, so add that header to its responses, as the example does.
- **`fastly()` comes before `pages()` when the app prerenders.** The plugin then compiles the service before the build requests the pages. The prerender command publishes the files and starts the compiled service: `compute-js-static-publish publish-content --local && fastly compute serve --file dist/server/app.wasm --addr 127.0.0.1:4173`, with `url: "http://127.0.0.1:4173"`. Publish again after the build, so the KV Store has the prerendered pages.
- **Fastly's local server gives a request 128 MB of memory.** In development, React is over that limit unless `keepProcessEnv` is `false`, which loads one of React's two builds, and the pre-bundled dependencies are minified. Both settings are in the config above.
- **Every request runs in its own instance of the service.** Module-level state lasts for one request, so an in-memory store is empty for every request. Keep such state in one of Fastly's stores, like a KV Store. [Fastly Compute](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/fastly-compute.md) describes this limit and the platform's other limits.
- **A service has no `AsyncLocalStorage`.** A module that imports `node:async_hooks` doesn't run there.

[`examples/pages-fastly`](https://github.com/bartokjs/bartokjs/tree/main/examples/pages-fastly) is an app with this setup, with a prerendered page and the publisher's configuration.

## Hot reloading on the server

With `node --watch` or nodemon, an edit restarts the process, and every connection and every in-memory value starts over. Vite's development server keeps the process and replaces modules instead (hot module replacement, HMR). After an edit, Vite runs the edited module again, and every module that imports it, up to the server entry. The modules that the edited module imports aren't run again, and they keep their state.

A module that creates a resource at its top level, such as a database connection pool, an in-memory store, or a timer, creates a new one each time it runs again. The old one stays open.

**Create the resource in a module of its own**, and import it where it's used. Editing a page or a route doesn't run that module again:

```ts
// src/stores.ts
import { memoryRateLimitStore } from "bartokjs/rate-limit";

export const limits = memoryRateLimitStore();
```

Bartok's in-memory stores (`memoryRateLimitStore()`, `memoryCacheStore()`, `memoryStorage()`) are such resources. The server entry runs again after every edit to a page, so a store that's created there is empty after every edit.

**Editing the resource's own module still runs it again.** To keep the resource across that edit, the module accepts its own updates, and it keeps the resource for its next run in `import.meta.hot.data`:

```ts
// src/db.ts
import { Pool } from "pg";

export const db: Pool = import.meta.hot?.data.db ?? new Pool();

if (import.meta.hot) {
  import.meta.hot.data.db = db;
  import.meta.hot.accept();
}
```

- **`import.meta.hot.accept()` makes Vite replace only this module.** The modules that import it don't run again. Write the call out in full: Vite finds it by its text, and doesn't see `const hot = import.meta.hot; hot.accept()`.
- **A full reload runs every module again.** Vite does one when no module accepts an edit, and sometimes when a file is deleted. `import.meta.hot.data` survives a full reload, so `db` above does too.
- **`dispose` runs before a module is replaced, and a full reload doesn't call it.** So the module above stores the pool when it creates it, and not in `dispose`.
- **A resource that can't be passed on** is closed in `dispose`: `import.meta.hot.dispose(() => clearInterval(timer))`. For a full reload, close it in a listener as well: `import.meta.hot.on("vite:beforeFullReload", () => clearInterval(timer))`.
- **`import.meta.hot` is `undefined` in the built app**, so the build removes these blocks.
- **When the resource's configuration changes**, the module has to create the resource again. [vavite's readme](https://github.com/cyco130/vavite#cleaning-up-resources-on-hot-reload) shows how to compare the old configuration with the new one.

Each platform's plugin runs the server's modules in its own way:

- **With vavite**, the server entry accepts its own updates too: `if (import.meta.hot) import.meta.hot.accept();`.
- **With Cloudflare's Vite plugin**, the modules run in workerd, and `accept()`, `dispose()`, and `import.meta.hot.data` work the same way there.
- **With `vite-plugin-fastly`**, Fastly's local server runs every request in a new instance of the service, as Fastly Compute does. Module-level state only lasts for one request, so there's nothing to keep and nothing to close.

## Server forms

A server form is a server function that a `<form>` is submitted to. It works without a script in the browser. When a script runs, the form is submitted without a full page load.

```tsx
import { redirect, serverForm } from "@bartokjs/pages";
import { useForm } from "@bartokjs/react";

const createProject = serverForm(NewProject, async (ctx, input) => {
  const project = await projects.create(input);
  return redirect(`/projects/${project.id}`);
});

export default function Projects() {
  const form = useForm(createProject);
  return (
    <form {...form.props}>
      <input name="name" />
      <button disabled={form.pending}>Create</button>
    </form>
  );
}
```

- **Where to write it.** A server form is the value of a `const` at the top level of a module, exported or not. The module can be a page, a layout, or a component's own file. The plugin finds it there. A call to `serverForm()` anywhere else (inside a component, or wrapped in a function of your own) is a build error, because the plugin couldn't give it a name. Don't export one from a page or a layout: The exports of a level have fixed names.
- **The browser only gets the form's name.** The function, the schema if nothing else uses it, and the imports that only they used are removed from the browser's copy of the module, as a level's `serverLoad` is. The name is derived from the module's path and the variable's name, and it reveals neither.
- **The function receives** the request's context, as the layouts above the server form's module left it, and the form's data. That's a `FormData`, or with a schema (of any [Standard Schema](https://standardschema.dev) library), the schema's output. The schema is given the `FormData` itself, so it has to be a schema that accepts one. If the schema rejects the form, the function isn't called.
- **Its return value** is the form's `data`. `redirect()` redirects the browser. `refused(status, data)` rejects the form: The page has that status, and the form has the data as its `error`. If the function throws, the error is reported, and the form fails with a 500.
- **When it runs**: after the hooks and the before-load functions of the layouts above the server form's module, before those of the inner levels, and before the page's load functions. So the page in the response shows what the function changed. A value that a hook created before the function ran (`ctx.user`) isn't updated, so a form that changes something that a hook reads has to redirect.
- **Only the layouts above the server form's module guard it**, whichever page it's submitted from. A form can be submitted from any page under those layouts, and their hooks and before-load functions run before it. Those of an inner level don't: A condition that makes such a level refuse the page doesn't keep the form out. A server form in a page's module belongs only to that page, and it's behind everything that the page is behind. A module outside the pages folder counts as a module of that folder itself, so its server forms are only behind the root layout, and they can be submitted from every page.
- **A form for signing in again**, on a page whose visitor is no longer signed in, is therefore a server form outside the folder that requires a session. The page learns that the session ended (`useRefetch()`, see [Refetching a page's data](#refetching-a-pages-data)) and stays, the form is submitted from it, and the function runs before the folder's layout refuses the request. The function redirects to the page, which is then requested again with the new cookie. With `useForm(signIn, { stay: true })`, a wrong password leaves the page as it is too. Without `stay`, the page is shown as it came back after the form, which is the folder's refusal.
- **How it's submitted.** The form is posted to the page's own URL, with the form's name in the query string (`?_action=...`). Without a script, the response is the page, rendered again, or the redirect. With a script, the same form is posted to the page's data URL, and the response has the page's data as it is after the form, along with the form's result: one request for both. When a document is the response to a form, the name is removed from its URL once the browser's script runs.
- **The renderer's `useForm(serverForm, { stay })`** returns `props` for the `<form>`, `pending`, `data`, `error` (`{ status, data, issues }`, where `issues` is what the schema reported), and `values` (see below). A form's result is available until another page is shown. With `stay`, a form that a script submitted leaves the page as it is, except for the form's result, when the page itself is refused or fails after the form. A redirect is followed either way.
- **A form from another site** has to be rejected by the app: Use Bartok's `csrf()` before the pages.
- **The values that were typed into a rejected form.** A form that a script submitted is still on the screen as it was filled in. A form that the browser submitted itself comes back as a new document with empty fields, unless the server form keeps the values: `serverForm(schema, fn, { keepValues: true })`, or `keepValues: ["name", "email"]` for those fields only. `useForm()` then returns them as `form.values`, to use as the fields' initial values: `<input name="email" defaultValue={form.values.get("email")} />`, and `form.values.getAll("interest")` for checkboxes. Only text fields are kept, never a file, and only for a form that the schema or the function rejected, or that failed. Nothing is kept unless the server form says so, because the kept values are written into the document. Name the fields when one of the form's fields is a password.
- **Not available yet**: A form's limits are Bartok's defaults (`parseFormData()`).

## Mutations

A mutation is a server function that changes something. The browser calls it with a value, from an event handler, an effect, or a `clientLoad`.

```tsx
import { serverMutation } from "@bartokjs/pages";
import type { Levels } from "../../routes.gen.ts";

const rename = serverMutation(
  Rename,
  async (ctx: Levels["orgs/[org]/layout"]["ctx"], input) => {
    await projects.rename(ctx.params.org, input.id, input.name);
    return { renamed: input.name };
  },
);

export function RenameButton(props: { id: string }) {
  return (
    <button onClick={() => void rename({ id: props.id, name: "Ada" })}>
      Rename
    </button>
  );
}
```

- **Where to write it**: like a server form, as the value of a `const` at the top level of a module, exported or not. The plugin finds it there, and a call to `serverMutation()` anywhere else is a build error.
- **The browser gets a function that sends a request to the server**, and none of the server function's code: The function, the schema if nothing else uses it, and the imports that only they used are removed. The code that sends the request is only imported by a module that has a mutation, so an app without one doesn't include it.
- **Its argument** is a single value, and only with a schema (of any [Standard Schema](https://standardschema.dev) library). The call takes the schema's input, and the function receives the schema's output. Without a schema, the call takes no argument, and the function only receives the context: A value that comes over the network has no type until something has validated it. The value is serialized with devalue in both directions, as a page's data is, so a `Date`, a `Map`, and a `Set` arrive as they were sent.
- **Its result** is the function's return value, as the value of the promise. Anything else rejects the call with a `ServerCallError`. The error has `status`, and `data` (what the function refused with, `refused(status, data)`, or what a hook before it refused with, which is the name and the details for a named error), `issues` (what the schema reported), or `redirect`. A call that got no response has the status 0, and the reason as its `cause`. If the function throws, the error is reported on the server, and the status is 500.
- **Only the layouts above its module guard it**, whichever page calls it. Their hooks and before-load functions run before it, and it receives the context that they produced (its type is the layout's `ctx` in `Levels`). A mutation in a page's module is behind everything that the page is behind, and a module outside the pages folder counts as a module of that folder itself.
- **Its URL** is `/_app/fn/<id>`. `<id>` is a hash of the module's path and the variable's name, which reveals neither, or the function's own `id` (see [Moving or renaming a server function](#moving-or-renaming-a-server-function)).
- **A hook of the app that checks the path doesn't guard it**, because the page's path isn't in the URL. For example, a hook before `pages` that requires a session for every path under `/admin` runs for the pages there, but not for their mutations and queries. Put such a check in the folder's layout. The same applies to the rules of a proxy or a CDN.
- **Its path parameters come from the current page.** The call sends the ones that the mutation's folder has, in the query string (`_params`), and the layouts' hooks and the function have them in `ctx.params`, as they do for a page. Without them, the server rejects the call with a 400. So a mutation under a folder with a parameter is called from a page under that folder, which is a page behind the same layouts. From any other page, the call is rejected before a request is sent. That includes a page in another folder with a parameter of the same name (`teams/[org]` isn't `orgs/[org]`). A mutation with no parameter above it can be called from anywhere.
- **From anywhere else, `at()` names the page**: `rename.at("/orgs/acme")(input)` calls the mutation for the page at that URL, which has to be a page under the mutation's folder (anything else is rejected, again before a request is sent). The URL is resolved as a link on the current page is, so `"../other"` works too.
- **The page's query string isn't sent.** The hooks before the function see the path's parameters, and no `?tab=2`: A query string changes with what a visitor does on a page, and a query would have a different URL for each one. A hook or a before-load function that reads the query string (for an invitation, or a preview) gets it through `at()`. The query string of the URL that `at()` is given is sent with the call: `rename.at("/orgs/acme?invite=…")(input)`.
- **A redirect**, from a layout whose visitor is no longer signed in or from the function itself, navigates the browser to its target, and rejects the call. With `rename(input, { stay: true })`, the browser stays, and the error says where the redirect pointed. `signal`, in the same options, aborts the request.
- **The page's data isn't refetched automatically.** After a mutation that changed what the page shows, call `await refetch()` of `useRefetch()`.
- **It can't be called on the server**: It throws there. When the server needs the same logic too (a load function that reads what the mutation writes), put it in a plain function that both call.
- **A request from another site** has to be rejected by the app: Use Bartok's `csrf()` before the pages. The browser sends a call's value as `application/vnd.devalue+json`. A body with any other content type isn't read, except `application/json`, which earlier versions sent. A form on another site can't send either content type.
- **Not available yet**: a typed refusal (the `data` of a `ServerCallError` is `unknown`), and a limit of your own for the size of the request body (it's 1 MiB).

## Queries

A query is a server function that reads something, and the browser calls it with a value. It's written, guarded, and called like a mutation, and it's rejected in the same way:

```ts
import { serverQuery } from "@bartokjs/pages";

const search = serverQuery(
  Search,
  (ctx: Levels["orgs/[org]/layout"]["ctx"], input) =>
    projects.search(ctx.params.org, input.text),
);

// In the browser:
const found = await search({ text });
```

The difference is how the request is sent:

- **With a GET, at a URL that's specific to the argument**: the URL that a mutation would have, then a key, and the value itself in the query string: `/_app/fn/<id>/<key>.json?_input=<the value>&_params=<the path parameters>`. So a cache can store a response, and a response can be a static file: A static file host ignores the query string, and serves the file at the path.
- **The key** is a hash of the path parameters and the value, as they're serialized: 14 lowercase letters and digits, however long the value is, so it's a valid file name anywhere. The server doesn't read it. Two values whose keys are in a different order (`{ a, b }` and `{ b, a }`) have different keys. They're only the same call when the same code created both, which is how a page calls a query.
- **Called with no argument**, a query has a single URL for each set of path parameters, without `_input`.
- **Called for a URL with a query string** (`search.at("/orgs/acme?invite=…")`), the query has that query string after its own, and so a URL of its own for each: `…/<key>.json?_input=<the value>&_params=<the path parameters>&invite=…`. `_input` and `_params` are reserved for the call, and a URL that has one of them is rejected.
- **When the URL would be longer than 2000 characters, the call is posted** to the same path, with the value as the body. Such a call can't be cached, and it can't be a static file.
- **So a query must not change anything**: It may be requested again, by a cache or by anybody who has its URL, or not at all.
- **It can't be called on the server**, like a mutation. A `serverLoad` calls a plain function, and the query calls the same function. A `clientLoad` can call the query, and use the server's data when it's already there: `(c) => c.served ?? search({ text: "" })`.
- **Not available yet**: headers for the response (to say how long a cache may keep it), a cache in the browser, which the app has to add (a query library takes these functions as they are, see [Using a query library](#using-a-query-library)), and calls from the server, which need a way for the app to send a request to itself.

## Server functions in a build

A build only includes the server functions that the browser's code uses. `vite build` builds the client first, and then the server. A server form, a mutation, or a query has a route in the server build when its ID is in the client build.

- **A function that nothing uses has no route.** Its module isn't in the server build either, unless something else imports the module. The same goes for a function that's only used by a page whose mode is `"none"`, and for one that's only used behind a condition that's false in the build (`if (import.meta.env.DEV)`), because the bundler removes that code from the client build.
- **A function with `keepUntil` always has a route.** Use it for a function that only the tabs from before a deploy still call. See [Deploying a new version](#deploying-a-new-version).
- **Choose a distinctive `id`** if you give a function one. The plugin looks for the ID as a string in the client build, so an unused function with the ID `"save"` stays in the build when the browser's code has the string `"save"` for something else. `"create-article"` is a better ID.
- **A function that shares a module with a used one has no route**, but its code is in the server build, because the server imports the whole module.
- **A server function needs a page.** A function in a file whose mode is `"none"` has no route, in development and in a build. Neither has a function in a module under a layout that only has such files: The layout's hooks and before-load functions guard the function, and they don't run for any page of the app. The build fails when a page of the app uses such a function. Move the function to a module that's under the layouts of a page.
- **The generated routes file lists every server function** of the source folder that has a page, in development and in a build. In a build, the plugin gives the server a version of the file that only has the used ones.
- **In development, every server function has a route.** The development server doesn't bundle the browser's code, so it can't tell which ones are used.
- **A server that's built without the client has every server function too**: `vite build --ssr`, or a platform's plugin that builds the server before `pages()` does. The client has to be built by the same command, before the server.

## Deploying a new version

When you deploy a new version of the app, some visitors still have a page of the old version open. The old scripts keep running in that tab until the next full page load, and they send their requests to the new server. This is often called version skew.

Bartok Pages handles a part of it. Every build has an ID, and the browser compares the ID of its page with the one in the server's response:

- **A navigation** that gets data from another build becomes a full page load, so the visitor gets the new version. So does a navigation to a page whose script is no longer on the server.
- **A form** that's submitted to another build runs there, and its redirect is followed. If the form was rejected, the page shows the form's result and keeps what was typed. If it was accepted, the page shows the result and is then loaded again, because the data that came with the response belongs to the new version. A form with `stay: true` doesn't reload the page.
- **A mutation or a query** runs on the new server, and the call gets its result.
- **A refetch** (`useRefetch()`) fails, and the page keeps the data that it has.

The browser learns about the new build from the response, after the server function has already run. So the new version of a server function has to work with calls from the old version of the app.

### Changing a server function

An old tab sends the input that the old code creates, and it reads the result as the old code does. So the new version of the function has to work with both:

- **Input**: Make a new field optional, and keep accepting the fields that you no longer need.
- **Result**: You can add a field, but don't remove or change one that the old code reads.

When the input changes more than that, add a version to it, and keep one function that accepts both versions:

```ts
const ArticleInput = z.union([
  z.object({
    version: z.literal(2),
    title: z.string(),
    tags: z.array(z.string()),
  }),
  // The old version, with the tags in a single string.
  z.object({ title: z.string(), tags: z.string() }),
]);

export const createArticle = serverMutation(
  ArticleInput,
  async (ctx: Ctx, input) => {
    const tags = "version" in input ? input.tags : input.tags.split(",");
    const article = await articles.create({ title: input.title, tags });
    return { id: article.id };
  },
);
```

If the result has to change too, the function can use the version to return the old result to the old code.

A tab can stay open for weeks, so there's no date that's safe for every visitor. If you log the calls with the old input, you can see when they stop.

### Moving or renaming a server function

The browser calls a server function by its ID, which is derived from the module's path and the variable's name. When you move the module or rename either one, the function gets a new ID, and the calls and the forms of old tabs no longer reach it.

To prevent that, give the function its current ID with the `id` option. The generated routes file (`src/routes.gen.ts`) lists every server function with its ID:

```ts
// `createArticle` of src/articles.ts
"3f9a0c21be": () => import("./articles.ts")…
```

If you've already moved the function, the old ID is in the file's Git diff. Copy it into the function's options:

```ts
export const createArticle = serverMutation(ArticleInput, create, {
  id: "3f9a0c21be",
});
```

You can also give a function an `id` when you first write it, such as `"create-article"`. The ID can have letters, digits, `-`, and `_`, and it must be unique in the app. The browser's code has it, so it isn't a secret. The plugin reads it from the source code, so write it in the call itself, as a string literal.

- **The layouts of the new folder guard the function**, for the calls of old tabs too.
- **An old tab only sends the path parameters that the old folder had.** If the new folder has another one, or if you rename `[org]` to `[team]`, the calls of old tabs are rejected with a 400.
- **A form is submitted to its page's URL**, so the form of an old tab also needs the page to be where it was, and the function to be available on that page.

### Removing a server function

A build leaves out a server function that nothing uses, so the function is gone from the server once the app stops calling it. The `keepUntil` option keeps it for the old tabs:

```ts
export const createArticle = serverMutation(ArticleInput, create, {
  keepUntil: "2027-01-31",
});
```

The date is a reminder: After that day (in UTC), the build and the development server print a warning, and the function stays in the build until you delete it. `serverForm()`, `serverMutation()`, and `serverQuery()` all have the option. Like `id`, it has to be written in the call itself, as a string literal.

If you also move or rename the function, give it its current ID with `id`.

### Pages and files

- **Redirect the old URL when you move a page.** Links from other sites need it too.
- **Keep the old files in `/_app/assets` for a while**, if your host lets you. An old tab can then load the scripts of the pages that it hasn't opened yet. Without them, those navigations become full page loads. The names of the files have a hash of their content, so the files of two builds can be in the same folder.

### The build ID

By default, each build gets a random ID. Set the environment variable `BARTOK_PAGES_BUILD_ID`, or the `buildId` option of `pages()`, when several servers run the same version but are built separately. The commit's hash is a good choice. Otherwise, a navigation that reaches another server than the page came from becomes a full page load. Two versions must never have the same ID, because the browser couldn't tell them apart.

The ID isn't in the client build's files, so a new ID doesn't change their names, and a browser can keep using the ones that it has cached.

## Using a query library

A mutation and a query are functions that return promises, so a library that caches responses in the browser can use them as its fetch functions. [TanStack Query](https://tanstack.com/query) is one, with React and with Preact. Create its client in a layout, around the pages that use it:

```tsx
// src/routes/(app)/layout.tsx
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

export default function AppLayout(props: { children: ReactNode }) {
  // Created in the component's state: On the server, each request gets its
  // own client. In the browser, the client is kept across navigations.
  const [client] = useState(
    () =>
      new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } }),
  );

  return (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  );
}
```

```tsx
// src/routes/(app)/projects.page.tsx
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addProject, listProjects, projectsOf } from "./projects.ts";

// The server renders the page with the projects. It calls the app's own
// function, and not the query.
export function serverLoad(ctx: Level["ctx"]) {
  return { projects: projectsOf(ctx) };
}

export default function ProjectsPage(props: Level["props"]) {
  const client = useQueryClient();
  const list = useQuery({
    queryKey: ["projects"],
    queryFn: ({ signal }) => listProjects(undefined, { signal }),
    initialData: props.projects,
  });
  const add = useMutation({
    mutationFn: (name: string) => addProject({ name }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["projects"] }),
  });
  // …
}
```

- **Call a server function inside a function that you give the library, and don't give it to the library directly.** The library calls its functions with its own arguments, which aren't the server function's arguments, and the types reject it (`queryFn: listProjects`, `mutationFn: addProject`). Pass the signal that the library gives a query on to the call. The request of a query that nobody is waiting for any more is then aborted.
- **The server renders with its own data, and the browser's client starts with it.** There are two ways to do that. One is shown above, where the return value of a `serverLoad` is the query's `initialData`. The other is the library's own way: The `serverLoad` fills a client of its own (`await client.query({ queryKey, queryFn: () => projectsOf(ctx) })`) and returns `dehydrate(client)`, which is page data like any other, and the page gives it to a `<HydrationBoundary state={props.state}>` around the components that use the queries. Either way, the browser sends no request when it hydrates the page, as long as the data isn't stale. The library's `staleTime` decides that. It's zero unless you set it, and with zero the browser sends a request at once.
- **No request is sent on the server.** A `useQuery` only fetches in the browser. A `useSuspenseQuery` fetches while it's rendered, on the server too, and a server function can't be called there (it throws). So on a server-rendered page, use it for a query that the page's `serverLoad` has put into the client, in the library's way above. The query has its data then, and it fetches nothing. On a client-rendered page (`mode: "client"`), it works as it does anywhere. A `serverLoad` that awaits the query holds the whole page back. To start the query there and send its data while the page streams, see [Writing a plugin](#writing-a-plugin).
- **On Fastly Compute, the app has to bring an `AbortController`.** The library creates one for each query that it runs, also in a `serverLoad` that fills a client, and Fastly's runtime doesn't have one (`@fastly/js-compute` 4.4). A polyfill that the service's entry imports before anything else is enough (`import "abortcontroller-polyfill/dist/abortcontroller-polyfill-only"`). The polyfill can't abort any of the platform's own requests, because Fastly's `fetch` doesn't accept a signal. It only lets code that's written for any platform run.
- **A rejected call is the library's error**: a `ServerCallError`, with the status, the data that the function refused with, and the issues that a schema reported (`mutation.error.issues`). A redirect before the function (from a layout whose visitor is no longer signed in) navigates the browser to its target, as for any call, unless the call has `stay`.
- **You write the query keys yourself**, as the library expects. A query's argument belongs in its key (`["found", word]`).
- **With Preact**, the library is one that's written for React. The readme of `@bartokjs/preact` shows how to make it use Preact (`"react": "npm:@preact/compat"` in `package.json`).

## Refetching a page's data

A page has the data that its load functions returned when it was shown. The renderer's `useRefetch()` requests the data again, without a navigation:

```tsx
import { useRefetch } from "@bartokjs/react";

export default function Inbox(props: Levels["inbox.page"]["props"]) {
  const { refetch, refetching, error } = useRefetch({
    interval: 30_000,
    onFocus: true,
    stay: true,
  });

  return (
    <main>
      <Messages messages={props.messages} />
      <button onClick={() => void refetch()} disabled={refetching}>
        Refresh
      </button>
      {error?.status === 401 && <LoginDialog onDone={() => void refetch()} />}
    </main>
  );
}
```

- **A refetch requests the whole page**: every level's data, in one request to the page's data URL, which is the request that a navigation to the page sends. The hooks and the load functions of every level run for it, so a page that refetches every few seconds pays for its layouts' load functions too. There are no keys, and nothing is cached. It isn't meant for a part of a page that should be fetched by itself.
- **`refetch()`** sends the request now. Call it after something that the page knows has changed its data, like an API call. It resolves to the `error` that's described below, or to nothing (when data arrived, and when something else is shown in the page's place).
- **Automatic refetching** happens when the options ask for it: `interval` (milliseconds after the data arrived; it pauses while the document is hidden, and refetches at once when the document becomes visible after that long), `onFocus` (when the visitor comes back to the tab or the window), and `onReconnect` (when the network is back). The last two only refetch data that's older than `minAge` (one second by default). Without options, nothing is refetched automatically.
- **The state belongs to the page, and not to the component**: Every component that calls the hook has the same state, only one request is in flight at a time, and the shortest interval wins.
- **When something other than data comes back**, the browser shows what a navigation to the page would show: A redirect is followed, and a level that refused or failed shows its boundary. A guard that redirects a visitor without a session to the sign-in page does so here as well.
- **`stay: true`** keeps the page instead: Only data replaces data. Anything else leaves the page as it is, with what the visitor typed into it, and `error` describes what came back: `status` (of a level that refused or failed, of a redirect, or of a response that isn't page data), `data` (what a level refused with), and `redirect` (where the server redirected to, which the browser didn't follow). The component decides what to do, for example to show a dialog over the page for signing in again, as above. `stay` belongs to the page too: It applies to every refetch, whichever component starts it, while a component that sets it is mounted.
- **A response that doesn't come from the pages**, or no response at all (the network is down), leaves the page as it is either way, with the status in `error` (0 when there was no response). A refetch never causes a full page load. `error` is cleared once data arrives or another page is shown.
- **A form's result** stays available after a refetch.
- A page with nothing on the server has nothing to refetch.

## Server-only and client-only files

A file of the app's source with `.server.` in its name is server-only, and a file with `.client.` in its name is client-only:

```ts
// src/lib/projects.server.ts
import { db } from "./db.server.ts";

export function projectsOf(org: string) {
  return db.projects.where({ org });
}
```

- **The other side gets the file's export names, and nothing else.** Every export of `projects.server.ts` is `undefined` in the browser, whatever imports the file there. The file's code and its imports (the database, its password) aren't in any file that's built for the browser, and Vite's development server doesn't send them either. A `*.client.*` file is treated the same way for the server: None of it runs or is built there, so it can use `window` at its top level, and import things that only a browser can load.
- **Nothing checks that the names aren't used.** A component that calls `projectsOf()` in the browser calls `undefined`, and TypeScript doesn't complain, because the file looks the same to it on both sides. This feature ensures that no server code reaches a browser because an import was left somewhere. Removing `serverLoad` from a page doesn't ensure that by itself: A module that isn't a page keeps everything that it has.
- **A mutation, a query, and a server form work as they do in any module**, in a `*.server.*` file too: The browser gets the code that sends the request for them. So a file can have a plain function, which a `serverLoad` calls, next to the query that the browser calls.
- **Only the app's own source is affected**: a script under `src` (the `source` option of `routes()`), and never a file of a package, where such a name may mean anything. A folder's name doesn't count either (`src/routes/client/` is a path of pages). Only the file's own name does.
- **Pages and layouts are excluded**: Their exports decide what's server-only in them.
- **`export * from` is rejected in such a file**: The other side gets the names, so they have to be written out there.
- **Exceptions and other names** are options of `routes()`. Each side takes glob patterns in Vite's format (relative to Vite's root, unless they begin with `**`):

```ts
routes({
  // A file that is for both sides, whatever its name says.
  serverOnly: { exclude: "src/lib/shared.server.ts" },
  // A folder as well as the names. `false` turns it off.
  clientOnly: { include: ["**/*.client.*", "src/widgets/**"] },
});
```

## Trailing slashes

`/about` and `/about/` are the same page: Bartok's routes ignore a trailing slash. By default, both URLs get the page, and the browser's address bar keeps the slash. `trailingSlash` gives every page a single URL:

```ts
// vite.config.ts
pages({ trailingSlash: "redirect" });
```

- **With `"redirect"`, the server redirects a request for the document** at `/about/` to `/about`, with a 308. None of the page's hooks and load functions run for the redirect.
- **The browser does the same without a request.** A link or a `navigate()` to `/about/` goes to `/about`, and so does a redirect of a load function. If a document is loaded at `/about/` from a static file host or as [a single-page app](#single-page-apps), the browser removes the slash from the address bar.
- **With `"canonical"`, `/about/` still gets the page.** Its document has the header `Link: </about>; rel="canonical"`, and the browser changes nothing.
- **The parameter of a catch-all page never has the slash**, with or without the option: For `docs/[...path].page.tsx`, `path` is `/intro` at both `/docs/intro` and `/docs/intro/`, and it's empty at `/docs/`. So the option applies to catch-all pages too.
- **The option is for pages only.** For the app's other routes, use Bartok's [`trailingSlash()`](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/trailing-slash.md), which the pages use on the server. When only the app has the plugin, it applies to the pages' documents too, but the browser keeps the slash on a navigation.
- **With `"redirect"`, write the paths in [`prerender`](#prerendering-pages) without a trailing slash.** A redirect fails the build. Don't use the option on a host that adds a slash to every path.

## Localized routes

A site in several languages can have a URL for each language's version of a page, such as `/about` and `/es/acerca-de`. Write each page once, in a folder for the language parameter (`src/routes/[lang]/about.page.tsx`). Define the addresses with [`bartokjs/localized-routes`](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md) in a module of their own, and pass the module's path to `pages()`:

```ts
// src/addresses.ts
import { addresses, byLanguage } from "bartokjs/localized-routes";

export const site = addresses(
  byLanguage({
    languages: {
      en: { prefix: "/" },
      es: {
        paths: {
          "/about": "/acerca-de",
          "/products/{id}": "/productos/{id}",
        },
      },
    },
  }),
);

// vite.config.ts
pages({ addresses: { module: "src/addresses.ts", export: "site" } });
```

```tsx
// src/routes/[lang]/layout.tsx
import type { ReactNode } from "react";
import { Link } from "@bartokjs/react";
import { site } from "../../addresses.ts";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["[lang]/layout"];

export function serverLoad(ctx: Level["ctx"]) {
  return { lang: ctx.params.lang };
}

export const head: Level["head"] = ({ lang }) => ({
  htmlAttributes: { lang },
});

export default function Layout(
  props: Level["props"] & { children: ReactNode },
) {
  const { lang } = props;
  return (
    <>
      <nav>
        <Link href={site.href("/{lang}", { lang })}>Home</Link>
        <Link href={site.href("/{lang}/about", { lang })}>About</Link>
      </nav>
      {props.children}
    </>
  );
}
```

- **The server renders each page at its addresses.** `about.page.tsx` responds at `/about` with `ctx.params.lang` as `en`, and at `/es/acerca-de` with `es`. A request for the page's own path, `/es/about`, is redirected to `/es/acerca-de`, and `/de/about` gets the catch-all page, or a 404. See [Localized routes](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md) in Bartok's reference for the ways to define addresses, such as a domain for each language.
- **A key of `paths` is a page's path without the language**, with its parameters in braces: `/about` for `[lang]/about.page.tsx`, and `/products/{id}` for `[lang]/products/[id].page.tsx`. A page without an entry keeps its path, as at `/es/about`.
- **The browser finds a page at the same addresses.** A link to `/es/acerca-de` navigates without loading a document. A link or a `navigate()` to `/es/about` goes to `/es/acerca-de`, without a request for `/es/about`.
- **Create links with `site.href()`**, in a component or in a load function. `site.alternates()` returns a page's address in every language, for a language switcher.
- **A page's data is under the page's address**: `/_app/data/es/acerca-de/data.json`. `pagePathOf(ctx.request)` returns `/es/acerca-de` for that request.
- **Write the addresses in [`prerender`](#prerendering-pages)**, and not the pages' own paths: `prerender: ["/about", "/es/acerca-de"]`.
- **A server form is submitted to the page's address.** A mutation or a query in a module under `[lang]` runs with the language of the page that calls it in `ctx.params.lang`. The URLs under `/_app/fn` aren't localized.
- **An address on another host is another site for the browser.** A link to it loads a document there. The browser compares an address's `host` with `location.host`. When languages have their own hosts, create the links with `site.at(url)`, where `url` is `useLocation().current` in a component and `ctx.request.toURL()` in a load function. A link then has the page's port, so the hosts work on a development server. See [Links between hosts](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#links-between-hosts) for the rules.
- **An address can have its own form of a query string**, such as translated names of query parameters, with the two functions of its `query`. The server and the browser both call `fromRoute()` when they go from a page's own path to its address. A page reads its query string as the client sent it, so it calls your function for the names itself. See [Translating query parameters](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#translating-query-parameters).
- **The browser imports the addresses' module**, so that module must not import server code. With `addresses`, the browser's entry has Bartok's route matcher in it, which adds about 6 kB (gzipped).
- **The generated `pages` uses `localizedRoutes()` itself**, for the pages and their data. The app doesn't add it for them. An app with other localized routes uses `localizedRoutes(site)` before those routes, and it can come before `pages` too.
- `addresses` can also be a string, which names a module whose default export has the addresses.

A page's `<link rel="alternate" hreflang>` elements come from `site.hreflang()`, which returns absolute URLs. Create them in the page's `serverLoad`, and return them from its `head`:

```tsx
// src/routes/[lang]/products/[id].page.tsx
import { site } from "../../../addresses.ts";
import type { Levels } from "../../../routes.gen.ts";

type Level = Levels["[lang]/products/[id].page"];

export function serverLoad(ctx: Level["ctx"]) {
  const { id } = ctx.params;
  return {
    id,
    links: site.hreflang("/{lang}/products/{id}", "https://example.com", {
      id,
    }),
  };
}

export const head: Level["head"] = ({ links }) => ({
  elements: links.map((link) => ({
    tagName: "link",
    rel: "alternate",
    ...link,
  })),
});
```

`byLanguage()` can also add paths that redirect to the visitor's language: `/` with its `root` option, and paths such as `/auto/about` with `auto`. See [Redirecting to the visitor's language](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#redirecting-to-the-visitors-language) for the options.

- **The server responds to such a path**, with a redirect to the page's address in the language of the request's `Accept-Language` header. A link to the path loads a document.
- **Such a path can't be prerendered**, because its response is a redirect. A [static site](#static-sites) has no server to choose the language.

`localizedRoutes()` has two options, and `localized` passes them to the generated `pages`. `language` chooses the language of a redirecting path before the `Accept-Language` header does, and `use` returns a chain for one address. Both are server code, so they have a module of their own:

```ts
// src/localized.server.ts
import type { BaseContext } from "bartokjs";
import type { Cookie } from "bartokjs/cookie";

export const localized = {
  // The language that a returning visitor chose.
  language: (ctx: BaseContext & { cookie: Cookie }) => ctx.cookie.get("lang"),
};

// src/shared.ts
export const shared = chain<BaseContext>().use(cookie());

// vite.config.ts
pages({
  addresses: { module: "src/addresses.ts", export: "site" },
  localized: { module: "src/localized.server.ts", export: "localized" },
  context: { module: "src/shared.ts", export: "shared" },
});
```

- **`language`** receives the request context and the page's languages. When it returns one of them, a redirecting path goes to the page in that language. See [A language that the visitor chose earlier](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#a-language-that-the-visitor-chose-earlier).
- **`use`** receives an address and its route, and returns a chain whose hooks run for requests for that address only. It's called with the page's address for the page and for its data, so a guard in the chain protects both. See [Hooks and meta for one address](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#hooks-and-meta-for-one-address).
- **A chain of `use` doesn't run for a prerendered page**, which is a file, or for a mutation or a query, whose paths aren't localized. A layout's `serverHooks` run for mutations and queries.
- **The options can require what the app's [`context`](#the-apps-context-in-the-pages-types) adds**, as `ctx.cookie` here. When the context doesn't provide it, the generated routes don't compile.
- **Only the server imports the module.** It must not import the generated routes. `localized` requires `addresses`, and `spa` doesn't support it.
- `localized` can also be a string, which names a module whose default export has the options.

## Content security policy

A `Content-Security-Policy` with a nonce allows a script or a style only when its `nonce` attribute has the value that the response's header names. The value has to be new for each response, and every script and style of the document needs it: the app's own, the inline scripts that React sends with a streamed page, and the HTML that a plugin writes. In Bartok Pages, a hook creates the nonce, puts it into the context as `cspNonce`, and sets the header. Bartok Pages reads `ctx.cspNonce` when it renders a document, and writes the nonce on everything that the policy applies to.

```ts
// src/shared.ts
import { chain, type BaseContext } from "bartokjs";

export const shared = chain<BaseContext>()
  .derive("cspNonce", () => crypto.randomUUID())
  .afterSerialization((response, ctx) => {
    const nonce = `'nonce-${ctx.cspNonce}'`;
    response.headers.set(
      "content-security-policy",
      `script-src ${nonce}; style-src ${nonce}; object-src 'none'; base-uri 'self'`,
    );
  });

// src/entry.server.ts
bartok().use(shared).use(pages);
```

The policy is yours to write, and this one is only an example. With a `cspNonce` in the context, the document has the nonce in these places:

- **The app's scripts and style sheets**: the browser entry, the modules that are preloaded, the style sheets of the page's levels, and in development, the styles that Vite puts into the document.
- **The tags of the levels' `head` exports**: every `<script>` and `<style>`, and every `<link>` to a style sheet or to a preload. The server writes the nonce on them, and the browser sets it on the ones that it adds after a navigation. You don't write the nonce in a `head`.
- **The renderer's own scripts.** React writes an inline script for each part of a streamed page that arrives later, and the tag of the browser entry. `@bartokjs/react` passes the nonce to React. Preact writes no script of its own.
- **A `<meta property="csp-nonce">` tag**, whose `nonce` is the value. Vite's client reads the nonce from this tag: in development for the styles that it adds, and in a build for the style sheets and the preloads of a dynamic import. It's the tag that Vite's `html.cspNonce` option writes into an `index.html`.
- **What a plugin writes**: A plugin's `serverRender` function receives the nonce; see [Hooks for a server-rendered document](#hooks-for-a-server-rendered-document).

The page's data is in a `<script type="application/json">`, which a browser doesn't run, so a policy doesn't apply to it and it has no nonce.

- **Set `cspNonce` before the pages**: in the chain that the app uses before `pages`, as above, or in a plugin's `serverHooks`. A layout's `serverHooks` don't run for the shell of a [client-rendered page](#rendering-modes), so a nonce that a layout's hook creates isn't in that document. The nonce isn't a [render option](#render-options) for the same reason: No level's `renderOptions` is called for a shell, or for a page whose root layout failed.
- **The value must be base64**: letters, digits, `+`, `/`, `-`, and `_`, with up to two `=` at the end. A policy can't name anything else. `crypto.randomUUID()` returns such a value, and so does a base64 encoding of random bytes. Any other value fails the document with a 500 response, so a nonce is never written into HTML unescaped, even when your hook takes it from a header that a proxy sets.
- **The nonce is the document's.** After a navigation in the browser, the page's data comes with a new header and a new nonce, and nothing uses it: The document's policy stays in force, with the nonce that the document was sent with.
- **`base-uri` can't be `'none'`.** The navigation adds a `<base>` element with the URL of the page that's shown, which relative URLs resolve against. `'self'` allows it.
- **A nonce doesn't allow a `style` attribute.** With a nonce in `style-src`, a browser refuses the `style` attributes of the HTML that the server rendered. Use a class instead. See [`style-src`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/style-src) on MDN for what the directive applies to.
- **A [prerendered page](#prerendering-pages) can't have a nonce.** The file would have the nonce of the request that the build sent, and every response needs a new one. Its policy has to allow the app's scripts by their origin (`'self'`), and an inline script by its hash.
- **A [single-page app](#single-page-apps) has no server** to create a nonce, so the same applies to it.

## Writing a plugin

A layout can put a provider around its pages. It can't add a route, run a hook before the pages that aren't under it, or write into the document while the page streams, and a package can't add a layout to your app. A library that integrates with Bartok Pages needs some of these: a query cache that sends its data with the stream, a CSS-in-JS library that collects its styles while the server renders, or an authentication package with its own routes.

A plugin provides them. It's a Vite plugin that names up to four modules in its `api.bartokPages`, and the generated routes import those modules:

```ts
// vite.config.ts
import { fileURLToPath } from "node:url";
import type { PagesApi } from "@bartokjs/pages/vite";
import { pages } from "@bartokjs/react/vite";
import react from "@vitejs/plugin-react";
import { vavite } from "vavite";
import { defineConfig, type Plugin } from "vite";

const file = (name: string) =>
  fileURLToPath(new URL(`src/queries/${name}`, import.meta.url));

const queries: Plugin = {
  name: "queries",
  api: {
    bartokPages: {
      serverHooks: { module: file("server.ts"), export: "hooks" },
      serverRender: { module: file("server.ts"), export: "render" },
      clientHooks: file("browser.ts"),
    } satisfies PagesApi,
  },
};

export default defineConfig({
  plugins: [react(), pages(), queries, vavite()],
});
```

| Module         | What it exports                                                          |
| -------------- | ------------------------------------------------------------------------ |
| `serverHooks`  | A Bartok chain. Its hooks run before the hooks of every page's levels.   |
| `serverRoutes` | A Bartok plugin or app. Its routes are added to the server with `pages`. |
| `serverRender` | A function that's called for each document that the server renders.      |
| `clientHooks`  | An object with the plugin's hooks for the browser.                       |

A module is an absolute file path or a package specifier (`"my-plugin/server"`), so a plugin can be a package, or a few files of the app as above. A string names the module's default export, and `{ module, export }` names another export. Where several plugins have the same kind of module, they apply in the order of Vite's `plugins`.

The browser entry passes the plugins' hooks to `start()`, as in [Setup](#setup). `start()` throws when a plugin has hooks for the browser and the entry doesn't pass them.

The plugin above is TanStack Query with a client for each request, and its two files are shown below. A page's `serverLoad` can start a query and return without waiting for it. The page streams, the part that needs the query waits for it, and the query's data is sent to the browser just before that part.

```ts
// src/queries/server.ts
import {
  dehydrate,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { chain } from "bartokjs";
import type { ServerRender } from "@bartokjs/pages";

// A client for each request, on the context of every page and layout.
export const hooks = chain().derive("queries", () => new QueryClient());

export const render: ServerRender<{ queries: QueryClient }> = (
  ctx,
  { nonce },
) => {
  const client = ctx.queries;
  const sent = new Set<string>();
  // For an app that has a content security policy with a nonce.
  const nonced = nonce === undefined ? "" : ` nonce="${nonce}"`;

  return {
    wrap: { component: QueryClientProvider, props: { client } },
    // The queries that got their data since the last part was sent.
    beforeFlush() {
      const fresh = client
        .getQueryCache()
        .getAll()
        .filter(
          (query) =>
            query.state.status === "success" && !sent.has(query.queryHash),
        );
      if (fresh.length === 0) return;
      for (const query of fresh) sent.add(query.queryHash);

      const state = dehydrate(client, {
        shouldDehydrateQuery: (query) => fresh.includes(query),
      });
      // `<` is escaped, so that no data can end the script.
      const json = JSON.stringify(state).replace(/</g, "\\u003c");
      return `<script${nonced}>(self.__queries??=[]).push(${json})</script>`;
    },
  };
};
```

```ts
// src/queries/browser.ts
import {
  hydrate,
  QueryClient,
  QueryClientProvider,
  type DehydratedState,
} from "@tanstack/react-query";
import type { ClientHooks } from "@bartokjs/pages/client";

declare global {
  interface Window {
    __queries?: { push(state: DehydratedState): unknown };
  }
}

const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000 } },
});

const hooks: ClientHooks = {
  beforeStart() {
    // The data that arrived before this script ran, and then the data of
    // each later part, when its script runs.
    const waiting = (window.__queries ?? []) as DehydratedState[];
    for (const state of waiting) hydrate(client, state);
    window.__queries = { push: (state) => hydrate(client, state) };
  },
  wrap: { component: QueryClientProvider, props: { client } },
};

export default hooks;
```

```tsx
// src/routes/report.page.tsx
import { useSuspenseQuery } from "@tanstack/react-query";
import { Suspense } from "react";
import type { Levels } from "../routes.gen.ts";
import { report, reportOf } from "./report.ts";

type Level = Levels["report.page"];

export function serverLoad(ctx: Level["ctx"]) {
  // Started and not awaited. A request for the page's data doesn't render
  // anything, so it starts nothing.
  if (!ctx.request.path.startsWith("/_app/data/")) {
    // An error is the component's to show: the query keeps it.
    void ctx.queries
      .query({ queryKey: ["report"], queryFn: () => reportOf(ctx) })
      .catch(() => {});
  }

  return {};
}

export default function ReportPage() {
  return (
    <Suspense fallback={<p>Loading the report…</p>}>
      <Report />
    </Suspense>
  );
}

function Report() {
  // On the server, this is the query that the load started. In the browser,
  // it has the data that the server sent, and it calls the server query
  // after a navigation.
  const { data } = useSuspenseQuery({
    queryKey: ["report"],
    queryFn: ({ signal }) => report(undefined, { signal }),
  });

  return <p>{data.summary}</p>;
}
```

### Hooks and routes on the server

`serverHooks` is a chain, like a layout's `serverHooks`, and it runs before the outermost layout's. Its hooks run for a page's document, for the page's data, for a server form, and for a mutation or a query. Every level's `ctx` type has what the chain adds, which is how `ctx.queries` is typed above. The chain can require what the app adds before `pages`; see [The app's context in the pages' types](#the-apps-context-in-the-pages-types).

The hooks don't apply to the app's other routes. They also don't make the browser send a request: After a navigation, a page whose levels export nothing for the server is shown without a request to the server, so the plugin's hooks don't run for it. A guard for such a page belongs in a layout's `serverHooks`.

A plugin that has to change the document as a whole adds an `afterSerialization` hook to this chain. The hook receives every response of the pages (a document, a page's data, a server function's result), so check the `content-type` header for `text/html`. A document's `body` is a string for a page that isn't streamed, and an async iterable of bytes for one that is. To change it, return a new response with the same status and headers: `new BartokResponse(wrapped, { status: response.status, headers: response.headers })`. A chunk of a stream can end in the middle of a tag, so `beforeFlush()` is the better choice for HTML that goes between two parts.

`serverRoutes` is a Bartok plugin or an app, which the generated `pages` uses before the pages. An app keeps its hooks to its own routes. A plugin's hooks keep applying, as with any `use()`: to the pages, and to the routes that the app adds after `pages`.

### Hooks for a server-rendered document

Bartok Pages calls a `serverRender` function once for each document that the server renders, before it renders the page. Its arguments are the request's context, and an object with the document's `nonce`. A promise is awaited. The function returns nothing, or an object with any of these:

- **`wrap`** is a component and its props, rendered around the whole page with the page as its children. The first plugin's component is the outermost. Put what the component needs from the request into its props.
- **`head()`** returns HTML for the document's head. It's called once, after the page is rendered, or after the first part of a streamed page is. The HTML goes after the tags of the levels' `head` exports and after the page's style sheets. The browser doesn't change it on a navigation.
- **`beforeFlush()`** returns HTML to send before the next part of the page. It's called before the page's HTML is sent, and for a streamed page, again before each later part. The first time, the HTML goes before the root element. After that, it goes inside the root element, between two parts, so write a `<script>` or a `<style>` there, and not an element of the page. A script runs before the browser parses the part after it.

`head()` and `beforeFlush()` return HTML that's written as it is, so escape the data that you put into it.

`nonce` is the nonce of the app's [content security policy](#content-security-policy), or `undefined` when the request has none. Write it as the `nonce` attribute of every `<script>` and `<style>` that the two functions return, as the example above does. Without it, the browser of an app that has such a policy refuses them. The value is base64, so it needs no escaping.

The function isn't called for a page's data, or for a client-rendered page, which has a shell for its document. A page that isn't streamed has one part: With Preact, or with `stream: false` in a level's `renderOptions`, `beforeFlush()` is called once, after everything is rendered. An error that the function throws is a 500 response without a page, and so is an error that the `wrap` component throws. A `Boundary` can't catch it, because the component is outside every level.

### Hooks in the browser

`clientHooks` is an object with any of these:

- **`beforeStart()`** is called once, before the page is hydrated or rendered. A promise is awaited.
- **`wrap`** is a component and its props, rendered around every page. When the plugin's `serverRender` returns a `wrap` too, the two must render the same HTML.
- **`onNavigation(url)`** is called when a page is on the screen: the document's first page, and then the page of each navigation. It isn't called when a page's data is refetched.

A [single-page app](#single-page-apps) has no server, so the build fails when a plugin has one of the three server-side modules there. `clientHooks` works as it does anywhere.

### Options for a plugin's module

A plugin that takes options passes them on with the module: `{ module, export, options }`. The export is then a function. The generated file calls it once with the options when the file is loaded, and uses the return value as the chain, the routes, the function, or the hooks. The options are written into the generated file as JSON.

```ts
// In the plugin: api.bartokPages
clientHooks: { module: "my-plugin/browser", options: { staleTime: 60_000 } },

// my-plugin/browser
export default function hooks(options: { staleTime: number }): ClientHooks {
  // …
}
```

## Reserved paths and query parameters

Bartok Pages reserves two things, and the app is free to name everything else:

- **Paths under `/_app`.**
  - `/_app/data<the page's path>/data.json`: a page's data, which the browser requests when it navigates to the page, with the page's query string. For `/orgs/acme?tab=2`, it's at `/_app/data/orgs/acme/data.json?tab=2`. A hook that depends on the path should call `pagePathOf(ctx.request)`, which returns the page's path for both requests.
  - `/_app/fn/<id>`: the mutations and the queries. See [Mutations](#mutations) and [Queries](#queries) for their URLs.
  - `/_app/assets/…`: the scripts and the style sheets that Vite built.
  - A path under `/_app/data` or `/_app/fn` that no page and no server function has gets an empty 404 response, for every method. A catch-all page doesn't handle these paths.
- **Query parameters whose names begin with an underscore.**
  - `_action`, on a page's own URL and on its data URL: the name of the server form that's submitted there. It's removed from the URL that the visitor ends up at.
  - `_input`, on a query's URL: the query's argument, as devalue serialized it.
  - `_params`, on the URL of a mutation or a query: the path parameters of the page that it's called for, as JSON.

More of either may be added, so an app must not have a page under `/_app`, or a query parameter of its own whose name begins with an underscore.

## The package's source

See [`src/readme.md`](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/src/readme.md) for a description of each module, if you want to read or change the package's source. The [playground](https://github.com/bartokjs/bartokjs/tree/main/playgrounds/preact) is the app that new features are tried in.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartokjs/graphs/contributors).
