# What's it called in Bartok?

When you move to a new framework, you usually know what you need. You just don't know what it's called here. This page lists the names you may know from Express, Fastify, Hono, and Elysia, and tells you what to look for in Bartok. If there's nothing to look for, it says that too. If you have an Express app to bring along, [Moving from Express](recipes/moving-from-express.md) shows how to do it a route at a time.

The entries are rarely exact equivalents. Follow the links for the details, and have a look at [the habits that don't carry over](#habits-that-dont-carry-over) at the end.

## Routing

| You know it as                                                          | In Bartok                                                          |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `/users/:id`                                                            | [`/users/{id}`](reference/routes.md)                               |
| `/users/:id?`, an optional parameter                                    | [Two routes](guide/routes.md#patterns): `/users` and `/users/{id}` |
| `/files/*`, wildcard, splat, catch-all                                  | [`/files{+rest}`](reference/routes.md)                             |
| `app.all()`                                                             | The same, but [not for middleware](#all-isnt-for-middleware)       |
| Fastify's `app.route()`, Hono's `app.on()`                              | `route(method, pattern, handler)`                                  |
| `req.params`, `c.req.param()`                                           | `ctx.params`                                                       |
| `req.route`, `request.routeOptions.url`, matched route pattern          | [`ctx.route.pattern`](reference/the-matched-route.md)              |
| Fastify's route constraints, `host`, `version`                          | [`NO_MATCH`](guide/hooks.md#letting-another-route-respond)         |
| Express's `next("route")`, calling `next()` in a Hono handler           | [`NO_MATCH`](guide/hooks.md#letting-another-route-respond)         |
| Internal redirect, changing `req.url`                                   | [`rewrite()`](reference/rewrites.md)                               |
| `setNotFoundHandler`, `app.notFound()`, a catch-all middleware for 404s | [`onNoRoute`](guide/hooks.md#when-no-route-matches)                |
| Route options, Fastify's `config`, Elysia's `detail`, route metadata    | [`defineMeta` and `meta`](reference/meta.md)                       |
| Fastify's `onRoute` hook                                                | [`onRoutesResolved`](reference/route-hooks.md)                     |

## Middleware, hooks, and plugins

| You know it as                                                            | In Bartok                                                                  |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Middleware that runs before the handler, `preHandler`, `onBeforeHandle`   | [`beforeHandler`](guide/hooks.md#before-the-handler)                       |
| Code after `await next()`, `onSend`, `mapResponse`                        | [`afterSerialization`](guide/hooks.md#after-the-handler)                   |
| `preSerialization`, `onAfterHandle`                                       | [`afterHandler`](guide/hooks.md#after-the-handler)                         |
| Middleware with code on both sides of `await next()`                      | [`wrap`](guide/hooks.md#hooks-that-span-several-phases)                    |
| `app.use(async (c, next) => ...)`, middleware                             | [`use(fn)`](guide/hooks.md#middleware) works, but a hook is usually better |
| `AsyncLocalStorage`, `db.transaction(fn)` around a request                | [`use(fn)` and `useDerive`](guide/hooks.md#middleware)                     |
| `onResponse`, `onAfterResponse`                                           | [`onCleanup`](guide/hooks.md#cleaning-up), but it runs before sending      |
| `req.user = user`, `c.set()`, `decorateRequest`, Elysia's `resolve`       | [`derive`](guide/hooks.md#before-the-handler)                              |
| `app.locals`, Fastify's and Elysia's `decorate`, dependency injection     | [`decorate`](reference/hooks.md)                                           |
| Elysia's `guard` with hooks, `router.use(auth)`, route groups             | [`useGroup`](reference/chains-plugins-and-apps.md)                         |
| `express.Router()`, Fastify's `register`, `app.route("/path", otherApp)`  | [`use("/path", otherApp)`](reference/chains-plugins-and-apps.md)           |
| `fastify-plugin`, Elysia's `as("scoped")`                                 | [`plugin()` or `chain()`](reference/chains-plugins-and-apps.md)            |
| Hono's `defineMiddleware()` or `createMiddleware()`, hooks without routes | [`chain()`](reference/chains-plugins-and-apps.md)                          |
| Route-level middleware, `app.get(path, auth, handler)`                    | The same: `get(path, auth, handler)`, where `auth` is a `chain()`          |

## Requests

| You know it as                                                                         | In Bartok                                                                               |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `express.json()`, `c.req.json()`, `req.body`                                           | [`parseJson()`](reference/bodies-and-schemas.md), then `ctx.body`                       |
| `multer`, `@fastify/multipart`, `c.req.parseBody()`, file uploads                      | [`parseFormData()`](reference/forms.md), then `ctx.body`                                |
| `express.text()`, `express.raw()`                                                      | [`parseText()`, `parseBytes()`](reference/bodies-and-schemas.md#bodies-that-arent-json) |
| `req.query`, `c.req.query()`                                                           | [`schema({ query })`](reference/bodies-and-schemas.md) or `parseQuery()`                |
| Validators, Fastify's `schema`, `zValidator`, Elysia's `t`                             | [`schema()` and `parseJson(schema)`](reference/bodies-and-schemas.md)                   |
| `bodyLimit`, the `limit` option of `express.json()`                                    | The `maxSize` option of the body parsers, 1 MiB by default in `parseJson()`             |
| `req.get()`, `c.req.header()`                                                          | `ctx.request.headers.get()`                                                             |
| `req.ip`, `getConnInfo(c)`                                                             | `ctx.request.remoteAddress`                                                             |
| `trust proxy`, `trustProxy`, `X-Forwarded-For`                                         | [The `proxy` option](reference/serve.md#behind-a-proxy)                                 |
| `req.raw`, `c.req.raw`, the original request                                           | `ctx.request.adapter`, or `ctx.request.toWebRequest()` for a Fetch API `Request`        |
| `c.executionCtx.waitUntil()`                                                           | `ctx.request.waitUntil()`                                                               |
| `req.on("close")`, Fastify's `onRequestAbort` and `request.signal`, `c.req.raw.signal` | [`ctx.request.abortSignal`](guide/errors.md#when-the-client-disconnects)                |

## Responses

| You know it as                                              | In Bartok                                                                                       |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `res.json()`, `c.json()`, returning a plain object          | [`json()`](reference/responses.md)                                                              |
| `res.send()`, `c.text()`, `c.html()`                        | [`text()` or `html()`](reference/responses.md)                                                  |
| `res.status(404)`, `reply.code(404)`                        | The `status` option: `json(body, { status: 404 })`                                              |
| `res.set()`, `reply.header()`, `c.header()`                 | The `headers` option, or `response.headers.set()` in a hook                                     |
| `res.redirect()`, `reply.redirect()`, `c.redirect()`        | [`redirect()`](reference/responses.md#redirects)                                                |
| `res.format()`, `accepts()`, content negotiation            | [`negotiate()`](recipes/content-negotiation.md)                                                 |
| `res.sendFile()`                                            | [`file()`](reference/files.md)                                                                  |
| `express.static()`, `@fastify/static`, `serveStatic`        | [`serveStatic()`](reference/files.md#serving-a-directory)                                       |
| `streamSSE()`, Elysia's `sse()`, `EventSource`              | [`serverSentEvents()`](reference/server-sent-events.md)                                         |
| `upgradeWebSocket()`, `@fastify/websocket`, Elysia's `ws()` | [`webSocket()`](https://github.com/bartokjs/bartokjs/tree/main/packages/ws) from `@bartokjs/ws` |

## Errors

| You know it as                                                    | In Bartok                                                            |
| ----------------------------------------------------------------- | -------------------------------------------------------------------- |
| `(err, req, res, next)`, `setErrorHandler`, `app.onError()`       | [`onError`](guide/hooks.md#when-something-throws)                    |
| `throw new HTTPException(404)`, `http-errors`, `createError(404)` | [`return json(body, { status: 404 })`](guide/errors.md), don't throw |
| Elysia's `status(404, body)`                                      | `json(body, { status: 404 })`                                        |
| `schemaErrorFormatter`, customizing validation errors             | [`errorMap({ schemaMismatch })`](reference/errors.md)                |
| Fastify's `onError` hook, reporting errors to a service           | [`onUnhandledError`](reference/errors.md)                            |

## Features that are often middleware

| You know it as                                                        | In Bartok                                                                                               |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `cors`, `@fastify/cors`                                               | [`cors()`](reference/cors.md)                                                                           |
| `cookie-parser`, `@fastify/cookie`, `getCookie()`                     | [`cookie()`](reference/cookies.md), then `ctx.cookie`                                                   |
| `express-session`, `@fastify/session`                                 | [`session()`](reference/sessions.md), then `ctx.session`                                                |
| `csurf`, `@fastify/csrf-protection`, `csrf`                           | [`csrf()`](reference/csrf.md)                                                                           |
| `helmet`, `secureHeaders()`                                           | [A short hook you can copy](reference/security-headers.md)                                              |
| Hono's `cache`, response caching                                      | [`cache()`](reference/cache.md)                                                                         |
| `http-proxy-middleware`, `@fastify/http-proxy`                        | [`proxy()`](recipes/in-front-of-another-server.md)                                                      |
| `compression`, `@fastify/compress`, Hono's `compress()`               | [`compress()`](reference/compress.md)                                                                   |
| `morgan`, `pino-http`, Hono's `logger()`, `request.log`               | [`requestLog()`](reference/request-log.md), then `ctx.log`                                              |
| `express-request-id`, Hono's `requestId()`, `request.id`              | [`requestId()`](reference/request-id.md), then `ctx.requestId`                                          |
| `express-rate-limit`, `@fastify/rate-limit`                           | [`rateLimit()`](reference/rate-limit.md)                                                                |
| `connect-timeout`, Hono's `timeout()`, Fastify's `handlerTimeout`     | [`timeout()`](reference/timeout.md)                                                                     |
| Hono's `etag()`, `@fastify/etag`                                      | [`etag()`](reference/etag.md)                                                                           |
| Hono's `trimTrailingSlash()`, Fastify's `ignoreTrailingSlash`         | [`trailingSlash()`](reference/trailing-slash.md). Without it, trailing slashes are ignored              |
| OpenTelemetry instrumentation, `@fastify/otel`                        | [`tracing()`](reference/tracing.md)                                                                     |
| JWT, bearer tokens, `@fastify/jwt`, Hono's `jwt()`                    | No helper: [a guard that checks the token](reference/tokens.md)                                         |
| OpenAPI                                                               | [`openapi()`](https://github.com/bartokjs/bartokjs/tree/main/packages/openapi) from `@bartokjs/openapi` |
| Fastify's `schema.response`, Elysia's `response`, response validation | [`schema({ response })` and `checkResponses()`](reference/declaring-responses.md)                       |
| Swagger UI, Scalar                                                    | No plugin: [a page that loads the viewer](recipes/an-api-reference-page.md)                             |
| Basic auth                                                            | Nothing built in                                                                                        |

## Servers, clients, and tests

| You know it as                                                                        | In Bartok                                                              |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `app.listen(3000)`                                                                    | [`serve(app, { port: 3000 })`](reference/serve.md)                     |
| `app.fetch`, `app.handle`                                                             | [`createFetchHandler(app)`](reference/adapters.md#a-fetch-api-handler) |
| `supertest`, Fastify's `inject()`, Hono's `app.request()`                             | [`createFetchHandler`](reference/testing.md), no server needed         |
| Calling your own API from a handler                                                   | [`selfFetch(ctx)`](reference/calling-your-own-app.md)                  |
| Hono's RPC client `hc`, Elysia's Eden Treaty                                          | [`createClient()`](reference/the-typed-client.md)                      |
| Elysia's `app.mount()`, Hono's `mount()`, using an app written with another framework | [`mount()`](reference/mounting-a-fetch-handler.md)                     |

## Habits that don't carry over

Some things have a familiar name but work differently. These are the ones that are likely to trip you up, or your coding agent.

### Return a response, always

There's no `res` to write to. A handler returns its response, and it has to be a real one: You can't return a plain object or a string like you can in Fastify or Elysia, or with Hono's `defineHandler()`. Wrap it in `json` or `text` instead. TypeScript will tell you if you forget.

### Add a parser if you need the body

`ctx.request` isn't a Fetch API `Request`, so there's no `await ctx.request.json()`. You add a body parser to the route and read `ctx.body`:

```ts
import { bartok, json, parseJson } from "bartokjs";
import { z } from "zod";

const NewNote = z.object({ title: z.string() });

export const app = bartok().post("/notes", parseJson(NewNote), (ctx) =>
  json({ title: ctx.body.title }, { status: 201 }),
);
```

If the body doesn't match the schema, the client gets a 422 and your handler doesn't run.

### There's no `ctx.query` without a schema

Anyone can put anything in a query string, so Bartok only gives you a `ctx.query` if you say what should be in it:

```ts
import { bartok, json, schema } from "bartokjs";
import { z } from "zod";

const Search = z.object({ q: z.string().default("") });

export const app = bartok().get("/search", schema({ query: Search }), (ctx) =>
  json({ q: ctx.query.q }),
);
```

If you'd rather do it by hand, use `parseQuery(ctx.request.queryString)`.

### You rarely need `next()`

Most of what you'd write as a middleware is a hook in Bartok. A hook that returns nothing lets the request continue, and one that returns a response ends it there. If you have code to run after the handler, put it in a hook for a later phase. See [Hooks](guide/hooks.md#the-phases).

There is a [middleware with `next()`](guide/hooks.md#middleware), for when the rest of the request has to run inside a function, as with `AsyncLocalStorage`. It costs more than a hook, and unlike in Express and Hono, it doesn't run for requests that don't match a route.

### Put logging and CORS before authentication

If a hook responds early, only the hooks before it see the response. A logger that comes after your authentication won't log the 401s. And a 404 doesn't run any hooks at all unless you add [`onNoRoute()`](guide/hooks.md#when-no-route-matches) after them.

### `all` isn't for middleware

In Express and Hono, you can put an `all` before your other routes and call `next()` to let the request continue. In Bartok, `all` is just a route that takes every method, and it only gets what the more specific routes don't. If you have both `all("/notes", ...)` and `get("/notes", ...)`, a `GET` request always goes to the second one, even if you added the `all` first. Use a hook instead.

### Don't reuse a response

It may be tempting to create a response once and return it for every request. But hooks can change the headers of a response, so one client could end up with another one's cookies. That's why Bartok responds with a 500 if you send the same response twice.
