# Bartok

<!-- TODO(fatih): The pitch. What stands here until then is the top of the readme as it was. -->

> A great composer (of type-safe servers).

Bartok is an HTTP framework for Node, Bun and Deno. An app is a chain of hooks and routes, and the type of the chain carries what the chain knows: what each hook has put in the context, the parameters of each pattern, and every response that a route can answer with, down to its status. So a handler sees the context that the hooks before it made and nothing else, and a client that is made from the type of the app sees the responses that each route has. Nothing is written down a second time, and no global type is changed.

```ts
import { bartok, json, parseJson, text } from "bartokjs";
import { serve } from "bartokjs/serve";
import { z } from "zod";

const NewNote = z.object({ title: z.string().min(1) });

const app = bartok()
  .get("/", () => text("Hello"))
  .get("/notes/{id}", (ctx) => json({ id: ctx.params.id }))
  .post("/notes", parseJson(NewNote), (ctx) =>
    json({ title: ctx.body.title }, { status: 201 }),
  );

serve(app);
```

What it is after:

- **Types that are true.** `ctx.params.id` is there because the pattern has `{id}`, and `ctx.body.title` is a string because the schema says so. A route that answers with a 201 and a 422 has those two in its type, with their bodies, and the client has them too.
- **Care with what strangers send.** A JSON body has a size limit and has to say that it is JSON before it is parsed, and keys that could change a prototype are left out. A form has limits while it is read. Cookies are `Secure`, `HttpOnly` and `SameSite=Lax` unless told otherwise. A path is brought to one form before a route is looked for.
- **A request pays for what its route uses.** The hooks of every route are put together once, when the handler is made. On Node the request is Node's own, and no Fetch `Request` is made of it unless something asks for one.

## Install

```sh
npm install bartokjs
```

It runs on Node 22, 24 and 26, on Bun from 1.5 on, and on Deno. It's ESM only.

The example above also needs `zod`, or any other library that follows [Standard Schema](https://standardschema.dev). Put it in `app.ts` and run it with the runtime you have:

```sh
node app.ts
bun app.ts
deno run -A app.ts
```

Node runs TypeScript files as they are from 22.18 on. [Getting started](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/getting-started.md) goes on from there.

## What's in it

- **[Routes](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/routes.md)** with typed parameters. The most specific pattern wins, whatever the order.
- **[Hooks](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/hooks.md)** that run before and after a handler, and [put typed values in the context](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/context-and-types.md).
- **[Bodies, parameters and queries](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/reading-the-request.md)** that a schema validates, with limits on what a client can send.
- **[Errors](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/errors.md)** that are returned and not thrown, so they're in the types.
- **[A typed client](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/the-typed-client.md)** made from the type of your app, with nothing generated.
- **[Tests](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/testing.md)** that call the app without a server.
- **[Cookies and sessions](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/cookies-and-sessions.md)**, and [CORS, CSRF and security headers](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/security.md).
- **[Static files, downloads and uploads](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/files.md)**, to memory, a disk, or S3.
- **[Server-sent events and WebSockets](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/realtime.md)**.
- **[A cache](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/caching.md)** for responses and for values, and ETags.
- **[Request logs, request IDs and tracing](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/logs-and-tracing.md)**, and [timeouts and rate limits](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/timeouts-and-rate-limits.md).
- **[A server](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/the-server.md)** for Node, Bun and Deno that shuts down gracefully, and adapters for [Cloudflare Workers, AWS Lambda, Fastly Compute, Vercel, Netlify and Deno Deploy](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/deploying.md).
- **Other handlers, mounted as they are**: [Better Auth, a Hono app, GraphQL Yoga](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/recipes/mounting-a-fetch-handler.md), [another server behind a proxy](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/recipes/in-front-of-another-server.md), or Bartok itself [inside an Express app](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/recipes/moving-from-express.md).

The package has an entry for each part, so a program only loads what it uses: `bartokjs` is the framework, and `bartokjs/serve`, `bartokjs/client`, `bartokjs/static` and the others are beside it.

## Documentation

- **[The guide](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/README.md)** teaches one concept at a time, each chapter starting from what you know from Express, Fastify, Hono or Elysia. Start with [Getting started](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/guide/getting-started.md).
- **[What's it called in Bartok?](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/whats-it-called-in-bartok.md)** has the names you know from other frameworks, and what to look for here.
- **[Recipes](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/README.md#recipes)** are for single tasks: mounting a Fetch handler, serving a single-page app, moving from Express a route at a time.
- **[Deploying](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/deploying.md)** has a page for each platform.
- **[Extending Bartok](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/README.md#extending-bartok)** is for writing a plugin, a parser, a store or an adapter.
- **[The reference](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/reference/README.md)** has every function, every option, and every caveat.
- **[Frequently asked questions](https://github.com/bartokjs/bartok/blob/main/packages/bartok/docs/faq.md)**

All of it is in the package as well, under `docs/`.

## Other packages

- [`@bartokjs/ws`](https://github.com/bartokjs/bartok/tree/main/packages/ws): WebSockets, on Node, Bun, Deno, Cloudflare Workers and uWebSockets.js
- [`@bartokjs/uwebsockets`](https://github.com/bartokjs/bartok/tree/main/packages/uwebsockets): Bartok on uWebSockets.js

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartok/graphs/contributors).
