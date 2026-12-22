# Context and types

In Express, a middleware sets `req.user`, and you tell TypeScript about it with a global declaration. From then on every handler in your app claims to have a user, including the ones that the middleware never ran for, so you end up writing `req.user!` and hoping. Fastify's `decorateRequest` works the same way. Hono asks you to write the types of its `Variables` by hand. In Bartok, **the type of the context comes from the hooks that run before a route**. If you know Elysia, you know this already, and you'll recognize the names too.

```ts
import { bartok, empty, json } from "bartokjs";
import { createDb } from "./db.ts";
import { findUser } from "./users.ts";

const app = bartok()
  .decorate("db", createDb())
  .derive("user", (ctx) => findUser(ctx.request))
  .get("/me", (ctx) => (ctx.user ? json(ctx.user) : empty({ status: 401 })))
  .get("/links", async (ctx) => {
    if (!ctx.user) return empty({ status: 401 });
    return json(await ctx.db.links.list(ctx.user.name));
  });
```

There's no type annotation in there. `ctx.db` is whatever `createDb()` returns, and `ctx.user` is whatever `findUser` returns, which is `User | null`.

## `decorate` and `derive`

`decorate` puts a value in the context that's **the same for every request**: a database, a mailer, your configuration. You give it the value itself, and it's created once, when your app is created.

`derive` puts a value in the context that's **computed for each request**: the user, their session, the language they prefer. You give it a function, which gets the context and can be `async`. It sees what the hooks before it have added, so a `derive` can build on another one:

```ts
const app = bartok()
  .decorate("db", createDb())
  .derive("user", (ctx) => findUser(ctx.request))
  .derive("links", async (ctx) =>
    ctx.user ? await ctx.db.links.list(ctx.user.name) : [],
  )
  .get("/count", (ctx) => text(`Links: ${ctx.links.length}`));
```

A `derive` runs for every request to the routes after it, whether the handler uses the value or not. The one above queries the database on every request, so it should come after the routes that don't need it, or go on the routes that do. [Hooks](hooks.md#which-routes-a-hook-applies-to) shows the ways to do that.

## The types follow the chain

A hook applies to the routes that come after it, and the types say the same thing. A route that comes before the `derive` has no `ctx.user`, and using it there doesn't compile:

```ts
const app = bartok()
  .get("/health", (ctx) => {
    // @ts-expect-error: There's no user yet
    return text(`Hello, ${ctx.user}`);
  })
  .derive("user", (ctx) => findUser(ctx.request))
  .get("/me", (ctx) => text(`Hello, ${ctx.user?.name}`));
```

That's the whole point of doing it this way. With a global declaration, TypeScript knows that _some_ middleware sets a user. Here it knows whether a hook set one for _this_ route. So there's nothing to declare, and nothing to keep in sync when you move things around.

## Narrowing with `refine`

Our `/links` route has to check for a user before it does anything. Every route that needs a user would have to do the same, and that's what a hook is for. The obvious way is a `beforeHandler` that returns a 401:

```ts
const app = bartok()
  .derive("user", (ctx) => findUser(ctx.request))
  .beforeHandler((ctx) => {
    if (!ctx.user) return empty({ status: 401 });
  })
  .get("/me", (ctx) => text(`Hello, ${ctx.user?.name}`));
```

It works, but TypeScript didn't learn anything from it. `ctx.user` is still `User | null` in the handler, so we still need the `?.`. And if somebody moves the route above the hook one day, it's open to everyone, and everything compiles.

`refine` is a `derive` for a key that's already there. It gives the key a new value and a narrower type, or it responds instead:

```ts
import { bartok, chain, empty, json } from "bartokjs";
import { createDb } from "./db.ts";
import { findUser, type User } from "./users.ts";

const loggedIn = chain<{ user: User | null }>().refine(
  "user",
  (ctx) => ctx.user ?? empty({ status: 401 }),
);

const app = bartok()
  .decorate("db", createDb())
  .derive("user", (ctx) => findUser(ctx.request))
  .get("/me", (ctx) => (ctx.user ? json(ctx.user) : empty({ status: 401 })))
  .use(loggedIn)
  .get("/links", async (ctx) => json(await ctx.db.links.list(ctx.user.name)));
```

After `loggedIn`, `ctx.user` is a `User`. The `/links` handler uses `ctx.user.name` without a check, and that's what protects it: Move it above `use(loggedIn)`, and it stops compiling, because the user may be `null` there.

So a guard should prove something, and the routes behind it should use what it proved. For something that isn't in the context yet, like a role or a tenant, the guard is a `derive` that responds when the check fails, and the routes read the value from the context and nowhere else.

## Saying what a hook needs

`loggedIn` above isn't a part of the app. It's a [chain](splitting-up-your-app.md), which is a bunch of hooks that you can keep in another file and `use` wherever you want. It reads `ctx.user`, so it has to say that it expects one, and it does that in its type argument: `chain<{ user: User | null }>()`.

Bartok takes your word for what's in there, and checks it where the chain is used:

```ts
// @ts-expect-error: This app has no user for loggedIn to look at
const app = bartok().use(loggedIn);
```

The same goes for a part of your app that lives in its own file. It starts with `bartok<BaseContext & { db: Db }>()` to say that it needs a database, and whoever uses it has to have one. [Splitting up your app](splitting-up-your-app.md) shows how that works.

## Summary

1. The context is typed by the hooks before a route. There's nothing to declare.
2. `decorate` adds a value that's the same for every request, and `derive` adds one that's computed for each request.
3. A route only has what was added before it, at run time and in the types.
4. `refine` narrows a key that's there, like `User | null` to `User`, or responds.
5. A guard that narrows protects the routes that use what it narrowed. A guard that only refuses doesn't.
6. A chain says what it needs in its type argument, and `use` checks it.

<!-- snippets
import { bartok, chain, empty, json, text } from "bartokjs";
import { createDb } from "./db.ts";
import { findUser, type User } from "./users.ts";

const loggedIn = chain<{ user: User | null }>().refine(
  "user",
  (ctx) => ctx.user ?? empty({ status: 401 }),
);
-->
