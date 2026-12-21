# Rewrites

A hook or a handler can return `rewrite(path)` to have the route of another path answer. The client is not told, which is what makes it different from a redirect.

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

- **What changes.** The path, and nothing else: the method, the query string, the headers and the body stay. `ctx.request.path` is the new path from then on, and `ctx.request.originalPath` is the one that came. The new path is given without a query string, and is brought to canonical form like the path of a request.
- **Who can rewrite.** Whatever can decline, and `onNoRoute`.
- **What happens then.** The same as after a decline: nothing more of the route that rewrote runs except `onCleanup`, and the route of the new path starts over with a context of its own. A hook of the chain sees the request again, so one that rewrites must tell the requests it has rewritten apart, for example by comparing `path` and `originalPath`.
- **The path is the app's.** In an app that is used under a prefix, the target is still a path of the whole app.
- **What is refused.** A target with a query string, a target that is not a path, and an eleventh rewrite of one request. These are reported as unhandled errors and answered with a 500.
- **The types** do not follow a rewrite: the typed client does not know what the target answers.

A hook of the chain runs for a request that a route takes, or `onNoRoute`. So it cannot rewrite a path that nothing takes, such as `/en/about` when only `/about` is a route.

`ctx.request.rewrite(path)` changes the path of the request in place and does nothing else. It does not route the request again, so it is not what a route is after: return `rewrite(path)` there.
