# Splitting up your app

Sooner or later the file is 500 lines long, and you reach for `express.Router()`, `app.route()` in Hono, or `register` in Fastify. The question that comes with them is always the same: Whose hooks apply to whose routes? In Express and Hono, a router that checks for a login can end up checking the routes that you add after it too, if you mount it without a path. Fastify and Elysia keep a part's hooks to the part, and then you need `fastify-plugin` or `as: "global"` when you want the opposite. In Bartok, **you choose by what you start with: `bartok()` keeps its hooks to itself, and `chain()` and `plugin()` share them.**

## A part of your app

A part of your app is an app. Start it with `bartok()`, in a file of its own if you like, and add it with `use`:

```ts
import { bartok, empty, json, text } from "bartokjs";
import { createDb } from "./db.ts";
import { findUser } from "./users.ts";

const db = createDb();

// This could be in links.ts
const links = bartok()
  .derive("user", (ctx) => findUser(ctx.request) ?? empty({ status: 401 }))
  .get("/", async (ctx) => json(await db.links.list(ctx.user.name)))
  .delete("/{id}", async (ctx) => {
    const removed = await db.links.remove(ctx.params.id, ctx.user.name);
    return empty({ status: removed ? 204 : 404 });
  });

const app = bartok()
  .beforeHandler((ctx) => {
    console.log(ctx.request.method, ctx.request.path);
  })
  .use("/links", links)
  .get("/health", () => text("OK"));
```

The first argument of `use` is a prefix, so the two routes of `links` are `GET /links` and `DELETE /links/{id}`. The prefix is optional: `use(links)` would add them at `/` and `/{id}`.

A prefix is literal text, and it can't have a parameter: `use("/users/{user}", links)` throws. When every route of a part is under a parameter, write the parameter in the routes' own patterns, like `/users/{user}/links`, and use the part without a prefix.

The hooks go one way only:

- **The hooks of `links` stay with its routes.** `/health` comes after the `use`, and it's still open to everyone. There's no `ctx.user` in its handler either.
- **The hooks of `app` that come before the `use` apply to the routes of `links`**, like they apply to any route that comes after them. So a request for `/links` is logged.

## Saying what a part needs

The `links` above takes its database from a variable in the same file. In a file of its own, it would have to import it, and then you can't give it another one in a test. It's better to take it from the context, and for that the part has to say that it expects one:

```ts
import { bartok, empty, json, type BaseContext } from "bartokjs";
import { createDb, type Db } from "./db.ts";
import { findUser } from "./users.ts";

const links = bartok<BaseContext & { db: Db }>()
  .derive("user", (ctx) => findUser(ctx.request) ?? empty({ status: 401 }))
  .get("/", async (ctx) => json(await ctx.db.links.list(ctx.user.name)));

const app = bartok().decorate("db", createDb()).use("/links", links);
```

The type argument of `bartok` is the context that the part starts with. `BaseContext` is what every context has, like the request. Bartok takes your word for it inside the part, and checks it at the `use`. An app that doesn't have a `db` can't use `links`:

```ts
// @ts-expect-error: There's no db in the context
const app = bartok().use("/links", links);
```

A part that says what it needs can be [tested by itself](testing.md), with a fake database.

## Hooks to share

A part keeps its hooks, which is what you want for routes. For hooks that you want to use in several places, there's `chain()`. It has all the hooks and none of the routes, and when you `use` it, its hooks apply to what comes after it, as if you'd written them there:

```ts
import { bartok, chain, empty, text } from "bartokjs";
import { findUser, type User } from "./users.ts";

// This could be in auth.ts
const authenticated = chain().derive(
  "user",
  (ctx) => findUser(ctx.request) ?? empty({ status: 401 }),
);

function only(role: User["role"]) {
  return chain<{ user: User }>().beforeHandler((ctx) => {
    if (ctx.user.role !== role) return empty({ status: 403 });
  });
}

const app = bartok()
  .get("/health", () => text("OK"))
  .use(authenticated)
  .get("/me", (ctx) => text(`Hello, ${ctx.user.name}`))
  .get("/stats", only("admin"), () => text("42 links"));
```

`authenticated` is a chain. `only` is a function that returns one, which is how a chain takes options. Like a part, a chain says what it needs from the context in its type argument: `only` can't be used where there's no user.

You can give a chain to `use`, for all the routes that follow. You can also give it to a single route, between the pattern and the handler, like `only("admin")` above. That's something only a chain can do.

## A few routes with hooks of their own

Sometimes a handful of routes need a hook, and they're not worth a file. `useGroup` is a part that's written in place:

