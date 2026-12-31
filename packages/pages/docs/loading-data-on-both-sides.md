# Loading data on both sides

A level's `load` is a load function that runs on the server and in the browser: on the server for a document, and in the browser for a navigation. SvelteKit calls this a universal load function, and TanStack Router calls it an isomorphic loader. Use it for data that the same code can load on both sides, such as the response of an API on another origin:

```tsx
// src/routes/links/[slug].page.tsx
import { refused } from "@bartokjs/pages";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["links/[slug].page"];

interface Link {
  url: string;
  visits: number;
}

export async function load({ params, signal }: Level["load"]) {
  const response = await fetch(`https://api.example.com/links/${params.slug}`, {
    signal,
  });
  if (!response.ok) return refused(response.status);

  return { link: (await response.json()) as Link };
}

export default function LinkPage(props: Level["props"]) {
  return (
    <p>
      {props.link.url} has {props.link.visits} visits
    </p>
  );
}
```

- **For a document, `load` runs on the server**, where a `serverLoad` would run. The server renders the page with its data, and the browser hydrates the page with the same data.
- **For a navigation, `load` runs in the browser**, and the browser doesn't request the level's data from the server. The browser also runs it for a refetch (`useRefetch()`) and after a form that the browser's script submitted. When no level of the page has server code (hooks, a before-load function, or a `serverLoad`), a navigation sends no request to the app's server at all.
- **It doesn't run again when the browser hydrates the page.** SvelteKit runs a universal load function a second time there. A `load` runs once for each time that the page is loaded. For data that only the browser can add to the server's, export a `serverLoad` and a `clientLoad`; see [Loading data in the browser](loading-data-in-the-browser.md).
- **`load` must be the only load function of its level.** A page or a layout that exports `load` and a `serverLoad` or a `clientLoad` fails the build. The other levels of the same page can have any of the three.
- **Its return value is the level's data**: the props, or `loaded()`, `redirect()`, or `refused()`, as for a `serverLoad`. If it throws, the level fails with a 500. A response is server-only, and a `load` that returns one fails on the server with an error that says so. With `loaded(props, { common })`, it sets common data on both sides, for a layout above it to read. The other options of `loaded()`, a status and headers, only apply on the server, so a `load` that needs them behaves differently for a document and for a navigation. Use a `serverLoad` for those.
- **`NO_MATCH` and `rewrite()` work on both sides.** A `load` that returns `NO_MATCH` leaves the URL to the next page that matches it, and `rewrite("/links/new")` renders the page at another path under the same URL: on the server for a document, and in the browser for a navigation. Import both from `@bartokjs/pages`. See [Declining a page and rewriting in the browser](loading-data-in-the-browser.md#declining-a-page-and-rewriting-in-the-browser) for what the browser does.
- **Both builds include `load` and everything that it imports.** A `serverLoad` is removed from the browser build, and a `load` can't be. Code that must stay on the server belongs in a [`*.server.*` file](server-only-and-client-only-files.md), or behind a [server query](#calling-a-server-query).

See [Which load function to use](pages-and-layouts.md#which-load-function-to-use) for how a `load` compares with a `serverLoad` and a `clientLoad`.

## The argument

`Levels["…"]["load"]` from the generated routes is the type of the argument. It has:

- **`params`**: the page's path parameters, already percent-decoded.
- **`url`**: the page's URL, as a `URL`.
- **`signal`**: In the browser, it's aborted when the page isn't going to be shown after all. On the server, it's the request's signal (`ctx.request.abortSignal`), which is `undefined` on a platform that doesn't report that the client disconnected.
- **`fetch`**: a `fetch` that reaches the app's own API on both sides. See [Calling the app's own API](#calling-the-apps-own-api).
- **`services`**: the app's services of the side that the function runs on: the request's on the server, and the browser's in the browser. See [Services](services.md).
- **`ctx`**: the request's context on the server, and `undefined` in the browser. It's the `ctx` that a `serverLoad` gets, with the request (`c.ctx?.request`) and everything that the hooks of the level and of the layouts outside it added.
- **`locals`**: what the `beforeLoad`s of the layouts around the level returned. See [A before-load function on both sides](#a-before-load-function-on-both-sides).

These are the names that a `serverLoad`'s argument has, where `ctx` is always there, and a `clientLoad`'s, which has no `ctx`. So a function moves between the three exports with few changes. A `load` has no `serverData()`. The return value of a layout's `serverBeforeLoad` goes to the `serverLoad`s under it, and that of a `clientBeforeLoad` to the `clientLoad`s, and neither goes to a `load`.

`ctx` shows which side the function runs on, for the few lines that differ:

```ts
import { linkOf } from "./links.server.ts";

