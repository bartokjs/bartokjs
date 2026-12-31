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
- **Its return value is the level's data**: the props, or `loaded()`, `redirect()`, or `refused()`, as for a `serverLoad`. If it throws, the level fails with a 500. A response, `NO_MATCH`, and `rewrite()` are server-only, and a `load` that returns one of them fails on the server with an error that says so. The options of `loaded()` (`common`, a status, headers) only apply on the server, so a `load` that needs them behaves differently for a document and for a navigation. Use a `serverLoad` for those.
- **Both builds include `load` and everything that it imports.** A `serverLoad` is removed from the browser build, and a `load` can't be. Code that must stay on the server belongs in a [`*.server.*` file](server-only-and-client-only-files.md), or behind a [server query](#calling-a-server-query).

## The argument

`Levels["…"]["load"]` from the generated routes is the type of the argument. It has:

- **`params`**: the page's path parameters, already percent-decoded.
- **`url`**: the page's URL, as a `URL`.
- **`signal`**: In the browser, it's aborted when the page isn't going to be shown after all. On the server, it's the request's signal (`ctx.request.abortSignal`), which is `undefined` on a platform that doesn't report that the client disconnected.
- **`ctx`**: the request's context on the server, and `undefined` in the browser. It's the `ctx` that a `serverLoad` gets, with the request (`c.ctx?.request`) and everything that the hooks and the before-load functions of the levels added, such as `c.ctx?.locals` under a layout with a `serverBeforeLoad`.

It has no `locals` and no `serverData()`. The return value of a layout's `clientBeforeLoad` goes to the `clientLoad`s under it, and not to a `load`.

`ctx` shows which side the function runs on, for the few lines that differ:

```ts
import { linkOf } from "./links.server.ts";

export async function load(c: Level["load"]) {
  // The server reads the database, and the browser calls the API.
  if (c.ctx) return { link: await linkOf(c.params.slug) };

  const response = await fetch(`/api/links/${c.params.slug}`, {
    signal: c.signal,
  });
  return { link: (await response.json()) as Link };
}
```

`links.server.ts` is a server-only file, so the browser build has `linkOf` as `undefined`, and none of the file's imports.

## What the browser receives

On the server, the return value is serialized into the document, with [devalue](https://github.com/sveltejs/devalue): a `Date`, a `Map`, a `Set`, and a `bigint` arrive as they were. In the browser, the component receives the value that `load` returned, and nothing serializes it.

So a value that devalue can't serialize, such as a class instance or a function, works after a navigation and fails in a document, where the response is a 500. Return plain data from a `load`, and create the instance in the component.

## A guard on the server

A level's `serverHooks` and a layout's `serverBeforeLoad` run before the `load` of a document, as they do before a `serverLoad`. What they add is in `c.ctx`.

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
- **The query has a route in a build**, because the browser's code calls it. See [Server functions in a build](server-functions-in-a-build.md) for the queries that only the server calls.
- **A `serverLoad` that calls a plain function costs less.** It runs under the hooks that already ran, where `run()` on the server sends a second request through them. And for a navigation, the page's data is one request for all of the page's levels, where each query is a request of its own. A `load` with a query is for a response that a cache can store, or for a query library's cache; see [Filling the cache in a load function](using-a-query-library.md#filling-the-cache-in-a-load-function).

## Client-rendered pages, static sites, and single-page apps

- **A client-rendered page's shell** contains none of the page's data, so the browser runs the `load` for the document too. With `{ mode: "client", data: true }`, the server runs it for the document, and the shell has its data. See [Rendering modes](rendering-modes.md).
- **In a single-page app**, `load` always runs in the browser, and `ctx` is always `undefined`.
- **A prerendered page's `load` runs when the app is built**, for the page's file, and in the browser for a navigation. So what it fetches must be reachable from the browser. A server query needs a server, and it doesn't work on a static site.
