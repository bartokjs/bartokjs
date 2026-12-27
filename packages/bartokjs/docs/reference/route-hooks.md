# Route hooks

`onRoutesResolved` runs once, when an app's handler is created, and it receives the routes. It's for what can be decided before the first request: checking that every route declares what it has to, generating a description of the app, or adding routes that are derived from other routes.

```ts
import { bartok, defineMeta, text } from "bartokjs";

const access = defineMeta<"public" | "members">();

const app = bartok()
  .onRoutesResolved(({ routes, add }) => {
    for (const route of routes) {
      if (!access.get(route)) {
        throw new Error(
          `${route.method} ${route.pattern} does not say who may call it`,
        );
      }
    }

    // One answer to OPTIONS for each path, with the methods it has.
    const methods = new Map<string, string[]>();
    for (const route of routes) {
      methods.set(route.pattern, [
        ...(methods.get(route.pattern) ?? []),
        route.method,
      ]);
    }
    for (const [pattern, list] of methods) {
      const allow = list.join(", ");
      add("OPTIONS", pattern, () =>
        text("", { status: 204, headers: { allow } }),
      );
    }
  })
  .meta(access, "members")
  .get("/notes", () => text("notes"))
  .post("/notes", () => text("saved"));

const handler = app.createHandler(); // The hook runs here.
```

The hook receives one object with `routes`, `add`, `use`, `alias`, `find`, and `prefix`.

