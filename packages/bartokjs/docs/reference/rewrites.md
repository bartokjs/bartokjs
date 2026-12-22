# Rewrites

A hook or a handler can return `rewrite(path)` to make the route of another path respond. The client isn't told, which is the difference from a redirect.

```ts
import { bartok, rewrite, text } from "bartokjs";

const app = bartok()
  .get("/", () => rewrite("/index.html"))
  .get("/index.html", () => text("The home page"))
  // Every path that no route has is the app's.
  .onNoRoute((miss) =>
    miss.status === 404 ? rewrite("/index.html") : undefined,
  );
```

- **What changes.** Only the path. The method, the query string, the headers, and the body stay the same. From then on, `ctx.request.path` is the new path, and `ctx.request.originalPath` is the path that arrived. The new path is given without a query string, and it's normalized as a request's path is.
- **What can rewrite.** Anything that can decline, and `onNoRoute`.
- **What happens next.** The same as after a decline: Nothing else of the rewriting route runs except `onCleanup`, and the route of the new path starts over with its own context. A hook of the chain sees the request again, so a hook that rewrites has to recognize the requests that it already rewrote, for example by comparing `path` and `originalPath`.
- **The path belongs to the whole app.** In an app that's used under a prefix, the target is still a path of the whole app.
- **What's rejected.** A target with a query string, a target that isn't a path, and the eleventh rewrite of one request. These are reported as unhandled errors, and the response is a 500.
- **The types** don't follow a rewrite: The typed client doesn't know what the target responds with.

A hook of the chain runs for a request that matches a route, or for `onNoRoute`. So it can't rewrite a path that matches nothing, like `/en/about` when only `/about` is a route.

`ctx.request.rewrite(path)` changes the request's path in place and does nothing else. It doesn't route the request again, so it's not what a route needs: Return `rewrite(path)` there.