export async function load(c: Level["load"]) {
  // The server reads the database, and the browser calls the API.
  if (c.ctx) return { link: await linkOf(c.params.slug) };

  const response = await c.fetch(`/api/links/${c.params.slug}`);
  return { link: (await response.json()) as Link };
}
```

`links.server.ts` is a server-only file, so the browser build has `linkOf` as `undefined`, and none of the file's imports.

## Calling the app's own API

In the browser, `fetch("/api/links")` requests the app's own API with the visitor's cookies. On the server, the global `fetch` rejects a URL without an origin, and a request to the app's full URL goes over the network and arrives without the visitor's cookies. The `fetch` in the argument works on both sides:

```tsx
export async function load({ fetch, params }: Level["load"]) {
  const response = await fetch(`/api/links/${params.slug}`);
  if (!response.ok) return refused(response.status);

  return { link: (await response.json()) as Link };
}
```

- **On the server, a request to the app's own origin doesn't use the network.** The app handles it directly, through the hooks of the API's route, with the `Cookie`, `Authorization`, and `Accept-Language` headers of the visitor's request. A request to another origin is sent with the real `fetch`, without those headers. See [Calling your own app](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/calling-your-own-app.md) in Bartok's reference for the details of `selfFetch()`, which this `fetch` is on the server.
- **In the browser, it's the browser's `fetch`.** A request without a `signal` of its own gets the load function's `signal`, so the browser aborts it when the page isn't going to be shown after all.
- **A URL without an origin is resolved against the page's URL on both sides**, which is the argument's `url`. During a navigation, the browser's global `fetch` resolves it against the page that the visitor is leaving.
- **A `Set-Cookie` header from the API doesn't reach the visitor on the server.** In the browser, it sets the cookie. On the server, the function can read the header, and the document's response doesn't include it.
- **Every load function and before-load function has `fetch` in its argument.** For a `serverLoad` and a `serverBeforeLoad`, it's always the server's, and for a `clientLoad` and a `clientBeforeLoad`, it's always the browser's.

### A typed client for the app's API

Bartok's [typed client](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/guide/the-typed-client.md) is created once for a request on the server, and once in the browser. Make it a [service](services.md), and every load function, before-load function, and component has the client of the side that it runs on:

```ts
// src/services.server.ts
import { createClient } from "bartokjs/client";
import { selfFetch } from "bartokjs/fetch";
import type { BaseContext } from "bartokjs";
import type { api } from "./api.ts";

export default function services(ctx: BaseContext) {
  return { api: createClient<typeof api>({ fetch: selfFetch(ctx) }) };
}

// src/services.client.ts
export default function services() {
  return { api: createClient<typeof api>() };
}

