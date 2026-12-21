# Route hooks

`onRoutesResolved` runs once, when the handler of an app is made, and is given the routes. It is for what can be settled before the first request: a check that every route says what it has to say, a description of the app, routes that follow from other routes.

```ts
import { bartok, defineMeta, text } from "bartokjs";

const access = defineMeta<"public" | "members">("access");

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

The hook is given one object with `routes`, `add`, `use`, `find` and `prefix`.

- **Which routes.** The ones that a `beforeHandler` in the same place would run for. In an app, the routes added after the hook. In a group, or in an app that is used in another, only routes of that group or app. From a plugin, the routes after the place where the plugin is used. In a chain that is given to one route, that route. A plugin that is used in two places runs once for each, with the routes of that place.
- **What a route shows.** Its `method` (empty for a route that is for every method), its `pattern` as the handler matches it, so with every prefix it was put under, and whether a route hook added it (`generated`). An entry of the meta reads its value for the route: `entry.get(route)`.
- **Adding routes.** `add(method, pattern, handler)`, while the hook runs. As with a route that is written out, chains for that route can come before the handler, and a pattern that is written as a literal gives the handler its parameters. The route is as if it had been added where the hook was: the hooks before that place apply to it, and the ones after it do not. The pattern is taken as it is; `prefix` is the prefix that the place is under, for a route that does not follow from another. An added route comes after every route that was written out, so a route of the app for the same requests is tried first, and it is not one too many for `rejectDuplicateRoutes`. It is not in the type of the app, so the typed client does not know it.
- **Using a chain for one route.** `use(route, chain)`, while the hook runs, for a route that the hook was given. It is as if the chain had been used where the hook was, for that route only: its hooks run after the ones before that place and before the ones after it. Only that route pays for it, and the type of the route does not change. This is how a request is given what the hook has worked out for its route; see below.
- **Asking where a request goes.** `find(method, path)` gives the route that a request with that method and path goes to first, or `undefined`. It is for what the hook leaves behind, a handler that it adds or a chain that it uses, to ask while a request is answered; while the hook runs it throws, since the routes are not all there yet. It looks at every route of the handler, not only the ones that the hook was given, and a `HEAD` finds the `GET` route of a path without a route for `HEAD`. `cors()` asks it for the route that a preflight is about.
- **Order.** The hook that was added last runs first, and each runs once. A hook is not shown the routes that it adds; the hooks that were added before it are.
- **When.** Each time `createHandler` is called, and the app stays as it was. The hook cannot wait for anything, and an error from it is thrown by `createHandler`. A hook with no routes after it runs as well, and is given none: it may add some, and a plugin that was used after the routes that it is for can say so. Only in a chain that is made a handler by itself, without an app, a route hook does not run.

## Something worked out for a route

`use(route, chain)` is how a hook hands a request what it has worked out for its route when the handler was made, so that it is not worked out for every request. Meta is the usual way:

```ts
const spanName = defineMeta<string>("spanName");

const tracing = chain()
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
