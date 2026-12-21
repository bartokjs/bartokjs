# What's it called in Bartok?

When you move to a new framework, you usually know what you need. You just don't know what it's called here. This page lists the names you may know from Express, Fastify, Hono, and Elysia, and tells you what to look for in Bartok. If there's nothing to look for, it says that too. If you have an Express app to bring along, [Moving from Express](recipes/moving-from-express.md) shows how to do it a route at a time.

The entries are rarely exact equivalents. Follow the links for the details, and have a look at [the habits that don't carry over](#habits-that-dont-carry-over) at the end.

## Routing

| You know it as                                                          | In Bartok                                                    |
| ----------------------------------------------------------------------- | ------------------------------------------------------------ |
| `/users/:id`                                                            | [`/users/{id}`](../readme.md#routes)                         |
| `/files/*`, wildcard, splat, catch-all                                  | [`/files{+rest}`](../readme.md#routes)                       |
| `app.all()`                                                             | The same, but [not for middleware](#all-isnt-for-middleware) |
| Fastify's `app.route()`, Hono's `app.on()`                              | `route(method, pattern, handler)`                            |
| `req.params`, `c.req.param()`                                           | `ctx.params`                                                 |
| `req.route`, `request.routeOptions.url`, matched route pattern          | [`ctx.route.pattern`](../readme.md#the-route-of-a-request)   |
| Fastify's route constraints, `host`, `version`                          | [`NO_MATCH`](guide/hooks.md#letting-another-route-respond)   |
| Express's `next("route")`, calling `next()` in a Hono handler           | [`NO_MATCH`](guide/hooks.md#letting-another-route-respond)   |
| Internal redirect, changing `req.url`                                   | [`rewrite()`](../readme.md#rewrites)                         |
| `setNotFoundHandler`, `app.notFound()`, a catch-all middleware for 404s | [`onNoRoute`](guide/hooks.md#when-no-route-matches)          |
| Route options, Fastify's `config`, Elysia's `detail`, route metadata    | [`defineMeta` and `meta`](../readme.md#meta)                 |
| Fastify's `onRoute` hook                                                | [`onRoutesResolved`](../readme.md#route-hooks)               |

## Middleware, hooks, and plugins

| You know it as                                                           | In Bartok                                                                  |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| Middleware that runs before the handler, `preHandler`, `onBeforeHandle`  | [`beforeHandler`](guide/hooks.md#before-the-handler)                       |
| Code after `await next()`, `onSend`, `mapResponse`                       | [`afterSerialization`](guide/hooks.md#after-the-handler)                   |
| `preSerialization`, `onAfterHandle`                                      | [`afterHandler`](guide/hooks.md#after-the-handler)                         |
| Middleware with code on both sides of `await next()`                     | [`wrap`](guide/hooks.md#hooks-that-span-several-phases)                    |
| `app.use(async (c, next) => ...)`, middleware                            | [`use(fn)`](guide/hooks.md#middleware) works, but a hook is usually better |
| `AsyncLocalStorage`, `db.transaction(fn)` around a request               | [`use(fn)` and `useDerive`](guide/hooks.md#middleware)                     |
| `onResponse`, `onAfterResponse`                                          | [`onCleanup`](guide/hooks.md#cleaning-up), but it runs before sending      |
| `req.user = user`, `c.set()`, `decorateRequest`, Elysia's `resolve`      | [`derive`](guide/hooks.md#before-the-handler)                              |
| `app.locals`, Fastify's and Elysia's `decorate`, dependency injection    | [`decorate`](../readme.md#hooks)                                           |
| Elysia's `guard` with hooks, `router.use(auth)`, route groups            | [`useGroup`](../readme.md#chains-plugins-and-apps)                         |
| `express.Router()`, Fastify's `register`, `app.route("/path", otherApp)` | [`use("/path", otherApp)`](../readme.md#chains-plugins-and-apps)           |
| `fastify-plugin`, Elysia's `as("scoped")`                                | [`plugin()` or `chain()`](../readme.md#chains-plugins-and-apps)            |
| Hono's `createMiddleware`, hooks without routes                          | [`chain()`](../readme.md#chains-plugins-and-apps)                          |
| Route-level middleware, `app.get(path, auth, handler)`                   | The same: `get(path, auth, handler)`, where `auth` is a `chain()`          |

## Requests

| You know it as                                                    | In Bartok                                                                        |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `express.json()`, `c.req.json()`, `req.body`                      | [`parseJson()`](../readme.md#bodies-and-schemas), then `ctx.body`                |
| `multer`, `@fastify/multipart`, `c.req.parseBody()`, file uploads | [`parseFormData()`](../readme.md#forms), then `ctx.body`                         |
| `express.text()`, `express.raw()`                                 | [`parseText()`, `parseBytes()`](../readme.md#a-body-that-is-not-json)            |
| `req.query`, `c.req.query()`                                      | [`schema({ query })`](../readme.md#bodies-and-schemas) or `parseQuery()`         |
| Validators, Fastify's `schema`, `zValidator`, Elysia's `t`        | [`schema()` and `parseJson(schema)`](../readme.md#bodies-and-schemas)            |
| `bodyLimit`, the `limit` option of `express.json()`               | The `maxSize` option of the body parsers, 1 MiB by default in `parseJson()`      |
| `req.get()`, `c.req.header()`                                     | `ctx.request.headers.get()`                                                      |
| `req.ip`, `getConnInfo(c)`                                        | `ctx.request.remoteAddress`                                                      |
| `trust proxy`, `trustProxy`, `X-Forwarded-For`                    | [The `proxy` option](../readme.md#behind-a-proxy)                                |
| `req.raw`, `c.req.raw`, the original request                      | `ctx.request.adapter`, or `ctx.request.toWebRequest()` for a Fetch API `Request` |
| `c.executionCtx.waitUntil()`                                      | `ctx.request.waitUntil()`                                                        |

## Responses

| You know it as                                              | In Bartok                                                                                     |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `res.json()`, `c.json()`, returning a plain object          | [`json()`](../readme.md#responses)                                                            |
| `res.send()`, `c.text()`, `c.html()`                        | [`text()` or `html()`](../readme.md#responses)                                                |
| `res.status(404)`, `reply.code(404)`                        | The `status` option: `json(body, { status: 404 })`                                            |
| `res.set()`, `reply.header()`, `c.header()`                 | The `headers` option, or `response.headers.set()` in a hook                                   |
| `res.redirect()`, `c.redirect()`                            | No helper: `empty({ status: 302, headers: { location: "/login" } })`                          |
| `res.format()`, `accepts()`, content negotiation            | [`negotiate()`](recipes/content-negotiation.md)                                               |
| `res.sendFile()`                                            | [`file()`](../readme.md#files)                                                                |
| `express.static()`, `@fastify/static`, `serveStatic`        | [`serveStatic()`](../readme.md#a-directory)                                                   |
| `streamSSE()`, Elysia's `sse()`, `EventSource`              | [`serverSentEvents()`](../readme.md#server-sent-events)                                       |
| `upgradeWebSocket()`, `@fastify/websocket`, Elysia's `ws()` | [`webSocket()`](https://github.com/bartokjs/bartok/tree/main/packages/ws) from `@bartokjs/ws` |

## Errors

| You know it as                                                    | In Bartok                                                           |
| ----------------------------------------------------------------- | ------------------------------------------------------------------- |
| `(err, req, res, next)`, `setErrorHandler`, `app.onError()`       | [`onError`](guide/hooks.md#when-something-throws)                   |
| `throw new HTTPException(404)`, `http-errors`, `createError(404)` | [`return fail(ctx, "name", 404)`](../readme.md#errors), don't throw |
| Elysia's `status(404, body)`                                      | `json(body, { status: 404 })` or `fail()`                           |
| `schemaErrorFormatter`, customizing validation errors             | [`errorMap({ schemaMismatch })`](../readme.md#errors)               |
| Fastify's `onError` hook, reporting errors to a service           | [`onUnhandledError`](../readme.md#errors)                           |

## Features that are often middleware

| You know it as                                           | In Bartok                                                                                |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `cors`, `@fastify/cors`                                  | [`cors()`](../readme.md#cors)                                                            |
| `cookie-parser`, `@fastify/cookie`, `getCookie()`        | [`cookie()`](../readme.md#cookies), then `ctx.cookie`                                    |
| `express-session`, `@fastify/session`                    | [`session()`](../readme.md#sessions), then `ctx.session`                                 |
| `csurf`, `@fastify/csrf-protection`, `csrf`              | [`csrf()`](../readme.md#csrf)                                                            |
| `helmet`, `secureHeaders()`                              | [A short hook you can copy](../readme.md#security-headers)                               |
| Hono's `cache`, response caching                         | [`cache()`](../readme.md#a-cache)                                                        |
| `http-proxy-middleware`, `@fastify/http-proxy`           | [`proxy()`](recipes/in-front-of-another-server.md)                                       |
| `compression`, `@fastify/compress`                       | [The Express middleware itself](../readme.md#middleware-of-node-around-the-app), on Node |
| `morgan`, `pino-http`, Hono's `logger()`, `request.log`  | [`requestLog()`](../readme.md#a-log), then `ctx.log`                                     |
| `express-request-id`, Hono's `requestId()`, `request.id` | [`requestId()`](../readme.md#a-request-id), then `ctx.requestId`                         |
| `express-rate-limit`, `@fastify/rate-limit`              | [`rateLimit()`](../readme.md#a-rate-limit)                                               |
| `connect-timeout`, Hono's `timeout()`                    | [`timeout()`](../readme.md#a-timeout)                                                    |
| Hono's `etag()`, `@fastify/etag`                         | [`etag()`](../readme.md#an-entity-tag)                                                   |
| OpenTelemetry instrumentation, `@fastify/otel`           | [`tracing()`](../readme.md#tracing)                                                      |
| JWT, bearer tokens, `@fastify/jwt`, Hono's `jwt()`       | No helper: [a guard that checks the token](../readme.md#tokens)                          |
| Basic auth, OpenAPI, Swagger                             | Nothing built in                                                                         |

## Servers, clients, and tests

| You know it as                                             | In Bartok                                                                             |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `app.listen(3000)`                                         | [`serve(app, { port: 3000 })`](../readme.md#a-server)                                 |
| `app.fetch`, `app.handle`                                  | [`createFetchHandler(app.createHandler())`](../readme.md#a-function-of-the-fetch-api) |
| `supertest`, Fastify's `inject()`, Hono's `app.request()`  | [`createFetchHandler`](../readme.md#testing), no server needed                        |
| Calling your own API from a handler                        | [`selfFetch(ctx)`](../readme.md#asking-the-app-from-inside-it)                        |
| Hono's RPC client `hc`, Elysia's Eden Treaty               | [`createClient()`](../readme.md#the-typed-client)                                     |
| `app.mount()`, using an app written with another framework | [`mount()`](../readme.md#mounting-a-fetch-handler)                                    |

## Habits that don't carry over

Some things have a familiar name but work differently. These are the ones that are likely to trip you up, or your coding agent.

### Return a response, always

There's no `res` to write to. A handler returns its response, and it has to be a real one: You can't return a plain object or a string like you can in Fastify or Elysia. Wrap it in `json` or `text` instead. TypeScript will tell you if you forget.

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
