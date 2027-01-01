# Changelog

All of Bartok's packages have the same version: `bartokjs`, `@bartokjs/pages`, `@bartokjs/react`, `@bartokjs/preact`, `@bartokjs/ws`, `@bartokjs/openapi`, and `@bartokjs/uwebsockets`. This file has the changes of every version of all of them, with the newest version first. The `bartokjs` package includes it, so an installed app has the file as `node_modules/bartokjs/CHANGELOG.md`.

When you upgrade, read every version after the one that you had. A version with breaking changes lists them first, under "Breaking changes", and its "Upgrading" section has the steps for an app. These versions have breaking changes, and the others have none:

| Version | Affects                                                                                          | Breaking changes                                                                                                                                           |
| ------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.17.0  | Apps with pages that read the result of `navigate()`, and renderer packages                      | `navigate()` returns nothing, and `follow()` and `followIn()` return a boolean                                                                             |
| 0.16.0  | Apps with pages                                                                                  | The argument of a `serverLoad` and a `serverBeforeLoad`, `ctx.locals`, and the names of a level's types                                                    |
| 0.13.0  | Apps with localized routes                                                                       | A route's own path is a 404 and no longer a redirect, the 404 page responds at a path without a language, and `addressMatcher()` returns no redirect       |
| 0.12.0  | Apps with localized routes                                                                       | A catch-all route after the language parameter responds under the languages' prefixes only                                                                 |
| 0.8.0   | Plugin packages that use `errorMap()` or `fail()`                                                | The context keys that `errorMap()` sets were renamed                                                                                                       |
| 0.7.0   | Apps that use `tracing()` with `attributes`                                                      | `tracing()` requires the context that `attributes` reads, in the types only                                                                                |
| 0.6.0   | Apps and plugins                                                                                 | `onRoutesResolved` moved from chains to plugins, `cors()`, `localizedRoutes()`, and `openapi()` return plugins, and only an app can be used under a prefix |
| 0.5.0   | Apps with a Redis or KV cache store, apps that handle a client's disconnect, and apps with pages | The cache stores' format, a 499 for a client that disconnects, and the URL and the content type of a mutation or a query                                   |
| 0.4.0   | Apps with pages                                                                                  | A server function in a file whose mode is `"none"`, and `.vite/manifest.json` in the client build                                                          |
| 0.3.0   | Apps with pages                                                                                  | The parameter of a catch-all page no longer ends with a slash                                                                                              |

Each version's notes are also a release on GitHub: https://github.com/bartokjs/bartokjs/releases.

## 0.17.1 (2027-01-01)

This release fixes a refetch in Bartok Pages that could resolve with data from before the call, and a signal that `serve()` of `@bartokjs/uwebsockets` could miss while it started. Nothing in it breaks an app that runs on 0.17.0.

### Fixed

- **A `refetch()` call while a refetch was in flight resolved with that refetch**, which the server may have answered before the change that the call followed. For example, a visitor saved a second change while the refetch after the first one was in flight. The page then showed the second change as undone until its data was loaded again, although the server had saved it. Such a call now resolves with a second request, which is sent when the first one has ended. All calls in the meantime share it, so there's still only one request in flight. An automatic refetch (`interval`, `onFocus`, `onReconnect`) that's due while a request is in flight still sends no request of its own.
- **`serve()` of `@bartokjs/uwebsockets` listened before it handled SIGINT and SIGTERM.** A signal that arrived right after the server had started listening ended the process at once, without a graceful shutdown. The signal handlers are now installed before the server listens, as in Bartok's servers for Node, Bun, and Deno.

### Docs

