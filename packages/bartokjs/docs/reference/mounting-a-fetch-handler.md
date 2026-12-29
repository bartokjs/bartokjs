# Mounting a Fetch handler

Many of the things that a server needs come as a function that takes a `Request` and returns a `Response`: an authentication library, tRPC, GraphQL Yoga, an app that was written with another framework. `mount()` turns such a function into an app, which you `use` at the path where its requests should go.

```ts
import { bartok, json, mount } from "bartokjs";
import { auth } from "./auth.ts"; // Better Auth

const app = bartok()
  .use("/api/auth", mount(auth.handler, { stripPrefix: false }))
  .derive("session", (ctx) =>
    auth.api.getSession({ headers: [...ctx.request.headers] }),
  )
  .get("/me", (ctx) =>
    ctx.session
      ? json({ email: ctx.session.user.email })
      : json({ message: "Sign in first" }, { status: 401 }),
  );
```

- **It's an app with a single route,** which matches every method and every path under the prefix where you use it. So the hooks before the `use` run for it (CORS, a guard, an `afterSerialization` hook that adds a header), and a route of the outer app with a more specific pattern wins over it. When it's used without a prefix, it receives the requests that no other route matches. The `afterHandler` hooks don't run, because the handler returns a `Response`.
- **The handler receives its paths without the prefix,** which is what most handlers expect: Used under `/api`, it sees `/users` for `/api/users`, and `/` for `/api`. `stripPrefix: false` passes the whole path on. Use it for a handler that's configured with the path where it's served, and that builds its links from that path: Better Auth with its `basePath` (`/api/auth` by default), or a Hono app with `basePath()`.
- **The handler's `Request` is created from Bartok's request:** its scheme and host, the path that it was routed by (so `/api/x/../users` arrives as `/users`), the query string as it was sent, the headers, the signal, and the body. A request whose `Host` header isn't a valid host has no URL. Bartok responds to it with a 400, and doesn't call the handler.
- **A hook can set a header on any response that the handler returns,** including a response whose headers the platform doesn't allow to be changed. On Node and Deno, those are the responses that `Response.redirect()` and `fetch()` return, so a redirect, and a response that a proxy passes on. Bartok creates such a response again, with the same body, before the first hook receives it. The same applies to a route that returns one.
- **The handler reads the body.** A mount has to come before any body parser: A body that was already read can't be passed on, and such a request is an error that says so.
- **The route's context is the handler's second argument,** in case the handler needs something from it: `mount<Ctx>((request, ctx) => …)`. A Hono app takes its `Bindings` there, so `mount(hono.fetch)` gives it the context as `c.env`.
- **Passing a request's headers to a library.** `ctx.request.headers` has the methods of the Fetch API's `Headers` that a library reads with, but it isn't a `Headers` object, and its type isn't assignable to `Headers`. `[...ctx.request.headers]` is a list of pairs, which you can create a `Headers` object from, and which `auth.api.getSession` above accepts.
- **The cost** depends on the runtime. On Bun and Deno, the handler receives the platform's own request, or one that's created from it when the path changes, and the conversion is a small part of a request. On Node, a `Request` has to be created and the `Response` read back, which costs more than everything else that's done for a small request. Compared to what such a handler usually does (a database query, a password hash), it's small. If a route is called very often, write it as a Bartok route instead.

## Declaring the routes of a mounted handler

An app can't know the routes of a mounted handler: For the route hooks, CORS, and the typed client, a mount is a single route that accepts everything. When you know the routes, you can declare them. The object that `mount()` returns has a handler that you can use in an ordinary route:

```ts
import { bartok, mount, takes, type JsonResponse } from "bartokjs";

const users = mount(honoApp.fetch);

const api = bartok()
  .get(
    "/users/{id}",
    users.answers<JsonResponse<User> | JsonResponse<Problem, 404>>(),
  )
  .post("/users", takes<NewUser>(), users.answers<JsonResponse<User, 201>>())
  .delete("/users/{id}", loggedIn, users.handler);

const app = bartok().use("/api", api);
```

