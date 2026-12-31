# Bartok in five minutes

Bartok is a server framework for JavaScript and TypeScript. This page is a short tour for someone who has built a server with Express, Fastify, Hono, or Elysia. It has five parts, and each part links to the chapters of [the guide](README.md) that explain it in full.

```sh
npm install bartokjs
```

## 1. An app is a chain of routes

```ts
import { bartok, json, parseJson, text } from "bartokjs";
import { serve } from "bartokjs/serve";
import { z } from "zod";

const NewLink = z.object({ url: z.url(), slug: z.string().min(3) });

const app = bartok()
  .get("/", () => text("Hello"))
  .get("/links/{slug}", (ctx) => json({ slug: ctx.params.slug }))
  .post("/links", parseJson(NewLink), (ctx) =>
    json({ slug: ctx.body.slug, url: ctx.body.url }, { status: 201 }),
  );

serve(app);
```

Save it as `app.ts` and run it with `node app.ts`, `bun app.ts`, or `deno run -A app.ts`. Node runs TypeScript files as they are from version 22.18 on.

- **A parameter is written with braces**, and TypeScript infers `ctx.params.slug` from the pattern.
- **The most specific route wins**, whatever the order of the routes.
- **`parseJson(NewLink)` reads and validates the body**, with any schema library that implements Standard Schema. `ctx.body` has the schema's output type. A body that doesn't fit the schema gets a 422, and the handler doesn't run.
- **A handler returns its response**: `json()`, `text()`, `html()`, `empty()`, a file, or a stream. The type of a route has every response that it can return, with its status.

See [Routes](guide/routes.md), [Responses](guide/responses.md), and [Reading the request](guide/reading-the-request.md) for the details.

## 2. Hooks put typed values in the context

```ts
import { bartok, empty, json } from "bartokjs";
import { createDb } from "./db.ts";
import { findUser } from "./users.ts";

const app = bartok()
  .decorate("db", createDb())
  .derive("user", (ctx) => findUser(ctx.request))
  .get("/me", (ctx) => (ctx.user ? json(ctx.user) : empty({ status: 401 })));
```

- **`decorate` adds a value that's the same for every request.** `derive` adds one that's computed for each request, and it can be `async`.
- **The context's type follows the chain.** After `derive("user", …)`, every later hook and handler has `ctx.user`, with the type that the function returns. There's no global type to declare.
- **A hook applies to the routes that come after it.** A route above the `derive` has no `ctx.user`, and it doesn't compile if it reads one. The next part shows how to limit a hook to a group of routes.

Hooks run after the handler too. `afterHandler` gets the response while its body is still your object. `afterSerialization` gets the response as it's sent. `onError` gets what was thrown, and `onCleanup` always runs. When one hook needs both sides of the handler, `wrap` runs before it and returns the hooks that run after it, so they share its variables:

```ts
const timed = chain().wrap((ctx) => {
  const start = performance.now();

  return {
    afterSerialization(response) {
      const ms = Math.round(performance.now() - start);
      console.log(ctx.request.path, response.status, `${ms} ms`);
    },
  };
});
```

There's no `next()` to call or to forget. See [Hooks](guide/hooks.md) and [Context and types](guide/context-and-types.md) for the details.

## 3. A guard narrows a type

```ts
import { bartok, chain, empty, json, text } from "bartokjs";
import { createDb } from "./db.ts";
import { findUser, type User } from "./users.ts";

const loggedIn = chain<{ user: User | null }>().refine(
  "user",
  (ctx) => ctx.user ?? empty({ status: 401 }),
);

export const app = bartok()
  .decorate("db", createDb())
  .derive("user", (ctx) => findUser(ctx.request))
  .useGroup((group) =>
    group
      .use(loggedIn)
      .get("/links", async (ctx) =>
        json(await ctx.db.links.list(ctx.user.name)),
      )
      .delete("/links/{id}", async (ctx) => {
        const removed = await ctx.db.links.remove(ctx.params.id, ctx.user.name);

        return removed
          ? empty()
          : json({ error: "link_not_found" }, { status: 404 });
      }),
  )
  .get("/", (ctx) => text(ctx.user ? `Hello, ${ctx.user.name}` : "Hello"));
```

- **`refine` gives a key a narrower type, or it responds instead.** After `loggedIn`, `ctx.user` is a `User`, and the handlers read `ctx.user.name` without a check.
- **`useGroup` limits hooks to a group of routes.** The group starts with the app's context, so `loggedIn` finds its `user`. The guard stays in the group. The `/` route comes after the group, and it's open to everyone.
- **A route that's moved out of the group stops compiling**, because `ctx.user` can be `null` there. A guard that only returns a 401 from a `beforeHandler` hook would leave that route open, and everything would compile.
- **A chain declares what it needs in its type argument**, and `use` checks it. Using `loggedIn` in an app that has no `user` is a type error.
- **The guard's 401 is in the type of every route behind it.**

