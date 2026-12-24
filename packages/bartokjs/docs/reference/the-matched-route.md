# The matched route

`ctx.route` is the route that a request matched:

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

- **`method`** is empty for a route that handles every method.
- **`pattern`** is the pattern as the handler matches it, with every prefix that the route was put under. Use it to name a span or a metric, and not the path, which is different for every request.
- **Use it to tell routes apart too**, and not `request.path`: in a check in a hook, in a cache key, or in the key of a rate limit. The router ignores trailing slashes, and `request.path` keeps them, so `/admin`, `/admin/`, and `/admin//` are three paths for one route. A hook that checks `ctx.request.path === "/admin"` lets the other two through to the same handler.
- **Dot segments are resolved before the route is looked up.** `/x/../admin`, `/%2e%2e/admin`, and `/public/.%2E/admin` are `/admin` for the router, as they are for a browser, and `ctx.request.path` is `/admin` for them. (An encoded slash isn't a slash: `/public/..%2Fadmin` stays as it is.) Express and Fastify look up a route with the path as it arrived, and they have no route for these paths. So anything in front of the app that filters requests by the start of their path, like a proxy or a firewall, has to resolve dot segments as well. One that doesn't treats `/public/../admin` as a path under `/public`, and the app responds to it as `/admin`.
- **`prefix`** is the path that the route was put under. It's the part of the pattern that wasn't written where the route was added, and it comes from the prefixes of the groups and the apps that the route is in. It's `/` when there are none. An app that can be used under any prefix builds its own paths with it.
- **`generated`** says whether an `onRoutesResolved` hook added the route.
- **`aliasOf`** is the pattern of the original route when the route is an [alias](route-hooks.md#aliases), and `undefined` otherwise. `pattern` is the alias's own then, so a check for one route compares `ctx.route.aliasOf ?? ctx.route.pattern`.
- **There's one object for each route.** It's created when the handler is created, and it's frozen. It's the same kind of object that `onRoutesResolved` receives, so a meta entry can read it too.
- **Every hook of the route has it**, including a hook that was added to the app before the route. A handler has it in its type. A hook of the app doesn't, because it also runs for `onNoRoute`, where there's no route. A chain that needs it declares that in its type, as it does for anything else that it needs:

```ts
import { chain, type BaseContext, type ResolvedRoute } from "bartokjs";

const metrics = chain<BaseContext & { route?: ResolvedRoute }>().wrap((ctx) => {
  const timer = startTimer(ctx.route?.pattern ?? "no route");
  return { onCleanup: () => timer.stop() };
});
```

`route` is a context key like `params`: A hook that defines a key with that name replaces it.
