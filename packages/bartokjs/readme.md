# Bartok

> A great composer — of type-safe servers

Bartok is a server framework for JavaScript and TypeScript. It's:

- **Type-safe.** The type of an app has the parameters of every route, what each hook adds to the context, and every response that a route can return, with its status. A handler only sees what the hooks before it added, and [a client created from that type](docs/guide/the-typed-client.md) knows the responses of every route, the errors included. Nothing is generated, and there's no global type to declare.
- **Secure by default.** A body has a size limit, and its content type is checked before it's parsed. Keys like `__proto__` are dropped from JSON. Cookies are `HttpOnly`, `Secure`, and `SameSite=Lax` unless you say otherwise, and no header of a proxy is believed until you say that there is one. [Security](docs/guide/security.md#what-you-already-have) lists what you get without setting anything.
- **Performant.** The hooks of each route are put together once, when the app starts, so a request only pays for what its route uses. The request and response objects are thin wrappers around the platform's own APIs. In [the repository's benchmarks](https://github.com/bartokjs/bartokjs/blob/main/tests/realworld/results.md), it's on par with Fastify on Node and with Elysia on Bun.
- **Runtime- and platform-agnostic.** The same app runs on Node, Bun, and Deno, on Cloudflare Workers, AWS Lambda, Fastly Compute, Vercel, and Netlify, on uWebSockets.js, and inside an Express app. Only [the entry](docs/deploying.md) differs.
- **Batteries-included.** Cookies and sessions, CORS and CSRF, static files and uploads, server-sent events and WebSockets, a cache, rate limits, request logs, and tracing all come with it, each in an entry of its own, so a program only loads what it uses. The list is [below](#whats-in-it).

A small app looks like this:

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

[Bartok in five minutes](docs/in-five-minutes.md) is a short tour of routes, hooks, guards, and the typed client.

## Install

```sh
npm install bartokjs
```

It runs on Node 22, 24, and 26, on Bun from 1.5 on, and on Deno. It's ESM only.

This is an early version: Until we hit 1.0, expect breaking changes, missing features, and bugs.

The example above also needs `zod`, or any other library that follows [Standard Schema](https://standardschema.dev). Put it in `app.ts` and run it with the runtime you have:

```sh
node app.ts
bun app.ts
deno run -A app.ts
```

Node runs TypeScript files as they are from 22.18 on. [Getting started](docs/guide/getting-started.md) goes on from there.

## What's in it

- **[Routes](docs/guide/routes.md)** with typed parameters. The most specific pattern wins, whatever the order.
- **[Hooks](docs/guide/hooks.md)** that run before and after a handler, and [put typed values in the context](docs/guide/context-and-types.md).
- **[Bodies, parameters, and queries](docs/guide/reading-the-request.md)** that a schema validates, with limits on what a client can send.
- **[Errors](docs/guide/errors.md)** that are returned and not thrown, so they're in the types.
- **[A typed client](docs/guide/the-typed-client.md)** made from the type of your app, with nothing generated.
- **[Tests](docs/guide/testing.md)** that call the app without a server.
- **[Cookies and sessions](docs/guide/cookies-and-sessions.md)**, and [CORS, CSRF, and security headers](docs/guide/security.md).
- **[Static files, downloads, and uploads](docs/guide/files.md)**, to memory, a disk, or S3.
- **[Server-sent events and WebSockets](docs/guide/realtime.md)**.
- **[A cache](docs/guide/caching.md)** for responses and for values, ETags, and [compression](docs/reference/compress.md).
- **[Request logs, request IDs, and tracing](docs/guide/logs-and-tracing.md)**, and [timeouts and rate limits](docs/guide/timeouts-and-rate-limits.md).
- **[A server](docs/guide/the-server.md)** for Node, Bun, and Deno that shuts down gracefully, and adapters for [Cloudflare Workers, AWS Lambda, Fastly Compute, Vercel, and Netlify](docs/deploying.md).
- **Other handlers, mounted as they are**: [Better Auth, a Hono app, or GraphQL Yoga](docs/recipes/mounting-a-fetch-handler.md), [another server behind a proxy](docs/recipes/in-front-of-another-server.md), or Bartok itself [inside an Express app](docs/recipes/moving-from-express.md).

The package has an entry for each part, so a program only loads what it uses: `bartokjs` is the framework, and `bartokjs/serve`, `bartokjs/client`, `bartokjs/static`, and the others are beside it.

## Documentation

- **[Bartok in five minutes](docs/in-five-minutes.md)** is a short tour, if you'd like to see what it's like before you read anything else.
- **[The guide](docs/README.md)** teaches one concept at a time, each chapter starting from what you know from Express, Fastify, Hono, or Elysia. Start with [Getting started](docs/guide/getting-started.md).
- **[What's it called in Bartok?](docs/whats-it-called-in-bartok.md)** has the names you know from other frameworks, and what to look for here.
- **[Recipes](docs/README.md#recipes)** are for single tasks: mounting a Fetch handler, serving a single-page app, moving from Express a route at a time.
- **[Deploying](docs/deploying.md)** has a page for each platform.
- **[Extending Bartok](docs/README.md#extending-bartok)** is for writing a plugin, a parser, a store, or an adapter.
- **[The reference](docs/reference/README.md)** has every function, every option, and every caveat.
- **[Frequently asked questions](docs/faq.md)**
- **[`llms.txt`](llms.txt)** is for coding agents. It lists every page with a short description, and the ways in which Bartok differs from other frameworks. See [Getting started](docs/guide/getting-started.md#working-with-a-coding-agent) for how to point your agent at it.
- **[The changelog](CHANGELOG.md)** lists each version's changes, with the breaking changes first. Read it before you upgrade. The same notes are on GitHub, as [releases](https://github.com/bartokjs/bartokjs/releases).

All of it is in the package as well: the pages under `docs/`, with `llms.txt` and `CHANGELOG.md` beside them.

## Questions and bug reports

Ask a question or share an idea in [Discussions](https://github.com/bartokjs/bartokjs/discussions). If you found a bug, or the docs are wrong or unclear, [open an issue](https://github.com/bartokjs/bartokjs/issues/new/choose).

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartokjs/graphs/contributors).
- The logo is based on [Hattip](https://github.com/hattipjs/hattip)'s logo, designed by [Aydıncan Ataberk](https://www.aydincanataberk.com/).