// vite.config.ts
pages({
  serverServices: "src/services.server.ts",
  clientServices: "src/services.client.ts",
});
```

```tsx
// src/routes/links/[slug].page.tsx
export async function load({ services, params }: Level["load"]) {
  const result = await services.api.get("/api/links/{slug}", { params });
  if (result.status !== 200) return refused(result.status);

  return { link: result.body };
}
```

- **On the server, `selfFetch(ctx)` returns a `fetch` that reaches the app's own routes** without the network, with the visitor's cookies. The `fetch` in a load function's argument uses it too. The browser's client uses the browser's `fetch`.
- **Type the client with the API's routes, and not with the whole app.** Here, `api` is the app or the plugin that has the API's routes (`bartok().get("/api/links/{slug}", …)`), which the entry adds with `.use(api)` beside the pages. The whole app's type includes the pages, whose types include what each `load` returns, so a client of that type in a `load` is a circular type.
- **The typed client also accepts the `fetch` in the argument**: `createClient<typeof api>({ fetch })`. Its requests in the browser then have the load function's `signal`, and such a client is created each time that a page is loaded. A layout's `beforeLoad` can return it for the `load`s under the layout; see [A before-load function on both sides](#a-before-load-function-on-both-sides).

## What the browser receives

On the server, the return value is serialized into the document, with [devalue](https://github.com/sveltejs/devalue): a `Date`, a `Map`, a `Set`, and a `bigint` arrive as they were. In the browser, the component receives the value that `load` returned, and nothing serializes it.

So a value that devalue can't serialize, such as a class instance or a function, works after a navigation and fails in a document, where the response is a 500. Return plain data from a `load`, and create the instance in the component.

## A before-load function on both sides

A layout's `beforeLoad` runs where a `load` runs: on the server for a document, and in the browser for a navigation. Use it for a decision that both sides can make, and for values that the `load`s under the layout share:

```tsx
// src/routes/orgs/[org]/layout.tsx
import { NO_MATCH, serverQuery } from "@bartokjs/pages";
import type { Levels } from "../../../routes.gen.ts";

type Level = Levels["orgs/[org]/layout"];

const findOrg = serverQuery((ctx: Level["ctx"]) => orgs.find(ctx.params.org));

export async function beforeLoad(c: Level["beforeLoad"]) {
  const org = await findOrg.run(c);
  // No such organization: the app's catch-all page is shown.
  if (!org) return NO_MATCH;

  return { org };
}
```

A `load` under the layout has the organization in its `locals`:

```tsx
// src/routes/orgs/[org]/(home).page.tsx
import type { Levels } from "../../../routes.gen.ts";

type Level = Levels["orgs/[org]/(home).page"];

export function load(c: Level["load"]) {
  return { name: c.locals.org.name };
}
```

- **For a document, `beforeLoad` runs on the server**, after the hooks and the `serverBeforeLoad`s of all the page's levels, and before any load function. **For a navigation, it runs in the browser**, before any load function and before the request for the page's data. The browser also runs it for a refetch and after a form that the browser's script submitted. It doesn't run again when the browser hydrates the page. See [The order of before-load and load functions](pages-and-layouts.md#the-order-of-before-load-and-load-functions) for the whole sequence, with the other kinds of before-load function.
- **The `beforeLoad`s of a page's layouts run one after the other**, from the outermost layout inward. The load functions start when the last one has returned.
- **Its return value is in `locals`**, for the `beforeLoad`s of the layouts further in, and for every `load` from its own layout inward. Nothing serializes the value, so it can be anything: The `load`s that receive it run on the same side.
- **A `serverLoad` and a `clientLoad` don't receive it.** For a navigation, the server didn't run the function, and for a document, the browser didn't. A `serverLoad`'s `locals` have what the `serverBeforeLoad`s returned, and a `clientLoad`'s `locals` have what the `clientBeforeLoad`s returned.
- **It can return `redirect()`, `refused()`, `NO_MATCH`, and `rewrite()`.** `refused()`, or an error that it throws, is a failure of the layout's level: The levels from it inward load nothing, and the outer layouts are shown with their data. In the browser, it returns before the request for the page's data is sent, so the server receives no request for a page that isn't shown. See [Declining a page and rewriting in the browser](loading-data-in-the-browser.md#declining-a-page-and-rewriting-in-the-browser) for what the browser does after a `NO_MATCH` or a rewrite. A `beforeLoad` that returns a response fails on the server with an error that says so, as a `load` does.
- **Its argument** (`Levels["…"]["beforeLoad"]`) has what a `load`'s argument has: `params`, `url`, `signal`, `fetch`, `services`, `ctx`, and `locals`, with what the outer layouts' `beforeLoad`s returned. A server query's `run()` accepts it, as above.
- **`beforeLoad` must be the only before-load function of its layout.** A layout that exports `beforeLoad` and a `serverBeforeLoad` or a `clientBeforeLoad` fails the build. The other layouts of the same page can have any of the three, and the layout itself can have hooks and any load function.
- **The request for the server's data waits for it**, as it waits for a `clientBeforeLoad`.
- **It doesn't guard anything on the server.** The server doesn't run it for a request for a page's data, a server form, a mutation, or a query, and a visitor can send those requests without the browser's code. A `beforeLoad` decides what's shown. A decision that must hold belongs in `serverHooks` or in a `serverBeforeLoad`, as described below.
- **Both builds include `beforeLoad` and everything that it imports**, as they include a `load`.

## A guard on the server

A level's `serverHooks` and a layout's `serverBeforeLoad` run before the `load` of a document, as they do before a `serverLoad`. What the hooks add is in `c.ctx`. What a `serverBeforeLoad` returns is for the `serverLoad`s alone, so a value that a `load` reads on the server comes from a hook.

For a navigation, the browser requests the page's data when a level has such server code, and runs the `load` at the same time. When the server responds with a redirect or a refusal, the browser acts on that response, and the `load`'s return value is discarded. So a guard still decides whether the page is shown.

The guard doesn't protect what the `load` itself fetches. The browser sends that request, so the API that responds to it must check the visitor. A server query is guarded by the layouts above its module.

## Calling a server query

A [query](queries.md) is a server function that the browser calls with a GET. Give its `run()` the argument of the `load`, and the same line works on both sides:

```tsx
// src/routes/orgs/[org]/projects.page.tsx
import { serverQuery } from "@bartokjs/pages";
import type { Levels } from "../../../routes.gen.ts";