- **`handler`** is a handler like any other, so its route can have everything that a route can have: its own chain, meta, CORS options. A path that you didn't declare gets the app's 404, and a method that you didn't declare gets its 405 with an `Allow` header. The mounted handler isn't called for either. The prefix that's stripped is everything that the route was mounted under, here `/api`.
- **`answers<Responses>()`** is the same handler with a claim about the route's responses, and the chain **`takes<Body>()`** declares what a client has to send. The typed client trusts both: `client.post("/api/users", { body })` requires a `NewUser`, and returns a `User` for a 201. Nothing verifies these claims, as nothing verifies any type that you give Bartok. The body is sent as JSON unless you name a content type as the second type argument: `takes<SentBytes, "image/*">()`.

## GraphQL

There's no GraphQL plugin, and you don't need one: The server of [GraphQL Yoga](https://the-guild.dev/graphql/yoga-server) is a Fetch handler.

```ts
import { bartok, mount, type BaseContext } from "bartokjs";
import { createYoga } from "graphql-yoga";

const yoga = createYoga<{ user: User | null }>({
  schema,
  graphqlEndpoint: "/graphql",
});

const app = bartok()
  .derive("user", (ctx) => userOf(ctx.request))
  .use(
    "/graphql",
    mount<BaseContext & { user: User | null }>(yoga.fetch, {
      stripPrefix: false,
    }),
  );
```

- **The values that the app's hooks add to the context become the resolvers' context.** Yoga merges its second argument into its own context, and the mount passes the route's context there. The type parameter of `mount` declares what the handler receives, and it's checked: Without the `derive` above, this doesn't compile.
- **`request` in a resolver is Yoga's.** It's the `Request` that the mount created, and not Bartok's request, because Yoga puts its own request under that name. So give Yoga's type parameter only what the resolvers use, and not the route's whole context.
- **Yoga is configured with the path where it's served** (`graphqlEndpoint`), and the mount leaves the path unchanged, so that the GraphiQL page sends its queries to the right URL. With `graphqlEndpoint: "/"`, the mount can strip the prefix instead.
- **A subscription is sent as server-sent events**, each event as soon as it's produced.

[examples/graphql](https://github.com/bartokjs/bartokjs/tree/latest/examples/graphql) is a complete program that does the same.

## Creating the `Request` yourself

On Node, most of a mount's cost is creating the `Request`, and about half of that is the `Request`'s signal, which tells the handler that the client disconnected. For a library that does real work for each request, such as Better Auth, that's a few percent, and not worth acting on. For a small app that's mounted as it is and called very often, it can make a difference of a third more requests per second. `toRequest` is for that case: It creates the `Request` that the handler receives, in place of `request.toWebRequest(path)`.

```ts
import { bartok, mount } from "bartokjs";
import type {} from "bartokjs/node";
import { NodeRequest } from "srvx/node";

const app = bartok().use(
  "/hono",
  mount(hono.fetch, {
    stripPrefix: false,
    toRequest: (request, path) =>
      request.adapter.name === "node-http"
        ? new NodeRequest(request.adapter)
        : request.toWebRequest(path),
  }),
);
```

This example uses the request class of [srvx](https://srvx.h3.dev) for Node. Its objects are compatible with `Request`, and they only read Node's request when something accesses them. Such an object creates its signal when the handler first reads it, so a handler that never reads the signal doesn't pay for one. Bartok doesn't have such a class of its own.

- **`path` is the path that the handler should see,** without the prefix unless `stripPrefix` is `false`. A request that takes its URL from Node's request, as this one does, can't be given a different path. That's why the mounted app is configured with the path where it's served (`basePath("/hono")`), and the prefix isn't stripped.
- **Whatever such an object can't do is between that object and the handler.** This one isn't a `Request` for Node itself: `new Request(request)` fails for it, and so does a handler that copies its request that way.
- **Everything else works as it does without the option:** A request whose `Host` isn't a valid host gets a 400, and a body that was already read is an error.
