# The app's context in the pages' types

Everything that the app adds to the context before the pages, like a session, is available to every level at run time. To have it in the levels' types as well, put those hooks in a chain, export the chain from a separate module, and pass the module's path to `pages()`:

```ts
// src/shared.ts
export const shared = chain<BaseContext>().use(cookies()).use(session());

// src/entry.server.ts: once, for the pages and for everything else after it
bartok().use(shared).use("/api", api).use(pages);

// vite.config.ts
pages({ context: { module: "src/shared.ts", export: "shared" } });
```

A hook in that chain may depend on the request's path, like a redirect from old URLs or a guard for everything under `/admin`. Such a hook receives two kinds of requests for a page: the request for the page itself, and the request for its data, which the browser sends to another path when it navigates there by a link (`/_app/data/admin/users/data.json`). `pagePathOf(ctx.request)` returns the page's path for both. A mutation or a query is called at a path of its own under `/_app/fn`, and `pagePathOf()` returns that path for the call. So a guard by path in this chain doesn't protect the server functions of the pages under `/admin`. A guard is better written as a hook of the layout whose pages it protects (`serverHooks`), because that hook runs for those pages, for their data, and for the server functions in the layout's folder, and doesn't have to check the path. When one of the app's hooks responds to a data request, its response isn't page data, so the browser does a full page load, and receives the same response again.

The generated routes import the type of that chain. Every level's context starts with it (`Levels["layout"]["ctx"].session`), and `pages` requires it: An app that uses `pages` without the chain before it doesn't compile. `context` can also be a string, which names a module whose default export is the chain. That module must not import the generated routes. If only the pages need something, one of the root layout's hooks (`serverHooks`) can provide it instead, and none of this is necessary.

To read the request's context in a function that isn't given it, such as a database helper that a load function calls, use `requestContext()` from `@bartokjs/pages/async-context`. See [Calling a query on the server without a context](queries.md#calling-a-query-on-the-server-without-a-context).
