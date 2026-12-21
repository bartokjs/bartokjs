# Mounting a Fetch handler

A lot of what a server needs these days comes as a function that takes a `Request` and returns a `Response`: an auth library, a GraphQL server, tRPC, an app that somebody wrote with Hono. In Express, each of those needs an adapter of its own. In Bartok, `mount()` turns any such function into an app that you can `use` like the others.

```ts
import { bartok, mount, text } from "bartokjs";

function echo(request: Request): Response {
  const { pathname } = new URL(request.url);
  return new Response(`${request.method} ${pathname}`);
}

const app = bartok()
  .get("/", () => text("Hello"))
  .use("/echo", mount(echo));
```

`GET /echo/reports` gets "GET /reports". Two things to notice:

- **The handler gets its paths without the prefix.** That's what most of them expect. `stripPrefix: false` gives it the whole path, for a handler that's configured with its own base path.
- **It's one route that takes everything** under the place where it's used, whatever the method. The hooks before the `use` run for it, so your CORS, your logger, and your guards apply. A route of your own that's more specific still wins.

## Better Auth

[Better Auth](https://better-auth.com) is the kind of library that you shouldn't write yourself. Its handler is mounted where its `basePath` says, which is `/api/auth` unless you change it, and it expects the whole path:

```ts
import { bartok, json, mount } from "bartokjs";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

const auth = betterAuth({
  baseURL: "http://localhost:3000",
  secret: process.env.AUTH_SECRET,
  // Use your real database here
  database: memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
  }),
  emailAndPassword: { enabled: true },
});

const app = bartok()
  .use("/api/auth", mount(auth.handler, { stripPrefix: false }))
  .derive("session", (ctx) =>
    auth.api.getSession({ headers: [...ctx.request.headers] }),
  )
  .get("/me", (ctx) =>
    ctx.session
      ? json({ email: ctx.session.user.email })
      : json({ error: "Sign in first" }, { status: 401 }),
  );
```

The `derive` is how the rest of your app learns who's signed in. `ctx.request.headers` isn't a `Headers` object, but spreading it gives the list of pairs that a `Headers` is made from, and that's what Better Auth takes.

From here, a guard is the usual one: a [`refine`](../guide/context-and-types.md#narrowing-with-refine) that narrows the session to one that exists, or responds with a 401.

If your server is behind a proxy, Better Auth builds its links and decides whether its cookies are secure from the URL of the request. That URL is only right when the server [knows about the proxy](../guide/going-live.md#behind-a-proxy).

## A Hono app

An app that's written with Hono has a `fetch` function, and that's all `mount` needs:

```ts
import { bartok, mount, text } from "bartokjs";
import { Hono } from "hono";

const hono = new Hono()
  .get("/", (c) => c.text("The root of the Hono app"))
  .get("/users/:id", (c) => c.json({ id: c.req.param("id") }));

const app = bartok()
  .get("/", () => text("Bartok"))
  .use("/hono", mount(hono.fetch));
```

The Hono app keeps its own routes, its own middleware, and its own 404: `GET /hono/nope` gets Hono's "404 Not Found", not Bartok's. The hooks before the `use` run in front of all of it. And since the most specific route wins, a route that you add to the Bartok app under `/hono` takes precedence over the mounted app's route for the same path.

## GraphQL

There's no GraphQL plugin, because [GraphQL Yoga](https://the-guild.dev/graphql/yoga-server) is a Fetch handler already:

<!-- snippet: skip -->

```ts
import { bartok, mount, type BaseContext } from "bartokjs";
import { createSchema, createYoga } from "graphql-yoga";
import { findUser, type User } from "./users.ts";

const yoga = createYoga<{ user: User | null }>({
  graphqlEndpoint: "/graphql",
  schema: createSchema({
    typeDefs: /* GraphQL */ `
      type Query {
        me: String
      }
    `,
    resolvers: {
      Query: {
        me: (_parent, _args, context) => context.user?.name ?? null,
      },
    },
  }),
});

const app = bartok()
  .derive("user", (ctx) => findUser(ctx.request))
  .use(
    "/graphql",
    mount<BaseContext & { user: User | null }>(yoga.fetch, {
      stripPrefix: false,
    }),
  );
```

The second argument that a mounted handler gets is the context of the route. Yoga merges it into the context of its resolvers, so what your hooks found is there: `context.user` above comes from the `derive`. The type argument of `mount` says what the handler expects, and it's checked. Take the `derive` out, and the `use` doesn't compile.

## Good to know

- **Mount before any body parser.** A body can be read once, and the mounted handler will want to read it.
- **`afterHandler` hooks don't see these responses.** A `Response` isn't a typed response. `afterSerialization` hooks do, so that's where headers are added.
- **The typed client sees one route that takes anything.** It can't know what's inside. If you know the routes, you can declare them one by one, with `mount(handler).answers<...>()`. The [reference](../reference/mounting-a-fetch-handler.md#declaring-the-routes-of-a-mounted-handler) shows how.
- **On Node, a mount costs more than a route.** A `Request` has to be made for the handler, and its `Response` read back. Next to what an auth library does for a request, that's nothing. For a small route that's called very often, write it as a Bartok route.
