# Bartok

Bartok is a server framework for JavaScript and TypeScript. It's type-safe, secure by default, performant, runtime- and platform-agnostic, and batteries-included.

This documentation has a tour, a guide, recipes, and a reference. If you're new to Bartok, start with the tour, and then read the guide in order. For an app with pages, see [Bartok Pages](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/README.md), a metaframework built on top of Bartok.

## Start here

- [Bartok in five minutes](in-five-minutes.md): a tour of routes, hooks, guards, and the typed client
- [Starting a project with a coding agent](starting-with-a-coding-agent.md): a prompt for your agent, and what the agent does with it

## The guide

One concept at a time, each starting from what you know from Express, Fastify, Hono, or Elysia. Read it in order the first time. Every chapter also stands alone.

- [Getting started](guide/getting-started.md): installing Bartok, and your first app
- [Routes](guide/routes.md): patterns, parameters, and which route wins
- [Responses](guide/responses.md): `json`, `text`, redirects, and why a response has a type
- [Reading the request](guide/reading-the-request.md): bodies, parameters, the query, and schemas
- [Hooks](guide/hooks.md): what runs before and after a handler, and in which order
- [Context and types](guide/context-and-types.md): putting things in `ctx`, with types that follow
- [Errors](guide/errors.md): what you return, what you throw, and what the client sees
- [Splitting up your app](guide/splitting-up-your-app.md): apps, chains, plugins, and prefixes
- [The typed client](guide/the-typed-client.md): calling your routes with their types
- [Testing](guide/testing.md): requests without a server, and with one
- [Cookies, sessions, and signing in](guide/cookies-and-sessions.md)
- [Security](guide/security.md): CORS, CSRF, headers, and what a proxy changes
- [Files](guide/files.md): static files, downloads, and uploads
- [Realtime](guide/realtime.md): server-sent events and WebSockets
- [Caching](guide/caching.md): responses, values, and 304s
- [Logs, request IDs, and tracing](guide/logs-and-tracing.md)
- [Timeouts and rate limits](guide/timeouts-and-rate-limits.md)
- [The server](guide/the-server.md): `serve()`, graceful shutdown, HTTPS
- [Going live](guide/going-live.md): proxies, containers, and platforms without a server

## Coming from another framework

- [What's it called in Bartok?](whats-it-called-in-bartok.md): the names you know, and what to look for here
- [Moving from Express, a route at a time](recipes/moving-from-express.md)

## Recipes

- [Mounting a Fetch handler](recipes/mounting-a-fetch-handler.md): Better Auth, a Hono app, GraphQL Yoga
- [Putting your app in front of another server](recipes/in-front-of-another-server.md): `proxy()`, with your hooks before it
- [Serving a single-page app](recipes/serving-a-single-page-app.md): the fallback, cache headers, compressed files
- [Uploads that go straight to the bucket](recipes/uploads-straight-to-the-bucket.md): a presigned URL, and `s3Storage()` for the file afterwards
- [Dates, sets, and other things that JSON loses](recipes/dates-sets-and-other-things-json-loses.md): a codec for the server and the typed client
- [One address, several formats or languages](recipes/content-negotiation.md): `negotiate()` and `acceptLanguage()`
- [A faster route matcher](recipes/a-faster-route-matcher.md): compiled routes, at the start or at build time
- [An API reference page with Scalar or Swagger UI](recipes/an-api-reference-page.md): a page for the document of `@bartokjs/openapi`

## Extending Bartok

For those who write something that others use.

- [Writing a plugin](extending/writing-a-plugin.md)
- [Writing a parser](extending/writing-a-parser.md)
- [Writing a store](extending/writing-a-store.md): for sessions, the cache, and rate limits
- [Writing an adapter](extending/writing-an-adapter.md)

## And

- [Reference](reference/README.md): every function, every option, and every caveat, a part to a page
- [Frequently asked questions](faq.md)
- [Deploying](deploying.md): a page for each platform, and one for a server behind a proxy
