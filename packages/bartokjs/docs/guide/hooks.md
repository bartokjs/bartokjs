# Hooks

If you're coming from Express or Hono, you'd reach for a middleware here: a function that does something with the request, calls `next()`, and maybe does something with the response when that returns. Fastify and Elysia have hooks instead, which are functions that run at a certain point of a request, like before the handler or just before the response is sent.

Bartok is in the second group. Whichever you're used to, hooks are for the same thing: what you'd otherwise repeat at the top of every handler, like finding out who the user is, or at the bottom of it, like logging the response.

Two things work differently from what you may expect, and most of this chapter follows from them. Bartok **finds the route first** and runs only the hooks that apply to it. And it runs those hooks **in phases**: some before the handler, some after it, and some just before the response is sent.

We'll use this small app as our example:

```ts
import { bartok, json, text } from "bartokjs";
import { findUser } from "./users.ts";

export const app = bartok()
  .get("/health", () => text("OK"))
  // Log every request and its response
  .beforeHandler((ctx) => {
    console.log("-->", ctx.request.method, ctx.request.path);
  })
  .afterSerialization((response) => {
    console.log("<--", response.status);
  })
  // Put the user in the context or respond with a 401
  .derive(
    "user",
    (ctx) =>
      findUser(ctx.request) ??
      json({ error: "Sign in first" }, { status: 401 }),
  )
  .get("/me", (ctx) => json({ name: ctx.user.name }));
```

`findUser` returns the user who sent the request, or `null` if they aren't signed in. Here's what this app does with a few different requests:

| Request                  | Response | What's logged           |
| ------------------------ | -------- | ----------------------- |
| `GET /me`, signed in     | 200      | `--> GET /me` `<-- 200` |
| `GET /me`, not signed in | 401      | `--> GET /me` `<-- 401` |
| `GET /health`            | 200      | Nothing                 |
| `GET /nope`              | 404      | Nothing                 |

The first two are probably what you expected. Let's see why the last two aren't logged.

## Which routes a hook applies to

A hook applies to the routes that come after it. In our example, `/health` comes before all the hooks, so it's neither logged nor protected. `/me` comes after them, so it's logged and protected.

When a request comes in, Bartok finds its route before it runs anything. So it knows which hooks to run, and the hooks know which route they're running for. A hook that limits the body size, for example, can allow more for your upload route than for the others.

It also means that no work is wasted on requests that aren't going anywhere. A server on the public internet gets a lot of those, mostly bots looking for `/wp-admin.php`. There's no reason to look up a session or parse a body for them.

The downside is that your hooks don't see requests that don't match any route. That's why `GET /nope` isn't logged. We'll fix that [below](#when-no-route-matches).

You can also add hooks to a single route by putting them between the pattern and the handler:

```ts
import { bartok, chain, json, text } from "bartokjs";

const slow = chain().beforeHandler(() => {
  console.log("This one takes a while");
});

const app = bartok()
  .get("/", () => text("Hello"))
  .get("/report", slow, () => json({ total: 42 }));
```

`chain()` gives you a place to add hooks without an app, so you can keep them in a variable and use them where you need them. You can add a chain to all the routes that follow with `use(slow)`, or to a group of them with `useGroup`. See [Splitting up your app](splitting-up-your-app.md) for more on these.

## The phases

Once Bartok has the route, the request goes through six phases:

| Phase                | What runs                                            | In which order    |
| -------------------- | ---------------------------------------------------- | ----------------- |
| `beforeHandler`      | `beforeHandler`, `derive`, and `refine` hooks        | As you added them |
| Handler              | The handler of the route                             |                   |
| `afterHandler`       | `afterHandler` hooks                                 | Last one first    |
| Serialization        | No hooks, Bartok turns the response into what's sent |                   |
| `afterSerialization` | `afterSerialization` hooks                           | Last one first    |
| Cleanup              | `onCleanup` hooks                                    | Last one first    |

A hook's type decides its phase, and its position decides its turn within that phase. So the hooks don't run in the order you see them in the code. Here's an app with a few more of them, with the code on the left and the order in which things run on the right:

![An app with seven lines: beforeHandler(logRequest) runs 1st, afterSerialization(logResponse) 7th, derive("db", connect) 2nd, onCleanup(disconnect) 8th, afterSerialization(setHeaders) 6th, afterHandler(addLinks) 4th, and the handler of get("/notes") 3rd. The response is serialized in the 5th step.](hook-order.svg)

Why are the later phases reversed? Think of your hooks as layers around the handler. The first one you add is the outermost, so it's the first to see the request and the last to see the response. In the diagram, `logResponse` runs after `setHeaders`, so it can log the headers that were actually sent.

