# Queries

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
- **The key** is a hash of the path parameters and the value, as they're serialized. It's 14 lowercase letters and digits, however long the value is, so it's a valid file name anywhere. The server doesn't read it. Two values whose keys are in a different order (`{ a, b }` and `{ b, a }`) have different keys. They're only the same call when the same code created both, which is how a page calls a query.
- **Called with no argument**, a query has a single URL for each set of path parameters, without `_input`.
- **Called for a URL with a query string** (`search.at("/orgs/acme?invite=…")`), the query has that query string after its own, and so a separate URL for each query string: `…/<key>.json?_input=<the value>&_params=<the path parameters>&invite=…`. `_input` and `_params` are reserved for the call, and a URL that has one of them is rejected.
- **When the URL would be longer than 2000 characters, the call is posted** to the same path, with the value as the body. Such a call can't be cached, and it can't be a static file.
- **So a query must not change anything**: It may be requested again, by a cache or by anybody who has its URL, or not at all.
- **On the server, a query is called with the request's context**: `search.run(ctx, { text })`. See [Calling a query on the server](#calling-a-query-on-the-server). A plain call works there when the app keeps the context in an `AsyncLocalStorage`; see [Calling a query on the server without a context](#calling-a-query-on-the-server-without-a-context).
- **A load function passes its argument to `run()`**: `search.run(c, { text: "" })`, in a `load` and in a `clientLoad`. In the browser, the call is then for the page that the function loads, and not for the page that's shown, which a navigation is about to leave. In a `load`, the same line calls the query on the server for a document; see [Loading data on both sides](loading-data-on-both-sides.md#calling-a-server-query). A `clientLoad` can use the server's data when it's already available: `(c) => c.served ?? search.run(c, { text: "" })`.
- **Not available yet**: headers for the response (to specify how long a cache may keep it), and a cache in the browser, which the app has to add (a query library can use these functions as they are, see [Using a query library](using-a-query-library.md)).

## Calling a query on the server

A component that fetches while it renders, with a query library's `useSuspenseQuery` for example, runs on the server and in the browser. In the browser, calling a query sends a request to the server. On the server, the query's handler needs the context of a request, with everything that the layouts' hooks add to it. `run()` takes the context of the request that's being handled as its first argument:

```tsx
import { useRequestContext } from "@bartokjs/react";
import { useSuspenseQuery } from "@tanstack/react-query";

function Results(props: { text: string }) {
  // The request's context on the server, and `undefined` in the browser
  const ctx = useRequestContext();
  const { data } = useSuspenseQuery({
    queryKey: ["found", props.text],
    queryFn: ({ signal }) => search.run(ctx, { text: props.text }, { signal }),
  });
  // …
}
```

- **`useRequestContext()` is the renderer's hook.** It returns the context of the request that the page is rendered for, and `undefined` in the browser. A hook or another server function passes its own `ctx`: `await search.run(ctx, { text })`. A load function or a before-load function passes its argument, which has the context on the server: `await search.run(c, { text })`.
- **With `undefined`, `run()` is the plain call in the browser, and it throws on the server.** So the same line works on both sides, and a call on the server that has no context fails with an error that says so.
- **The call sends a request into the app**, with Bartok's `selfFetch()`, and not over the network. The query's layouts run their hooks and before-load functions for it, a schema validates the argument, and the result is serialized and parsed, all as for a call from the browser. So the query returns the same value on both sides, and a layout that refuses the visitor refuses the call too. The inner request has the cookies and the `authorization` and `accept-language` headers of the request that's being handled. See [Calling your own app](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/calling-your-own-app.md) for the details.
- **The path parameters come from the request that's being handled**, which is the page's request on the server. A query under `orgs/[org]` that's called while `/orgs/acme/projects` is rendered has `org` in its `ctx.params`. When the request doesn't have a parameter that the query's folder has, the call is rejected with a 400. `at()` only works in the browser, and it throws on the server.
- **A rejected call is a `ServerCallError`**, as in the browser, with the status, the data that the function refused with, and a schema's issues. A redirect rejects the call too, and the error has the redirect's target (`error.redirect`). Nothing navigates on the server.
- **It works while a page streams.** A component under a `<Suspense>` can call a query after the server has sent the start of the document.
- **It costs more than a function call.** The hooks run a second time, and the value is serialized and parsed. A `serverLoad` under the same layouts as the query already has what the hooks produced, so a plain function that the load and the query both call is still the better choice there. `run()` is for code that runs on both sides.
- **The query needs a route in the build.** A build only includes the server functions that the browser's code uses (see [Server functions in a build](server-functions-in-a-build.md)). A query that a component calls is in the browser's code, so it has a route. A query that only a `serverLoad` calls has none: It works in development, and in a build the call fails with an error that names the query. Call a plain function there.
- **Only a query can be called on the server.** A mutation throws there.

## Calling a query on the server without a context

With the request's context in an `AsyncLocalStorage`, a plain call works on the server too. `asyncContext()` keeps it there for the routes that come after it:

```ts
// src/entry.server.ts
import { asyncContext } from "@bartokjs/pages/async-context";

bartok().use(asyncContext()).use(pages);
```

```tsx
// In a component, a `serverLoad`, or a function that either one calls
const found = await search({ text });
```

- **A plain call on the server finds the context in the store**, and then does what `run(ctx, …)` does. Without `asyncContext()` before the pages, a plain call throws on the server.
- **`requestContext()`**, from the same entry, returns the context of the request that's being handled, anywhere on the server: in a function that a load calls, or in a database helper. It returns `undefined` outside a request. Only import it in code that the server alone runs, such as a [`*.server.*` file](server-only-and-client-only-files.md): The entry imports `node:async_hooks`, which a browser doesn't have. A component uses `useRequestContext()`.
- **The store is still the request's own while a page streams**, so a component under a `<Suspense>` can make a plain call.
- **It needs a platform with `AsyncLocalStorage`**: Node, Bun, Deno, and Cloudflare Workers with the `nodejs_compat` compatibility flag. Fastly Compute has none, so pass the context with `run()` there.
- **`asyncContext()` is a middleware**, which costs every request a little more than a hook does. No other part of Bartok Pages imports `node:async_hooks`.
- **An app that already has such a store** registers it in place of `asyncContext()`: `requestContextFrom(() => store.getStore()?.())`, from `@bartokjs/pages`. The function returns the context of the request that's being handled, or `undefined`.
