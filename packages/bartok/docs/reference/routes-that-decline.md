# Routes that decline

A hook or a handler can return `NO_MATCH` where it could return a response. The request then goes to the next route that matches it, as if this one were not there.

```ts
import { bartok, NO_MATCH, text } from "bartokjs";

const app = bartok()
  .derive("user", (ctx) => findUser(ctx.request))
  .get("/", (ctx) => (ctx.user?.admin ? text("The dashboard") : NO_MATCH))
  .get("/", (ctx) => (ctx.user ? text(`Hello, ${ctx.user.name}`) : NO_MATCH))
  .get("/", () => text("The landing page"));
```

So an app can have several routes with the same method and pattern, and which one answers is decided when the request comes.

- **Who can decline.** Whatever runs on the way to the handler and can return a response: `beforeHandler`, `derive`, `refine`, `wrap`, `wrapDerive`, `wrapRefine`, and the handler. It can be a promise. A hook of the whole chain that declines does so for every route after it.
- **Where the request goes.** First to the other routes with the same method and pattern, in the order they were added. Then to routes with a less exact pattern (`/users/me` before `/users/{id}` before `{+rest}`), and for each pattern to its routes for every method. When no route is left, `onNoRoute` answers, with a 404 or with a 405 that lists the methods of the routes that did not decline. Without `onNoRoute` it is the empty response with that status.
- **What the route that declined leaves behind.** None of its `afterHandler`, `onError` and `afterSerialization` hooks run, also not the ones of hooks that had already run. Only `onCleanup` does (see below). What the hooks did stays done: a body that was read is read. So decline as early as you can.
- **The next route starts over.** It gets a context of its own and its own parameters. A hook that both routes have runs once for each. If what it does is expensive, keep the result for the request, for example in a `WeakMap` with the request as the key.
- **The typed client** gives the responses of every route of the pattern, told apart by `status` and `contentType`. It does not know of a decline that goes on to another pattern.

Since a second route with the same method and pattern is not a mistake, it is not reported as one: it just never answers when the first one cannot decline. An app without routes that decline can ask for the check when it makes its handler:

```ts
const handler = app.createHandler({ rejectDuplicateRoutes: true });
```
