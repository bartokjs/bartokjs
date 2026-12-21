# The route of a request

`ctx.route` is the route that a request is for:

```ts
const app = bartok().use(
  "/blog",
  bartok().get("/posts/{id}", (ctx) => {
    ctx.route.method; // "GET"
    ctx.route.pattern; // "/blog/posts/{id}"
    ctx.route.prefix; // "/blog"
    return text("post");
  }),
);
```

- **`method`** is empty for a route that is for every method.
- **`pattern`** is the pattern as the handler matches it, with every prefix that the route was put under. It is what to name a span or a metric with, in place of the path, which is different for every request.
- **It is also what to tell routes apart by**, not `request.path`: a check in a hook, the key of a cache or of a rate limit. The router does not look at slashes at the end of a path, and `request.path` keeps them, so `/admin`, `/admin/` and `/admin//` are three paths for one route. A hook that asks `ctx.request.path === "/admin"` lets the other two through to the same handler.
- **Dots are resolved before a route is looked for.** `/x/../admin`, `/%2e%2e/admin` and `/public/.%2E/admin` are `/admin` for the router, as they are for a browser, and `ctx.request.path` is `/admin` for them. (An encoded slash is not a slash: `/public/..%2Fadmin` stays as it is.) Express and Fastify look for a route with the path as it came, and have none for these. So what stands in front and lets requests through by the start of their path, a proxy or a firewall, has to resolve the dots as well: one that does not takes `/public/../admin` for something under `/public`, and the app answers it as `/admin`.
- **`prefix`** is what the route was put under: the part of the pattern that was not written where the route was, from the prefixes of the groups and the apps that it is in, and `/` where there are none. An app that can be used anywhere finds its own paths with it.
- **`generated`** says whether an `onRoutesResolved` hook added the route.
- **It is one object for each route**, made when the handler is made, and it cannot be changed. It is the same kind of object that `onRoutesResolved` shows, so an entry of the meta reads it too.
- **Every hook of the route has it**, also one that was added to the app before the route. A handler has it in its type. A hook of the app does not: it also runs for `onNoRoute`, where there is no route. A chain that wants it says so, as it does for anything else it needs:

```ts
import { chain, type BaseContext, type ResolvedRoute } from "bartokjs";

const metrics = chain<BaseContext & { route?: ResolvedRoute }>().wrap((ctx) => {
  const timer = startTimer(ctx.route?.pattern ?? "no route");
  return { onCleanup: () => timer.stop() };
});
```

`route` is a key of the context like `params`: a hook that defines a key of that name replaces it.