### Before the handler

This is where you check things and prepare what your handler needs. Use `beforeHandler` if you just want to do something, like logging the request. Use `derive` if you want to put something in the context, like the current user. `refine` is for narrowing the type of something that's already there.

Each hook sees what the previous ones have put in the context, and so do the types: You can use `ctx.user` in the `/me` handler because there's a `derive("user", ...)` before it. If you swap the two, it won't compile.

### After the handler

There are two phases after the handler because there are two forms of the response. When you write `json(note)`, the note isn't turned into a string right away. You get a **typed response**, which still has your original object in it. `text`, `html`, and `empty` return typed responses too. Bartok then turns it into a **serialized response**, which has a body that can be sent as it is.

`afterHandler` hooks get the typed response and `afterSerialization` hooks get the serialized one:

```ts
const app = bartok()
  .afterHandler((response) => {
    console.log(response.typedBody);
    // { id: 1, createdAt: 2026-12-15T09:00:00.000Z }
  })
  .afterSerialization((response) => {
    console.log(response.body);
    // '{"id":1,"createdAt":"2026-12-15T09:00:00.000Z"}'
  })
  .get("/note", () => json({ id: 1, createdAt: new Date() }));
```

In `afterHandler`, `createdAt` is still a `Date`. In `afterSerialization`, the whole thing is a string.

So use `afterHandler` when you care about the data. You can look at it without having to parse it back from JSON, or return another response in its place. If you return a typed response, it also becomes a part of the type of your routes, so the [typed client](the-typed-client.md) will know about it.

Use `afterSerialization` when you care about what's actually sent: setting headers, logging the status, or calculating an `ETag`. The typed client doesn't know about what you do here, so it's not the place for changing the shape of your data.

Some responses never have a typed form. Files, streams, and Fetch API `Response` objects are already in their final form when you return them, so **they skip the `afterHandler` phase**. If something has to happen for every response, like setting a security header, always do it in `afterSerialization`.

### Cleaning up

`onCleanup` is for releasing what your other hooks have acquired, like a database connection. Once a request gets past it, it runs no matter what happens next, even if something throws.

Just keep in mind that it runs when the response is ready, not when it's been sent. If you're streaming the body, the stream is read _after_ the cleanup, so it can't use a connection that you release there. A stream should take what it needs itself and release it when it's done, in a `finally`.

### Hooks that span several phases

Sometimes the code in one phase needs something from an earlier one. If you want to log how long a request took, for example, you need to remember when it started. You could put the start time in the context, but then everyone can see it. `wrap` lets you keep it in a local variable:

```ts
const app = bartok()
  .wrap((ctx) => {
    const start = performance.now();

    return {
      afterSerialization(response) {
        const ms = Math.round(performance.now() - start);
        console.log(ctx.request.path, response.status, `${ms} ms`);
      },
    };
  })
  .get("/", () => text("Hello"));
```

The function you pass to `wrap` runs in the `beforeHandler` phase, and the hooks it returns run in their own phases. You can return `afterHandler`, `onError`, `afterSerialization`, and `onCleanup` hooks.

## Responding early

A hook in the `beforeHandler` phase can return a response. When it does, the rest of that phase and the handler are skipped, which is often called short-circuiting. That's what our `derive` does when there's no user: It returns a 401, and the `/me` handler never runs. This is why `ctx.user` can't be `null` in the handler. The 401 becomes a part of the route's type too, so the typed client knows that `/me` may respond with it.

The later phases still run, but **only with the hooks that come before the one that responded**. The request never got to the others, so they don't see the response either. In our example, the 401 is logged because the logger comes before the `derive`. Let's see what happens if we move it down:

```ts
const app = bartok()
  .derive(
    "user",
    (ctx) =>
      findUser(ctx.request) ??
      json({ error: "Sign in first" }, { status: 401 }),
  )
  .beforeHandler((ctx) => {
    console.log("-->", ctx.request.method, ctx.request.path);
  })
  .afterSerialization((response) => {
    console.log("<--", response.status);
  })
  .get("/me", (ctx) => json({ name: ctx.user.name }));
```

Now a request from someone who isn't signed in isn't logged at all. So it's usually best to put things like logging and security headers at the top.

## When something throws

If something throws in one of the first three phases, Bartok skips to the `onError` hooks. They do what error-handling middleware does in Express, or `setErrorHandler` in Fastify. Bartok calls the ones that come before the hook or the handler that threw, starting with the closest one. If one of them returns a response, the error is considered handled and the response goes through the remaining phases as usual. If it doesn't return anything, the next one gets a chance.