- [Refetching a page's data](https://github.com/bartokjs/bartokjs/blob/0.17.1/packages/pages/docs/refetching-a-pages-data.md) and [Optimistic updates](https://github.com/bartokjs/bartokjs/blob/0.17.1/packages/pages/docs/mutations.md#optimistic-updates) say what a `refetch()` call does while a request is in flight.

### Upgrading

```sh
npm install bartokjs@^0.17.1 @bartokjs/pages@^0.17.1 @bartokjs/react@^0.17.1
```

Nothing needs to change in an app. The generated routes are the same as in 0.17.0.

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.17.0...0.17.1

## 0.17.0 (2027-01-01)

This release fixes a page of Bartok Pages that got stuck with React, when a component awaited `refetch()` or `navigate()` in a transition. `navigate()` returns nothing now, so read "Breaking changes" if an app with pages reads its result. An app without pages needs no change.

### Breaking changes

**`navigate()` returns nothing.** In 0.16, it returned a promise of whether the page was shown. That applies to the function that `useNavigate()` returns, in `@bartokjs/react` and `@bartokjs/preact`, and to `navigate()` of the navigation that `start()` returns:

```tsx
// 0.16
const shown = await navigate("/help");

// 0.17
navigate("/help");
```

- **`void navigate(url)` and a bare `await navigate(url)` still compile.** Code that reads the result, or calls `.then()` on it, is a type error.
- **`useLocation().pending` is the URL of the page that's loading**, and it's `undefined` again when the page is shown. Outside a component, the navigation's `location()` and `subscribe()` report the same.
- **Code that ran after the page was shown** belongs in an effect of that page's component.
- **Why**: With React, the promise never resolved in a transition. While an async transition of the app is pending, React shows no navigation, and the promise resolved when the page was shown. So after `startTransition(async () => { await navigate(url); })`, the address bar had the new URL, the previous page stayed on the screen, and the transition stayed pending. Without a promise, the transition ends, and React shows the page.

**`follow()` and `followIn()` of `@bartokjs/pages/renderer` return a boolean**: whether the app handles the click. In 0.16, they returned the promise of `navigate()`, or `undefined` for a click that the browser handles. This only affects a renderer package, and the `Link` and `LinkContainer` components are as they were.

### Fixed

- **`await refetch()` in a React transition left the page stuck when the server redirected the refetch**, for example to the sign-in page after the visitor's session had ended. The address bar had the redirect's target, the previous page stayed on the screen, and the transition stayed pending, for the same reason as above. `refetch()` now resolves when the redirect's page is loaded, without waiting until React has shown it. It resolves to the same values as before: nothing when another page is shown, and the redirect as `error` when the navigation was held back.

### Docs

- [Optimistic updates](https://github.com/bartokjs/bartokjs/blob/0.17.0/packages/pages/docs/mutations.md#optimistic-updates): a mutation and a refetch in one transition, with React's `useOptimistic`, and how to handle a mutation or a refetch that the server redirects.

### Upgrading

```sh
npm install bartokjs@^0.17.0 @bartokjs/pages@^0.17.0 @bartokjs/react@^0.17.0
```

In an app with pages, remove the code that reads the result of `navigate()`. The type checker reports each place. The generated routes are the same as in 0.16. An app without pages needs no change.

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.16.1...0.17.0

## 0.16.1 (2026-12-31)

The `bartokjs` package now includes a changelog, and the docs of Bartok Pages have two corrections. This release has no code changes, so nothing in it affects an app that runs on 0.16.0.

### New

**`CHANGELOG.md`, in the `bartokjs` package.** It has the notes of every version since 0.3.0, for all of Bartok's packages, and a table of the versions with breaking changes and the apps that each one affects. An installed app has it as `node_modules/bartokjs/CHANGELOG.md`, so a coding agent can read it without network access. Each `llms.txt` and each package's readme name it.

### Docs

- **[A `404.html` for each language](https://github.com/bartokjs/bartokjs/blob/0.16.1/packages/pages/docs/localized-routes.md#a-404html-for-each-language)** says to mark the page's language in a language switcher by the first segment of `useLocation().rendered.pathname`. It said `params.lang`, which is the first language in the root's `404.html`, also when the page shows its message in another language.
- **The `llms.txt` of Bartok Pages** names `load` beside `serverLoad` and `clientLoad`, in its list of the differences from other frameworks.

### Upgrading

```sh
npm install bartokjs@^0.16.1
```

With Bartok Pages, upgrade its packages together:

```sh
npm install bartokjs@^0.16.1 @bartokjs/pages@^0.16.1 @bartokjs/react@^0.16.1
```

Nothing needs to change in an app. The generated routes are the same as in 0.16.0.

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.16.0...0.16.1

## 0.16.0 (2026-12-31)

This release is about loading data in Bartok Pages. A load function can now run on both sides, the three kinds of load function take the same kind of argument, and that argument has a `fetch` and the app's services. The argument of a `serverLoad` changed for it, so read "Breaking changes" before you upgrade an app with pages. An app without pages needs no change.

### Breaking changes

**A `serverLoad` and a `serverBeforeLoad` take an argument with the request's context in it.** In 0.15, the argument was the context. It's now an object with the context as `ctx`, and with `params`, `url`, `signal`, `fetch`, `services`, and `locals` beside it, which are the names that the arguments of `clientLoad` and `load` have:

```tsx
// 0.15
export function serverLoad(ctx: Level["ctx"]) {
  return { link: links.find(ctx.params.slug), user: ctx.user };
}

// 0.16
export function serverLoad({ ctx, params }: Level["serverLoad"]) {
  return { link: links.find(params.slug), user: ctx.user };
}
```

- **`url` is the page's URL as the browser has it.** For a request for the page's data, it's the page's URL and not the URL of the data, so a function reads the same query string for a document and for a navigation.
- **`url` and `signal` are created when they're read.**

**`ctx.locals` is gone.** What a `serverBeforeLoad` returns is the `locals` in the argument of the `serverBeforeLoad`s further in, and of every `serverLoad` from its own layout inward. It's kept for the request, and not in the request's context:

- **A layout's `serverLoad` no longer sees what a layout further in returned.** In 0.15, a request had one `locals` object, so an outer layout's load could read an inner layout's values at run time, although its type didn't have them.
- **A hook, a server form, a mutation, and a query don't receive `locals`.** Add a value that they need in a layout's `serverHooks`, with `derive`.

**The types of a level are named after its exports.**

| 0.15                             | 0.16                              |
| -------------------------------- | --------------------------------- |
| `Levels["…"]["ctx"]`, for a load | `Levels["…"]["serverLoad"]`       |
| `Levels["…"]["before"]`          | `Levels["…"]["serverBeforeLoad"]` |
| `Levels["…"]["client"]`          | `Levels["…"]["clientLoad"]`       |
| `Levels["…"]["clientBefore"]`    | `Levels["…"]["clientBeforeLoad"]` |

`Levels["…"]["ctx"]` is still there. It's the context after the level's hooks, which a server function's handler takes.

See [Pages and layouts](https://github.com/bartokjs/bartokjs/blob/0.16.0/packages/pages/docs/pages-and-layouts.md#a-before-load-function-on-the-server) for the details.

### New

**`load`, a load function that runs on both sides**: on the server for a document, and in the browser for a navigation. Use it for data that the same code can load on both sides, such as the response of an API that the browser can call.

```tsx
// src/routes/links/[slug].page.tsx
import { refused } from "@bartokjs/pages";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["links/[slug].page"];

export async function load({ fetch, params }: Level["load"]) {
  const response = await fetch(`/api/links/${params.slug}`);
  if (!response.ok) return refused(response.status);

  return { link: (await response.json()) as { url: string; visits: number } };
}
```

- **It doesn't run again when the browser hydrates the page.** A `load` runs once for each time that the page is loaded.
- **It's the only load function of its level.** The build fails for a level that exports it beside a `serverLoad` or a `clientLoad`.
- **Its argument has `ctx`**, which is the request's context on the server and `undefined` in the browser.
- **Both builds include it**, with everything that it imports.

**`beforeLoad`, a layout's before-load function that runs where `load` runs.** What it returns is the `locals` of the `load`s under the layout. It isn't a guard for the server: It doesn't run for a page's data, a server form, a mutation, or a query.

See [Loading data on both sides](https://github.com/bartokjs/bartokjs/blob/0.16.0/packages/pages/docs/loading-data-on-both-sides.md), and [Which load function to use](https://github.com/bartokjs/bartokjs/blob/0.16.0/packages/pages/docs/pages-and-layouts.md#which-load-function-to-use) for how the three kinds compare.

**`fetch`, in the argument of every load function and before-load function.** On the server, it's Bartok's `selfFetch(ctx)`: A request to the app's own origin is handled by the app without the network, with the visitor's cookies. In the browser, it's the browser's `fetch`, and a request without a signal of its own gets the load function's signal. A URL without an origin is resolved against the page's URL on both sides. Bartok's typed client accepts it.

**Services**: objects that are created for each request on the server and once in the browser, such as a typed client of the app's API or a query client. The app has a factory for each side:

```ts
// vite.config.ts
pages({
  serverServices: "src/services.server.ts",
  clientServices: "src/services.client.ts",
});

// src/services.server.ts
export default function services(ctx: BaseContext) {
  return { api: createClient<typeof api>({ fetch: selfFetch(ctx) }) };
}

// src/services.client.ts
export default function services() {
  return { api: createClient<typeof api>() };
}
```

- **Every load function and before-load function has `services` in its argument**, with the services of the side that it runs on.
- **A component reads them with `useServices<Services>()`**, in `@bartokjs/react` and `@bartokjs/preact`.
- **The generated routes export their types**: `ServerServices`, `ClientServices`, and `Services`, which has the services that both sides have.
- **The server's factory is called when a request first reads its services.**
- **The browser entry passes the browser's factories to `start()`**: `start({ routes, find, renderer, hooks, services })`. An app without services doesn't have to change its entry.
- **A plugin can have factories too** (`serverServices` and `clientServices` in its `api.bartokPages`). Its `serverRender` function and its `beforeStart` hook receive the services.

See [Services](https://github.com/bartokjs/bartokjs/blob/0.16.0/packages/pages/docs/services.md).

**`NO_MATCH` and `rewrite()` in the browser.** A `load`, a `clientLoad`, a `beforeLoad`, and a `clientBeforeLoad` can return them, and `@bartokjs/pages` exports both. The browser then shows the next page that matches the URL, or the page at another path, without loading a document. See [Declining a page and rewriting in the browser](https://github.com/bartokjs/bartokjs/blob/0.16.0/packages/pages/docs/loading-data-in-the-browser.md#declining-a-page-and-rewriting-in-the-browser).

**A load function of the browser sets common data.** `loaded(props, { common })` from a `clientLoad` or a `load` is merged in the browser as the server merges it.

**A server query that the server calls.** A component that fetches while it renders, such as one with `useSuspenseQuery`, runs on both sides, and a server query could only be called in the browser.

- **`query.run(ctx, input)`** calls the query on the server with the request's context, as a request into the app, so the query's layouts guard it. It also takes the argument of a load function: `query.run(c, input)`.
- **`useRequestContext()`**, in both renderers, returns the request's context on the server and `undefined` in the browser.
- **`@bartokjs/pages/async-context`** is a new entry with `asyncContext()` and `requestContext()`. With `asyncContext()` before the pages, a plain call of a query works on the server too.

See [Calling a query on the server](https://github.com/bartokjs/bartokjs/blob/0.16.0/packages/pages/docs/queries.md#calling-a-query-on-the-server).

**`match(path, declined)`** of `addressMatcher()`, in `bartokjs/localized-routes`: The optional second argument is a set of routes to skip, and the match is the next route that responds at the path. A router in a browser passes the routes whose own code declined the path.

### Fixed

- **A server function that a `clientLoad` called for the document of a client-rendered page threw**, because the page wasn't known yet when the load function ran.

### Docs

- [The order of before-load and load functions](https://github.com/bartokjs/bartokjs/blob/0.16.0/packages/pages/docs/pages-and-layouts.md#the-order-of-before-load-and-load-functions), for a document and for a navigation.
- [Which load function to use](https://github.com/bartokjs/bartokjs/blob/0.16.0/packages/pages/docs/pages-and-layouts.md#which-load-function-to-use).
- [Calling the app's own API](https://github.com/bartokjs/bartokjs/blob/0.16.0/packages/pages/docs/loading-data-on-both-sides.md#calling-the-apps-own-api), with a typed client as a service.
- [Using a query library](https://github.com/bartokjs/bartokjs/blob/0.16.0/packages/pages/docs/using-a-query-library.md#filling-the-cache-in-a-load-function): a `load` that fills the query client of the side that it runs on, and the plugin of [Writing a plugin](https://github.com/bartokjs/bartokjs/blob/0.16.0/packages/pages/docs/writing-a-plugin.md) with its client as a service.
- What the common data is for, beside a load function's props.

### Upgrading

```sh
npm install bartokjs@^0.16.0 @bartokjs/pages@^0.16.0 @bartokjs/react@^0.16.0
```

In an app with pages:

1. Start Vite once, so that it generates the routes again.
2. Change each `serverLoad` and `serverBeforeLoad` that reads its argument: Destructure `ctx` from it, and type it with `Levels["…"]["serverLoad"]` or `["serverBeforeLoad"]`.
3. Replace `ctx.locals` with the argument's `locals`. Where a hook or a server function read `ctx.locals`, add the value in a layout's `serverHooks`.
4. Rename `Levels["…"]["client"]` to `["clientLoad"]`, and `["clientBefore"]` to `["clientBeforeLoad"]`.

The type checker reports each of these places. An app without pages needs no change.

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.15.0...0.16.0

## 0.15.0 (2026-12-30)

This release has one feature for Bartok Pages: a page can read the URL that it was rendered for, where that isn't the browser's URL. Nothing in it breaks an app that runs on 0.14.

### New

**`useLocation().rendered`**, in `@bartokjs/react` and `@bartokjs/preact`: the URL that the page was rendered for. `current` is still the browser's URL. The two differ in two cases:

- **After a rewrite on the server.** A hook or a `serverLoad` that returns `rewrite("/links/new")` for a request to `/new` renders `links/new.page.tsx`. `current` is `/new`, and `rendered` is `/links/new`.
- **In a prerendered document that the host sends at another URL.** A static site's `404.html` is the catch-all page as the build rendered it for `/404`. At `/no-such-page`, `current` is `/no-such-page`, and `rendered` is `/404`. A prerendered page that's opened with a query string is the same case: `rendered` has no query string there.

The server, the build, and the browser's first render have the same `rendered`, so a component can render from it. With `current`, the browser hydrates a `404.html` at a URL that the build didn't render it for, and what the component returns no longer matches the document.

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

- **The path parameters, the pattern, and the page's data belong to `rendered`.** `useParams()` and `usePattern()` return the rendered page's, as before.
- **`rendered` has the request's query string, and no fragment.**
- **After a navigation in the browser, `rendered` is the URL that the browser navigated to**, or the rewrite's target when the server rewrote the request for the page's data.
- **A shell without the page's data has no rendered page**, so `rendered` is `current` without the fragment there. Every page of a single-page app is such a page.

**`renderedUrl`**, in the second argument of a `head` function, beside `url`. A canonical link from it stays the same at every URL that the document is shown at:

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

See [The URL that a page was rendered for](https://github.com/bartokjs/bartokjs/blob/0.15.0/packages/pages/docs/pages-and-layouts.md#the-url-that-a-page-was-rendered-for).

**For a renderer of your own**: `Reach.rendered` on the server, and `Source.rendered(parts)` in the browser.

### Docs

- **A `404.html` for each language reads `rendered`.** The example in [Localized routes](https://github.com/bartokjs/bartokjs/blob/0.15.0/packages/pages/docs/localized-routes.md#a-404html-for-each-language) of Bartok Pages told the root's file from a language's file by the browser's URL. It now reads `useLocation().rendered`, which is `/404` in the root's file and `/es/404` in the Spanish file, at every URL that the host sends the file for.
- **A prefix is optional when an app uses another app.** The [tour](https://github.com/bartokjs/bartokjs/blob/0.15.0/packages/bartokjs/docs/in-five-minutes.md), [Splitting up your app](https://github.com/bartokjs/bartokjs/blob/0.15.0/packages/bartokjs/docs/guide/splitting-up-your-app.md), and the reference's [Chains, plugins, and apps](https://github.com/bartokjs/bartokjs/blob/0.15.0/packages/bartokjs/docs/reference/chains-plugins-and-apps.md) said that an app is used "under a prefix", which read as a requirement. `use(links)` adds the routes of `links` at their own paths, and `use("/links", links)` puts them under a prefix.

### Website

- **The contents list is closed on a phone**, behind a "Contents" button. It was above every page there, so each link led to the index and not to the page's text.
- **Breadcrumbs above a page's title**, and "Previous" and "Next" links beside them.

### Upgrading

```sh
npm install bartokjs@^0.15.0 @bartokjs/pages@^0.15.0 @bartokjs/react@^0.15.0
```

Nothing needs to change in an app.

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.14.1...0.15.0

## 0.14.1 (2026-12-30)

This release has one fix in the renderers of Bartok Pages, a way to run every example on your machine, and the docs changes that three projects' reports on 0.14.0 asked for. Nothing in it breaks an app that runs on 0.14.0.

### Fixed

**A `Link` on a static site's `404.html` no longer stays current**, in `@bartokjs/react` and `@bartokjs/preact`. A host sends `404.html` at another URL than the one that the build rendered it for. A link that was current in the build kept `aria-current="page"` in the browser, and after a navigation a second link had it too. `Link` now sets the attribute again once it has mounted, from the browser's URL.

### Examples

- **`aws-lambda` has `pnpm dev`.** A second entry file, `src/dev.ts`, starts the app with `serve()` on Node, and restarts it when a file changes. Until now, the example could only be built and deployed.
- **`vercel` has `pnpm dev:node`**, with the same file, for running the app without Vercel's CLI and without an account.
- **`notes` and `uwebsockets` have a `pnpm dev`** that restarts the server when a file changes.

### Docs

- **A guard that redirects to a sign-in page**, with the path to return to: a new section of [Pages and layouts](https://github.com/bartokjs/bartokjs/blob/0.14.1/packages/pages/docs/pages-and-layouts.md#a-guard-that-redirects-to-a-sign-in-page). A layout's hook also runs for a server function's call, where `pagePathOf()` returns the function's own path, `/_app/fn/<id>`. The section's guard reads the calling page from the `Referer` header there.
- **A guard by path in the app's chain doesn't protect server functions**, because the page's path isn't in the URL of a call. [The app's context in the pages' types](https://github.com/bartokjs/bartokjs/blob/0.14.1/packages/pages/docs/app-context.md) says so where it describes such a guard, as [Mutations](https://github.com/bartokjs/bartokjs/blob/0.14.1/packages/pages/docs/mutations.md) already did.
- **[Localized routes](https://github.com/bartokjs/bartokjs/blob/0.14.1/packages/pages/docs/localized-routes.md)** of Bartok Pages:
  - One 404 page for the root's `404.html` and for a language's `404.html`, which tells the two files apart by the first segment of the path.
  - A host that serves `es/404.html` at `/es/404` responds with the status 200 there, so the page needs `noindex`.
  - The hook that checks the language comes first in a chain with other hooks, and a server form needs no such check.
- **[AWS Lambda](https://github.com/bartokjs/bartokjs/blob/0.14.1/packages/bartokjs/docs/aws-lambda.md#running-the-app-on-your-machine)** and **[Vercel](https://github.com/bartokjs/bartokjs/blob/0.14.1/packages/bartokjs/docs/vercel.md)** show how to run the app on your machine with `serve()`.
- **[Starting a project with a coding agent](https://github.com/bartokjs/bartokjs/blob/0.14.1/packages/bartokjs/docs/starting-with-a-coding-agent.md)** has an entry for an API on two platforms, such as a server and a Lambda function, and names the development commands that need a tool or an account.

### Upgrading

```sh
npm install bartokjs@^0.14.1 @bartokjs/pages@^0.14.1 @bartokjs/react@^0.14.1
```

Nothing needs to change in an app. The generated routes are the same as in 0.14.0.

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.14.0...0.14.1

## 0.14.0 (2026-12-30)

This release has two options for a site in several languages on Bartok Pages, and the docs changes that two projects' reports on 0.13.1 asked for. Nothing in it breaks an app that runs on 0.13.

### New

**`prerender`'s `notFound` takes a list of paths**, in `@bartokjs/pages`. The build writes each path's document as `404.html` in the path's folder: `/404` as `404.html`, and `/es/404` as `es/404.html`. It's for a host that sends the nearest `404.html` above a path without a file, as Cloudflare does. A static site in several languages then has its 404 page in each language, with the layout and the document's `lang`, in a browser that runs no scripts too.

```ts
prerender: {
  paths,
  notFound: [
    "/404",
    // "/en/404" and "/es/404".
    ...site
      .alternates("/{lang}{+notFound}", { notFound: "/404" })
      .map(({ href }) => href),
  ],
},
```

- **One path, or `true`, still writes the root's `404.html`**, wherever the path is.
- **Each path may respond with the status 404 or 200**, so the 404 page can keep its `serverLoad`.
- **Two paths in one folder throw** when Vite reads the config.
- **Netlify sends a folder's `404.html`** with a line in `_redirects`: `/es/* /es/404.html 404`.

See [A `404.html` for each language](https://github.com/bartokjs/bartokjs/blob/0.14.0/packages/pages/docs/localized-routes.md#a-404html-for-each-language).

**`clientLanguage`**, an option of `pages()`. It names a function of the app's that chooses the visitor's language in the browser, such as one that reads the cookie of a language switcher. The browser calls it when it finds a page at a path without a language, before it reads `navigator.languages`. It's the browser's half of the `language` option of `localizedRoutes()`.

```ts
// src/language.ts
export function chosenLanguage() {
  return /(?:^|; )lang=([^;]*)/.exec(document.cookie)?.[1];
}

// vite.config.ts
pages({
  addresses: { module: "src/addresses.ts", export: "site" },
  clientLanguage: { module: "src/language.ts", export: "chosenLanguage" },
});
```

- **The function is called for each such path**, so a choice that the visitor made on the current page applies to the next link.
- **A path under a language's prefix isn't affected**, and the server's choice still comes first for a page with a `serverLoad`.
- **It works with `spa` too.**
- **Without the option, the generated routes are the same as in 0.13.**

See [The visitor's choice in the browser](https://github.com/bartokjs/bartokjs/blob/0.14.0/packages/pages/docs/localized-routes.md#the-visitors-choice-in-the-browser).

**`addressMatcher()` takes a fifth argument**, in `bartokjs/localized-routes`: a function that chooses the language at an address that is negotiated in place, before the fourth argument's languages. `match()` calls it for each such path. See [Matching a path in the browser](https://github.com/bartokjs/bartokjs/blob/0.14.0/packages/bartokjs/docs/reference/localized-routes.md#matching-a-path-in-the-browser).

### Docs

All in [Localized routes](https://github.com/bartokjs/bartokjs/blob/0.14.0/packages/pages/docs/localized-routes.md) of Bartok Pages, unless another page is named.

- **[Checking and typing the language](https://github.com/bartokjs/bartokjs/blob/0.14.0/packages/pages/docs/localized-routes.md#checking-and-typing-the-language)** is new. A page's `params.lang` is always one of the languages. A mutation or a query receives its parameters from the browser, so a forged call can have any `lang`. The section has a hook for the `[lang]` layout that refuses such a call and adds a typed `ctx.lang`, and says what the hook costs.
- **[With or without the `serverLoad`](https://github.com/bartokjs/bartokjs/blob/0.14.0/packages/pages/docs/localized-routes.md#with-or-without-the-serverload)** is new. The page said that a static site's 404 page needs no `serverLoad`. It now says what each choice changes: Without it, the development server responds with the status 200 at a path without a page.
- **The 404 example for a static site reads the visitor's choice** before `navigator.languages`, through the function of `clientLanguage`. The redirecting page at `/` already read the cookie, and the two differed.
- **A `<noscript>` with Preact.** Preact logs a hydration mismatch in development for a `<noscript>` with elements inside, unless `preact/compat` is loaded. The 404 example and the [readme of `@bartokjs/preact`](https://github.com/bartokjs/bartokjs/blob/0.14.0/packages/preact/readme.md) have the form that logs nothing.
- **The language switcher's cookie.** It remembers a click on the switcher, and not the last page's language. Safari deletes a cookie that a script created after seven days without a visit. A script can't read or replace an `HttpOnly` cookie.
- **`Vary` with a `language` option that reads a cookie.** A redirect and the 404 page at a path without a language have `vary: accept-language` only. Both pages on localized routes say what to add behind a shared cache.
- **A default language without a prefix** says what the scheme costs.
- **Smaller:** the redirecting page at `/` sets the document's `lang`, the `lang` attribute can be more exact than a language's key, the `ClientOnly` way of a 404 page keeps the built document's `lang` and title, and the [reference's table](https://github.com/bartokjs/bartokjs/blob/0.14.0/packages/bartokjs/docs/reference/localized-routes.md#redirecting-to-the-visitors-language) has a row for `/auto` itself.

### Upgrading

```sh
npm install bartokjs@^0.14.0 @bartokjs/pages@^0.14.0 @bartokjs/react@^0.14.0
```

Nothing needs to change in an app. The generated routes are the same as in 0.13 unless `clientLanguage` is set.

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.13.1...0.14.0

## 0.13.1 (2026-12-30)

A documentation release for apps with localized routes. Nothing in the packages' behaviour changes, so an app on 0.13.0 needs no changes.

### Documentation

**The pages on localized routes open with a prefix for every language**: `/en/about` and `/es/acerca-de`, where they had English without a prefix. With a prefix for every language, every language's URLs have the same shape, and a path without a language is handled in the visitor's language.

- **The example of Bartok Pages sets `root`**, which redirects `/` to the home page in the visitor's language.
- **A language without a prefix has a section of its own**, with what changes under it: `root` can't be set, and every path under no other language's prefix belongs to that language. See [A default language without a prefix](https://github.com/bartokjs/bartokjs/blob/0.13.1/packages/pages/docs/localized-routes.md#a-default-language-without-a-prefix) for Bartok Pages, and [A language without a prefix](https://github.com/bartokjs/bartokjs/blob/0.13.1/packages/bartokjs/docs/reference/localized-routes.md#a-language-without-a-prefix) in the reference.
- **The JSDoc examples** of `byLanguage()`, `addresses()`, `alternates()`, and `hreflang()` have the same scheme.

**[Redirecting to the visitor's language on a static site](https://github.com/bartokjs/bartokjs/blob/0.13.1/packages/pages/docs/localized-routes.md#redirecting-to-the-visitors-language-on-a-static-site).** With a prefix for every language, a static site has no file for `/`, and no server for `root`'s redirect. The new section shows a page of the app's own for it:

- **A page at `/`, outside the language folder**, with an inline script in its `head`. The script redirects to the language that the visitor chose earlier, or to the first of `navigator.languages` that the site has.
- **A `<noscript>` with a link to each language's home page**, for a browser that runs no scripts.
- **`root` stays in the addresses.** The page responds in place of the redirect, and `site.hreflang()` returns `/` as the home page's `x-default` link.
- **Which hosts redirect by `Accept-Language` themselves**, with links to their documentation.

**A route of your own at a redirecting path comes before the redirect.** With `root` or `auto`, a route such as `.get("/", …)` responds in place of the redirect, and the redirect handles a request that the route declines. In Bartok Pages, that's a page at the path. The browser's matcher finds the same route. This was the behaviour already. The docs now say it, and the core and Bartok Pages each have a test of it.

**One cookie for the visitor's language.** [A language switcher](https://github.com/bartokjs/bartokjs/blob/0.13.1/packages/pages/docs/localized-routes.md#a-language-switcher) shows how to remember the visitor's choice: The link sets a `lang` cookie, the server's `language` option reads it for a redirecting path, and a static site's page at `/` reads it in the browser.

### Upgrading

```sh
npm install bartokjs@^0.13.1
```

With Bartok Pages, upgrade its packages together:

```sh
npm install bartokjs@^0.13.1 @bartokjs/pages@^0.13.1 @bartokjs/react@^0.13.1
```

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.13.0...0.13.1

## 0.13.0 (2026-12-30)

This release is about the paths of an app with localized routes that are no page's address. Such a path now gets the app's 404 page where it was requested, in the right language, and is never redirected. It also adds `ClientOnly` to both renderers of Bartok Pages. Two of its changes break what 0.12.0 did, so read "Breaking changes" before you upgrade an app that uses `localizedRoutes()` or `addresses` in Bartok Pages.

### Breaking changes

**A route's own path is no longer redirected to the route's address.** With `localizedRoutes()`, a request for `/es/about` used to get a 308 to `/es/acerca-de`. The route now declines its own path, with any method, and the next route that matches the path handles the request, such as a catch-all route for a 404 page. Without one, the response is a 404.

- **`/en/about` is a 404 too** where English has the prefix `/`. It was a 308 to `/about`.
- **In Bartok Pages, the path gets the 404 page of its language** when the app has `[lang]/[...notFound].page.tsx`, from the server and in the browser. A link to a page's own path shows the 404 page without loading a document.
- **A server and a static host respond alike.** A static host has no file at a page's own path, and sends `404.html` there. The browser used to load the page's address after that response. It now stays on the 404 page.
- **A route still responds at its own path** when one of its addresses has the route's own pattern, and when the app [rewrites](https://github.com/bartokjs/bartokjs/blob/0.13.0/packages/bartokjs/docs/reference/rewrites.md) a request to it.
- **`fromRoute()` of an address's `query`** is only called for a path that redirects to the visitor's language.

See [How requests are handled](https://github.com/bartokjs/bartokjs/blob/0.13.0/packages/bartokjs/docs/reference/localized-routes.md#how-requests-are-handled) in the reference.

**A catch-all route after the language parameter responds at a path without a language, and nothing redirects there.** In 0.12.0, a path under no language's prefix, such as `/de/about` or `/wp-login.php`, got a bare 404 when every language had a prefix, or a redirect to the visitor's language with `auto`. The route of `[lang]/[...notFound].page.tsx` now responds at the path itself:

- **`ctx.params.lang` is the visitor's language** when every language has a prefix or a host: the `language` option of `localizedRoutes()` first, then the request's `Accept-Language` header, then the first language. The response has `vary: accept-language`.
- **When a language has the prefix `/`**, the path is that language's, as before.
- **`auto` and `root` add no redirecting path for a catch-all route.** `/auto/nothing` is the 404 page, and no redirect to `/es/nothing`, which can be another page's path in Spanish.
- **A catch-all route of your own at the root still comes first** at the paths under no language's prefix.
- **The browser finds the page at the same paths**, with the first of `navigator.languages` that the app has.

See [The 404 page](https://github.com/bartokjs/bartokjs/blob/0.13.0/packages/pages/docs/localized-routes.md#the-404-page) in the docs of Bartok Pages.

**`addressMatcher()` returns no redirect.** A match is a route with its parameters, `{ negotiated: true }` for a path that redirects to the visitor's language, or `undefined`. `match()` no longer takes a query string. The matcher has a fourth argument, the visitor's languages, for the paths where a route responds in the visitor's language.

### New

**`ClientOnly`**, in `@bartokjs/react` and `@bartokjs/preact`. It renders its `fallback` on the server and while the browser hydrates the page, and its children in the browser: at once after a navigation in the browser. Its children can be a function, for code that reads `window` or `location`.

```tsx
import { ClientOnly } from "@bartokjs/react";

<ClientOnly fallback={<p>Asked for a page.</p>}>
  {() => <p>Asked for {location.pathname}.</p>}
</ClientOnly>;
```

- **React's `ClientOnly` is a `Suspense` boundary**, with the same fallback.
- **Preact's is one when the plugin has `suspense: true`.** An app without that option loads nothing of `preact/compat`, and a child that suspends there needs a `<Suspense>` of its own.

See [Rendering a part of a page in the browser only](https://github.com/bartokjs/bartokjs/blob/0.13.0/packages/pages/docs/rendering-modes.md#rendering-a-part-of-a-page-in-the-browser-only).

**An address that is negotiated in place**, `negotiated: "in-place"`, for a function of your own for `addresses()`: The route responds at the address itself, with the `params` of its address in the visitor's language. `byLanguage()` creates one for a catch-all route. See [Responding in the visitor's language without a redirect](https://github.com/bartokjs/bartokjs/blob/0.13.0/packages/bartokjs/docs/reference/localized-routes.md#responding-in-the-visitors-language-without-a-redirect).

**A static site whose languages all have a prefix can keep its 404 page in the language folder.** `prerender`'s `notFound: true` requests `/404`, a path without a language, which had no page there before.

### Documentation

- **[The 404 page](https://github.com/bartokjs/bartokjs/blob/0.13.0/packages/pages/docs/localized-routes.md#the-404-page)** of an app with localized routes: where it goes, its status, and its language at each kind of path.
- **[A 404 page on a static site](https://github.com/bartokjs/bartokjs/blob/0.13.0/packages/pages/docs/localized-routes.md#a-404-page-on-a-static-site)**: A static host sends one `404.html` under every language's prefix. The section has four ways to write its page: in the default language, with every language's message, with a message that the browser renders in the language of its URL, and as a client-rendered page.

### Upgrading

```sh
npm install bartokjs@^0.13.0
```

With Bartok Pages, upgrade its packages together:

```sh
npm install bartokjs@^0.13.0 @bartokjs/pages@^0.13.0 @bartokjs/react@^0.13.0
```

In an app with localized routes:

- **Create every link with `site.href()` or `site.alternates()`.** A link written by hand with a page's own path worked through a redirect, and shows the 404 page now.
- **For a path that was public before it had a translation**, add a redirect of your own: `.get("/es/about", () => redirect("/es/acerca-de", { status: 308 }))`. On a static host, add it to the host's configuration.
- **Start Vite once**, and commit the generated routes if they changed. A Preact app with `suspense: true` gets another module for the browser's renderer there.

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.12.0...0.13.0

## 0.12.0 (2026-12-29)

The two coding agents behind 0.11.0 upgraded to it, confirmed its fixes, and reported what was left. This release is what came of that: the 404 page of an app with localized routes now has an address in each language, a redirect that never ended is fixed, and the docs answer what the agents still had to search for. It has one breaking change, for a catch-all route after the language parameter.

### Breaking changes

**A catch-all route after the language parameter responds under the languages' prefixes only.** `byLanguage()` used to skip a route such as `/{lang}{+rest}`, which is the route of `[lang]/[...notFound].page.tsx` in Bartok Pages. The route then matched every path that no other route had, with the path's first segment as the language: `/wp-login.php` reached it with `ctx.params.lang` as `wp-login.php`. Such a route now has an address in each language, as every other route after the language parameter:

- **`ctx.params.lang` is always one of the languages** there.
- **`site.alternates()` returns the path in each language**, so a language switcher works on a 404 page: on `/es/no-such-page`, the English link goes to `/no-such-page`.
- **A path under no language's prefix**, such as `/de/about`, reaches the route only when a language has no prefix (`prefix: "/"`), and then with that language. When every language has a prefix, such a path gets the next route that matches, or a 404. For a page there, add a catch-all route outside the language parameter (`[...notFound].page.tsx` at the root, in Bartok Pages), or set `auto: "/"`, which redirects the path to the visitor's language.
- **With `auto`, the route has a redirecting path**, as every route does: `/auto/nothing` redirects to `/es/nothing`.

See [Addresses from translated paths](https://github.com/bartokjs/bartokjs/blob/0.12.0/packages/bartokjs/docs/reference/localized-routes.md#addresses-from-translated-paths) in the reference, and [Localized routes](https://github.com/bartokjs/bartokjs/blob/0.12.0/packages/pages/docs/localized-routes.md) in the docs of Bartok Pages for where the 404 page goes.

### Fixes

**A request that a chain of an address declined could be redirected to its own path without end.** With `localizedRoutes(site, { use })`, a chain can decline a request for one address with `NO_MATCH`, such as a language that isn't launched yet. For an address without a translated path, such as `/es/users`, the request then reached the route's own path, which is the same path, and the route redirected to the address again. The route now declines such a request, and the response is the next matching route's, or a 404.

**`addresses()` accepts two addresses with the route's own pattern**, when the pattern has a parameter that each address has its own value for: a route that responds at its own path for two languages. It used to throw `Two addresses of … have the pattern …`.

**The publish workflow of this repository moves the `latest` branch.** The step failed in the release of 0.11.0, and the branch was moved by hand. The examples that the docs copy come from that branch.

### Documentation

- **[Localized routes](https://github.com/bartokjs/bartokjs/blob/0.12.0/packages/pages/docs/localized-routes.md)**, the page of Bartok Pages:
  - where the 404 page goes;
  - which tag to use as a language's key (`pt`, unless the site has two regions of one language);
  - a type for the patterns whose only parameter is the language, for a component that takes a pattern as a prop;
  - that Vite restarts for a change to the addresses' module when the config imports it.
- **[Pages and layouts](https://github.com/bartokjs/bartokjs/blob/0.12.0/packages/pages/docs/pages-and-layouts.md#a-guard-in-a-layouts-hooks)**: A hook's value is from before a server form ran, so a form that changes a row that a hook put in the context must redirect.
- **`replace` and `scroll`** on a `Link` and in `navigate()`: The readmes of [`@bartokjs/react`](https://github.com/bartokjs/bartokjs/blob/0.12.0/packages/react/readme.md) and [`@bartokjs/preact`](https://github.com/bartokjs/bartokjs/blob/0.12.0/packages/preact/readme.md), and [Navigating outside a component](https://github.com/bartokjs/bartokjs/blob/0.12.0/packages/pages/docs/navigating-outside-a-component.md), say what the two options do. `scroll={false}` keeps the scroll position and the focus, for a tab or a filter.
- **[Starting with a coding agent](https://github.com/bartokjs/bartokjs/blob/0.12.0/packages/bartokjs/docs/starting-with-a-coding-agent.md)**: pnpm 12 holds back a package that's less than a day old. A fresh copy of an example installs on the day of a release, and a project with a lockfile that already has the new version fails with `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`. The page says what to add to `minimumReleaseAgeExclude`.

### Upgrading

```sh
npm install bartokjs@^0.12.0
```

With Bartok Pages, upgrade its packages together:

```sh
npm install bartokjs@^0.12.0 @bartokjs/pages@^0.12.0 @bartokjs/react@^0.12.0
```

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.11.0...0.12.0

## 0.11.0 (2026-12-29)

Two coding agents built an app each with 0.10.0, one with React on Cloudflare Workers and one static site with Preact in three languages, and reported what got in their way. This release is what came of those reports: five fixes in Bartok Pages and the core, a type for a guard in a layout's hooks, `usePattern()` for a language switcher, and new sections in the docs. It has no breaking changes.

### New in Bartok Pages

**`Levels["…"]["outside"]` types a level's own hooks.** A layout's or a page's `serverHooks` had no type to start their chain from: `Levels["…"]["before"]` and `Levels["…"]["ctx"]` include what those hooks add, so a chain that starts from one of them depends on its own type. The generated routes now have the context outside the level, with the parameters of the level's path:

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

export function serverLoad(ctx: Level["ctx"]) {
  return { adminName: ctx.admin.name };
}
```

A layout in `households/[household]` has `ctx.params.household` in its hooks. See [A guard in a layout's hooks](https://github.com/bartokjs/bartokjs/blob/0.11.0/packages/pages/docs/pages-and-layouts.md#a-guard-in-a-layouts-hooks).

**`usePattern()` returns the pattern of the page that's shown**, in `@bartokjs/react` and `@bartokjs/preact`: `/{lang}/products/{id}` on `[lang]/products/[id].page.tsx`. The generated routes have a `Pattern` type, the union of the pages' patterns. With `addresses<Pattern>(…)`, a language switcher in a layout needs no cast:

```tsx
import { Link, useParams, usePattern } from "@bartokjs/react";
import { site } from "../addresses.ts";
import type { Pattern } from "../routes.gen.ts";

export function Languages() {
  const alternates = site.alternates(usePattern<Pattern>(), useParams());
  return (
    <ul>
      {alternates.map(({ language, href }) => (
        <li key={href}>
          <Link href={href} hrefLang={language}>
            {language}
          </Link>
        </li>
      ))}
    </ul>
  );
}
```

See [A language switcher](https://github.com/bartokjs/bartokjs/blob/0.11.0/packages/pages/docs/localized-routes.md#a-language-switcher).

### Fixes

**A catch-all page next to a folder's layout removed the folder's parameter from the layout's types.** With `[lang]/layout.tsx` and `[lang]/[...notFound].page.tsx`, the layout's `params` had no `lang`. A server function in a module of that folder lost the parameter too, at run time.

**On a static file host, a page's own path showed the content of `404.html` under the page's address.** With localized routes, `/es/about` redirects to `/es/acerca-de` on a server. A static file host has no file there and sends `404.html`, and the browser then replaced the address without loading the page. The browser now loads the page's address.

**The generated routes could end with lines of an older version.** When Vite restarts for a changed config, it starts the new server before it closes the old one, and both wrote `routes.gen.ts` at once. A file is now replaced in one step, and a server writes one update at a time.

**In development, a page's `refused(404)` could become a 500** after a module failed to reload. `loaded()`, `redirect()`, and `refused()` are now recognized when they come from a second copy of the module.

**"Cannot read private member #hooks" is now an error that names the cause.** A chain, a plugin, or an app from a second copy of bartokjs is refused with a message that says so, and that says what to do: restart the development server, or check that only one version is installed.

### Documentation

- **[Pages and layouts](https://github.com/bartokjs/bartokjs/blob/0.11.0/packages/pages/docs/pages-and-layouts.md#a-guard-in-a-layouts-hooks)** has a section on a guard in a layout's hooks.
- **[Server forms](https://github.com/bartokjs/bartokjs/blob/0.11.0/packages/pages/docs/server-forms.md)** shows a schema for a form with Zod, says that a form must redirect when it changes something that a hook or a before-load function above it read, and says where the forms of a larger app go.
- **[Cloudflare Workers](https://github.com/bartokjs/bartokjs/blob/0.11.0/packages/pages/docs/cloudflare-workers.md#bindings)**, the page of Bartok Pages, has a section on bindings: the chain with `bindings<Env>()`, the `context` option, and the generated types.
- **[Localized routes](https://github.com/bartokjs/bartokjs/blob/0.11.0/packages/pages/docs/localized-routes.md)**, the page of Bartok Pages, reads the language from the path without a load, and has sections on a language switcher, on redirecting to the visitor's language, on the options of `localizedRoutes()`, and on a static site.
- **[Static sites](https://github.com/bartokjs/bartokjs/blob/0.11.0/packages/pages/docs/static-sites.md#on-cloudflare-workers)** has a section on deploying the files as the static assets of a Cloudflare Worker.
- **[Localized routes](https://github.com/bartokjs/bartokjs/blob/0.11.0/packages/bartokjs/docs/reference/localized-routes.md)**, the page of the reference, says which language a browser with `pt-BR` gets when the key is `pt-PT`.
- **[Starting with a coding agent](https://github.com/bartokjs/bartokjs/blob/0.11.0/packages/bartokjs/docs/starting-with-a-coding-agent.md)**: the prompt names `npx giget`, the steps for Preact name the two packages to add, and the page says where the development server's address comes from.
- **The readmes of four examples** (`cloudflare`, `pages-cloudflare`, `fastly`, `pages-fastly`) have the flag that `pnpm install` needs in a copy with pnpm 12, which doesn't run a dependency's install script unless it's allowed.

### Upgrading

```sh
npm install bartokjs@^0.11.0
```

With Bartok Pages, upgrade its packages together:

```sh
npm install bartokjs@^0.11.0 @bartokjs/pages@^0.11.0 @bartokjs/react@^0.11.0
```

Vite writes `src/routes.gen.ts` and `src/routes.client.gen.ts` again when it starts. If the two files are committed, commit the new ones.

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.10.0...0.11.0

## 0.10.0 (2026-12-29)

Bartok now compresses responses, with `compress()` from a new entry, `bartokjs/compress`. The release also fixes the Cloudflare Workers adapter for a body that the app compressed itself, and the docs now say what each platform compresses by itself. It has no breaking changes.

### New in Bartok

**`compress()` compresses responses**, with Zstandard, Brotli, or gzip, as the request's `Accept-Encoding` allows:

```ts
import { bartok, json } from "bartokjs";
import { compress } from "bartokjs/compress";

const app = bartok()
  .use(compress())
  .get("/links", async () => json(await listLinks()));
```

- **It runs on Node, Bun, and Deno.** It requires `node:zlib`.
- **Add it before `etag()` and `cache()`.** The tag is then computed from the body before it's compressed, and the cache stores a body that it can send to any client.
- **A response is compressed when** its body is at least 1024 bytes, its content type is one that compresses well (text, JSON, JavaScript, XML, SVG, WebAssembly), and it has neither a `Content-Encoding` nor `Cache-Control: no-transform`. The `threshold` and `filter` options change the first two conditions.
- **The encoding is the one that the client prefers.** For a browser, which accepts all three equally, it's Zstandard, then Brotli, then gzip. The `encodings` option sets another order, and `levels` sets the compression level of each.
- **A streamed response still arrives piece by piece.** Each chunk is compressed and sent on at once. `streams: "buffer"` compresses the whole body once instead, which is the better choice where the platform holds the response back anyway: AWS Lambda without response streaming, and Azure Functions without HTTP streams.
- **Server-sent events are left alone.**
- **A compressed response gets `Vary: Accept-Encoding`**, and a strong `ETag` becomes a weak one.

See [Compression](https://github.com/bartokjs/bartokjs/blob/0.10.0/packages/bartokjs/docs/reference/compress.md) for the details and the options.

**Whether you need it depends on where the app runs:**

| Where the app runs                            | Who compresses                                                         |
| --------------------------------------------- | ---------------------------------------------------------------------- |
| Node, Bun, uWebSockets.js                     | `compress()`, or your proxy or CDN, if it's configured to              |
| Deno                                          | `compress()`, or Deno's own option, `automaticCompression: true`       |
| AWS Lambda, Google Cloud Run, Azure Functions | `compress()`, or a CDN in front, if it's configured to                 |
| Cloudflare Workers, Vercel, Netlify           | The platform                                                           |
| Fastly Compute                                | The platform, for a response that has the header `x-compress-hint: on` |

### Fixes

**Cloudflare Workers: a body that the app compressed itself was compressed a second time.** The Workers runtime takes the `Content-Encoding` header of a worker's response as the encoding to apply. So a response that a handler had compressed with gzip, and labelled as such, reached the client as the gzip of the gzip. The adapter now tells the runtime that such a body is encoded already.

### Documentation

- **[Compression](https://github.com/bartokjs/bartokjs/blob/0.10.0/packages/bartokjs/docs/reference/compress.md)** is a new page of the reference.
- **Each platform's page says what the platform compresses**, in its section on what the platform does to requests and responses: [Cloudflare Workers](https://github.com/bartokjs/bartokjs/blob/0.10.0/packages/bartokjs/docs/cloudflare-workers.md), [Vercel](https://github.com/bartokjs/bartokjs/blob/0.10.0/packages/bartokjs/docs/vercel.md), [Netlify](https://github.com/bartokjs/bartokjs/blob/0.10.0/packages/bartokjs/docs/netlify.md), [AWS Lambda](https://github.com/bartokjs/bartokjs/blob/0.10.0/packages/bartokjs/docs/aws-lambda.md), [Google Cloud Run](https://github.com/bartokjs/bartokjs/blob/0.10.0/packages/bartokjs/docs/google-cloud-run.md), [Azure Functions](https://github.com/bartokjs/bartokjs/blob/0.10.0/packages/bartokjs/docs/azure-functions.md), and [Fastly Compute](https://github.com/bartokjs/bartokjs/blob/0.10.0/packages/bartokjs/docs/fastly-compute.md), which has a hook that sets `x-compress-hint`.
- **[Going live](https://github.com/bartokjs/bartokjs/blob/0.10.0/packages/bartokjs/docs/guide/going-live.md)** has a section on compression. It used to say that most proxies and every CDN compress, which isn't true of AWS Lambda, Google Cloud Run, and Azure Functions.
- **[A server on Node, Bun, or Deno](https://github.com/bartokjs/bartokjs/blob/0.10.0/packages/bartokjs/docs/server.md)** names Deno's `automaticCompression` option, which goes into the third argument of the `serve` of `bartokjs/deno`.

### Upgrading

```sh
npm install bartokjs@^0.10.0
```

With Bartok Pages, upgrade its packages together:

```sh
npm install bartokjs@^0.10.0 @bartokjs/pages@^0.10.0 @bartokjs/react@^0.10.0
```

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.9.0...0.10.0

## 0.9.0 (2026-12-28)

Bartok now has `redirect()`, next to `json()`, `text()`, `html()`, and `empty()`. The rest of the release is documentation: a page that tells a coding agent how to start a project, every page of the site as Markdown, and `csrf()` in the entry of every example with pages. It has no breaking changes.

### New in Bartok

**`redirect()` creates a redirect.** Until now, a redirect was an `empty()` with a status and a `location` header. A handler or a hook can now return `redirect()`:

```ts
import { bartok, redirect, text } from "bartokjs";

const app = bartok().get("/{slug}", async (ctx) => {
  const link = await findLink(ctx.params.slug);
  return link ? redirect(link.url) : text("No such link", { status: 404 });
});
```

- **The status is 302 by default.** The `status` option takes 301, 303, 307, or 308: `redirect("/new", { status: 308 })`. Any other status is a type error.
- **It percent-encodes the characters that a header can't carry**: a space, a line break, and every character outside ASCII. `redirect("/çay")` sends `/%C3%A7ay`. Everything else stays as you wrote it, so a URL that's already encoded isn't encoded twice. Written with `empty()`, a `location` such as `/ürün` is sent as Latin-1 bytes, and one such as `/東京` fails the response with a 500.
- **It's a typed response**, so the route's type includes its status, and the typed client knows that the route can answer with a 302.
- **It doesn't check where the URL leads.** If the URL comes from the request, such as a `next` parameter after a login, check it before you redirect to it.

An `empty()` with a `location` header works as before. See [Redirects](https://github.com/bartokjs/bartokjs/blob/0.9.0/packages/bartokjs/docs/reference/responses.md#redirects).

### Fixes

**Bartok Pages: a redirect to a URL with a character outside ASCII.** When a load function or a server form returned `redirect("/şehir")`, the page's response had a `Location` header that a client couldn't follow, or the response failed with a 500. The header is now percent-encoded, as the core's `redirect()` encodes it. The data route reports the URL as you wrote it, as before.

### Examples

- **[`starter`](https://github.com/bartokjs/bartokjs/tree/0.9.0/examples/starter) is new**: the smallest API with a server. It has the app of the guide's Getting started, a test that runs with Node's test runner, and `node --watch` for development. Copy it with `npx giget@latest gh:bartokjs/bartokjs/examples/starter my-api`.
- **The four examples of an app with pages and a server use `csrf()`** before the pages, in their entry files.
- **The six small API examples use `redirect()`.**

### Documentation

- **[Starting with a coding agent](https://github.com/bartokjs/bartokjs/blob/0.9.0/packages/bartokjs/docs/starting-with-a-coding-agent.md)** is a new page, written for the agent. It says which example to copy for which kind of app, what to change in the copy, and how to check the result. The page begins with a prompt that you can paste into your agent, and the home page of https://bartokjs.dev has the same prompt.
- **Every page at https://bartokjs.dev is also served as Markdown**, at its URL with `.md` after it. `https://bartokjs.dev/llms.txt` and `https://bartokjs.dev/docs/pages/llms.txt` list those files. Each page has a "Copy as Markdown" button.
- **Cross-site requests in an app with pages.** An app with pages must use `csrf()` before the pages. Otherwise, a form on another site can be submitted to one of the app's server forms. [Setup](https://github.com/bartokjs/bartokjs/blob/0.9.0/packages/pages/docs/setup.md) and the pages for a runtime's own server, Cloudflare Workers, and Fastly Compute now show it in their entry files, and [Server forms](https://github.com/bartokjs/bartokjs/blob/0.9.0/packages/pages/docs/server-forms.md) says it first. If you wrote your entry from an earlier version of those pages, add the line.
- **[Setup](https://github.com/bartokjs/bartokjs/blob/0.9.0/packages/pages/docs/setup.md)** says that an app with pages is served at the root of its origin. Vite's `base` option only changes the URLs of the files that Vite builds.
- **[Pages and layouts](https://github.com/bartokjs/bartokjs/blob/0.9.0/packages/pages/docs/pages-and-layouts.md)**:
  - A catch-all page is also at its folder's own path, with an empty parameter, unless the folder has an index page.
  - A hook redirects with the core's `redirect()`. The `redirect()` of `@bartokjs/pages` is for load functions and server forms.
- **A prefix can't have a parameter.** `use("/users/{user}", part)` throws. [Splitting up your app](https://github.com/bartokjs/bartokjs/blob/0.9.0/packages/bartokjs/docs/guide/splitting-up-your-app.md) and [Chains, plugins, and apps](https://github.com/bartokjs/bartokjs/blob/0.9.0/packages/bartokjs/docs/reference/chains-plugins-and-apps.md) say so, and say what to write instead.
- **[What's it called in Bartok?](https://github.com/bartokjs/bartokjs/blob/0.9.0/packages/bartokjs/docs/whats-it-called-in-bartok.md)** names `redirect()`, and has new entries: an optional parameter (two routes), Hono 5's `defineMiddleware()` and `mount()`, Elysia's `app.mount()`, and Fastify's `handlerTimeout` and `request.signal`.

### Upgrading

```sh
npm install bartokjs@^0.9.0
```

With Bartok Pages, upgrade its packages together:

```sh
npm install bartokjs@^0.9.0 @bartokjs/pages@^0.9.0 @bartokjs/react@^0.9.0
```

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.8.0...0.9.0

## 0.8.0 (2026-12-28)

HTML can now be a value of a page's data in Bartok Pages, and a server-rendered document contains it once. The rest of the release is what three more reports from apps on 0.7.1 led to: `requestLog()` takes a type argument for its `fields`, and a type error of the typed client is short enough to read. It has one breaking change, which only affects a plugin that was built against an earlier version.

### Breaking changes

**The context keys that `errorMap()` sets are named `"~error:<name>"`.** They were `"error:<name>"`. Only Bartok reads these keys, so they now have a tilde, like `"~errorFallback"`, and an editor lists them after your own context keys. An app needs no change. A plugin package whose declaration file was built against an earlier version names the old keys: Build it again with 0.8.0.

### New in Bartok

**`requestLog()` takes a type argument for the context values that later hooks add.** The `fields` function runs when the response exists, so it can read what the hooks after the log added, but the type couldn't know their keys. `ctx.user` was `unknown`, and a misspelled key compiled and logged `undefined`. Name the values in the type argument:

```ts
requestLog<{ user: User }>({
  fields: (ctx) => ({ user: ctx.user?.id }),
});
```

Each value is optional in the function, because a hook that responds early leaves the later values out: A guard that sends a 401 never sets the user. Without the type argument, every key is `unknown`, as before. See [Request log](https://github.com/bartokjs/bartokjs/blob/0.8.0/packages/bartokjs/docs/reference/request-log.md).

**A type error of the typed client names the untyped branch by what the route declares.** A result's type includes a branch for every status that the route doesn't declare. A type error printed that branch as `UndeclaredResult<201 | 202 | 203 | … 24 more … | 511>` and left the route's own responses out. The same error now reads:

```
Type 'ResultOtherThan<200 | 404> | { status: 404; … } | { status: 200; … }' is not assignable to type '{ id: string; }'.
```

`ResultOtherThan<200 | 404>` is a result with any status other than 200 and 404, and a body of `unknown`. Narrowing by `status` works as before. See [The typed client](https://github.com/bartokjs/bartokjs/blob/0.8.0/packages/bartokjs/docs/reference/the-typed-client.md).

### New in Bartok Pages

**`markup()`: HTML in a page's data that a document contains once.** A page that shows HTML from the server, such as rendered Markdown or an article from a CMS, usually sends it twice: once in the document, and once more in the page's data for hydration. A load function now wraps the HTML in `markup()`, and the renderer's `<Markup>` shows it:

```tsx
export async function serverLoad(ctx: Level["ctx"]) {
  const post = await postBySlug(ctx.params.slug);
  return { title: post.title, body: markup(post.html) };
}

export default function PostPage(props: Level["props"]) {
  return <Markup value={props.body} />;
}
```

`markup()` is exported from `@bartokjs/pages`, and `<Markup>` from `@bartokjs/react` and `@bartokjs/preact`. In a document that the server rendered, the page's data refers to the element that `<Markup>` wrote. Every other response contains the HTML itself: a page's data for a navigation, a shell, and a server function's result. `<Markup>` handles the links inside the HTML as a `LinkContainer` does. `markup()` doesn't escape or sanitize the HTML, so only pass HTML that your server made or that you sanitized. See [HTML in a page's data](https://github.com/bartokjs/bartokjs/blob/0.8.0/packages/pages/docs/html-in-a-pages-data.md).

**In development, an edit to server code is shown in the open page.** In Vite's development server, an edit to a `serverLoad`, or to a module that only the server imports, makes the open page request its data again, without a full page load. Before, only an edit to a module that the browser also imports was shown.

### Documentation

- **Two new pages for Bartok Pages**: [HTML in a page's data](https://github.com/bartokjs/bartokjs/blob/0.8.0/packages/pages/docs/html-in-a-pages-data.md), and [Markdown](https://github.com/bartokjs/bartokjs/blob/0.8.0/packages/pages/docs/markdown.md), which shows a folder of Markdown files behind one page and a page that is itself a Markdown file.
- **The documentation is also at https://bartokjs.dev**, with a search. The site is built with Bartok Pages from the Markdown files in the packages.
- **[Setup](https://github.com/bartokjs/bartokjs/blob/0.8.0/packages/pages/docs/setup.md)** says where `.prettierignore` goes in a monorepo. Prettier only reads the file in the folder that it runs in, so a root-level `**/*.gen.ts` doesn't apply when a script or lint-staged runs Prettier from the app's folder.
- **The benchmark results** ([results.md](https://github.com/bartokjs/bartokjs/blob/0.8.0/tests/realworld/results.md)) compare Bartok with Fastify without response schemas first, where the two answer about the same number of requests. The numbers are unchanged.

### Upgrading

```sh
npm install bartokjs@^0.8.0
```

With Bartok Pages, upgrade its packages together:

```sh
npm install bartokjs@^0.8.0 @bartokjs/pages@^0.8.0 @bartokjs/react@^0.8.0
```

If you publish a plugin for Bartok that uses `errorMap()` or `fail()`, build it again with 0.8.0.

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.7.1...0.8.0

## 0.7.1 (2026-12-27)

A small release for static sites that use `redirectsFile`, with corrections to the docs. It has no breaking changes.

### Fixes

**Bartok Pages: a path with a trailing slash got the status 404 on a static site.** With `redirectsFile`, `/links/bartok` was rewritten to the page's shell, but `/links/bartok/` got `404.html`, because a placeholder in `_redirects` matches one segment with no slash after it on Cloudflare Pages. The build now writes a second line for each page:

```
/links/:slug /_app/shells/links/slug 200
/links/:slug/ /_app/shells/links/slug 200
```

**Bartok Pages: the build warns about a line of your own `_redirects` file that hides a generated rewrite.** Your lines come first, and a host uses the first line that matches. A line such as `/links/* /links 200`, written by hand before `redirectsFile` existed, matched every path of the page, so the host never used the page's own shell. Remove the line that the warning names if the build's rewrite replaces it.

### Documentation

- **A correction in [Errors](https://github.com/bartokjs/bartokjs/blob/0.7.1/packages/bartokjs/docs/guide/errors.md#one-response-for-every-other-name)**, and in the release notes of 0.7.0: An error's own entry in `errorMap()` gives the typed client its code as a literal type only when the code is written with `as const`, as in `json({ error: "invalid_json" as const }, { status: 400 })`. Without it, TypeScript infers `string` for a string in an object literal.
- **The release notes are linked** from every package's readme and from both `llms.txt` files, so a coding agent that works from `node_modules` finds them before an upgrade.
- **[Pages and layouts](https://github.com/bartokjs/bartokjs/blob/0.7.1/packages/pages/docs/pages-and-layouts.md)**:
  - A component's props include the data of the layouts above it.
  - A layout with data types its props as `Levels["layout"]["props"] & { children: … }`.
  - The annotation of a `head` export checks a function's props and an object's property names.
- **[Prerendering pages](https://github.com/bartokjs/bartokjs/blob/0.7.1/packages/pages/docs/prerendering-pages.md)** shows how to list the paths of a page with a path parameter from one module that the page's `serverLoad` also imports.
- **[Rendering modes](https://github.com/bartokjs/bartokjs/blob/0.7.1/packages/pages/docs/rendering-modes.md)** says when a page should be client-rendered because its first render depends on the browser's storage.
- **[Coming from a Vite single-page app](https://github.com/bartokjs/bartokjs/blob/0.7.1/packages/pages/docs/coming-from-a-vite-single-page-app.md)** says where an object that lives as long as the tab goes, such as a Web Worker, and that the entry chunk grows by about 0.3 to 0.4 KB for each page.
- **[Static sites](https://github.com/bartokjs/bartokjs/blob/0.7.1/packages/pages/docs/static-sites.md)** says that the shells are files under `_app/shells` with URLs of their own, and that a rewrite on another host goes to the shell's `.html` file.

### Upgrading

```sh
npm install bartokjs@^0.7.1
```

With Bartok Pages, upgrade its packages together:

```sh
npm install bartokjs@^0.7.1 @bartokjs/pages@^0.7.1 @bartokjs/react@^0.7.1
```

With `redirectsFile`, the generated `_redirects` file has two lines for each page where it had one. Cloudflare Pages allows 100 lines with a placeholder in a `_redirects` file, which is now 50 such pages; see [Redirects](https://developers.cloudflare.com/pages/configuration/redirects/).

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.7.0...0.7.1

## 0.7.0 (2026-12-27)

The two coding agents behind 0.6.0 upgraded to it and reported what was still in their way. This release is what came of those reports. TypeScript infers the context of `rateLimit()`, `cache()`, `session()`, and `tracing()` inside an app's `use()` call, the typed client has an error's name as a literal type when an `errorMap()` fallback created the response, `useParams()` takes a page's type, and a static site's build can write the `_redirects` file for its client-rendered pages. It has one breaking change, in the types of `tracing()`.

### Breaking changes

**`tracing()` requires the context that its `attributes` function reads.** Only the types changed. Before, an app could use `tracing<BaseContext & { tenant: string }>(…)` without providing `tenant`, and `attributes` read `undefined` at run time. That `use()` call is now a type error, as it is for every other chain that requires something. Use `tracing()` after the hook that provides what `attributes` reads.

### New in Bartok

**No type argument for a chain that's created inside `use()`.** In an app's or a plugin's `use()` call, TypeScript infers the context of `rateLimit()`, `cache()`, `session()`, and `tracing()` from the app, so `ctx` has the right type without restating it:

```ts
const app = bartok()
  .derive("user", (ctx) => findUser(ctx.request))
  .use(
    rateLimit({
      storage: memoryRateLimitStore(),
      limit: (ctx) => (ctx.user?.role === "admin" ? 1000 : 100),
      window: 60,
      key: (ctx) => ctx.user?.name ?? byAddress(ctx),
    }),
  );
```

Before, that needed `rateLimit<BaseContext & { user: User | null }>({ … })`. TypeScript only infers the context in that position: A chain in a variable, in another chain's `use()` call, or in a route's arguments still needs the type argument. See [Chains, plugins, and apps](https://github.com/bartokjs/bartokjs/blob/0.7.0/packages/bartokjs/docs/reference/chains-plugins-and-apps.md).

**An error's name is a literal type for the typed client** when an `errorMap()` fallback puts `error.name` in a JSON body. With `({ name, status }) => json({ error: name }, { status })`, a route that can fail with `invalidJson` has a 400 whose body is `{ error: "invalidJson" }` for the client, where it was `{ error: string }`. The name is replaced at any depth in the body. A string that the fallback creates from the name, such as its snake-case form, is still a `string`. When the client needs such a code as a literal type, give the error its own entry, and write the code with `as const`: `json({ error: "invalid_json" as const }, { status: 400 })`. The type of `error.name` is the new `ErrorName`, which is a string. See [One response for every other name](https://github.com/bartokjs/bartokjs/blob/0.7.0/packages/bartokjs/docs/guide/errors.md#one-response-for-every-other-name).

### New in Bartok Pages

**`useParams()` takes a page's type** from the generated routes, in `@bartokjs/react` and `@bartokjs/preact`, and returns that page's path parameters. A renamed parameter is then a type error:

```tsx
import { useParams } from "@bartokjs/react";
import type { Levels } from "../routes.gen.ts";

function Breadcrumb() {
  const { slug } = useParams<Levels["links/[slug].page"]>();
  return <span>{slug}</span>;
}
```

`useParams<{ slug: string }>()` still compiles, with a type that nothing checks.

**`redirectsFile` writes `_redirects` for a static site.** A client-rendered page with a path parameter, such as `links/[slug].page.tsx`, has no file of its own on a host of files, so the host answers `/links/bartok` with `404.html` and the status 404. With `redirectsFile: true`, the build writes a shell for each such page and a rewrite to it with the status 200, for a host that reads a `_redirects` file, such as Cloudflare Pages and Netlify:

```ts
pages({
  prerender: { paths: ["/", "/links"], notFound: true, redirectsFile: true },
});
```

```
/links/:slug /_app/shells/links/slug 200
```

The lines of your own `public/_redirects` are kept, and they come first. A catch-all page gets no rewrite, and neither does a page with server code. See [Static sites](https://github.com/bartokjs/bartokjs/blob/0.7.0/packages/pages/docs/static-sites.md).

### Documentation

- **[Testing](https://github.com/bartokjs/bartokjs/blob/0.7.0/packages/bartokjs/docs/guide/testing.md)** shows how to keep a test run's output clean, with `serve()`'s `silent` and `level: "silent"` of `requestLog()`.
- **[Coming from a Vite single-page app](https://github.com/bartokjs/bartokjs/blob/0.7.0/packages/pages/docs/coming-from-a-vite-single-page-app.md)** says what the browser's entry chunk has in it and how large it is.
- **Bartok Pages' docs** show `HeadOf` and `HeadProps` for a head in a component's file, and what a client-rendered app answers at a path that has no page.

### Upgrading

```sh
npm install bartokjs@^0.7.0
```

With Bartok Pages, upgrade its packages together:

```sh
npm install bartokjs@^0.7.0 @bartokjs/pages@^0.7.0 @bartokjs/react@^0.7.0
```

Besides the breaking change above, two changes in the types can show in an app:

- **A type argument that names the context is no longer needed inside an app's `use()` call**, for `rateLimit()`, `cache()`, `session()`, and `tracing()`. One that's there still works.
- **The typed client's body of a fallback's response has the error's name where it had `string`.** A comparison with a name that the route can't fail with, such as `body.error === "notFound"`, is now a type error.

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.6.0...0.7.0

## 0.6.0 (2026-12-27)

Two coding agents used Bartok for real work, one to write a small API and one to migrate a Vite single-page app to Bartok Pages, and each kept a log of where it got stuck. Most of this release comes from those two logs: an error map with a fallback, adapters that take an app, `useParams()`, pages in MDX and other file formats, a plain `vite build`, and documentation for Bartok Pages that is split into pages, with an `llms.txt`. It has two breaking changes in Bartok, and three smaller changes in behavior that are listed under "Upgrading".

### Breaking changes

**`onRoutesResolved` is a hook of apps and plugins, and a chain no longer has it.** A chain has no routes, so a chain with a route hook ran the hook in some places and silently skipped it in others.

- **`chain().onRoutesResolved(…)` is now `plugin().onRoutesResolved(…)`.**
- **`cors()`, `localizedRoutes()`, and `openapi()` return plugins.** An app, a group, or a plugin uses them as before. A chain can't use them (`chain().use(cors())` is an error), and they can't be given to a single route. Put the route in a group, and use the plugin there.
- **`Plugin<Provides, Requires, Produced, Routes>`** is the new type of a plugin, for a return type that you write out.

**Only an app can be used under a prefix.** `use("/api", cors())` looked as if CORS applied to `/api` alone, but a plugin's hooks apply to every route after it, whatever the path. `use("/prefix", plugin)` is now a type error, and it throws. Use the plugin without a prefix, or inside an app that is used under the prefix:

```ts
const api = bartok().use(cors()).get("/links", listLinks);

const app = bartok().use("/api", api);
```

### New in Bartok

**A fallback for `errorMap()`.** A function as the second argument creates the response for every error that has no entry, so an API can have one error shape without an entry for each name:

```ts
const apiErrors = errorMap(
  {
    schemaMismatch: ({ issues }) =>
      json({ error: "invalid_input", issues }, { status: 422 }),
  },
  ({ name, status, headers }) => json({ error: name }, { status, headers }),
);
```

The routes' types have the fallback's responses, as they have the entries'. See [One response for every other name](https://github.com/bartokjs/bartokjs/blob/0.6.0/packages/bartokjs/docs/guide/errors.md#one-response-for-every-other-name).

**Every adapter takes an app**, as `serve()` does. `createFetchHandler(app)`, `createNodeListener(app)`, `createLambdaHandler(app)`, and the others no longer need `app.createHandler()`. A handler still works, for when the handler needs options of its own.

**`serve()` reads the `HOST` environment variable** for the address to listen on, when the `hostname` option isn't given. With `HOST=127.0.0.1`, the server only accepts connections from the same machine.

**`level: "silent"`** for `requestLog()` and `consoleLogger()` writes nothing, which keeps the output of a test run clean.

### New in Bartok Pages

**Pages in MDX and other file formats.** A page or a layout can have any extension but a style sheet's, so `docs.page.mdx` is a page when the app has a Vite plugin that compiles MDX. Such a file can export `head`, `boundaryHead`, `Boundary`, and `renderOptions` as it is. With `remark-mdx-frontmatter`, an MDX page sets its title from its frontmatter:

```mdx
---
title: Release notes
---

export const head = { title: frontmatter.title };

# {frontmatter.title}
```

For a `serverLoad`, hooks, or a `clientLoad` in such a file, a plugin reports the file's exports from its source, because the routes are generated before any plugin compiles the file. That's `levelExports` in the plugin's `api.bartokPages`, and `exportsOf()` from `@bartokjs/pages/vite` reads the names from a compiler's output. See [Pages in another file format](https://github.com/bartokjs/bartokjs/blob/0.6.0/packages/pages/docs/writing-a-plugin.md#pages-in-another-file-format).

**`useParams()`** in `@bartokjs/react` and `@bartokjs/preact` returns the path parameters of the page that a component is on, for a component that isn't the page itself:

```tsx
import { useParams } from "@bartokjs/react";

function Breadcrumb() {
  const { slug } = useParams<{ slug: string }>();
  return <span>{slug}</span>;
}
```

**`refusal(status, data, headers)`** is a refusal that a hook can return. A hook in a level's `serverHooks` can now show the level's `Boundary` with a status and data, as `refused()` does from a load function.

**`vite build` builds the client and the server.** `pages()` sets Vite's `builder` option, which is all that `--app` did. `vite build --app` still works, and `vite build --ssr` still builds the server alone.

**`prerender.paths` can be a function** of the app's routes, so a static site doesn't have to list its pages by hand:

```ts
pages({
  prerender: (routes) =>
    routes
      .map((route) => route.pattern)
      .filter((pattern) => !pattern.includes("{")),
});
```

**A warning for a prerendered path that isn't a page.** With `notFound`, the build warns when a listed path gets the same document as the not-found page, which is what a client-rendered catch-all page responds with at a mistyped path.

### Documentation

**Bartok Pages' documentation is now 33 pages** in [`packages/pages/docs`](https://github.com/bartokjs/bartokjs/blob/0.6.0/packages/pages/docs/README.md), shipped in the package, where it was one long readme. Each page covers one part and can be read alone.

**`@bartokjs/pages` has an `llms.txt`** for coding agents, as `bartokjs` has. It lists how Bartok Pages differs from other metaframeworks, and every page of the docs with a short description. See [Working with a coding agent](https://github.com/bartokjs/bartokjs/blob/0.6.0/packages/pages/docs/setup.md#working-with-a-coding-agent) for the lines to put into your `AGENTS.md` or `CLAUDE.md`.

New pages: [Server, static site, or single-page app](https://github.com/bartokjs/bartokjs/blob/0.6.0/packages/pages/docs/choosing-a-setup.md), [Coming from a Vite single-page app](https://github.com/bartokjs/bartokjs/blob/0.6.0/packages/pages/docs/coming-from-a-vite-single-page-app.md), and [Navigating outside a component](https://github.com/bartokjs/bartokjs/blob/0.6.0/packages/pages/docs/navigating-outside-a-component.md).

### Fixes

- **Bartok Pages: a page failed with "Invalid hook call" in development** the first time that it used something from the renderer that Vite hadn't pre-bundled, such as `Link`, until Vite reloaded the page. The renderer's entries are now pre-bundled when the development server starts.
- **The disk cache store could remove the body of a response** in the moment after the response was replaced or removed, under the requests that were still sending it. A body is now also synced to the disk before its entry names it, so a power loss doesn't leave an entry without its body.

### Upgrading

```sh
npm install bartokjs@^0.6.0
```

With Bartok Pages, upgrade its packages together:

```sh
npm install bartokjs@^0.6.0 @bartokjs/pages@^0.6.0 @bartokjs/react@^0.6.0
```

Besides the two breaking changes above, three changes in behavior can affect an app:

- **`serve()` now reads `HOST`.** If your environment sets `HOST` for another purpose, the server listens on that address. Pass `hostname` to `serve()` to ignore the variable.
- **Bartok Pages: a file in `src/routes` named `*.page.*`, `layout.*`, or `*.layout.*` is now a page or a layout with any extension**, except a style sheet's. Before, only script files were. Rename a file that has such a name and isn't a page, such as `layout.svg`. If you wrapped a file like `about.page.mdx` in an `about.page.tsx` because the first one was ignored, the two are now pages at the same path, and the build fails with "… are pages at the same path, …, and the second would never be reached". Remove the wrapper, or rename the MDX file.
- **A renderer of your own** must provide `params` in its `Reach`, and its browser half receives `Source.params()`. The two published renderers have both.

In an app with Bartok Pages, the build script can be a plain `vite build`, and the instructions for your coding agent can name the new index: `node_modules/@bartokjs/pages/llms.txt`.

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.5.0...0.6.0

## 0.5.0 (2026-12-25)

This release adds Azure Functions and Google Cloud Run to the platforms that Bartok runs on, a cache store on disk, and responses from stored files. Bartok Pages gets plugins, support for a content security policy with a nonce, and a way to deploy a new version while old tabs are open. It has four breaking changes, two in Bartok and two in Bartok Pages.

### Breaking changes

**The Redis and KV cache stores have a new format.** `redisCacheStore()` and `kvCacheStore()` now store the body of a response as bytes.

- **Entries from 0.4.0 can't be read.** A streamed response that 0.4.0 cached can fail with a 500 until its entry expires. When you upgrade, clear the cache, or give the store a new `prefix`. The same applies to a store of your own that uses `stringifyCached()` and `parseCached()`.
- **The `serialization` option of the two stores is gone**, with the `CacheSerializationOptions` type. Pass the new `serialization` option to `computeCached()` instead. It takes `serialize` and `deserialize`.
- **A `Uint8Array` inside a cached value comes back as a plain object**, unless you pass `serialization`. A value that is itself a `Uint8Array`, and the body of a response, are still kept as bytes.
- **`kvCacheStore()` takes a `KvCacheNamespace`**, which reads and writes bytes, as a Workers KV namespace does. `bartokjs/cache` no longer exports `KvNamespace`.

**A client that disconnects is no longer an unhandled error.** Before, when a client disconnected while its request body was read, or while the handler waited for work that it had given `ctx.request.abortSignal`, the request ended as a 500, and the error went to `onUnhandledError`. Now it's a 499 that nobody receives, the request log writes an `info` line for it, and `onUnhandledError` isn't called.

- **Reading the body throws a `RequestAbortedError`** on every platform, in place of the platform's own error, which is its `cause`. `bartokjs` exports the class.
- **On Node, the reason of `ctx.request.abortSignal` is always an `AbortError`.** It could be the socket's error before.
- **The `lazyAbort` option is gone on Node**, from `createNodeListener()` and `serve()`. The adapter always works that way now. Deno keeps its option.

See [When the client disconnects](https://github.com/bartokjs/bartokjs/blob/0.5.0/packages/bartokjs/docs/reference/errors.md#when-the-client-disconnects) for which errors count.

**Bartok Pages: the URL of a mutation or a query no longer has the page's path.** It's `/_app/fn/<id>` for every function, and the path parameters are in the query string.

- **A hook, a proxy, or a CDN that checks the path no longer sees where a function belongs.** Put such a check in the layout's `serverHooks`, which run for the layout's mutations and queries as before.
- **Tabs that were opened before the upgrade** get a 404 when they call a mutation or a query under a folder with a path parameter, until they're reloaded. The URLs of the other functions haven't changed.

**Bartok Pages: the browser sends the argument of a mutation or a query as `application/vnd.devalue+json`**, and no longer as `application/json`. Some hosts parse a JSON body before the app is called, and reject a value such as `NaN`. If a proxy or a firewall in front of your app only allows certain content types, add this one. The server accepts both. A server that still runs 0.4.0 rejects the new content type with a 415, which can happen during a rolling deploy.

### New in Bartok

**Azure Functions.** `createAzureHandler()` creates an HTTP function for the Node.js programming model v4, with or without HTTP streams:

```ts
import { app as azure } from "@azure/functions";
import { createAzureHandler } from "bartokjs/azure-functions";
import { app } from "./app.ts";

azure.setup({ enableHttpStream: true });

azure.http("app", {
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
  authLevel: "anonymous",
  route: "{*path}",
  handler: createAzureHandler(app.createHandler(), { proxy: 1 }),
});
```

See [Azure Functions](https://github.com/bartokjs/bartokjs/blob/0.5.0/packages/bartokjs/docs/azure-functions.md) for the configuration, and for what Azure changes in requests and responses.

**Google Cloud Run.** A service runs `serve()`, and a function uses `createNodeListener()`, so neither needs an adapter of its own. The Node adapter now reads a body that the host has read already and left in `req.rawBody`, as Google's Functions Framework does: Forms with files work there, and a parser's `maxSize` applies. See [Google Cloud Run](https://github.com/bartokjs/bartokjs/blob/0.5.0/packages/bartokjs/docs/google-cloud-run.md).

**`storedFile()`** sends an uploaded file from any storage, with conditional requests and range requests, as `file()` does for a path. With `s3Storage()`, only the requested range is fetched from the bucket:

```ts
import { bartok, empty } from "bartokjs";
import { storedFile } from "bartokjs/forms";
import { uploads } from "./uploads.ts";

const app = bartok().get("/videos/{key}", async (ctx) => {
  const video = await uploads.get(ctx.params.key);
  if (!video) return empty({ status: 404 });
  return storedFile(ctx.request, video);
});
```

See [Sending a stored file](https://github.com/bartokjs/bartokjs/blob/0.5.0/packages/bartokjs/docs/reference/forms.md#sending-a-stored-file).

There's more:

- **`diskCacheStore()`**, from `bartokjs/disk-cache`, keeps the responses of `cache()` in a directory and sends them as files. It's for large responses, like resized images. See [Caching on disk](https://github.com/bartokjs/bartokjs/blob/0.5.0/packages/bartokjs/docs/reference/cache.md#caching-on-disk).
- **`computeCached({ serialization })`** sets how a value is stored. With `node:v8`, a `Date` or a `Map` survives Redis, and with `structuredClone`, the memory store returns copies. See [Serializing a value](https://github.com/bartokjs/bartokjs/blob/0.5.0/packages/bartokjs/docs/reference/cache.md#serializing-a-value).
- **`contentDisposition()`** creates the header of a download from any file name, with non-ASCII characters and quotes encoded. `file()` and `storedFile()` have a `download` option that uses it. See [Downloads](https://github.com/bartokjs/bartokjs/blob/0.5.0/packages/bartokjs/docs/reference/files.md#downloads).

### New in Bartok Pages

- **Plugins.** A Vite plugin can add hooks before every page, routes, a component around every page, and HTML to a document while it streams. [Writing a plugin](https://github.com/bartokjs/bartokjs/blob/0.5.0/packages/pages/readme.md#writing-a-plugin) shows one for TanStack Query, which sends the data of a query along with the part of the page that waits for it.
- **Content security policy.** Set `cspNonce` in the context, and every script and style of the document has the nonce, including React's inline scripts. See [Content security policy](https://github.com/bartokjs/bartokjs/blob/0.5.0/packages/pages/readme.md#content-security-policy).
- **Deploying a new version while old tabs are open.** A server function has two new options: `id` keeps its URL when you move or rename it, and `keepUntil` keeps it in the build when only old tabs still call it. A form that's submitted from an old tab now shows its result or follows its redirect. Before, it was reported as failed. See [Deploying a new version](https://github.com/bartokjs/bartokjs/blob/0.5.0/packages/pages/readme.md#deploying-a-new-version).
- **A new build no longer renames unchanged scripts.** The build ID isn't in the client build's files any more, so browsers keep using the files that they've cached.
- **A query can be in the module of a catch-all page.**

### Fixes

- **Bartok Pages:** `serverForm()`, `serverMutation()`, and `serverQuery()` accept a schema that's a function, as ArkType's schemas are. Before, the schema was called in place of the handler.
- **HTTP/2 on Node:** `request.text()` throws a `RequestAbortedError` when the client resets the stream in the middle of the body. Before, it returned the part that had arrived, and on Node 26.15 it never settled, so the handler didn't finish. The same applies to `request.bytes()` and to the body parsers that use the two.

### Upgrading

All of Bartok's packages have the same version. Update `bartokjs` and the `@bartokjs/*` packages that you use together, to 0.5.0.

In an app with Bartok Pages, pass the new `hooks` export of the generated routes to `start()` in the browser entry. An app without plugins works without it, but `start()` throws once a plugin has hooks for the browser:

```ts
import { start } from "@bartokjs/pages/client";
import { find, hooks, renderer, routes } from "./routes.client.gen.ts";

void start({ routes, find, renderer, hooks });
```

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.4.0...0.5.0

## 0.4.0 (2026-12-24)

This release adds localized routes to Bartok and to Bartok Pages: a URL for each language's version of a page, with translated paths. A build of a Bartok Pages app now only includes the server functions that the client uses. It has two breaking changes, both in Bartok Pages.

### Breaking changes

**Bartok Pages: a server function needs a page.** A server form, a mutation, or a query in a file whose mode is `"none"` no longer has a route, in development or in a build. Neither has one in a module under a layout that only has such files. Before, such a function had a route behind the layouts that still had a page, without the hooks of its own page or layout. The build fails when a page uses such a function. Move the function to a module that's under the layouts of a page.

**Bartok Pages: the client build no longer has `.vite/manifest.json`.** `vite build --app` copies Vite's manifest into the server build, and now deletes it from the client build. A host that serves every file of the client build served the manifest too, and the manifest lists the path of every module in the app's source. If your Vite config sets `build.manifest` for the client build, the manifest stays where the config puts it.

### New in Bartok

**Localized routes** give each language's version of a page a URL of its own. You write a route once, with the language as a path parameter, and it responds at an address for each language:

```ts
import { bartok, html } from "bartokjs";
import {
  addresses,
  byLanguage,
  localizedRoutes,
} from "bartokjs/localized-routes";

export const site = addresses(
  byLanguage({
    languages: {
      en: { prefix: "/" },
      es: { paths: { "/about": "/acerca-de" } },
    },
  }),
);

const app = bartok()
  .use(localizedRoutes(site))
  .get("/{lang}/about", (ctx) => html(`<html lang="${ctx.params.lang}">…`));
```

`GET /about` gets the route with `lang` as `en`, `GET /es/acerca-de` gets it with `es`, and `GET /es/about` is redirected to `/es/acerca-de`. There's more:

- **A domain for each language**, in place of a prefix.
- **Paths that redirect to the visitor's language**, by the `Accept-Language` header or by a language that the visitor chose earlier.
- **Links**: `site.href()` for a route's address in a language, `site.at()` for links between hosts, and `site.hreflang()` for the links between the versions of a page.
- **Translated names of query parameters.**
- **Hooks and meta for one address.**
- **`addressMatcher()`**, which matches a path in the browser as the server does.

See [Localized routes](https://github.com/bartokjs/bartokjs/blob/0.4.0/packages/bartokjs/docs/reference/localized-routes.md) for all of it.

**`alias()`** adds a route again under another pattern, with the route's hooks, its meta, and its handler. It's available in an `onRoutesResolved` hook, and it's what `localizedRoutes()` is built with:

```ts
import { bartok, json } from "bartokjs";

const app = bartok()
  .onRoutesResolved(({ routes, alias }) => {
    for (const route of routes) {
      if (route.pattern === "/{lang}/products/{id}") {
        alias(route, "/products/{id}", { params: { lang: "en" } });
      }
    }
  })
  .get("/{lang}/products/{id}", (ctx) => json(ctx.params));
```

See [Aliases](https://github.com/bartokjs/bartokjs/blob/0.4.0/packages/bartokjs/docs/reference/route-hooks.md#aliases) for the options.

### New in Bartok Pages

- **`pages({ addresses })`** gives the pages localized addresses, on the server and for client-side navigation. `pages({ localized })` passes the options of `localizedRoutes()` to the pages. See [Localized routes](https://github.com/bartokjs/bartokjs/blob/0.4.0/packages/pages/readme.md#localized-routes).
- **A build only includes the server functions that the client uses.** `vite build --app` now builds the client first, and then the server. A server form, a mutation, or a query that nothing uses has no route in the server build. See [Server functions in a build](https://github.com/bartokjs/bartokjs/blob/0.4.0/packages/pages/readme.md#server-functions-in-a-build).

### New in `@bartokjs/openapi`

- **An alias is an operation in the document**, at its own path, when `openapi()` comes before the plugin that adds it. So the document can have the addresses of `localizedRoutes()`. When `openapi()` comes after that plugin, the document has the routes only, as before.

### Docs

- **Working with a coding agent.** [Getting started](https://github.com/bartokjs/bartokjs/blob/0.4.0/packages/bartokjs/docs/guide/getting-started.md#working-with-a-coding-agent) and the [Bartok Pages readme](https://github.com/bartokjs/bartokjs/blob/0.4.0/packages/pages/readme.md#working-with-a-coding-agent) have the lines to put into your project's `AGENTS.md`, which point your agent at the docs in `node_modules`. Each [example](https://github.com/bartokjs/bartokjs/tree/0.4.0/examples) has an `AGENTS.md` with them.

### Upgrading

All of Bartok's packages have the same version. Update `bartokjs` and the `@bartokjs/*` packages that you use together, to 0.4.0.

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.3.0...0.4.0

## 0.3.0 (2026-12-24)

This release adds trailing slash handling to Bartok and to Bartok Pages, and single-page apps to Bartok Pages. It has one breaking change, for catch-all pages.

### Breaking changes

**Bartok Pages: the parameter of a catch-all page no longer ends with a slash.** For `docs/[...path].page.tsx`, `path` is now `/intro` at both `/docs/intro` and `/docs/intro/`. Before, a document at `/docs/intro/` got `/intro/`, while a client-side navigation to the same URL got `/intro`. At `/docs/`, `path` is an empty string. This applies whether or not you use the new `trailingSlash` option.

### New in Bartok

**`trailingSlash()`** gives a page a single URL. Bartok's router ignores trailing slashes, so `/about` and `/about/` get the same response by default. That hasn't changed. The new plugin can redirect one to the other with a 308, or add a canonical link:

```ts
import { bartok, html } from "bartokjs";
import { trailingSlash } from "bartokjs/trailing-slash";

const app = bartok()
  .use(trailingSlash("redirect")) // or "canonical"
  .get("/about", () => html("<h1>About</h1>"));
```

A route can have a policy of its own. See [Trailing slash](https://github.com/bartokjs/bartokjs/blob/0.3.0/packages/bartokjs/docs/reference/trailing-slash.md) for the details.

### New in Bartok Pages

- **`pages({ trailingSlash: "redirect" })`** does the same for pages, on the server and for client-side navigation. See [Trailing slashes](https://github.com/bartokjs/bartokjs/blob/0.3.0/packages/pages/readme.md#trailing-slashes).
- **`pages({ spa: true })`** builds a single-page app, with no server: Vite's `index.html` is the document of every page, and the build is a folder of static files. See [Single-page apps](https://github.com/bartokjs/bartokjs/blob/0.3.0/packages/pages/readme.md#single-page-apps), and the [`pages-spa` example](https://github.com/bartokjs/bartokjs/tree/0.3.0/examples/pages-spa).

### Upgrading

All of Bartok's packages have the same version. Update `bartokjs` and the `@bartokjs/*` packages that you use together, to 0.3.0.

**All changes**: https://github.com/bartokjs/bartokjs/compare/0.2.0...0.3.0

## Earlier versions

The versions before 0.3.0 have no notes.
