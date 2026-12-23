# Bartok Pages

Bartok Pages adds pages to a [Bartok](../bartokjs) app. The pages have layouts. They're rendered on the server and hydrated in the browser, with data that's loaded on the server, and with their styles and scripts in the document. Each page and layout declares what it needs in the document's head, and navigating from one page to another happens in the browser, without a full page load. The package doesn't depend on any UI library. A renderer is a separate package, and there's one for [Preact](../preact) and one for [React](../react).

It's a preliminary version. The [playground](../../playgrounds/preact) is the app that it's tried out in, and there's an example app to copy for [Node](../../examples/pages-node), for [a custom server](../../examples/pages-custom-server) (Bun's, Deno's, or uWebSockets.js), for [Cloudflare Workers](../../examples/pages-cloudflare), and for [Fastly Compute](../../examples/pages-fastly).

## In an app

An app is built with Vite, and it installs this package and a renderer. Its Vite config has three plugins: the UI library's own plugin, the renderer's `pages()`, and a plugin that runs the server entry. The playground uses [vavite](https://github.com/cyco130/vavite) for the server entry, which works on Node, Bun, and Deno. vavite puts the app into Vite's development server, or proxies to a server that the app starts itself; see [The runtime's own server in development](#the-runtimes-own-server-in-development). On Cloudflare Workers and Fastly Compute, the platform's own Vite plugin takes that place; see [On Cloudflare Workers](#on-cloudflare-workers) and [On Fastly Compute](#on-fastly-compute).

```ts
import { pages } from "@bartokjs/preact/vite";
import preact from "@preact/preset-vite";
import { vavite } from "vavite";

export default defineConfig({
  plugins: [preact(), pages(), vavite()],
});
```

`pages()` generates two files from the pages in `src/routes`, and both are committed. The server entry uses `src/routes.gen.ts` (`bartok().use(pages)`). The browser entry passes `src/routes.client.gen.ts` to `start()` from `@bartokjs/pages/client`. The app's `tsconfig.json` needs `"@bartokjs/pages/env"` in its `types`, for the imports in the server's file.

A page has several levels: its layouts, and the page itself. Each level can export `renderOptions`, which controls how the page is rendered for a request. It's an object, or a function that takes the request's context and returns one, possibly as a promise. The levels' options are merged into one object, key by key, with an inner level overriding an outer one, and the page's renderer receives the result. Bartok Pages itself reads one option, `stream`. Set it to `false` for a page that must not be streamed. Such a page is sent in one piece, after all of it has been rendered, which is what a client that runs no scripts should get:

```ts
// src/routes/layout.tsx
import { isbot } from "isbot";
import type { RenderOptions } from "@bartokjs/pages";

export function renderOptions(ctx: Levels["layout"]["ctx"]): RenderOptions {
  return { stream: !isbot(ctx.request.headers.get("user-agent")) };
}
```

`renderOptions` is server-only, and it isn't in the browser's copy of the module. It's only called when a document is rendered. So unlike a layout's hook, it doesn't make the pages under it send a request to the server on every navigation. If a hook creates something that the rendering needs, like a nonce, the hook puts it into the context under a name of its choice, and the function reads it from there.

Everything that the app adds to the context before the pages, like a session, is available to every level at run time. To have it in the levels' types as well, put those hooks in a chain that's exported from a module of its own, and tell `routes()` where the chain is:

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

The package has five entries:

- `@bartokjs/pages` is for the pages and layouts (`loaded()`, `redirect()`, `refused()`, `serverForm()`, `serverMutation()`, `serverQuery()`, the types), and for the generated routes.
- `@bartokjs/pages/client` is for the browser entry.
- `@bartokjs/pages/static` has `staticFiles()`, for a server that serves the client build's files itself.
- `@bartokjs/pages/vite` has the Vite plugins.
- `@bartokjs/pages/renderer` is for a renderer, which connects a UI library to all of this.

The plugin sets `ssr.noExternal` for this package, so Vite bundles it into the server build, where it reads the build ID. Bartok is a peer dependency, so an app has one copy of it.

`pages()` also sets six parts of Vite's config, each only when the app's own config doesn't set it:

- `appType` is `"custom"`: The app responds to every request, and Vite serves no `index.html`. Vite's `transformIndexHtml` hooks don't run for a page either, so a plugin that injects tags into an HTML file adds nothing to a page. A page's `head` export adds tags to its document.
- The client build's input is the browser entry, `src/entry.client.tsx`, or the file that the `clientEntry` option names.
- `build.assetsDir` is `_app/assets`, so the built scripts and style sheets are under `/_app`, next to the app's data and server function addresses. A file in `/_app/assets` has a hash of its content in its name, so it can be cached forever.
- The client build's `outDir` is `dist/client`, and the server build's `outDir` is `dist/server`. A `build.outDir` at the top of the app's config applies to both builds instead.
- The server build's `build.copyPublicDir` is `false`. The `public` folder's files are in the client build, and the server build doesn't get a copy.

`pages()` also defines two values for the app's code, in every environment. They have the names and the values that vavite defines, so an app can have both plugins:

- `import.meta.env.COMMAND` is `"serve"` in Vite's development server and `"build"` in the built app. A server entry uses it to listen only when it's built: `if (import.meta.env.COMMAND === "build") serve(handler);`.
- `import.meta.env.ENVIRONMENT` is the name of the module's Vite environment: `"client"`, `"ssr"`, or the name that a platform's plugin gives its environment.

`pages()` is the renderer's function, and it combines three plugins of `@bartokjs/pages/vite`: the renderer's registration, `fsRoutes()`, and `routes()`. Its options are those of `routes()`, `mode` of `fsRoutes()`, the renderer's own options, and `fsRoutes: false` for an app whose pages all come from another plugin.

## A page or a layout

A file in `src/routes` is a page (`*.page.*`) or a layout (`layout.*`, or with a name before it, as in `app.layout.*`). A page's path comes from its folders and its file name:

- `users/[id].page.tsx` is at `/users/{id}`, and `docs/[...rest].page.tsx` is a catch-all for the rest of a path under `/docs`.
- A name in parentheses isn't part of the path: `(home).page.tsx` is the index page of its folder, and `(app)/settings.page.tsx` is at `/settings`.
- Two dashes stand for a slash: `project--[id].page.tsx` is at `/project/{id}`, and it needs no folder. A path that has two dashes in it can't be written as a file name. Writing a dash as `%2D` would do it, because Bartok decodes a pattern as it decodes a path, where `%2D` is a dash, and the built app works that way. But Vite's development server doesn't serve a module with a `%` in its name to a browser. Such a page has to come from configuration, where it can have any pattern.
- A name doesn't have to be ASCII: `ürün/[şehir].page.tsx` is at `/ürün/{şehir}`, and it also matches a request that has the path percent-encoded. A letter with a diacritic can be written as one character, or as the letter followed by a combining mark (Unicode's composed and decomposed forms, NFC and NFD), and a file system may store a name in the decomposed form without anybody having chosen that. So a file name is normalized to NFC for its path, which is what a browser sends for a URL that was typed or linked. A request's path isn't normalized: A request with a decomposed path doesn't match the page, and a parameter keeps the form that it was sent in.
- Two pages at the same path are a conditional page and its fallback: `(member)/(home).page.tsx` and `(visitor)/(home).page.tsx` are both at `/`. The first one, in the order of the file names, declines a request by returning Bartok's `NO_MATCH` from its `serverLoad`, from its `serverBeforeLoad`, or from a hook, or a layout that only it has does. The next page then responds, both for a document and for a navigation in the browser. The first page must have one of those in a level that the next page isn't behind as well. Otherwise the next page could never be reached, and the routes are rejected when they're generated. Either of the two pages can be client-rendered (see "Who renders a page"). If the first one is, its shell is the document for every visitor, because no code of a page runs for a shell, and the condition is evaluated when the page's data is requested. So the status of that document says nothing about who the page is for. File names can also express one path in two ways by mistake (`a/b.page.tsx` and `a--b.page.tsx`, or `[id].page.tsx` and `[slug].page.tsx` in one folder), and this rule is how such a mistake is caught.
- A layout applies to the pages in its folder and in the folders inside it. The outermost layout comes first, and the layouts of one folder are ordered by name. Folders decide this, and paths don't: A group in parentheses can have a layout of its own, and `admin--stats.page.tsx` isn't behind the layout of the `admin` folder.