Since an `onError` hook only catches the errors of what comes after it, you'll want to add it early.

If nobody handles the error, the client gets an empty 500. That response still goes through the `afterSerialization` phase, so it will show up in your log like any other.

From the serialization phase on, it's too late for `onError`. An error that's thrown in an `afterSerialization` hook, or while serializing the response, is always a 500.

You don't have to throw for things that you expect to go wrong, like a missing record or an invalid form. Returning a response is simpler, and the typed client will know about it. See [Errors](errors.md) for both.

## When no route matches

By default, Bartok responds with an empty 404 if no route matches the path. If the path exists but the method doesn't, it responds with a 405 and an `Allow` header. If a parameter can't be decoded, as in `/users/%ff`, it responds with a 400. No hooks run in any of these cases.

This can be surprising when you're using CORS. A 404 without CORS headers looks like a CORS error in the browser, so a simple typo in a URL may send you looking for the problem in the wrong place.

If you want your hooks to run for these requests too, add `onNoRoute` after them:

```ts
const app = bartok()
  .use(logger)
  .use(cors())
  .onNoRoute()
  .use(authentication)
  .get("/me", (ctx) => json({ name: ctx.user.name }));
```

It works like a catch-all route: It's affected only by the hooks that come before it. Here, unmatched requests are logged and they get their CORS headers, but we don't waste any time on authentication. Most apps should have this line, right after the hooks that should see every request.

The client still gets the same empty response. If you'd like to send something else, pass a handler, like you would to `notFound` in Hono or `setNotFoundHandler` in Fastify. It's also told why nothing matched:

```ts
const app = bartok()
  .use(logger)
  .use(cors())
  .onNoRoute((miss, ctx) => {
    if (miss.status === 404) {
      return json(
        { error: "Not found", path: ctx.request.path },
        { status: 404 },
      );
    }
  })
  .use(authentication)
  .get("/me", (ctx) => json({ name: ctx.user.name }));
```

We don't return anything for a 405 or a 400 here, which means that we're happy with the default response.

### A catch-all route or `onNoRoute`?

In Hono you can write `app.all("*", …)` for a 404, and in Express the 404 handler is a middleware after the routes. A catch-all route can respond to unmatched requests in Bartok too, but it isn't the same thing as `onNoRoute`:

- **A catch-all route is a route.** It has a pattern and parameters, a more specific route wins over it, and it's in your app's types. Use one when every path under it has something: a proxy, a file server, or a page for every path.
- **`onNoRoute` runs when no route matched.** It's told why (`miss.status` is 404, 405, or 400), and it can leave the 405s as they are. Use it to change the response for a path that has nothing.

A catch-all route also changes the response for a wrong method, because every path under it has a route now:

```ts
const app = bartok()
  .get("/links", () => text("The links"))
  .get("{+rest}", () => text("No such page", { status: 404 }));
```

Here, `POST /nowhere` gets a 405 with `Allow: GET, HEAD` and not a 404, because the catch-all route has that path for `GET`. With `all` in place of the second `get`, `POST /links` gets the catch-all's 404 and not a 405, because the catch-all route takes every method.

`onNoRoute` doesn't run for a request that a catch-all route takes. If the catch-all route should leave some requests to it, the route can return [`NO_MATCH`](#letting-another-route-respond):

```ts
import { bartok, json, NO_MATCH, text } from "bartokjs";

const app = bartok()
  .onNoRoute((miss) => json({ error: "Not found" }, { status: miss.status }))
  .get("{+rest}", (ctx) =>
    ctx.request.path.startsWith("/api/")
      ? NO_MATCH
      : text("No such page", { status: 404 }),
  );
```

`GET /api/nowhere` gets the JSON response with a 404 here, and `GET /nowhere` gets the page.

## Middleware

Sometimes a hook isn't enough, because what you need has to happen _inside_ a function that somebody else calls. `AsyncLocalStorage` is like that: The store only exists inside the function you give to `run`. So are database libraries that take a function for a transaction. No pair of hooks can do this, since the rest of the request has to run inside that call.

For these, you can pass a function to `use`, and it works like the middleware you know:

```ts
import { AsyncLocalStorage } from "node:async_hooks";
import { bartok, text } from "bartokjs";

const requestPath = new AsyncLocalStorage<string>();

const app = bartok()
  .use((ctx, next) => requestPath.run(ctx.request.path, next))
  .get("/", () => text(`You asked for ${requestPath.getStore()}`));
```

`next()` runs everything that comes after the middleware and returns the response as it will be sent, or a promise of it. You have to return that response, or another one in its place.

