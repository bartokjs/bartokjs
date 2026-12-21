# Reference

Every function, every option, and every caveat, a part to a page. These pages were the readme before the [guide](../README.md) was written. The guide teaches one concept at a time. These have everything about each part, and they're terser.

## The app

- [Routes](routes.md): methods, patterns, which route wins, and a faster matcher
- [Hooks](hooks.md): what runs before and after a handler, a request that no route takes, guards, and middleware
- [Chains, plugins and apps](chains-plugins-and-apps.md): `chain()`, `plugin()`, `bartok()`, and what `use` makes of each
- [What a hook may return](what-a-hook-may-return.md)
- [Cleanup](cleanup.md): `onCleanup`
- [Meta](meta.md): what a route says about itself, `defineMeta` and `meta`
- [Route hooks](route-hooks.md): `onRoutesResolved`
- [The route of a request](the-route-of-a-request.md): `ctx.route`

## Requests and responses

- [The request](the-request.md): `ctx.request`
- [Responses](responses.md): `text()`, `html()`, `json()`, `empty()`
- [Bodies and schemas](bodies-and-schemas.md): `parseJson()`, `schema()`, `parseText()`, `parseBytes()`, `parseBody()`, codecs
- [Errors](errors.md): `fail()` and the error map
- [What a client would rather have](what-a-client-would-rather-have.md): `negotiate()`
- [The typed client](the-typed-client.md): `createClient`
- [Testing](testing.md)

## Routing beyond one route

- [Routes that decline](routes-that-decline.md): `NO_MATCH`
- [Rewrites](rewrites.md): `rewrite()`
- [Asking the app from inside it](asking-the-app-from-inside-it.md): `selfFetch()` and `dispatch()`
- [Mounting a Fetch handler](mounting-a-fetch-handler.md): `mount()`
- [A proxy](a-proxy.md): `proxy()`

## Who is asking, and from where

- [Cookies](cookies.md): `cookie()`
- [Sessions](sessions.md): `session()` and its stores
- [Tokens](tokens.md)
- [CORS](cors.md): `cors()`
- [CSRF](csrf.md): `csrf()`
- [Security headers](security-headers.md)

## Running in production

- [A request ID](a-request-id.md): `requestId()`
- [A log](a-log.md): `requestLog()`
- [Tracing](tracing.md): `tracing()`
- [A timeout](a-timeout.md): `timeout()`
- [A rate limit](a-rate-limit.md): `rateLimit()` and `rateLimiter()`
- [A cache](a-cache.md): `cache()`, `computeCached()`, and the stores
- [An entity tag](an-entity-tag.md): `etag()`

## Files, forms, and streams

- [Files](files.md): `file()` and `serveStatic()`
- [Forms](forms.md): `parseFormData()`, uploads, and where they are stored
- [Server-sent events](server-sent-events.md)
- [WebSockets](websockets.md)

## Where it runs

- [A server](a-server.md): `serve()`, and a server behind a proxy
- [Adapters](adapters.md): Node, Bun, Deno, Express and Connect, Cloudflare Workers, Fastly Compute, AWS Lambda, a function of the Fetch API, and an adapter of your own