type Level = Levels["orgs/[org]/projects.page"];

const listProjects = serverQuery((ctx: Level["ctx"]) =>
  projects.of(ctx.params.org),
);

export async function load(c: Level["load"]) {
  return { projects: await listProjects.run(c) };
}
```

- **On the server, the call is a request into the app**, with the context in `c.ctx`. The query's layouts run their hooks for it, as for a call from the browser. See [Calling a query on the server](queries.md#calling-a-query-on-the-server) for the details.
- **In the browser, the call is for the page that the `load` loads.** A plain call (`listProjects()`) and `run(c.ctx)` are for the page that's shown, which during a navigation is the page that the visitor leaves. A query under a folder with a path parameter then gets that page's parameters, or it's rejected when that page isn't under the folder. `run(c)` sends the parameters and the URL of the page that's loaded.
- **With `asyncContext()` before the pages, a plain call finds the request's context on the server**; see [Calling a query on the server without a context](queries.md#calling-a-query-on-the-server-without-a-context). A browser has no such store, so in a `load` or a `beforeLoad`, still call a query under a folder with a path parameter as `run(c)`.
- **The query has a route in a build**, because the browser's code calls it. See [Server functions in a build](server-functions-in-a-build.md) for the queries that only the server calls.
- **A `serverLoad` that calls a plain function costs less.** It runs under the hooks that already ran, where `run()` on the server sends a second request through them. And for a navigation, the page's data is one request for all of the page's levels, where each query is a request of its own. A `load` with a query is for a response that a cache can store, or for a query library's cache; see [Filling the cache in a load function](using-a-query-library.md#filling-the-cache-in-a-load-function).

## Client-rendered pages, static sites, and single-page apps

- **A client-rendered page's shell** contains none of the page's data, so the browser runs the `load` for the document too, after the `beforeLoad`s. With `{ mode: "client", data: true }`, the server runs them for the document, and the shell has the data. See [Rendering modes](rendering-modes.md).
- **In a single-page app**, `load` and `beforeLoad` always run in the browser, and `ctx` is always `undefined`.
- **A prerendered page's `load` runs when the app is built**, for the page's file, and in the browser for a navigation, and so do the `beforeLoad`s of its layouts. So what it fetches must be reachable from the browser. A server query needs a server, and it doesn't work on a static site.
