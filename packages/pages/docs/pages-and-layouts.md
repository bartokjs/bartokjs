# Pages and layouts

## File names

A file in `src/routes` is a page (`*.page.*`) or a layout (`layout.*`, or with a name before it, as in `app.layout.*`). A page's path comes from its folders and its file name:

- `users/[id].page.tsx` is at `/users/{id}`, and `docs/[...rest].page.tsx` is a catch-all for the rest of a path under `/docs`.
- A catch-all page is also at its folder's own path, unless the folder has an index page: `docs/[...rest].page.tsx` is at `/docs` too, and `rest` is empty there. There are no optional parameters. For a page at both `/users` and `/users/{id}`, write two pages, or a catch-all page.
- A name in parentheses isn't part of the path: `(home).page.tsx` is the index page of its folder, and `(app)/settings.page.tsx` is at `/settings`.
- Two dashes stand for a slash: `project--[id].page.tsx` is at `/project/{id}`, and it needs no folder. A path that has two dashes in it can't be written as a file name. Writing a dash as `%2D` would work, because Bartok decodes a pattern as it decodes a path, where `%2D` is a dash, and the built app works that way. But Vite's development server doesn't serve a module with a `%` in its name to a browser. Such a page has to come from configuration, where it can have any pattern.
- A name doesn't have to be ASCII: `ürün/[şehir].page.tsx` is at `/ürün/{şehir}`, and it also matches a request that has the path percent-encoded. A letter with a diacritic can be written as one character, or as the letter followed by a combining mark (Unicode's composed and decomposed forms, NFC and NFD), and a file system may store a name in the decomposed form without anybody having chosen that. So a file name is normalized to NFC for its path, the form that a browser sends for a URL that was typed or linked. A request's path isn't normalized: A request with a decomposed path doesn't match the page, and a parameter keeps the form that it was sent in.
- Two pages at the same path are a conditional page and its fallback: `(member)/(home).page.tsx` and `(visitor)/(home).page.tsx` are both at `/`. The first page, in the order of the file names, can decline a request: Its `serverLoad`, its `serverBeforeLoad`, or one of its hooks returns Bartok's `NO_MATCH`, or a layout that applies only to that page returns it. The next page then responds, both for a document and for a navigation in the browser. A `load`, a `clientLoad`, and a layout's `beforeLoad` or `clientBeforeLoad` can return `NO_MATCH` too, and they count here; see [Declining a page and rewriting in the browser](loading-data-in-the-browser.md#declining-a-page-and-rewriting-in-the-browser). The first page must have one of those in a level that the next page isn't behind as well. Otherwise, the next page could never be reached, and the routes are rejected when they're generated. Either of the two pages can be client-rendered (see [Rendering modes](rendering-modes.md)). If the first one is client-rendered, its shell is the document for every visitor, because none of a page's code runs for a shell, and the condition is evaluated when the page's data is requested. So that document's status doesn't depend on the visitor. File names can also express one path in two ways by mistake (`a/b.page.tsx` and `a--b.page.tsx`, or `[id].page.tsx` and `[slug].page.tsx` in one folder), and this rule catches such a mistake.
- A page or a layout can have any extension but a style sheet's: `docs.page.mdx` is a page when the app has a Vite plugin that compiles MDX, and `layout.css` isn't a layout. The routes are generated before a plugin compiles a file that isn't a `.js`, `.jsx`, `.ts`, or `.tsx` file, so by default the generated routes only have the file's component, which is its default export. Such a file can also export `head`, `boundaryHead`, `Boundary`, and `renderOptions`, because Bartok Pages reads those from the module when it renders the page. For the other exports, such as `serverLoad` or `clientLoad`, a plugin must report the file's exports. See [Pages in another file format](writing-a-plugin.md#pages-in-another-file-format) for how to write one. Without such a plugin, the build fails when the file has one of those exports. A TypeScript app also needs a declaration for the format's modules, such as `@types/mdx`.
- A layout applies to the pages in its folder and in the folders inside it. The outermost layout comes first, and the layouts of one folder are ordered by name. The folders determine a page's layouts, and the path doesn't: A group in parentheses can have its own layout, and `admin--stats.page.tsx` isn't behind the `admin` folder's layout.

## Exports

A page or a layout can only export the names in this list, and types. Any other export fails the build, and the error lists the names that the file can export. Move a value that another module needs, such as a constant or a helper function, into a separate module.

A page or a layout can export:

- `default`: the component. Its props are the level's data and the data of the layouts above it, so a page's component also receives what its layouts' load functions returned. `Levels["…"]["props"]` from the generated routes is their type. A layout's component is optional, and it also receives `children`: `props: Levels["layout"]["props"] & { children: ComponentChildren }` with Preact, and `ReactNode` with React.
- `serverLoad(context)`: loads the level's data on the server. Its argument (`Levels["…"]["serverLoad"]`) has the request's context as `ctx`, and the page's `params`, its `url`, the request's `signal`, a `fetch` that reaches the app's own routes without the network (see [Calling the app's own API](loading-data-on-both-sides.md#calling-the-apps-own-api)), the request's `services` (see [Services](services.md)), and `locals` beside it. `load` and `clientLoad` take the same names. It returns the props, or `loaded()` to return more than the props, or another outcome. When a level returns a key that a layout above it also returns, the inner level's value replaces the layout's, for that level and for the levels inside it. The type of `props` is the intersection of the two types, so give the key the same type in both. A layout never receives the props of a level inside it: `common`, below, is for a value that a layout reads and a page sets.
- `clientLoad(context)`: loads the level's data in the browser. Its return value replaces the server's data. See [Loading data in the browser](loading-data-in-the-browser.md).
- `load(context)`: loads the level's data on the server for a document, and in the browser for a navigation. A level that exports it can't export `serverLoad` or `clientLoad`. See [Loading data on both sides](loading-data-on-both-sides.md).
- `beforeLoad(context)` (layouts only): runs before the load functions, on the server for a document and in the browser for a navigation. Its return value is in the `locals` of the `load`s under the layout. A layout that exports it can't export `serverBeforeLoad` or `clientBeforeLoad`. See [A before-load function on both sides](loading-data-on-both-sides.md#a-before-load-function-on-both-sides).
- `clientBeforeLoad(context)` (layouts only): the browser's before-load function. It runs in the browser before the request to the server, and before any load function. See [Loading data in the browser](loading-data-in-the-browser.md).
- `serverBeforeLoad(context)` (layouts only): runs on the server after the layout's hooks, before the inner levels. Its return value is in the `locals` of the `serverLoad`s under the layout. See [A before-load function on the server](#a-before-load-function-on-the-server).
- `serverHooks`: a Bartok chain for the routes of the pages under the level. A Bartok plugin that wasn't written for pages works here unchanged, if it's a chain. A plugin with a [route hook](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/route-hooks.md), such as `cors()`, isn't a chain. Use it in the app, before `pages`. A chain of your own starts from `Levels["…"]["outside"]`; see [A guard in a layout's hooks](#a-guard-in-a-layouts-hooks). A hook's response is handled like this:
  - A refusal (`refusal(401, data)`, from `@bartokjs/pages`) is a failure of the level, as `refused(401, data)` is when a load function returns it. A hook can only stop a request with a response, so `refused()` doesn't work in a hook, and `refusal()` returns a response. The level's `Boundary` receives the status and the data, both for a page and for its data. The data is sent to the browser, so it has to be something that a visitor may see, and something that devalue can serialize. `refusal()` accepts the response's headers as its third argument, and the page's response includes them. On a route that isn't a page's, a refusal is an empty response with that status and those headers.
  - A named error (`fail(ctx, "tooManyRequests", 429, details)`) is a failure of the level too. Bartok's own plugins and plugins from packages respond with named errors, because they weren't written for pages. The level's `Boundary` receives the status and, as its data, `{ name, details }` (`NamedFailure`). Both are sent to the browser, so the details have to be something that a visitor may see, and something that devalue can serialize. The error's headers are kept. A hook that you write for your pages can return `refusal()` instead, which needs no name.
  - A redirect (`redirect()` from `bartokjs`, or another typed response with a status of 301, 302, 303, 307, or 308, and a `location`) is an ordinary redirect for a page. The `redirect()` of `@bartokjs/pages` is an outcome, which a load function or a server form returns. It doesn't work in a hook, because a hook can only stop a request with a response. The data route reports it in its body and keeps the other headers, and the browser navigates there without a full page load.
  - Anything else, like a 429 or a `Response`, is sent unchanged, for a page and for its data. The browser requested data and didn't receive any, so it does a full page load, and receives the same response.
  - An error map (`errorMap()`) in the hooks can replace the failure for a name with a response, for example with a redirect to a login page. That response is then handled as a redirect, as above. An error map doesn't change a refusal.
  - A before-load function and a load function can return a response too, and it's handled the same way. They usually refuse with `refused()`.
- `renderOptions`: how the level's pages are rendered. See [Render options](render-options.md). A level whose hooks, before-load function, or load function failed contributes no options, and neither do the levels inside it.
- `common`: the values that the level reads from the common data, with their defaults for when no level sets them. A load function's props only reach its own level and the levels inside it. The common data reaches every level, the layouts above too: Any level's load function can set a value in it (`loaded(props, { common })`), and every level that is shown receives it in its props. A root layout that shows the current section in its header exports `common = { section: "Home" }`, and a page's load function returns `loaded(props, { common: { section: "Members" } })`. A page without a load function sets a value with its own `common` export. The common data is merged from the outermost level in: a level's `common` export, then what its load function set. So when two levels have the same key, the inner level's value is used. Every load function can set a value: a `serverLoad`, a `load` on whichever side it runs, and a `clientLoad`, whose value is shown once the browser has run it. It isn't a component, so component refresh doesn't have to handle it: In development, an edit to it is shown without reloading the document, and an edit to the component next to it keeps the component's state (see `hot.ts` in [`src/readme.md`](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/src/readme.md)). The same is true of `head` and `boundaryHead`.
- `Boundary`: the component that's rendered when the level refuses or fails, or when an inner level that has no `Boundary` of its own does.
  - **In the browser**, it's also the error boundary for a level that throws while it's rendered: its component, or anything inside it that none of the app's own error boundaries catches. The layouts outside the level stay as they are, the boundary receives the thrown value as `error` along with the status 500, and the level is rendered again when the page is shown again, by a navigation or after a form. The error is reported the way a browser reports an uncaught error (`reportError`), so the app's error tracking receives it. If a boundary throws too, the next boundary outward takes over, and after the last of them, the renderer's plain boundary does.
  - **On the server**, `Boundary` is used for such a level too, and the page is rendered again for it. The server can't tell which level threw, so the page is rendered again with the page's own level as failed. If that throws as well, it's rendered with the layout around it as failed, and so on outward, until a render succeeds. The status is 500, the boundary receives no `error` (the thrown value stays on the server, where it's reported once), and none of the inner levels' data is sent, as when a load function throws. A page that doesn't throw is rendered once.
  - **An error inside a `<Suspense>` of a page that streams** isn't handled this way: The response has already started by then, and the browser renders that part.
  - **In development, the browser receives what was thrown on the server**, and shows it over the page in the error overlay of Vite's client. It shows the message and the stack trace, with the locations in the original source files, for a hook, a before-load function, a load function, a component that the server renders, a server form, a mutation, and a query. (When Vite itself runs on Bun or on Deno, the stack trace has the lines of Vite's transformed code, unless Vite's module runner is configured to map them itself: `sourcemapInterceptor: "prepareStackTrace"` in the `runnerOptions` of the server's environment. Otherwise, the module runner leaves the mapping to the runtime, and Bun and Deno don't do it.) The page under the overlay is the boundary, as it will be in the built app, where the thrown value never leaves the server.
