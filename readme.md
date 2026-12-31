# Bartok

> A great composer — of type-safe servers

Bartok is a server framework for JavaScript and TypeScript. It's:

- **Type-safe.** The type of an app has the parameters of every route, what each hook adds to the context, and every response that a route can return, with its status. A handler only sees what the hooks before it added, and [a client created from that type](packages/bartokjs/docs/guide/the-typed-client.md) knows the responses of every route, the errors included. Nothing is generated, and there's no global type to declare.
- **Secure by default.** A body has a size limit, and its content type is checked before it's parsed. Keys like `__proto__` are dropped from JSON. Cookies are `HttpOnly`, `Secure`, and `SameSite=Lax` unless you say otherwise, and no header of a proxy is believed until you say that there is one. [Security](packages/bartokjs/docs/guide/security.md#what-you-already-have) lists what you get without setting anything.
- **Performant.** The hooks of each route are put together once, when the app starts, so a request only pays for what its route uses. The request and response objects are thin wrappers around the platform's own APIs. In [the repository's benchmarks](tests/realworld/results.md), it's on par with Fastify on Node and with Elysia on Bun.
- **Runtime- and platform-agnostic.** The same app runs on Node, Bun, and Deno, on Cloudflare Workers, AWS Lambda, Fastly Compute, Vercel, and Netlify, on uWebSockets.js, and inside an Express app. Only [the entry](packages/bartokjs/docs/deploying.md) differs.
- **Batteries-included.** Cookies and sessions, CORS and CSRF, static files and uploads, server-sent events and WebSockets, a cache, rate limits, request logs, and tracing all come with it, each in an entry of its own, so a program only loads what it uses. [The readme of the package](packages/bartokjs/readme.md#whats-in-it) has the list.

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

[Bartok in five minutes](packages/bartokjs/docs/in-five-minutes.md) is a short tour of routes, hooks, guards, and the typed client.

## Getting started

```sh
npm install bartokjs
```

Bartok runs on Node 22, 24, and 26, on Bun from 1.5 on, and on Deno. [Getting started](packages/bartokjs/docs/guide/getting-started.md) is the first chapter of the guide.

This is an early version: Until we hit 1.0, expect breaking changes, missing features, and bugs.

## Packages

- **[`bartokjs`](packages/bartokjs)** is the framework: routes, hooks, the typed client, the server, and the plugins. [Its readme](packages/bartokjs/readme.md#whats-in-it) lists what's in it.
- **[`@bartokjs/ws`](packages/ws)** adds WebSocket support to a Bartok app, with the same API on Node, Bun, Deno, Cloudflare Workers, and uWebSockets.js.
- **[`@bartokjs/openapi`](packages/openapi)** generates an OpenAPI document for a Bartok app from what its routes declare.
- **[`@bartokjs/uwebsockets`](packages/uwebsockets)** runs a Bartok app on uWebSockets.js.
- **[`@bartokjs/pages`](packages/pages)** is Bartok Pages, a metaframework (think Next.js or React Router) built on top of Bartok and Vite: file-based pages with layouts, data from the server, a head, and client-side navigation. It works with the UI library of your choice, through a renderer.
- **[`@bartokjs/preact`](packages/preact)** and **[`@bartokjs/react`](packages/react)** are the Preact and React renderers for Bartok Pages.

## Documentation

- **[Bartok in five minutes](packages/bartokjs/docs/in-five-minutes.md)** is a short tour, if you'd like to see what it's like before you read anything else.
- **[The guide](packages/bartokjs/docs/README.md)** teaches one concept at a time, each chapter starting from what you know from Express, Fastify, Hono, or Elysia. Start with [Getting started](packages/bartokjs/docs/guide/getting-started.md).
- **[What's it called in Bartok?](packages/bartokjs/docs/whats-it-called-in-bartok.md)** has the names you know from other frameworks, and what to look for here.
- **[Recipes](packages/bartokjs/docs/README.md#recipes)** are for single tasks: mounting a Fetch handler, serving a single-page app, moving from Express a route at a time.
- **[Deploying](packages/bartokjs/docs/deploying.md)** has a page for each platform.
- **[Extending Bartok](packages/bartokjs/docs/README.md#extending-bartok)** is for writing a plugin, a parser, a store, or an adapter.
- **[The reference](packages/bartokjs/docs/reference/README.md)** has every function, every option, and every caveat.
- **[Frequently asked questions](packages/bartokjs/docs/faq.md)**
- **[`llms.txt`](packages/bartokjs/llms.txt)** is for coding agents. It lists every page with a short description, and the ways in which Bartok differs from other frameworks. See [Getting started](packages/bartokjs/docs/guide/getting-started.md#working-with-a-coding-agent) for how to point your agent at it.
- **[The changelog](packages/bartokjs/CHANGELOG.md)** lists each version's changes, with the breaking changes first. Read it before you upgrade. The same notes are on GitHub, as [releases](https://github.com/bartokjs/bartokjs/releases).

The docs are in [`packages/bartokjs/docs`](packages/bartokjs/docs), and they're in the package as well.

## Also in the repository

- **[`examples/starter`](examples/starter)** is the smallest API to start a project from. **[`examples/notes`](examples/notes)** is a small API with users, validation, and errors, which runs on Node, Bun, and Deno, and **[`examples/graphql`](examples/graphql)** is GraphQL Yoga mounted in a Bartok app. **[`examples/cloudflare`](examples/cloudflare)**, **[`examples/vercel`](examples/vercel)**, **[`examples/netlify`](examples/netlify)**, **[`examples/aws-lambda`](examples/aws-lambda)**, and **[`examples/fastly`](examples/fastly)** are one small API with the entry file and the configuration of each platform, to deploy, and **[`examples/uwebsockets`](examples/uwebsockets)** is the same API on uWebSockets.js. **[`examples/pages-node`](examples/pages-node)**, **[`examples/pages-custom-server`](examples/pages-custom-server)**, **[`examples/pages-cloudflare`](examples/pages-cloudflare)**, and **[`examples/pages-fastly`](examples/pages-fastly)** are the same app with pages: on Node, on Bun with the runtime's own server in development, on Cloudflare Workers, and on Fastly Compute. Each is made to be copied out of the repository and run by itself.
- **[`tests/speed`](tests/speed)** compares Bartok with other frameworks on three workloads.
- **[`tests/realworld`](tests/realworld)** is the API of the RealWorld demo app (Conduit) on Bartok, and the same API on Fastify, Hono, and Elysia, which pass the same tests. See [the results](tests/realworld/results.md) for how the four compare in requests a second, memory, and startup time.
- **[`tests/integrations`](tests/integrations)** has Bartok with the libraries that it's meant to be used with: Better Auth, Hono, GraphQL Yoga, Express, pino, and OpenTelemetry among them.
- **[`tests/e2e`](tests/e2e)** runs one app on every platform that can be started locally, or against a deployment.

## Questions and bug reports

Ask a question or share an idea in [Discussions](https://github.com/bartokjs/bartokjs/discussions). If you found a bug, or the docs are wrong or unclear, [open an issue](https://github.com/bartokjs/bartokjs/issues/new/choose).

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) has the setup and the commands.

## License and credits

[MIT license](LICENSE).

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartokjs/graphs/contributors).
- The logo is based on [Hattip](https://github.com/hattipjs/hattip)'s logo, designed by [Aydıncan Ataberk](https://www.aydincanataberk.com/).