When a hook can do the job, it's still the better choice, for two reasons:

- A middleware costs more. Bartok has to create functions for each request, which it doesn't do for hooks.
- A hook says when it runs. With a middleware, you have to read the function to find out what happens before `next()` and what happens after it.

Unlike in Express and Hono, a middleware isn't special when it comes to routes. It applies to the routes that come after it, and it doesn't run for unmatched requests unless there's an `onNoRoute` after it.

If your middleware has something to put in the context, like the transaction, use `useDerive`. The reference has [an example with a transaction](../reference/hooks.md#middleware).

## Letting another route respond

Sometimes the route can't tell if a request is for it until a hook has run. Say you serve an admin panel and your public website from the same app, on two different hosts. Both have a home page at `/`, but the admin panel needs a guard that the website shouldn't run.

A hook or a handler can return `NO_MATCH` to say "not me, try the next one". Fastify has route constraints for this, and in Express you'd call `next("route")`:

```ts
import { bartok, chain, NO_MATCH, text } from "bartokjs";
import { adminOnly } from "./auth.ts";

const onHost = (host: string) =>
  chain().beforeHandler((ctx) => {
    if (ctx.request.rawHost !== host) return NO_MATCH;
  });

const app = bartok()
  .get("/", onHost("admin.example.com"), adminOnly, () =>
    text("The admin panel"),
  )
  .get("/", () => text("The website"));
```

Bartok first tries the other routes with the same pattern in the order you added them, and then the less specific ones. If you already know where the request should go, you can return `rewrite("/some/path")` instead. It's like a redirect, but the client doesn't know about it.

`NO_MATCH` is handy, but it isn't free. Bartok drops what it was doing, skips to the cleanup phase, and starts over with the next route and a fresh context:

- Hooks that apply to both routes run twice. If you've parsed the cookies or looked up the session, that's done again.
- The first route never had a response, so none of its `afterHandler`, `onError`, or `afterSerialization` hooks run. If a hook has to release something, always do it in `onCleanup`.

So where an `if` will do, it's the better choice. To show a dashboard to the users who are signed in and a landing page to everyone else, you can check `ctx.user` in one handler. It's cheaper, and both outcomes are in one place. `NO_MATCH` is for when the two routes need different hooks, like here, or when a route can't know what comes after it, like a plugin that serves files and has none for the path.

Fastify doesn't pay this price, because it checks the constraints before it runs any hooks. On the other hand, a constraint can't use what your hooks have found out.

## If you're coming from Fastify or Elysia

You'll find most of your hooks under another name, and [What's it called in Bartok?](../whats-it-called-in-bartok.md) has the list. These are the differences that may surprise you:

- **The hooks after the handler run in reverse order.** Fastify and Elysia run them in the order you added them.
- **If a hook responds early, the hooks after it don't see the response.** In Fastify and Elysia, a logger or a CORS hook still runs no matter where you put it. In Bartok, it has to come before your authentication.
- **Unmatched requests don't run any hooks** unless you add `onNoRoute()`, and then only the ones before it. Fastify runs its hooks for a 404 too, and Elysia runs `onRequest`, `onError`, and `onAfterResponse`.
- **Hooks only apply to the routes after them.** It's the same in Elysia, except for `onRequest`. In Fastify, a hook also applies to the routes you added before it in the same plugin.
- **`onCleanup` runs before the response is sent**, not after it like `onResponse` and `onAfterResponse`.
- **There are no separate phases for parsing and validation.** `parseJson` and `schema` are hooks like any other, so they run where you put them.

## Summary

1. Bartok finds the route for the method and the path. If there isn't one, the client gets an empty 404, 405, or 400, and no hooks run unless you use `onNoRoute`.
2. **`beforeHandler` phase:** The hooks that come before the route run in order. If one of them returns a response, the rest of this phase and the handler are skipped, and so are the hooks of the later phases that come after it.
3. **Handler:** The handler returns a response.
4. **`afterHandler` phase:** The hooks run in reverse order, unless the response is already serialized.
5. **Serialization:** Bartok serializes the response. Until this point, `onError` hooks can turn an error into a response.
6. **`afterSerialization` phase:** The hooks run in reverse order.
7. **Cleanup:** `onCleanup` hooks run in reverse order, and the response is sent.

<!-- snippets
import { bartok, chain, json, text } from "bartokjs";
import { cors } from "bartokjs/cors";
import { findUser } from "./users.ts";
const logger = chain();
const authentication = chain().derive(
  "user",
  (ctx) => findUser(ctx.request) ?? json({ error: "Sign in first" }, { status: 401 }),
);
-->