- `head`: the title and the tags that the level adds to the document's head. It's an object (`{ title, description, canonical, "og:title", htmlAttributes, bodyAttributes, htmlClassNames, bodyClassNames, elements }`), or a function that returns one from the props of the level's component and from the page's location: `(props, { url, params }) => ({ title: props.name })`. Its second argument also has `renderedUrl`; see [The URL that a page was rendered for](#the-url-that-a-page-was-rendered-for). It isn't a component, and it can't call hooks: The server and the browser both call it, with the same data, before anything is rendered. `Levels["…"]["head"]` is its type for a level, with the level's props and the parameters of its path. Use it for the export: A function's `props` and `params` then have their types, and a misspelled property of an object is an error. `HeadOf` is the type without the level's props and parameters, and `HeadProps` is the type of the object alone, for a function of your own that creates one. A head that such a function returns is already checked, so `export const head = pageHead({ … })` needs no annotation. An inner level's head overrides an outer level's, tag by tag. A script in its `elements` is written unchanged, and before the style sheets if it has no `async`, `defer`, or `type`. See [Running a script before the first paint](running-a-script-before-the-first-paint.md).
- `boundaryHead`: the same for the level's `Boundary`, while the boundary is shown. Its props are the boundary's (`{ status, data }`, and `error` for a value that was thrown in the browser). The levels outside the failed level add their `head` as usual, and the levels from the failed one inward add nothing. Its type is `BoundaryHead`.

## A guard in a layout's hooks

A layout's `serverHooks` run for the pages under the layout, for their data, and for the server functions in the layout's folder. A hook there can require a signed-in user for all of them, and add the user to the context:

```tsx
// src/routes/admin/layout.tsx
import { refusal } from "@bartokjs/pages";
import { chain } from "bartokjs";
import type { Levels } from "../../routes.gen.ts";
import { userOf } from "../../users.server.ts";

type Level = Levels["admin/layout"];

export const serverHooks = chain<Level["outside"]>().derive(
  "admin",
  async (ctx) => {
    const user = await userOf(ctx.request);
    if (!user) return refusal(401);
    return user.admin ? user : refusal(403);
  },
);

export function serverLoad({ ctx }: Level["serverLoad"]) {
  return { adminName: ctx.admin.name };
}
```

- **The chain starts from `Levels["…"]["outside"]`**, for a page's hooks as for a layout's. It's the context outside the level: what the app adds before `pages` (see [The app's context in the pages' types](app-context.md)), what the hooks of the layouts outside added, and the parameters of the level's own path. A layout in `households/[household]` has `ctx.params.household` in its hooks.
- **`Levels["…"]["ctx"]` doesn't work for the chain.** It includes what the level's own hooks add, so a chain that starts from it depends on its own type. TypeScript reports that in the generated routes, and not in the layout: `'hl1' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer`.
- **A hook's value is from before a server form ran.** When a form changes a row that a hook put in the context, the page in the form's response still shows the row as it was, also when it reaches the page through a load function. Such a form must redirect. See [Server forms](server-forms.md). As a rule, a hook checks, and a load function loads what the page shows.
- **A plugin's chain needs no type from the generated routes**: `export const serverHooks = chain().use(cookie())`.
- **What the hooks add is in the types of the level and of the levels inside it**: `ctx.admin` in the load function above, in the layout's before-load function, and in those of every page under the layout. `Levels["…"]["ctx"]` is the type of that context.

### A guard that redirects to a sign-in page

A guard can redirect the visitor to a sign-in page in place of a refusal, with the path to return to after signing in. The hook runs for a page, for a page's data, and for a server function's call, and the call's own path is no page to return to:

```tsx
// src/routes/account/layout.tsx
import { pagePathOf } from "@bartokjs/pages";
import { chain, redirect, type BartokRequest } from "bartokjs";
import type { Levels } from "../../routes.gen.ts";
import { userOf } from "../../users.server.ts";

type Level = Levels["account/layout"];

export const serverHooks = chain<Level["outside"]>().derive(
  "user",
  async (ctx) => {
    const user = await userOf(ctx.request);
    if (user) return user;
    const next = returnPathOf(ctx.request);
    return redirect(
      next === undefined
        ? "/sign-in"
        : "/sign-in?next=" + encodeURIComponent(next),
    );
  },
);

// The page to return to after signing in.
function returnPathOf(request: BartokRequest): string | undefined {
  const path = pagePathOf(request);
  // A page, or a page's data.
  if (!path.startsWith("/_app/")) return path;
  // A server function's call. The browser sends the URL of the page that
  // called it.
  const referer = request.headers.get("referer");
  return referer && URL.canParse(referer)
    ? new URL(referer).pathname
    : undefined;
}
```

- **`pagePathOf()` returns the page's path for a page and for its data.** For a mutation or a query, it returns the function's own path, `/_app/fn/<id>`. A visitor who's sent there after signing in gets a 404.
- **The browser sends the calling page's URL in the `Referer` header** of a server function's call. With a `Referrer-Policy` of `no-referrer`, the header is missing, and the function above returns `undefined`.
- **The redirect takes the browser to the sign-in page for all three kinds of requests.** For a page's data, the browser navigates there without a full page load. A server function's call navigates there too, and the call is rejected with a `ServerCallError`; see [Mutations](mutations.md).
- **Check `next` in the sign-in page before redirecting to it.** Anyone can write a link with a `next` of their choice, and the `Referer` header comes from the client. See [Responses](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/responses.md) for what makes such a redirect an open redirect.
- **`redirect()` is the one from `bartokjs`**, because a hook stops a request with a response. The `redirect()` of `@bartokjs/pages` is an outcome of a load function or a server form.

## A before-load function on the server

A layout's `serverBeforeLoad` runs before the load functions of the pages under the layout. Use it to load a value once for all of them, and to refuse or redirect before any of them runs:

```tsx
// src/routes/orgs/[org]/layout.tsx
import { refused } from "@bartokjs/pages";
import type { Levels } from "../../../routes.gen.ts";
import { orgs } from "../../../orgs.server.ts";

type Level = Levels["orgs/[org]/layout"];

export async function serverBeforeLoad({ params }: Level["serverBeforeLoad"]) {
  const org = await orgs.find(params.org);
  return org ? { org } : refused(404);
}

export function serverLoad({ locals }: Level["serverLoad"]) {
  return { orgName: locals.org.name };
}
```

- **Its argument** (`Levels["…"]["serverBeforeLoad"]`) has what a `serverLoad`'s argument has: `ctx`, `params`, `url`, `signal`, `fetch`, `services`, and `locals`, with what the outer layouts' `serverBeforeLoad`s returned.
- **Its return value is in `locals`**, for the `serverBeforeLoad`s of the layouts further in, and for every `serverLoad` from its own layout inward. A `serverLoad` of a layout outside doesn't receive it. When an inner layout returns a key that an outer layout also returns, the levels from the inner layout inward receive the inner value, and the outer layout's `serverLoad` keeps its own.
- **`locals` isn't part of the request's context.** A hook, a server form, a mutation, and a query read the context, and they don't receive `locals`. Add a value that they need in `serverHooks`, with `derive`; see [A guard in a layout's hooks](#a-guard-in-a-layouts-hooks).
- **It runs for every request behind the layout**: a page's document, a page's data, a server form, a mutation, and a query. So a `refused()` or a `redirect()` from it guards all of them, as a hook does.
- **A `load` and a `clientLoad` don't receive these `locals`.** Each kind of before-load function passes its values to the load functions of its own kind: `serverBeforeLoad` to `serverLoad`, `clientBeforeLoad` to `clientLoad`, and `beforeLoad` to `load`. See [Loading data in the browser](loading-data-in-the-browser.md) and [Loading data on both sides](loading-data-on-both-sides.md).
- **`url` is the page's URL as the browser has it.** For a request for the page's data, it's the page's URL and not the URL of the data, and after a rewrite it's the URL before the rewrite. So a function reads the same query string for a document and for a navigation. For a mutation or a query, `url` is the URL of the call, under `/_app/fn`.
- **The request's context is one object.** When an inner layout's hook replaces a key that an outer layout's hook added (with `refine`), every load function reads the new value through `ctx`, the outer layout's too. Give the inner value a key of its own.

## Which load function to use

A level can export one of three kinds of load function (`serverLoad`, `clientLoad`, and `load`), and a layout can export a before-load function of the same three kinds. Most apps only need one kind, and the app's setup decides which.

**An app with a server uses `serverLoad` and `serverBeforeLoad` for almost everything.** A `serverLoad` reads the database directly, and the browser build doesn't include it or what only it imports. A navigation sends one request for the data of all of the page's levels. A guard belongs on the server too, in a layout's `serverHooks` or `serverBeforeLoad`, because those run for every request behind the layout: a page's document, its data, a server form, a mutation, and a query.

In such an app, add a `clientLoad` to a level for data that only the browser has, such as a draft in `localStorage` or an entry in a cache that the app keeps in the browser. It receives the server's data and returns the level's data. A `clientLoad` that finds its data in the browser's cache can skip the request for the server's data. Such an app rarely needs a `clientBeforeLoad`, because the server's hooks already decide who sees a page. See [Loading data in the browser](loading-data-in-the-browser.md) for both functions.

**An app without a server uses `clientLoad` and `clientBeforeLoad`.** A [single-page app](single-page-apps.md) has no server, and its build fails for a `serverLoad`. `load` and `beforeLoad` work there too, and always run in the browser. They're the better choice for an app that may get a server later: The server then runs the same functions for a document, and renders the page with its data.

**`load` and `beforeLoad` are for data that the same code can load on both sides.** That's the case for:

- **An API that the browser can call directly**: a third-party API that allows cross-origin requests, or the app's own REST or GraphQL API. With a `serverLoad`, a navigation sends a request to the app's server, which then sends one to the API. With a `load`, the browser requests the API itself. For the app's own API, see [Calling the app's own API](loading-data-on-both-sides.md#calling-the-apps-own-api).
- **A query library's cache.** A `load` fills the query client of the side that it runs on, or starts the queries that the page will use without waiting for them. See [Filling the cache in a load function](using-a-query-library.md#filling-the-cache-in-a-load-function).
- **A [static site](static-sites.md) with data that changes after the build.** A prerendered page's `serverLoad` only runs when the app is built. Its `load` also runs in the browser for each navigation.

A `load` has limits that a `serverLoad` doesn't have. Both builds include it and everything that it imports, so it can't read a database or a secret. The server serializes its return value for a document, and the browser passes the value on unchanged after a navigation, so it has to return plain data. And a `beforeLoad` isn't a guard for the server: It doesn't run for a page's data, a server form, a mutation, or a query. See [Loading data on both sides](loading-data-on-both-sides.md) for the details.

The kinds can be mixed, level by level. A level has either a `load`, or a `serverLoad`, a `clientLoad`, or both of those. When the layouts of one page have before-load functions of different kinds, their order differs between a document and a navigation, as the next section describes. An app that keeps to one kind of before-load function doesn't depend on that order.

## The order of before-load and load functions

A page's levels can export three kinds of before-load function and three kinds of load function. Within a kind, the order is always the same: The before-load functions run one after the other, from the outermost layout inward, and the load functions start together when the last before-load function has returned. The order between the kinds depends on which side runs first.

**For a document, the server runs first:**

1. On the server, each level's `serverHooks` and then its `serverBeforeLoad` run, from the outermost layout inward.
2. The layouts' `beforeLoad`s run on the server, from the outermost layout inward.
3. The `serverLoad`s and the `load`s of all levels run on the server concurrently, and the server renders the page.
4. Once the browser has hydrated the page, the `clientBeforeLoad`s run from the outermost layout inward, and then the `clientLoad`s run concurrently. The browser doesn't run `beforeLoad` or `load` for a document.

**For a navigation, the browser runs first:**

1. In the browser, the layouts' `clientBeforeLoad`s and `beforeLoad`s run, from the outermost layout inward. A layout has one or the other.
2. The `clientLoad`s and the `load`s of all levels start in the browser. At the same time, the browser requests the page's data when a level has `serverHooks`, a `serverBeforeLoad`, or a `serverLoad`. For that request, the server runs each level's `serverHooks` and `serverBeforeLoad` from the outermost layout inward, and then the `serverLoad`s concurrently. The server doesn't run `beforeLoad` or `load` for it.
3. The browser shows the page when its own load functions have returned and the server has responded.

A refetch runs in the same order as a navigation.

- **A before-load function that redirects stops every function after it, of every kind.** For a document, a `serverBeforeLoad` that redirects is the response, and nothing else runs. For a navigation, a `clientBeforeLoad` or a `beforeLoad` that redirects sends the browser to the other URL, and the server receives no request for the page.
- **When layouts of one page have before-load functions of different kinds, the kind that runs first decides.** That's the server's kind for a document and the browser's kinds for a navigation. A before-load function can't rely on a before-load function of another kind having run, and it doesn't receive that function's values: Each kind has `locals` of its own.
- **Only `serverHooks` and `serverBeforeLoad` run for every request behind a layout**, which includes a server form, a mutation, and a query. A decision that must hold belongs there. `clientBeforeLoad` and `beforeLoad` decide what the browser shows.
- **Without a `clientBeforeLoad` or a `beforeLoad` in any layout, the request for the page's data is sent at once**, together with the request for the page's modules. When every level with `serverHooks`, a `serverBeforeLoad`, or a `serverLoad` also has a `clientLoad`, the request is sent when a `clientLoad` calls `serverData()`. See [Loading data in the browser](loading-data-in-the-browser.md) for the details.
- **A client-rendered page, a static site, and a single-page app run parts of this sequence.** See [Loading data on both sides](loading-data-on-both-sides.md#client-rendered-pages-static-sites-and-single-page-apps) for which functions run there.

## The URL that a page was rendered for

The browser's URL isn't always the URL that a page was rendered for. `useLocation()` returns both: `current` is the browser's URL, and `rendered` is the URL that the page was rendered for. They differ in two cases:

- **After a rewrite.** A hook or a load function that returns Bartok's `rewrite("/links/new")` for a request to `/new` renders `links/new.page.tsx`. `current` is `/new`, and `rendered` is `/links/new`.
- **In a prerendered document that the host sends at another URL.** A static site's `404.html` is the catch-all page as the build rendered it for `/404`, and the host sends it for every path that has no file. At `/no-such-page`, `current` is `/no-such-page`, and `rendered` is `/404`. A prerendered page that's opened with a query string is the same case: The build requested the path alone, so `rendered` has no query string.

The server, the build, and the browser's first render have the same `rendered`, so a component can render from it. This link marks the section that the page is in:

```tsx
// src/components/section-link.tsx
import type { ReactNode } from "react";
import { Link, useLocation } from "@bartokjs/react";

export function SectionLink(props: { href: string; children: ReactNode }) {
  const { pathname } = useLocation().rendered;
  const open = pathname === props.href || pathname.startsWith(props.href + "/");

  return (
    <Link href={props.href} className={open ? "open" : undefined}>
      {props.children}
    </Link>
  );
}
```

With `current` in its place, the build renders `404.html` for `/404` without the class name, and the browser hydrates the file at `/docs/no-such-page`, where the component returns the class name. The link keeps what the build rendered, because hydration doesn't change an element's attributes.

- **The path parameters, the pattern, and the page's data belong to `rendered`.** `useParams()` and `usePattern()` return the rendered page's: after a rewrite, those of the rewrite's target.
- **Read `current` for what depends on the browser's URL**, such as a message that names the missing path. Render it inside a `ClientOnly`, or set it in an effect; see [Rendering a part of a page in the browser only](rendering-modes.md#rendering-a-part-of-a-page-in-the-browser-only). `Link` sets its `aria-current` that way.
- **`rendered` has the request's query string, and no fragment.** A rewrite changes the path alone. The `_action` parameter of a server form isn't part of it.
- **A `head` function gets it as `renderedUrl`**, beside `url`: `(props, { url, renderedUrl, params })`. The browser calls the function again when it hydrates the page. A head that's made from `url` changes then, when the browser is at a URL that the document wasn't rendered for.
- **After a navigation in the browser, `rendered` is the URL that the browser navigated to.** The browser renders that page itself, so there's nothing to match. When the server rewrote the request for the page's data, or a load function rewrote in the browser, `rendered` is the rewrite's target.
- **A shell that came without the page's data has no rendered page.** The browser renders the page for the URL that it's at, so `rendered` is `current` without the fragment. Every page of a single-page app is such a page.
- **A `clientLoad`, a `clientBeforeLoad`, a `load`, and a `beforeLoad` get `url` alone.** After a navigation, they start before the server has responded, so the rewrite's target isn't known yet. The load functions of a rewrite's target get the browser's URL as `url` too, with the target's `params`.
- **On the server, `pagePathOf(ctx.request)` returns the rendered path**, in a hook and in a load function. `ctx.request.originalPath` is the path that the request arrived with.

A canonical link from the rendered URL stays the same at every URL that the document is shown at:

```tsx
// src/routes/links/[slug].page.tsx
import type { Levels } from "../../routes.gen.ts";

export const head: Levels["links/[slug].page"]["head"] = (
  _props,
  { renderedUrl },
) => ({
  canonical: "https://example.com" + renderedUrl.pathname,
});
```