- **Apps and plugins have it, and chains don't.** `bartok()` and `plugin()` have `onRoutesResolved`. A chain from `chain()` has no routes, and it can be given to a single route or finished with a handler of its own, where the hook would have no routes to receive. A route hook that's made to be used by an app starts with `plugin()`. `cors()`, `localizedRoutes()`, and `openapi()` return plugins for that reason: You can use them in an app, a group, or a plugin, but not in a chain, and you can't give them to a single route.
- **Which routes.** The routes that a `beforeHandler` in the same position would run for. In an app, those are the routes that were added after the hook. In a group, or in an app that's used in another app, they're only routes of that group or app. In a plugin, they're the routes after the place where the plugin is used. When a plugin is used in two places, the hook runs once for each place, with the routes of that place.
- **What a route has.** Its `method`, which is empty for a route that handles every method. Its `pattern` as the handler matches it, which includes every prefix that the route was put under. And `generated`, which says whether a route hook added it. A meta entry reads its value for the route with `entry.get(route)`.
- **Adding routes.** Call `add(method, pattern, handler)` while the hook runs. As with a route that you write out, chains for that route can come before the handler, and a pattern that's written as a string literal types the handler's parameters. The route behaves as if it had been added at the hook's position: The hooks before that position apply to it, and the hooks after it don't. The pattern is used as it is. `prefix` is the prefix of that position, for a route that isn't derived from another route. An added route comes after every route that was written out, so a route of the app that matches the same requests is tried first, and the added route doesn't count as a duplicate for `rejectDuplicateRoutes`. It isn't in the app's type, so the typed client doesn't know about it.
- **Using a chain for one route.** Call `use(route, chain)` while the hook runs, for a route that the hook received. The chain behaves as if it had been used at the hook's position, for that route only: Its hooks run after the hooks before that position, and before the hooks after it. Only that route pays for it, and the route's type doesn't change. This is how a hook gives a request what it computed for the request's route; see below.
- **Adding a route under another pattern.** Call `alias(route, pattern, options)` while the hook runs, for a route that the hook received. A request for the alias goes through the same hooks and the same handler. See [Aliases](#aliases) for the options.
- **Finding the route of a request.** `find(method, path)` returns the route that a request with that method and path goes to first, or `undefined`. It's meant to be called while a request is handled, by what the hook leaves behind: a handler that it adds, or a chain that it uses. While the hook itself runs, `find` throws, because not all routes are there yet. It searches every route of the handler, not only the routes that the hook received, and a `HEAD` finds the `GET` route of a path that has no route for `HEAD`. `cors()` calls it to find the route that a preflight request is about.
- **Order.** The hook that was added last runs first, and each hook runs once. A hook doesn't receive the routes that it adds. The hooks that were added before it do.
- **When.** Each time `createHandler` is called, and the app itself stays as it was. The hook has to be synchronous, and `createHandler` throws an error that the hook throws. A hook with no routes after it runs too, and receives no routes: It may add some, and a plugin that was used after the routes that it's meant for can report that.

## Aliases

`alias(route, pattern, options)` adds a route again, under another pattern. The alias has the route's hooks, its meta, and its handler:

```ts
import { bartok, json } from "bartokjs";

const app = bartok()
  .onRoutesResolved(({ routes, alias }) => {
    for (const route of routes) {
      if (route.pattern === "/{lang}/products/{id}") {
        alias(route, "/products/{id}", { params: { lang: "en" } });
        alias(route, "/es/productos/{id}", { params: { lang: "es" } });
      }
    }
  })
  .get("/{lang}/products/{id}", (ctx) => json(ctx.params));

// GET /es/productos/5 → { "id": "5", "lang": "es" }
```

The options are all optional:

- **`params`** has values of path parameters that are the same for every request. They're set before any hook runs. Every parameter of the route must be in the alias's pattern or in `params`. If one is missing, or if it's in both, `createHandler` throws.
- **`method`** is the method that the alias matches, when it isn't the route's own: `alias(route, "/notes/{id}/delete", { method: "POST" })` lets a form without a script call a `DELETE` route. `ctx.request.method` is still the method that the client sent.
- **`use`** is a chain for the alias alone. Its hooks run at the hook's position, and its meta replaces the route's. It can define `params`, for a parameter that depends on the request. The hooks before that position don't see such a parameter. It can also return `NO_MATCH`, for example when two aliases have the same pattern on different hosts.
- **`prefix`** is the alias's `ctx.route.prefix`. It's usually derived from the two patterns: `/v2` for an alias `/v2/notes` of a route `/notes` that was put under `/v1`. `mount()` and `proxy()` remove the prefix from the path, so for their routes `createHandler` throws when the prefix can't be derived and isn't given.

What to know about an alias:

- **In a hook, `ctx.route.pattern` is the alias's pattern, and `ctx.route.aliasOf` is the route's.** A check that compares patterns must look at both: `(ctx.route.aliasOf ?? ctx.route.pattern) === "/admin"`. Meta doesn't have this problem, because an alias has the route's meta.
- **The route still matches its own pattern.** To redirect it to an alias, use a chain for the route: `use(route, chain().beforeHandler(…))`. An alias is a copy of the route as the hook received it, so it doesn't get a chain that the same hook uses for the route, whether `use` is called first or last.
- **The request's path isn't changed**, unlike with a [rewrite](rewrites.md). A mounted handler sees the alias's path, without the prefix.
- **An alias is an added route.** It comes after the routes that were written out, so a route that you write out for the same pattern is tried first. That's enough for a new version of an API: add an alias under `/v2` for every route under `/v1`, and write out only the routes that changed. The typed client doesn't know about aliases. `@bartokjs/openapi` lists them when `openapi()` comes before the hook that adds them.

## Computing a value for each route

`use(route, chain)` is how a hook gives a request what it computed for the request's route when the handler was created, so that it isn't computed again for every request. Meta is the usual way to do it:

```ts
const spanName = defineMeta<string>();

const tracing = plugin()
  .onRoutesResolved(({ routes, use }) => {
    for (const route of routes) {
      use(route, meta(spanName, `${route.method} ${route.pattern}`));
    }
  })
  .wrap((ctx) => {
    const span = startSpan(spanName.get(ctx) ?? "no route");
    return { onCleanup: () => span.end() };
  });
```