```ts
const app = bartok()
  .get("/health", () => text("OK"))
  .use(authenticated)
  .useGroup("/admin", (group) =>
    group
      .use(only("admin"))
      .get("/stats", () => text("42 links"))
      .get("/users", () => text("3 users")),
  )
  .get("/me", (ctx) => text(`Hello, ${ctx.user.name}`));
```

The group sees everything before it, so `only` finds its user. What the group adds stays in the group, so `/me` isn't for admins only. The prefix is optional.

## Hooks and routes together

There's a third thing to start with, for when you want both: routes of its own, and hooks for whoever uses it. A sign-in is like that. It has a `/login` route, and it puts the user in the context for everybody else:

```ts
import { bartok, plugin, text } from "bartokjs";
import { findUser } from "./users.ts";

// This could be in auth.ts
const auth = plugin()
  .derive("user", (ctx) => findUser(ctx.request))
  .post("/login", () => text("Welcome"));

const app = bartok()
  .use(auth)
  .get("/me", (ctx) => text(`Hello, ${ctx.user?.name ?? "stranger"}`));
```

Using a `plugin()` is like writing its calls where the `use` is. Its routes are added, and its hooks go on applying to the routes after it. A plugin can't be used under a prefix for that reason: `use("/auth", auth)` would move the plugin's routes, and its hooks would still apply to the routes outside `/auth`.

## Which one to start with

|            | What it has      | What `use` does with it                                             |
| ---------- | ---------------- | ------------------------------------------------------------------- |
| `bartok()` | Hooks and routes | Adds its routes. Its hooks stay with its own routes.                |
| `chain()`  | Hooks            | Its hooks apply to the routes that come after.                      |
| `plugin()` | Hooks and routes | Adds its routes, and its hooks apply to the routes that come after. |

Most of the time it's one of the first two: `bartok()` for a part of your app, and `chain()` for hooks. A chain is also the only one that you can give to a single route.

You'll see the word "plugin" used more loosely too, in these docs and elsewhere, for anything that's made to be added to an app. `cookie()` returns a chain, and everybody will still call it a plugin. Where the difference matters, we'll say which one we mean.

## When one route is different

Hooks apply to everything after them, and sometimes one route in the middle wants something else. Say you send a `cache-control` header with every response, and your redirects can be cached for longer than the rest. You could split the routes into groups, but there's a way that doesn't make you move them around. A route can say something about itself, and a hook can read it. That's called meta:

```ts
import { bartok, defineMeta, meta, redirect, text } from "bartokjs";

const maxAge = defineMeta(0);

const app = bartok()
  .afterSerialization((response, ctx) => {
    response.headers.set("cache-control", `max-age=${maxAge.get(ctx)}`);
  })
  .get("/links", () => text("All your links"))
  .get("/{slug}", meta(maxAge, 3600), () => redirect("https://example.com"));
```

`defineMeta` takes the default. `meta(maxAge, 3600)` sets it for a route, and `maxAge.get(ctx)` reads it for the route of the request: `0` for `/links`, and `3600` for `/{slug}`. The hook comes before the routes and can still read it, because Bartok finds the route before it runs any hook.

`meta()` is a chain like any other, so you can also `use` it, for the routes that follow or for a group.

It's tempting to do the same for a login, to protect everything and mark a few routes as public. Meta can do that, but it's not what we'd recommend. A hook that reads meta can refuse a request, but it can't tell TypeScript that there's a user. [Context and types](context-and-types.md#narrowing-with-refine) explains why that matters.

## Summary

1. A part of your app is a `bartok()`, added with `use(part)`, or with `use("/prefix", part)` to put its routes under a prefix. Its hooks stay with its routes.
2. A part says what it needs from the context in its type argument, and `use` checks it.
3. `chain()` is for hooks that you share. Its hooks apply to what comes after the `use`, or to the one route that it's given to.
4. `useGroup` is a part written in place.
5. `plugin()` has routes and shares its hooks.
6. Meta lets a route tell a hook what's different about it.

<!-- snippets
import { bartok, chain, empty, json, text, type BaseContext } from "bartokjs";
import { createDb, type Db } from "./db.ts";
import { findUser, type User } from "./users.ts";

const links = bartok<BaseContext & { db: Db }>().get("/", () =>
  text("All your links"),
);

const authenticated = chain().derive(
  "user",
  (ctx) => findUser(ctx.request) ?? empty({ status: 401 }),
);

function only(role: User["role"]) {
  return chain<{ user: User }>().beforeHandler((ctx) => {
    if (ctx.user.role !== role) return empty({ status: 403 });
  });
}
-->
