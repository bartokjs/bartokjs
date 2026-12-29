# Reference

Every function, every option, and every caveat, with a page for each part. These pages were the readme before the [guide](../README.md) was written. The guide teaches one concept at a time. These pages have everything about each part, and they're terser.

## The app

- [Routes](routes.md): methods, patterns, which route wins, and a faster matcher
- [Hooks](hooks.md): what runs before and after a handler, requests that match no route, guards, and middleware
- [Chains, plugins, and apps](chains-plugins-and-apps.md): `chain()`, `plugin()`, `bartok()`, and what `use` does with each
- [Hook return values](hook-return-values.md)
- [Cleanup](cleanup.md): `onCleanup`
- [Meta](meta.md): what a route declares about itself, `defineMeta`, and `meta`
- [Route hooks](route-hooks.md): `onRoutesResolved`
- [The matched route](the-matched-route.md): `ctx.route`

## Requests and responses

- [The request](the-request.md): `ctx.request`
- [Responses](responses.md): `text()`, `html()`, `json()`, `empty()`, and `redirect()`
- [Bodies and schemas](bodies-and-schemas.md): `parseJson()`, `schema()`, `parseText()`, `parseBytes()`, `parseBody()`, codecs
- [Errors](errors.md): the error map and `fail()`
- [Declaring responses](declaring-responses.md): `schema({ response })`, `responses()`, `failsWith()`, `checkResponses()`, `Undeclared`, and `Documented`
- [Content negotiation](content-negotiation.md): `negotiate()`
- [The typed client](the-typed-client.md): `createClient`
- [Testing](testing.md)

## Advanced routing

- [Declining a request](declining-a-request.md): `NO_MATCH`
- [Rewrites](rewrites.md): `rewrite()`
- [Trailing slash](trailing-slash.md): `trailingSlash()`
- [Localized routes](localized-routes.md): `localizedRoutes()`, `addresses()`, and `byLanguage()`
- [Calling your own app](calling-your-own-app.md): `selfFetch()` and `dispatch()`
- [Mounting a Fetch handler](mounting-a-fetch-handler.md): `mount()`
- [Proxy](proxy.md): `proxy()`

## Sessions and security

- [Cookies](cookies.md): `cookie()`
- [Sessions](sessions.md): `session()` and its stores
- [Tokens](tokens.md)
- [CORS](cors.md): `cors()`
- [CSRF](csrf.md): `csrf()`
- [Security headers](security-headers.md)

## Running in production

- [Request ID](request-id.md): `requestId()`
- [Request log](request-log.md): `requestLog()`
- [Tracing](tracing.md): `tracing()`
- [Timeout](timeout.md): `timeout()`
- [Rate limit](rate-limit.md): `rateLimit()` and `rateLimiter()`
- [Cache](cache.md): `cache()`, `computeCached()`, and the stores
- [ETags](etag.md): `etag()`
- [Compression](compress.md): `compress()`

## Files, forms, and streams

- [Files](files.md): `file()`, `contentDisposition()`, and `serveStatic()`
- [Forms](forms.md): `parseFormData()`, uploads, where they're stored, and `storedFile()`
- [Server-sent events](server-sent-events.md)
- [WebSockets](websockets.md)

## Servers and adapters

- [The server](serve.md): `serve()`, and a server behind a proxy
- [Adapters](adapters.md): Node, Bun, Deno, Express and Connect, Cloudflare Workers, Fastly Compute, AWS Lambda, Azure Functions, a Fetch API handler, and writing your own adapter