A page or a layout can export:

- `default`: the component. A layout's component is optional, and it receives `children`.
- `serverLoad(ctx)`: loads the level's data. It returns the props, or `loaded()` to return more than the props, or another outcome.
- `clientLoad(context)`: loads the level's data in the browser. Its return value replaces the server's data. See "A load of the browser" below.
- `clientBeforeLoad(context)` (layouts only): the browser's before-load function. It runs in the browser before the request to the server, and before any load function. See the same section.
- `serverBeforeLoad(ctx)` (layouts only): runs before the levels further in. Its return value is in their `ctx.locals`.
- `serverHooks`: a Bartok chain for the routes of the pages under the level. A plugin that knows nothing about pages can be used as it is (`src/auth.ts`, which the members' layout uses). A hook's response is handled like this:
  - A named error (`fail(ctx, "unauthenticated", 401, details)`) is a failure of the level. The level's `Boundary` receives the status and, as its data, `{ name, details }` (`NamedFailure`), both for a page and for its data. Both are sent to the browser, so the details have to be something that a visitor may see, and something that devalue can serialize. The error's headers are kept.
  - A redirect (a typed response with a status of 301, 302, 303, 307, or 308, and a `location`) is an ordinary redirect for a page. The data route reports it in its body and keeps the other headers, and the browser navigates there without a full page load.
  - Anything else, like a 429 or a `Response`, is the hook's own response, for a page and for its data. The browser requested data and didn't get any, so it does a full page load, and receives the same response.
  - An error map (`errorMap()`) in the hooks can replace the failure for a name with a response, for example with a redirect to a login page. That response is then handled as a redirect, as above.
  - A before-load function and a load function can return a response too, and it's handled the same way.
- `renderOptions`: how the level's pages are rendered, as described above. A level whose hooks, before-load function, or load function failed contributes no options, and neither do the levels inside it.
- `common`: the values that the level reads from the common data, which any level's load function can set (`loaded(props, { common })`), with their defaults for when no level sets them. It isn't a component, so component refresh doesn't have to handle it: In development, an edit to it is shown without reloading the document, and an edit to the component next to it keeps the component's state (see `hot.ts` below). The same is true of `head` and `boundaryHead`.
- `Boundary`: the component that's rendered when the level refuses or fails, or when a level further in that has no `Boundary` of its own does. In the browser, it's also the error boundary for a level that throws while it's rendered: its component, or anything inside it that none of the app's own error boundaries catches. The layouts outside the level stay as they are, the boundary receives the thrown value as `error` along with the status 500, and the level is rendered again when the page is shown again, by a navigation or after a form. The error is reported the way a browser reports an uncaught error (`reportError`), so the app's error tracking sees it. If a boundary throws too, the next boundary outward takes over, and after the last of them, the renderer's plain boundary. On the server, `Boundary` is used for such a level too, and the page is rendered again for it. Nothing tells the server which level threw, so the page is rendered again with the page's own level as failed. If that throws as well, it's rendered with the layout around it as failed, and so on outward, until a render succeeds. The status is 500, the boundary receives no `error` (the thrown value stays on the server, where it's reported once), and nothing of the inner levels is sent, as when a load function throws. A page that doesn't throw is rendered once. An error inside a `<Suspense>` of a page that streams isn't handled this way: The response has already started by then, and the browser renders that part. **In development, the browser is told what was thrown on the server**, and shows it over the page in the error overlay of Vite's client. It shows the message and the stack trace, with the locations in the original source files, for a hook, a before-load function, a load function, a component that the server renders, a server form, a mutation, and a query. (When Vite itself runs on Bun or on Deno, the stack trace has the lines of Vite's transformed code, unless Vite's module runner is told to map them itself: `sourcemapInterceptor: "prepareStackTrace"` in the `runnerOptions` of the server's environment. Otherwise the module runner leaves the mapping to the runtime, and those two don't do it.) The page under the overlay is the boundary, as it will be in the built app, where nothing of the thrown value leaves the server.
- `head`: what the level adds to the document's head. It's an object (`{ title, description, canonical, "og:title", htmlAttributes, bodyAttributes, htmlClassNames, bodyClassNames, elements }`), or a function that returns one from the props of the level's component and from the page's location: `(props, { url, params }) => ({ title: props.name })`. It isn't a component, and it can't call hooks: The server and the browser both call it, with the same data, before anything is rendered. `Levels["…"]["head"]` is its type for a level, with the level's props and the parameters of its path. `HeadOf` is the type without them. An inner level's head overrides an outer level's, tag by tag. A script in its `elements` is written as it is, and before the style sheets if it has no `async`, `defer`, or `type`. See "A script before anything is painted" below.
- `boundaryHead`: the same for the level's `Boundary`, while the boundary is shown. Its props are the boundary's (`{ status, data }`, and `error` for a value that was thrown in the browser). The levels outside the failed level add their `head` as usual, and the levels from the failed one inward add nothing. Its type is `BoundaryHead`.

## A script before anything is painted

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
- **It runs once per document.** The browser's head leaves the script that the server wrote as it is, and navigating between the pages under the layout doesn't run it again. When the browser's head adds the script (after a navigation from a page outside the layout), it runs at that point, like any script that's inserted into a document.
- **With a `Content-Security-Policy`**, an inline script has to be allowed, as anywhere. This script never changes, so its hash in the policy is enough. The pages have no support for a nonce yet.
- **A choice that's kept in a cookie** needs no script. A layout's `serverLoad` reads the cookie, and its `head` sets the class from the props (`(props) => ({ htmlClassNames: { dark: props.theme === "dark" } })`). The head owns the class in that case, and a shell without the page's data doesn't have it.

The script runs while the document is being parsed, before the first paint, for a server-rendered page and for both kinds of shell.

## A load of the browser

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
- **Its argument** (`Levels["…"]["client"]`) has `params`, `url`, a `signal` that's aborted when the page isn't going to be shown after all, `locals` (what the browser's before-load functions returned, see below), `serverData()`, which returns a promise of what the level's `serverLoad` returned (with nothing in it for a level without one), and `served`, which is the same data when it's already in the browser.
- **A load function for both sides** is a pair that calls the same function: `serverLoad` for a document, and a `clientLoad` that doesn't send a request to the server for a navigation. `served` keeps the pair from loading the same data twice. It's the level's server data for the page that the server rendered, for a shell that came with data, and after a form (whose response has the page's data). It's `undefined` for a navigation and for a refetch. So: `clientLoad: (c) => c.served ?? getPosts(c.params.tag)`. When the `serverLoad` returned nothing, `served` is an empty object.
- **The server gets one request** for all of a page's levels, as always. A `clientLoad` doesn't wait for that request unless it calls `serverData()`, so whatever it fetches itself is fetched in parallel, and the load functions of a page's levels run concurrently.
- **The server gets no request at all** when every level of the page that has something on the server (hooks, a before-load function, or a load function) has a `clientLoad` too, and none of them calls `serverData()`. A load function that already has what it needs, in a cache of its own, shows the page without the server. The request is sent when the first of them calls `serverData()`. Nothing on the server runs for a navigation that sends no request, not even a hook that guards the page: Giving the layout with the guard a `clientLoad` is how you say that this is what you want. When a level has something on the server and no `clientLoad`, the request is sent at once, as before.
- **On the server**, the page is rendered with what `serverLoad` returned, and the browser hydrates it with the same data. `clientLoad` runs right after that, with `serverData()` resolved from the document, and the page is rendered again with what it returned (unless that's the server's data unchanged). So a level's props are one or the other, and their type says so: `Levels["…"]["props"]` is the server's data or the browser's, and a component has to read what only the browser adds as something that may be missing.
- **A client-rendered page** (see below) has the `clientLoad`'s data from its first render, because there's nothing to hydrate.
- **When the server responds with something else** (a redirect, a level that refused, another page), that's what happens, and what the `clientLoad`s returned isn't used.
- **A refetch** (`useRefetch()`) and a submitted form run `clientLoad` again, as they send a request to the server again.
- **The server build doesn't have `clientLoad`**, or what only it imported, just as the browser build has no `serverLoad`.
- **Not available in a `clientLoad`**: The options of `loaded()` (`common`, a status, headers) are for the server, and they aren't read from a `clientLoad`. `NO_MATCH` and `rewrite()` are server-only too.

A layout's `clientBeforeLoad` is the browser's before-load function. It's for what the load functions under it share, and for what can be decided without the server:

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
- **Its return value** is in the `locals` of the layouts further in, and of every `clientLoad` from its own level inward, typed by the generated routes. These `locals` are the browser's. The `ctx.locals` that `serverBeforeLoad` returns are the server's, and neither side has the other's.
- **`redirect()`** sends the browser to another URL, and the server gets no request for the page. **`refused()`**, or an error that it throws, is a failure of its level: The levels from it inward load nothing, and the layouts outside are shown with their data, which is requested from the server as for any page. (The server may refuse a level further out, and that's what's shown then.)
- **The server's hooks and before-load functions still guard the page's data.** `clientBeforeLoad` only decides what the browser shows, with what the browser knows.
- **The request for the server's data waits for it**, for the pages under a layout that has a `clientBeforeLoad`. The request is no longer sent at the same time as the request for the page's modules.

## Who renders a page

The server renders a page and the browser hydrates it, unless the page's mode is `"client"`, which makes it a client-rendered page. You set the mode with a function that you give to `fsRoutes()`. It's called for each page when the routes are collected:

```ts
fsRoutes({
  mode: (route) =>
    route.pattern.startsWith("/app")
      ? "client"
      : route.pattern.startsWith("/dev") &&
          process.env.NODE_ENV === "production"
        ? "none"
        : undefined,
});
```

The function receives the page's `pattern`, its file (`page`), and its `layouts`. It runs where Vite's config runs, so the command and the environment are available. It can return:

- `"hydrate"`, or nothing: The page is rendered on the server and hydrated.
- `"client"`: The page's document is a shell, and it's the same for every visitor: an empty root element, the style sheets and the modules of the page's levels, and the browser entry. No code of the page runs for it: no hook, no before-load function, and no load function. Its head has what the levels declare without the page's data, which means a `head` that's an object. A `head` that's a function isn't in it. The browser calls that one when the page is loaded. So what an object declares is sent to every visitor, as the modules are. The browser finds the page by its path, as it does for a link, requests the page's data if a level has anything on the server, and renders. So a guard of the page responds to the request for the data, and not to the request for the document: A redirect is followed in the browser, a refusal shows the level's `Boundary` there, and the document's own status is 200.
- `{ mode: "client", data: true }`: a shell that has the page's data and its head in it. The hooks, the before-load functions, and the load functions run for the document, as they do for any page's. So the status and the headers are the page's, a redirect redirects the document, the head is in the response, and the browser doesn't request anything before it renders.
- `"none"`: The file isn't a page of the app. This is mostly for pages that only exist in development.

The consequences:

- **The server build has no component of a client-rendered page**, and none of a layout whose pages are all client-rendered. `default` and `Boundary` are removed from the server's copy of the module, along with what only they used. So a client-rendered page can import things that only a browser can load, at the top of its module. A layout that also has a server-rendered page is complete on both sides.
- **A form on a client-rendered page** is submitted by the script, to the page's data URL. There's no form before the script runs, so the page accepts no form at its own URL.
- **The browser doesn't reload the document for something that it can't show at the document's URL**, because it would get the same shell again. When the server responds to the data request with something that isn't page data (a hook's own 403, an error page of a hosting platform), the browser shows the renderer's plain boundary with that status, or with 500.
- **A client-rendered page is found by its path.** If a hook of the app before the pages rewrites a request to a `client` page that has no server data, the rewrite isn't followed: The browser doesn't know any page for the path that it's at.
- A plugin that provides pages sets the mode in what it provides: `{ pattern, page, layouts, mode: "client", data: true }`.

Not available yet: a mode for a page that only the server renders, something to show in the root element before the script has run (the app's own CSS can do that for now, with `#root:empty::before`), layouts that the server renders around a page that it doesn't render, and loads that run in the browser.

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
- The build doesn't follow links. It writes the paths in the list and nothing else.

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

On a server with a file system, `staticFiles()` serves the prerendered files; see [Serving the client build's files](#serving-the-client-builds-files). A worker on Cloudflare doesn't need anything: Cloudflare serves a static asset before it invokes the worker, and it serves `pricing.html` at `/pricing`. It redirects `/pricing.html` and `/pricing/` to `/pricing`.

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
- A prerendered page is sent at its path (`pricing.html` at `/pricing`), and its data file at the path that the browser requests. Each of these files has a route of its own, so the page's route isn't asked for it.
- A file of the `public` folder has a route of its own too. Without one, a page with a parameter in its path, such as `/[page]`, would handle `/robots.txt`.
- `assetsDir` names the folder of the files that Vite built, for an app whose config sets `build.assetsDir`.
- `precompressed` is the option of `serveStatic()`.

Where the platform serves the files, the app's headers don't apply to them. Cloudflare sends a worker's static assets with `cache-control: public, max-age=0, must-revalidate` and an `ETag`, which suits a prerendered page's data and the `public` folder. An HTML file can arrive without the `ETag`: A `workers.dev` address sends none, and a zone setting that rewrites HTML can remove it on a custom domain. A browser then downloads a prerendered page again on every visit. `pages({ headersFile: true })` writes a `_headers` file into the client build, with one rule that makes the files in `_app/assets` immutable. Cloudflare reads that file. When the app's `public` folder has a `_headers` file, the build keeps its content and adds the rule after it.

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
  ReturnType<typeof serve> | undefined;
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

[`examples/pages-custom-server`](../../examples/pages-custom-server) is an app with this setup, on Bun.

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
  fetch: createCloudflareHandler(bartok().use(pages).createHandler()),
};
```

- **The worker's configuration** is in the plugin's `config` option here. Version 2 of the plugin also reads a `cloudflare.config.ts`. It doesn't read a `wrangler.jsonc`.
- **The build goes to `.cloudflare/output`**, whatever `build.outDir` says. `vite preview` runs the built worker from there, and `cf deploy --prebuilt` deploys it.
- **The client build's files are the worker's static assets.** Cloudflare serves a static asset before it invokes the worker, so the worker doesn't use `staticFiles()`. `headersFile: true` makes the files in `/_app/assets` immutable; see [Serving the client build's files](#serving-the-client-builds-files).
- **Prerendering uses `vite preview`** as its command, as in the config above. [Prerendering pages](#prerendering-pages) describes the options.
- **A worker that imports `node:async_hooks`**, for `AsyncLocalStorage`, needs the `nodejs_compat` compatibility flag: `compatibilityFlags: ["nodejs_compat"]` in the worker's configuration. Bartok Pages and its renderers don't import it.
- **Name the dependencies that Vite finds late.** Cloudflare's plugin pre-bundles the worker's dependencies before the worker starts. Vite finds most of them by scanning the app's source, and it finds the others when the worker first runs (`new dependencies optimized` in Vite's log). The worker is reloaded then. A reload while the worker is still starting can load a package twice, and Vite exits with `error when starting dev server`. Dependencies that are named in `environments.ssr.optimizeDeps.include` are pre-bundled at the start. With Preact's preset, name `preact/debug`, `preact/devtools`, and `preact/jsx-dev-runtime`.

[`examples/pages-cloudflare`](../../examples/pages-cloudflare) is an app with this setup.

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

const handler = createFastlyHandler(bartok().use(pages).createHandler());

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
- **A service has no file system**, so `staticFiles()` doesn't work there. [Fastly's static publisher](https://github.com/fastly/compute-js-static-publish) puts the client build's files into a KV Store (`compute-js-static-publish publish-content`, after `vite build --app`), and its `PublisherServer` serves them. The service must look for a file before it runs the app: A prerendered page is a file, and its page's route would respond otherwise. In the publisher's config, `autoExt: [".html"]` serves `pricing.html` at `/pricing`, and `staticItems: ["/_app/assets/"]` gives Vite's files a long `max-age`. `PublisherServer` sends a compressed file without `vary: accept-encoding`, so add that header to its responses, as the example does.
- **`fastly()` comes before `pages()` when the app prerenders.** The plugin then compiles the service before the build requests the pages. The prerender command publishes the files and starts the compiled service: `compute-js-static-publish publish-content --local && fastly compute serve --file dist/server/app.wasm --addr 127.0.0.1:4173`, with `url: "http://127.0.0.1:4173"`. Publish again after the build, so the KV Store has the prerendered pages.
- **Fastly's local server gives a request 128 MB of memory.** In development, React is over that limit unless `keepProcessEnv` is `false`, which loads one of React's two builds, and the pre-bundled dependencies are minified. Both settings are in the config above.
- **Every request runs in its own instance of the service.** Module-level state lasts for one request, so an in-memory store is empty for every request. Keep such state in one of Fastly's stores, like a KV Store. [Fastly Compute](../bartokjs/docs/fastly-compute.md) describes this limit and the platform's other limits.
- **A service has no `AsyncLocalStorage`.** A module that imports `node:async_hooks` doesn't run there.

[`examples/pages-fastly`](../../examples/pages-fastly) is an app with this setup, with a prerendered page and the publisher's configuration.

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

- **`import.meta.hot.accept()` makes Vite replace this module alone.** The modules that import it don't run again. Write the call out in full: Vite finds it by its text, and doesn't see `const hot = import.meta.hot; hot.accept()`.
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
- **The browser only gets the form's name.** The function, the schema if nothing else uses it, and what only they imported are removed from the browser's copy of the module, as a level's `serverLoad` is. The name is derived from the module's path and the variable's name, and it reveals neither.
- **The function receives** the request's context, as the layouts above the server form's module left it, and the form's data. That's a `FormData`, or with a schema (of any [Standard Schema](https://standardschema.dev) library), the schema's output. The schema is given the `FormData` itself, so it has to be a schema that accepts one. If the schema rejects the form, the function isn't called.
- **Its return value** is the form's `data`. `redirect()` redirects the browser. `refused(status, data)` rejects the form: The page has that status, and the form has the data as its `error`. If the function throws, the error is reported, and the form fails with a 500.
- **When it runs**: after the hooks and the before-load functions of the layouts above the server form's module, before those of the levels further in, and before the page's load functions. So the page in the response shows what the function changed. What the hooks created before the function ran (`ctx.user`) stays as it was, so a form that changes something that a hook reads has to redirect.
- **Only the layouts above the server form's module guard it**, whichever page it's submitted from. A form can be submitted from any page under those layouts, and their hooks and before-load functions run before it. Those of a level further in don't: A condition that makes such a level refuse the page doesn't keep the form out. A server form in a page's module belongs to that page alone, and it's behind everything that the page is behind. A module outside the pages folder counts as a module of that folder itself, so its server forms are only behind the root layout, and they can be submitted from every page.
- **A form for signing in again**, on a page whose visitor is no longer signed in, is therefore a server form outside the folder that requires a session. The page learns that the session ended (`useRefetch()`, below) and stays, the form is submitted from it, and the function runs before the folder's layout refuses the request. The function redirects to the page, which is then requested again with the new cookie. With `useForm(signIn, { stay: true })`, a wrong password leaves the page as it is too. Without `stay`, the page is shown as it came back after the form, which is the folder's refusal.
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
- **The browser gets a function that sends a request to the server**, and nothing of the server function itself: Its code, the schema if nothing else uses it, and what only they imported are removed. The code that sends the request is only imported by a module that has a mutation, so an app without one doesn't include it.
- **Its argument** is a single value, and only with a schema (of any [Standard Schema](https://standardschema.dev) library). The call takes the schema's input, and the function receives the schema's output. Without a schema, the call takes no argument, and the function only receives the context: A value that comes over the network has no type until something has validated it. The value is serialized with devalue in both directions, as a page's data is, so a `Date`, a `Map`, and a `Set` arrive as they were sent.
- **Its result** is the function's return value, as the value of the promise. Anything else rejects the call with a `ServerCallError`. The error has `status`, and `data` (what the function refused with, `refused(status, data)`, or the name and the details of a named error, `fail()`), `issues` (what the schema reported), or `redirect`. A call that got no response has the status 0, and the reason as its `cause`. If the function throws, the error is reported on the server, and the status is 500.
- **Only the layouts above its module guard it**, whichever page calls it. Their hooks and before-load functions run before it, and its context is what they left (a layout's `ctx` in `Levels` is its type). A mutation in a page's module is behind everything that the page is behind, and a module outside the pages folder counts as a module of that folder itself.
- **Its URL** is `/_app/fn`, then the path that the pages under those layouts share, then its name (which is derived from the module's path and the variable's name, and reveals neither). A mutation behind `orgs/[org]/layout.tsx` is at `/_app/fn/orgs/{org}/<name>`, so the layouts' hooks have `ctx.params.org`, as they do for a page.
- **Its parameters are those of the current page.** So a mutation under a folder with a parameter is called from a page under that folder, which is a page behind the same layouts. From any other page, the call is rejected before a request is sent. That includes a page in another folder with a parameter of the same name (`teams/[org]` isn't `orgs/[org]`). A mutation with no parameter above it can be called from anywhere.
- **From anywhere else, `at()` names the page**: `rename.at("/orgs/acme")(input)` calls the mutation for the page at that URL, which has to be a page under the mutation's folder (anything else is rejected, again before a request is sent). The URL is resolved as a link on the current page is, so `"../other"` works too.
- **The page's query string isn't sent.** The hooks before the function see the path's parameters, and no `?tab=2`: A query string changes with what a visitor does on a page, and a query would have a different URL for each one. A hook or a before-load function that reads the query string (for an invitation, or a preview) gets it through `at()`. The query string of the URL that `at()` is given is sent with the call: `rename.at("/orgs/acme?invite=…")(input)`.
- **A redirect**, from a layout whose visitor is no longer signed in or from the function itself, navigates the browser to its target, and rejects the call. With `rename(input, { stay: true })`, the browser stays, and the error says where the redirect pointed. `signal`, in the same options, aborts the request.
- **The page's data isn't refetched automatically.** After a mutation that changed what the page shows, call `await refetch()` of `useRefetch()`.
- **It can't be called on the server**: It throws there. When the server needs the same logic too (a load function that reads what the mutation writes), put it in a function of the app's own that both call.
- **A request from another site** has to be rejected by the app: Use Bartok's `csrf()` before the pages. A body that isn't sent as `application/json` isn't read, and a form on another site can't send that content type.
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

- **With a GET, at a URL that's specific to the argument**: the URL that a mutation would have, then a key for the value, then the value itself in the query string. `/_app/fn/orgs/acme/<name>/<key>.json?_input=<the value>`. So a cache can store a response, and a response can be a static file: A static file host ignores the query string, and serves the file at the path.
- **The key** is a hash of the value as devalue serialized it: 14 lowercase letters and digits, whatever the value is and however long it is, so it's a valid file name anywhere. The server doesn't read it. Two values whose keys are in a different order (`{ a, b }` and `{ b, a }`) have different keys. They're only the same call when the same code created both, which is how a page calls a query.
- **Called with no argument**, a query has a single URL, without a query string.
- **Called for a URL with a query string** (`search.at("/orgs/acme?invite=…")`), the query has that query string after its own, and so a URL of its own for each: `…/<key>.json?_input=<the value>&invite=…`. `_input` is reserved for the query, and a URL that has one is rejected.
- **When the URL would be longer than 2000 characters, the call is posted** to the same path, with the value as the body. Such a call can't be cached, and it can't be a static file.
- **So a query must not change anything**: It may be requested again, by a cache or by anybody who has its URL, or not at all.
- **It can't be called on the server**, like a mutation. A `serverLoad` calls the app's own function, which the query calls too. A `clientLoad` can call the query, and use the server's data when it's already there: `(c) => c.served ?? search({ text: "" })`.
- **Where it can't be**: in the module of a page whose path has a catch-all (`[...rest].page.tsx`), because only literal text can follow a catch-all in a path. That's a build error. A query in a module of its own next to the page is behind the page's layouts.
- **Not available yet**: headers for the response (to say how long a cache may keep it), a cache in the browser, which the app has to bring (a query library takes these functions as they are, see below), and calls from the server, which wait for a request that the app makes to itself.

## With a library for queries

A mutation and a query are functions that return promises, so a library that caches responses in the browser can use them as its fetch functions. [TanStack Query](https://tanstack.com/query) is one, with React and with Preact. Create its client in a layout, around the pages that use it:

```tsx
// src/routes/(app)/layout.tsx
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

export default function AppLayout(props: { children: ReactNode }) {
  // Made with the component: on the server each request has its own, and
  // in the browser it stays while the reader goes from page to page.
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

// The server renders the page with the projects, by the app's own function.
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

- **Call a server function inside a function that you give the library, and don't give it to the library directly.** The library calls its functions with arguments of its own, which aren't what the server function takes, and the types reject it (`queryFn: listProjects`, `mutationFn: addProject`). Pass the signal that the library gives a query on to the call. The request of a query that nobody is waiting for any more is then aborted.
- **The server renders with its own data, and the browser's client starts with it.** There are two ways to do that. One is shown above, where the return value of a `serverLoad` is the query's `initialData`. The other is the library's own way: The `serverLoad` fills a client of its own (`await client.query({ queryKey, queryFn: () => projectsOf(ctx) })`) and returns `dehydrate(client)`, which is page data like any other, and the page gives it to a `<HydrationBoundary state={props.state}>` around the components that use the queries. Either way, the browser sends no request when it hydrates the page, as long as the data isn't stale. The library's `staleTime` decides that. It's zero unless you set it, and with zero the browser sends a request at once.
- **No request is sent on the server.** A `useQuery` only fetches in the browser. A `useSuspenseQuery` fetches while it's rendered, on the server too, and a server function can't be called there (it throws). So on a server-rendered page, use it for a query that the page's `serverLoad` has put into the client, in the library's way above. The query has its data then, and it fetches nothing. On a client-rendered page (`mode: "client"`), it works as it does anywhere.
- **On Fastly Compute, the app has to bring an `AbortController`.** The library creates one for each query that it runs, also in a `serverLoad` that fills a client, and Fastly's runtime doesn't have one (`@fastly/js-compute` 4.4). A polyfill that the service's entry imports before anything else is enough (`import "abortcontroller-polyfill/dist/abortcontroller-polyfill-only"`, which is what the tests use). The polyfill can't abort any of the platform's own requests, because Fastly's `fetch` doesn't accept a signal. It only lets code that's written for any platform run.
- **A rejected call is the library's error**: a `ServerCallError`, with the status, the data that the function refused with, and the issues that a schema reported (`mutation.error.issues`). A redirect before the function (from a layout whose visitor is no longer signed in) navigates the browser to its target, as for any call, unless the call has `stay`.
- **You write the query keys yourself**, as the library expects. A query's argument belongs in its key (`["found", word]`).
- **With Preact**, the library is one that's written for React. The readme of `@bartokjs/preact` shows how to make it use Preact (`"react": "npm:@preact/compat"` in `package.json`).

## A page's data, asked for again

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

## Files of one side alone

A file of the app's source with `.server.` in its name is server-only, and a file with `.client.` in its name is client-only:

```ts
// src/lib/projects.server.ts
import { db } from "./db.server.ts";

export function projectsOf(org: string) {
  return db.projects.where({ org });
}
```

- **The other side gets the file's export names, and nothing else.** Every export of `projects.server.ts` is `undefined` in the browser, whatever imports the file there. The file's code and its imports (the database, its password) aren't in any file that's built for the browser, and Vite's development server doesn't send them either. A `*.client.*` file is treated the same way for the server: None of it runs or is built there, so it can use `window` at its top level, and import things that only a browser can load.
- **Nothing checks that the names aren't used.** A component that calls `projectsOf()` in the browser calls `undefined`, and TypeScript doesn't complain, because the file looks the same to it on both sides. What this feature ensures is that no server code reaches a browser because an import was left somewhere. Removing `serverLoad` from a page doesn't ensure that by itself: A module that isn't a page keeps everything that it has.
- **A mutation, a query, and a server form work as they do in any module**, in a `*.server.*` file too: The browser gets the code that sends the request for them. So a file can have the app's own function, which a `serverLoad` calls, next to the query that the browser calls.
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

## What the pages have of the app's addresses

Bartok Pages reserves two things, and the app is free to name everything else:

- **Paths under `/_app`.**
  - `/_app/data<the page's path>/data.json`: a page's data, which the browser requests when it navigates to the page, with the page's query string. For `/orgs/acme?tab=2`, it's at `/_app/data/orgs/acme/data.json?tab=2`. A hook that depends on the path should call `pagePathOf(ctx.request)`, which returns the page's path for both requests.
  - `/_app/fn/…`: the mutations and the queries, each under the path that the pages behind its layouts share.
- **Query parameters whose names begin with an underscore.**
  - `_action`, on a page's own URL and on its data URL: the name of the server form that's submitted there. It's removed from the URL that the visitor ends up at.
  - `_input`, on a query's URL: the query's argument, as devalue serialized it.

More of either may be added, so an app must not have a page under `/_app`, or a query parameter of its own whose name begins with an underscore.

## What is in `src/`

- `pages.ts`: `page({ pattern, id, renderer, layouts, page, chain })` is a plugin with a page's route and the route of its data, at `/_app/data<path>/data.json`. A request for either goes through the hooks and the before-load functions of the page's levels (its layouts from the outside in, then the page), and then the load functions of all levels run concurrently. A page is rendered inside its layouts, each with its own data and the data of the levels outside it. When a level refuses or throws, the nearest `Boundary` from there outward is rendered in its place, inside the layouts that did load.
- `outcome.ts`: what a load function and a before-load function can return besides data: `loaded(props, { common, status, headers })`, `redirect(to)`, `refused(status, data)`, and Bartok's `NO_MATCH` and `rewrite()`. They can also return a response, which is handled as a hook's response is (see `serverHooks` above).
- `payload.ts`: what the server tells the browser about a page, in a script in the document and as the data route's response, serialized with [devalue](https://github.com/sveltejs/devalue). A payload has the build ID (`pages`, which is also how a payload is told apart from any other response that may arrive in its place), the page that was rendered (`route`) and its parameters, each level's data, the common data, and a failure if a level had one. The module also has what both sides derive from a payload (`propsAt`).
- `plan.ts`: builds a page as a list of parts, from the modules and a payload: each layout's component and then the page's, from the outside in, each with its props. When a level failed, the nearest `Boundary` is the last part. `thrownAt()` returns the level that failed when a part threw while it was rendered. The module doesn't depend on a UI library: The server and the browser both build the list, and hand it to a renderer. `headOf()` is next to it and follows the same rule: It collects what the shown levels declare for the head (`head`), from the outside in, and what belongs to the boundary that's shown (`boundaryHead`).
- `renderer.ts`: the interface between the pages and a UI library.
  - On the server, a renderer is `{ Boundary, render(parts, { navigation }, { stream }, scripts) }`, and `render` returns a string or a stream.
  - In the browser, it's `{ Boundary, mount(element, source, { navigation }, rendered) }`. `mount` hydrates what the server rendered into the element, or renders into it when `rendered` is `false` (the element is empty then, for a client-rendered page). After that, it follows the source in whatever way its library does. The source has the current parts, a way to subscribe to changes, `url(parts)` for the URL of the page that the parts belong to, `committed(parts)` to call when the parts are on the screen, and `failed(parts, index, error)` to call when one of them threw while it was rendered, after which the source shows the boundary for it. So a renderer catches what each part throws by itself, with its library's own means.
  - The renderer's location hook gives a component the URL of the component's own page (`locationOf(location, source.url(parts))`). The navigation's `current` is the page on the screen, which a page isn't yet while it's rendered for the first time. The navigation's `pending` is that very page at that moment, and the page itself shouldn't see itself as pending. The navigation is there for the renderer's own hooks and links to use.
  - `Boundary` is the plain boundary, for a failure where the app has none.
  - A renderer has nothing to do with the document's head.
  - If a renderer throws before it returns what it rendered, a level of the page fails, and the renderer is called again with other parts (a boundary in place of the page, or of a layout). So the renderer doesn't report that error itself.
  - A renderer that returns a stream returns it once everything that may fail the page has been rendered (the status is sent then). The stream is cancelled with an `AbortError` when the client disconnects.
  - The third argument is the context's `renderOptions`, as they are, or `{}`. When its `stream` is `false`, the page must not be streamed: A renderer waits for all of it then, and if it returns a stream anyway, the stream is read to its end before anything is sent.
  - `scripts.take()` returns the modules that the page runs in the browser, and makes the renderer responsible for writing them. A renderer that returns a stream has them run when the first part of the stream is in the browser, so that part is hydrated while the rest is on its way. If the renderer doesn't take them, they're tags at the end of the document.
- `document.ts`: the HTML document around a page: the rendered HTML, the payload, and what `assets.ts` produced for the page's levels. When the renderer returned a stream, the document is a stream too, and the data comes before the root element instead of after it, for the code that hydrates the page in the meantime: Everything before the root element is sent at once, and the rest when the stream ends. The document's head has what the page's levels declared for it (`head.ts`), then a marker, then the assets.
- `head.ts`: a page's head, without a UI library and without the DOM.
  - The levels' `head` declarations (in the shape of Rakkas's `useHead`) are merged into one list. A tag with a key replaces the earlier tag with that key. The title, a `<meta>` with a `name`, the canonical link, and the named Open Graph tags have a key by default, and any tag can be given one. `null` or `{ key, remove: true }` removes a tag. Tags without a key are all included, and identical ones are included once (two levels that ask for the same style sheet). An inner level's declaration overrides an outer level's.
  - The tags are sorted by kind, so that a page is shown as early as possible.
  - By default, the head only has the charset and the viewport: no title and no `lang`. It has no `<base>` either (the navigation manages that).
  - The classes of `<html>` and `<body>` aren't an attribute here. They're names (`htmlClassNames: { app: true, wide: false }`): The names of all levels are combined, `false` removes a name that a level further out added, and `class` in `htmlAttributes` is a type error and is ignored.
  - The head only depends on the page's data, so the server writes it before anything is rendered (a stream has all of it), and it isn't in the payload. The browser builds it again from the same data (`createHead(host).show(calls)`), when a page is on the screen and before a navigation counts as finished.
  - After the head's tags, the document has `<meta name="bartok-pages-head-end">`. The browser adopts the elements before it that match the tags that the levels declare (by key, or by being identical), and it only changes those and the ones that it adds. So a style sheet that stays is never created again, and what somebody else put into the head is left alone. The same goes for the attributes of `<html>` and `<body>` that no level names, and for the class names that no level added: A script that sets `dark` on `<html>` before the first paint keeps its class.
  - There's no hook: A component deep in a page, or the browser's state, has no way to change the head yet.
- `assets.ts`: what a page needs in its document besides the rendered HTML. The server learns it through imports: `import("./routes/layout.tsx?assets")` is a module that the plugin generates (`vite/assets.ts`), with the scripts, the modules to preload, the style sheets, and in development, the styles to write into the document. `page({ assets })` takes one such import for the browser entry and one for each level, and imports them when a page is requested (but not for its data). `renderAssets()` writes each asset once, in the order of the levels. `assetsFromManifest()` is what the generated module of a build is made with.
- `client.ts`: the browser's side, without a renderer and without the DOM. `createClient({ routes, find, origin, reload })` adopts the page that the server rendered (`adopt`). For a document without a payload, it finds the page as a navigation to the document's URL would (`begin`, for a client-rendered page). It loads the page for a URL (`load`): the modules and, at the same time, the data, if a level of the page needs the server. A redirect is followed. When the response names a page other than the first page for the path (because a level declined or rewrote), that page's modules are loaded. Whatever the client can't handle itself becomes a full page load (`reload`): a path that no page has, a response that isn't a payload or that comes from another build, and a request or an import that fails. `prepare()` is a `load` that reports that case in its result and reloads nothing, so that the navigation can decide. `prefetch(url, data)` imports a page's modules early. With `data`, it also requests the page's data and keeps it for the next `prepare` of that URL: for one URL, once, for ten seconds. Whenever a page is loaded, the `clientLoad`s of its levels run, in parallel with the request for the server's data (`loading()`), and their data replaces the server's in the payload that the page is shown with. For the page that the server rendered, they run when the browser entry reports that the page is hydrated (`complete()`).
- `navigation.ts`: client-side navigation, without a renderer and without the DOM (a `Host` is all that it needs from a browser). `navigate(to, { replace, scroll })` changes the URL at once, and shows the page when it's ready. In between, `location()` has it as `pending`, and the document's `<base>` is still the URL of the page that's shown, so relative URLs there resolve correctly. Each history entry has an ID, and its scroll position is kept under that ID for the lifetime of the tab (`sessionStorage`). A page that the visitor returns to, or reloads, is where they left it. A new page is at its top or at its fragment, with the focus where a new document has it, and its title is announced to screen readers (through a live region, `#bartok-pages-announcer`, outside the root element; a page without a title is announced by its path). `scroll: false` skips all of that, for a navigation that stays on what the visitor sees as one page. A navigation to a fragment of the current page sends no request. A URL that isn't a page of the app becomes a full page load. `block(held)` holds back every navigation to another page, and calls `held` with a function that lets the navigation continue. For back and forward, where the browser has already moved, the URL is restored by going back as many history entries as the browser moved. `stillNavigation(url)` is what the server renders with.
- `link.ts`: what a link does, without a renderer. `followed(event)` tells whether the app handles a click (a plain click, on a link without `target`, `download`, or `rel="external"`), `follow()` navigates for it, and `watchLink(element, when, run)` tells when it's time to prefetch a link's page (`"eager"`, `"viewport"`, `"idle"`, `"hover"`, `"tap"`, `"never"`). For links that weren't rendered as the app's links (HTML from a CMS or from Markdown), one listener on their container does the same. `followIn(event, navigation)` handles a click on a link inside the element that listens, by the same rules, and it ignores a click that one of the app's own links inside has already handled. `watchLinks(element, when, run)` prefetches the page of each link that's hovered or touched (`"hover"`, `"tap"`, `"never"`, which are the triggers that a listener on the container can detect). A renderer's `LinkContainer` is a `<div>` with these two attached.
- `browser.ts`: the client in a document. `start({ routes, find, renderer })` reads the payload (or has the client find the page, when the document has none), has the renderer hydrate the root element once (or render into it, when it's empty), and gives the renderer the parts of whatever the client shows after that, along with the navigation, the forms, and the refetching. When the renderer reports that a page is on the screen, the head is updated to what the page's levels declare. `browserHost()` is the window as the navigation needs it, and `browserHeadHost()` is the document's head as `head.ts` needs it. In development, a page without a title gets one warning in the console.
- `hot.ts`: for development only. It makes an edited export of a level that isn't a component (`common`, `head`, `boundaryHead`) reach the page that's shown. Component refresh (React's, Preact's) swaps the edited module in for the old one, and doesn't notify the modules that import it, so the pages would keep reading the old export. So `routes()` adds a few lines to every level's module in Vite's development server, for the browser. The module identifies itself (with an export, `__bartokPagesModule`) and hands its new version to the client. The client keeps the components that it has, takes the exports that aren't components from the new module, updates the head, and, if the export that the data is built with (`common`) changed, loads the page again (with its data, if the server has any) and shows it, without reloading the document. The same lines notify the client of any update that Vite delivered to the document. The client then reloads the document if a boundary is standing in for something that threw in the browser: The edit may have fixed the error, and component refresh wouldn't bring the page back. `hotExportsOf(id)` tells a renderer which exports of a module its refresh has to leave alone. React's refresh gives up on a module that has an export that isn't a component, so it's told about them.
- `thrown.ts`: for development only. `thrownOf(error)` returns what the browser is told about an error that was thrown on the server: the message and the stack trace, with those of its causes. It returns nothing unless the routes plugin has said that this is Vite's development server, with `import.meta.env.BARTOK_PAGES_DEV`. `showThrown()` shows it in the browser, with the custom element that Vite's client defines for its error overlay. It travels with whatever reports a failure: `failure.thrown` in a page's payload, and `thrown` in a form's result and in a call's response.
- `refetch.ts`: refetching the data of the page that's shown, without a renderer and without the DOM (a `RefetchHost` is all that it needs from a browser, and `browserRefetchHost()` in `browser.ts` is one). The client sends the request and handles the response (`Client.refetch(stay)`, which shows what came back or leaves the page as it is). This module has the rest: whether the page stays (while something that watches says so) and where a redirect goes otherwise (`go`), when to refetch (`watch(options)`, for an interval, for the document becoming visible again, and for the network coming back), one request at a time, and the state that a renderer's hook reads (`{ refetching, error }`). A renderer reaches it as `reach.refetch`.
- `form.ts`: what the two sides share about a server form, without a renderer and without Bartok: its name (`ServerForm`), the result of a submitted form (`FormResult`, which is in the payload), what a renderer's hook reaches (`Forms`), the URL that a form is posted to (`actionOf(url, id)`, the page's own URL with `_action` in its query string), and the field values that a rejected form gets back (`FormResult.values`, read by name through `formValues()`).
- `call.ts`: what the two sides share about a server function that the browser calls, without a renderer and without Bartok: its URL (`callPattern(prefix, id)` for the route, `callPath(prefix, id, params)` for a page with those parameters), the server's response (`CallPayload`), the error that a call is rejected with (`ServerCallError`), and the browser's halves, `mutation(id, prefix, under)` and `query(id, prefix, under)`, which the plugin puts in place of `serverMutation()` and `serverQuery()`. `under` is there when the path has a parameter. It has the pages that the function is behind, each by its index in the browser's routes. That's how a call knows that the current page (or the page that `at()` names, found with the routes' finder) is one that the parameter can be taken from. A query's URL ends with the `callKey()` of the value as devalue serialized it (a 64-bit hash, written as 14 letters and digits, by the same code in a browser and wherever files are written for one). The URL has the value in its query string (`_input`), unless that makes it longer than 2000 characters, in which case the call is posted. Both halves send their requests through what `setCaller()` was given, and `start()` gives it: the parameters, the index in the routes, and the URL of the current page, the routes' finder, and where a redirect goes.
- `server-call.ts`: `serverMutation(schema?, fn)` and `serverQuery(schema?, fn)`, and `called()`, which runs one for a request: It imports the function's module, reads the argument when there's a schema (devalue, sent as JSON, 1 MiB at most, or from the query string of a GET), validates it, runs the function, and reports the result. The routes are `mutations({ prefix, chain, load })` and `queries({ prefix, chain, load })` in `pages.ts`: one route for each mutation and two for each query (a GET and a POST, at the path that ends with the key), behind the chain of the layouts above the function's module. When something in that chain stops a request (a before-load function that refuses or redirects, a named error from a hook), the browser is told in the response's body, as a data route tells it.
- `server-form.ts`: `serverForm(schema?, fn, { keepValues }?)`, and what `page()` runs for a POST. `forms(table, levels)` has the server forms that a page's forms can be submitted to (a function that imports each one's module, by the form's name), and the level of the page before which each one runs. `readForm()` reads a request's form as Bartok's `parseFormData()` does. `submit()` finds the server form that the request names, has the form read, validates it with the schema, runs the function, and reports the result. For a document (and not for a form that a script submitted), a rejected form gets back the text fields that its server form keeps. A page with `forms` has a route for a POST at its own path and one at its data path, with the page's own chain. The levels of that chain run the form when they reach its level (`entering()`, `first()`, `further()` in `pages.ts`), or the route does at its end.
- `index.ts`: what a page, a layout, and the server's generated routes import. `entry-client.ts` is what the browser entry imports (`@bartokjs/pages/client`), and `entry-renderer.ts` is what a renderer imports (`@bartokjs/pages/renderer`).

### `src/vite/`: the plugins

Run `pnpm build` before the plugins' tests: `routes.ts` imports the built version of Bartok's route compiler. The tests run the plugins in a Vite instance of their own, and render their pages with the Preact renderer. They use the renderer's source next to this package, through `paths` in `tsconfig.json` and aliases in `vitest.config.ts`.

- `routes.ts`: `routes()` collects the pages that plugins provide and generates two files from them, when Vite starts and again when the pages change. Both are real files and are committed, so the type checker can read them without Vite having run. A page or a layout with an export that isn't one of the known ones (`loader`) fails the build. A Vite plugin provides pages through `api.bartokPages`: `routes(config)`, `watch(changed, server)`, and `routesResolved(all)`. It can provide a renderer too, as `api.bartokPages.renderer`: `{ name, server, browser, preamble }`. `server` and `browser` are the renderer's two modules, as file paths or as package specifiers. `preamble` is for when the library's tooling needs one: a module that the browser's file imports before anything else (React's fast refresh has one). `preamble` is a module's name, or a function that takes Vite's resolved config and returns one, for a renderer whose preamble depends on the app's other plugins. A page can name its renderer (`renderer: "preact"` in what `routes()` returns). Without a name, it gets the only renderer that there is. The server's file imports each page's renderer and gives it to `page()`, so pages with different renderers are possible there, as long as the pages of a layout share one. The browser's file exports one renderer for all the pages, and rejects more than one for now.
  - `src/routes.gen.ts`, for the server: each level's chain, the routes as a plugin (`pages`), and `Levels`, the types of what each page and layout receives (`Levels["todo/(todo).page"]["props"]`).
  - `src/routes.client.gen.ts`, for the browser: the functions that import each page and its layouts, whether the page needs a request to the server (a level has hooks, a before-load function, or a load function), and `find`, which finds the page for a path. `find` is the code that Bartok's route compiler generates for the patterns, written out. So the browser matches a path as the server does, and no code is generated from a string there. A page's index in `routes` is the `id` that the server's file gives it.
  - `routes()` also removes `serverHooks`, `serverBeforeLoad`, and `serverLoad` from the pages and the layouts in the client build, along with what only they used. In the other direction, it removes `default` and `Boundary` from the server's copy of a level whose pages are all client-rendered. It leaves `Boundary` as `null` there, because whether a level has one is read for the head of a page that failed. And it sets the build ID, `import.meta.env.BARTOK_PAGES_BUILD_ID`: from the `buildId` option or the environment variable of that name, generated otherwise, and `"dev"` in development.
  - `routes()` includes `assets()`, and has the server's file import the assets of the browser entry (the `clientEntry` option, `src/entry.client.tsx` by default) and of every level. `clientEntry: false` is for pages that only the server renders: no script and no style.
- `headers-file.ts`: `headersFile()` is the plugin behind the `headersFile` option of `routes()`. It emits `_headers` as a file of the client build, with the content of the `_headers` file in Vite's `publicDir` before its own rule.
- `prerender.ts`: `prerender({ paths, command, url, timeout })` is the plugin behind the `prerender` option of `routes()`. It runs after every other plugin's `buildApp` hook, so a platform's plugin has finished its output by then.
- `assets.ts`: `assets({ clientEntry, runtime })` resolves the imports that end with `?assets`. In development, the result is the CSS that the module reaches through its static imports (each module is transformed on the way, and the list is built again when one of them changes), each as `{ id, css }`: the ID that Vite's client knows the module by, and an import of its text (`?inline`). A page has them as `<style data-vite-dev-id>`, which Vite's client adopts, so there's no flash of unstyled content, and no style is there twice. The entry also has Vite's client and itself as scripts. In a build, the result is the module's part of the client's manifest: The plugin builds the server and then the client (`buildApp`), and writes the manifest next to the server's files (`bartok-pages-client-manifest.js`), which is where the server's import of it points. What a module only imports dynamically (`import()`) is left out in both cases.
- `server-forms.ts`: server forms, mutations, and queries, for `routes()`. `findServerForms()` finds them in a module's code (a top-level `const` whose value is a call to `serverForm`, `serverMutation`, or `serverQuery`, as imported from the runtime), each with its `kind`. `formId(file, name, kind)` names one. A scanner finds those of every module under `source` (`src` by default) for the generated routes, which give each page the ones whose layouts it's under. Two plugins of `routes()` transform a module that has any. For the server, each one is given its name, and the module exports them by name (`__bartokPagesForms`). For the browser, a form becomes `{ id }`, and a mutation or a query becomes `mutation(id, prefix, under)` or `query(id, prefix, under)`, imported from the client entry. The original values are moved into one export, which `removeExports` then removes, along with what only they used. The server's generated routes have the mutations and the queries after the pages, with one `mutations()` or `queries()` for those of a kind behind the same layouts. `placeOfCall()` in `routes.ts` determines which layouts those are, which path they share, and, when that path has a parameter, which pages are behind them, both for the routes and for the browser's copy of the module. In development, that copy is generated again when the pages change in a way that changes the path or those pages (a page that's added before one of them shifts its index).
- `renderer-plugins.ts`: `rendererPlugins(renderer, options)` is what a renderer's `pages()` returns. It registers the renderer (`{ renderer, package }`, where `package` is the renderer's package name, which Vite must bundle into the server build), and it adds `fsRoutes()` and `routes()`. `PagesOptions` is the type of its options, which a renderer extends with its own.
- `fs-routes.ts`: `fsRoutes({ dir, renderer, mode })` provides the pages of `src/routes` by their file names, through `api.bartokPages` like any other plugin. `*.page.*` is a page, and `layout.*` or `*.layout.*` is a layout of its folder and the folders inside it. `[id]` is a parameter, `[...rest]` is a catch-all, a name in parentheses isn't part of the path, and two dashes in a name are a slash in the path (`patternOf()`, which also normalizes a name to Unicode's composed form).
- `fixture/`: pages with hooks and before-load functions at several levels, and the two files that are generated for them. The tests check that the files are what the generator produces (`vitest -u` generates them again), and request pages from the server's routes. The type checker reads the server's file together with the pages, and `types.ts` there asserts what each level has and doesn't have. The client's tests (`src/client.test.ts`) run the client against those routes, and compare what it would render with what the server rendered.
- `module-id.ts` (**not used by anything**: the generated routes already know each module's path): `moduleId({ include, exclude })` gives a module the export `$moduleId`, on the server only. It's the module's path from Vite's root, which is its key in the manifest of the client build and, after a slash, its URL in development.
- `sides.ts`: the server-only and client-only files, for `routes()`. `sideFilter()` tells whether a file is one (a script in the source, by its name and the app's patterns), `exportedNames()` returns the names that a module exports, and `namesAlone()` generates a module that has those names and nothing else. `routes()` gives that module to the other side in place of the file (in a plugin of its own, which runs before the server forms plugin). For a server-only file in the browser, `serverOnlyForBrowser()` in `server-forms.ts` generates the module instead, with the code that sends the request for each mutation and query in the file.
- `remove-exports.ts` (used by `routes()`): `removeExports({ include, exclude, remove })`, or with `keep` to remove all but those, removes exports from a module, along with what only they used (imports, functions, variables). The environment that it applies to is set where it's used: `{ ...removeExports(…), applyToEnvironment: (environment) => environment.name === "client" }`. It parses the code with Vite's own parser (Oxc), and resolves names with `eslint-scope`. `removeExportsFrom(code, file, selection)` does the same without Vite.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartokjs/graphs/contributors).