A group isn't the only way to choose a guard's routes. `useGroup("/admin", …)` gives the group's routes a prefix. A single route takes a chain between its pattern and its handler, as in `.get("/links", loggedIn, handler)`. A group that's large enough for a file of its own is another app, with its own hooks, and the main app adds it with `use(links)`, or with `use("/links", links)` to put its routes under a prefix.

See [Narrowing with `refine`](guide/context-and-types.md#narrowing-with-refine) and [Splitting up your app](guide/splitting-up-your-app.md) for the details.

## 4. The client knows every response

An error that you expect is a response that you return, like the 404 above. So a route's type has all of its responses, and a client can be typed by the app. Say the app above is in `server.ts`:

```ts
import { createClient } from "bartokjs/client";
import type { app } from "./server.ts";

const client = createClient<typeof app>({
  baseUrl: "https://example.com",
});

const result = await client.delete("/links/{id}", { params: { id: "42" } });

if (result.status === 204) {
  console.log("Deleted");
} else if (result.status === 404) {
  // { error: string }
  console.log(result.body.error);
} else if (result.status === 401) {
  // The guard's response: The handler never returns it
  console.log("Sign in first");
}
```

- **Nothing is generated.** `import type` brings in the app's type and none of its code.
- **A request that doesn't fit the route doesn't compile**: a typo in the pattern, a missing parameter, a body of the wrong type.
- **The client doesn't throw for a 404 or a 500.** You check the `status`, and the `body` has the type that goes with it.
- **What's thrown is a bug.** It goes to the `onError` hooks, and the client gets a 500 if none of them responds.

See [Errors](guide/errors.md) and [The typed client](guide/the-typed-client.md) for the details.

## 5. The same app runs everywhere, and the rest is included

- **Runtimes and platforms.** The same app runs on Node, Bun, and Deno, on Cloudflare Workers, AWS Lambda, Fastly Compute, Vercel, and Netlify, on uWebSockets.js, and inside an Express app. Only the entry file differs. See [Deploying](deploying.md) for a page on each platform.
- **Batteries.** Cookies and sessions, CORS and CSRF, static files and uploads, server-sent events and WebSockets, a cache, rate limits, request logs, and tracing come with the package. Each has an entry of its own, such as `bartokjs/cors`, so a program only loads what it uses.
- **Safe defaults.** A body has a size limit, and its content type is checked before it's parsed. Keys like `__proto__` are dropped from JSON. Cookies are `HttpOnly`, `Secure`, and `SameSite=Lax` by default, and a proxy's headers aren't trusted until you configure the trusted proxies. See [Security](guide/security.md#what-you-already-have) for the list.
- **Speed.** The hooks of each route are put together once, when the app starts, so a request only pays for what its route uses. In [the repository's benchmarks](https://github.com/bartokjs/bartokjs/blob/main/tests/realworld/results.md), Bartok is on par with Fastify on Node and with Elysia on Bun.
- **Tests without a port.** An app's Fetch handler is a function that takes a `Request` and returns a `Response`, so a test calls it without a server. See [Testing](guide/testing.md) for an example.
- **Splitting up.** An app can `use` another app, a chain of hooks, or a plugin with both. Another app's routes can go under a prefix, as in `use("/links", links)`. A route can also declare something about itself for a hook to read, such as a body limit or a cache time. That's called meta. See [Splitting up your app](guide/splitting-up-your-app.md) for both.

Beside the core, [`@bartokjs/openapi`](https://github.com/bartokjs/bartokjs/tree/main/packages/openapi) makes an OpenAPI document from what the routes declare, [`@bartokjs/ws`](https://github.com/bartokjs/bartokjs/tree/main/packages/ws) adds WebSockets, and [Bartok Pages](https://github.com/bartokjs/bartokjs/tree/main/packages/pages) is a metaframework built on top of Bartok and Vite, with React or Preact.

## Where to go next

- [Getting started](guide/getting-started.md) is the first chapter of the guide.
- [What's it called in Bartok?](whats-it-called-in-bartok.md) has the names you know from other frameworks, and what to look for here.
- [The examples](https://github.com/bartokjs/bartokjs/tree/latest/examples) are small apps that you can copy and run.
- [Frequently asked questions](faq.md)

<!-- snippets
import { chain } from "bartokjs";
-->
