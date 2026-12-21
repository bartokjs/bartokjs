# Declining a request

A hook or a handler can return `NO_MATCH` wherever it can return a response. The request then goes to the next route that matches it, as if this route didn't exist.

```ts
import { bartok, NO_MATCH, text } from "bartokjs";

const app = bartok()
  .derive("user", (ctx) => findUser(ctx.request))
  .get("/", (ctx) => (ctx.user?.admin ? text("The dashboard") : NO_MATCH))
  .get("/", (ctx) => (ctx.user ? text(`Hello, ${ctx.user.name}`) : NO_MATCH))
  .get("/", () => text("The landing page"));
```

So an app can have several routes with the same method and pattern, and the route that responds is chosen when the request arrives.

- **What can decline.** Anything that runs before the handler and can return a response: `beforeHandler`, `derive`, `refine`, `wrap`, `wrapDerive`, `wrapRefine`, and the handler itself. It can also return a promise of `NO_MATCH`. When a hook of the whole chain declines, it declines for every route after it.
- **Where the request goes.** First to the other routes with the same method and pattern, in the order they were added. Then to the routes with a less specific pattern (`/users/me` before `/users/{id}` before `{+rest}`), and for each pattern, to its routes for every method as well. When no route is left, `onNoRoute` responds with a 404, or with a 405 that lists the methods of the routes that didn't decline. Without `onNoRoute`, the response is empty and has that status.
- **What the declining route leaves behind.** None of its `afterHandler`, `onError`, and `afterSerialization` hooks run, not even those of the hooks that had already run. Only `onCleanup` runs ([Cleanup](cleanup.md)). The effects of the hooks stay: A body that was read stays read. So decline as early as you can.
- **The next route starts over.** It gets its own context and its own parameters. A hook that both routes have runs once for each. If the hook does something expensive, keep the result for the request, for example in a `WeakMap` with the request as the key.
- **The typed client** returns the responses of every route of the pattern, and you tell them apart by `status` and `contentType`. It doesn't know about a decline that continues to another pattern.

A second route with the same method and pattern isn't a mistake, so it isn't reported as one: It just never responds if the first one can't decline. An app that has no declining routes can ask for the check when it creates its handler:

```ts
const handler = app.createHandler({ rejectDuplicateRoutes: true });
```
