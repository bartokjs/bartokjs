# Mounting a Fetch handler

Much of what a server needs comes as a function that takes a `Request` and answers with a `Response`: an authentication library, tRPC, GraphQL Yoga, an app that was written with another framework. `mount()` makes an app of such a function, to use where its requests are to go.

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

- **It is an app with one route,** for every method and every path under the place where it is used. So the hooks before the `use` run for it (CORS, a guard, an `afterSerialization` that adds a header), and a route of the using app with a more exact pattern is asked first. Used without a prefix, it is given what no other route takes. The `afterHandler` hooks do not run: what the handler answers is a `Response`.
- **The handler is given its paths without the prefix,** which is what most of them expect: used under `/api`, it sees `/users` for `/api/users`, and `/` for `/api`. `stripPrefix: false` gives it the whole path. That is for a handler that is told where it is served, and makes its links from that: Better Auth with its `basePath` (`/api/auth` unless told), a Hono app with `basePath()`.
- **The request is what Bartok's request says of itself:** its scheme and host, the path that it was routed by (so `/api/x/../users` arrives as `/users`), the query string as it came, the headers, the signal, and the body. A request whose `Host` header is no host has no URL, and is answered with a 400 without the handler being asked.
- **A hook can set a header of whatever it answers,** also of a response whose headers the platform does not let change: on Node and Deno those are what `Response.redirect()` and `fetch()` give, so a redirect, and what a proxy passes on. Such a response is made again, with the same body, before the first hook is given it. The same holds for a route that returns one.
- **The body is the handler's to read.** A mount comes before any body parser: a body that was read already cannot be given again, and such a request is an error that says so.
- **The context of the route is the handler's second argument,** for what it needs of it: `mount<Ctx>((request, ctx) => …)`. A Hono app takes its `Bindings` there, so `mount(hono.fetch)` gives it the context as `c.env`.
- **The headers of a request for a library.** `ctx.request.headers` has what a library reads of the Fetch API's `Headers`, but it is not one, and it does not pass for one in a type. `[...ctx.request.headers]` is a list of pairs, which is what a `Headers` is made of, and what `auth.api.getSession` above takes.
- **What it costs** depends on the runtime. On Bun and Deno the handler is given the platform's own request, or one that is made of it when the path changes, and the crossing is a small part of a request. On Node a `Request` has to be made and the `Response` read back, which costs more than everything else that is done for a small request. Next to what such a handler usually does (a query, a hash of a password) it is little. A route that is asked very often is better written as a route.

## Saying the routes of what is mounted

An app cannot know the routes of such a handler: to the route hooks, to CORS and to the typed client a mount is one route that takes everything. Where the routes are known, they can be said. What `mount()` returns has the handler for a route of an ordinary app:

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

- **`handler`** is a handler like any other, so its route can have what any route has: a chain of its own, meta, the options of CORS. A path that was not said is the app's 404, and a method that was not is its 405 with an `Allow` header: the mounted handler is not asked. The prefix that is left out is everything that the route was put under, here `/api`.
- **`answers<Responses>()`** is the same handler with a claim of what the route answers, and the chain **`takes<Body>()`** says what a client has to send. The typed client believes both: `client.post("/api/users", { body })` wants a `NewUser` and gives a `User` for a 201. Nothing checks them, as nothing checks any type that Bartok is told. The body is sent as JSON unless a content type is named second: `takes<SentBytes, "image/*">()`.

## GraphQL

There is no GraphQL plugin, and none is needed: the server of [GraphQL Yoga](https://the-guild.dev/graphql/yoga-server) is a function of the Fetch API.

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

- **What the hooks of the app make is the context of a resolver**: Yoga takes what it is given as a second argument into its context, and the mount gives it the context of the route. The type parameter of `mount` says what the handler is given, and it is checked: without the `derive` above, this does not compile.
- **`request` in a resolver is Yoga's**, the `Request` that the mount made, and not Bartok's: Yoga puts its own under that name. So say in Yoga's type parameter what the resolvers use, and not the whole context of the route.
- **Yoga is told where it is served** (`graphqlEndpoint`), and the mount leaves the path as it is, so that the page of GraphiQL asks the right place. With `graphqlEndpoint: "/"` the mount can strip the prefix instead.
- **A subscription is sent as server-sent events**, each as it is made.

The same in a whole program: [examples/graphql](https://github.com/bartokjs/bartok/tree/main/examples/graphql).

## A request of another making

On Node, most of what a mount costs is the `Request`. For a library that does real work for each request, such as Better Auth, that is a few percent, and nothing to act on. For a small app that is mounted as it is and asked very often it can be a third more requests a second. `toRequest` is for that case: it makes the `Request` that the handler is given, in place of `request.toWebRequest(path)`.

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

This one is the request of [srvx](https://srvx.h3.dev) for Node: an object that passes for a `Request` and reads Node's request when something asks. Bartok has none of its own.

- **`path` is the path that the handler is to see,** without the prefix unless `stripPrefix` is `false`. A request that takes its URL from Node's, as this one does, cannot be given another path: what is mounted is told where it is served (`basePath("/hono")`), and the prefix is not stripped.
- **What such an object cannot do is between it and the handler.** This one is no `Request` to Node itself: `new Request(request)` fails for it, and with that a handler that copies its request that way.
- **The rest is as without the option:** a request whose `Host` is no host is a 400, and a body that was read already is an error.
