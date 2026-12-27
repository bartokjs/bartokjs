# Logs, request IDs, and tracing

To see what a server is doing, you usually want three things: a log line for each request, an ID that ties together everything that was logged for one request, and traces that follow a request across services. In Express, each one is a package: `morgan` or `pino-http`, a middleware for request IDs, and OpenTelemetry's instrumentation. Fastify has the first two built in, with pino, and Hono has a middleware for each of them. Bartok has a plugin for each of the three: `requestLog()`, `requestId()`, and `tracing()`. They're separate, and you can use any of them without the others.

```ts
import { bartok, json } from "bartokjs";
import { requestLog } from "bartokjs/log";
import { requestId } from "bartokjs/request-id";
import { findLink } from "./links.ts";

const app = bartok()
  .use(requestId())
  .use(requestLog())
  .onNoRoute()
  .get("/links/{id}", async (ctx) => {
    const link = await findLink(ctx.params.id);
    ctx.log.info({ link: ctx.params.id, found: !!link }, "Looked up a link");

    return link ? json(link) : json({ error: "not_found" }, { status: 404 });
  });
```

A request for `/links/1` writes two lines, one from the handler and one for the request:

```
{"level":"info","time":1797805118946,"requestId":"b9f302c7-…","link":"1","found":true,"msg":"Looked up a link"}
{"level":"info","time":1797805118946,"requestId":"b9f302c7-…","method":"GET","path":"/links/1","route":"/links/{id}","status":200,"ms":0.6,"msg":"request"}
```

In a terminal the same lines are written for a person to read:

```
22:18:38.949 INFO  request method=GET path=/links/1 route=/links/{id} status=200 ms=0.6
```

## Request IDs

`requestId()` gives each request an ID, in `ctx.requestId`. By default it's a random UUID. If something in front of your server already made one, use that, so the same ID shows up in its logs and yours:

```ts
import { bartok, text } from "bartokjs";
import { requestId } from "bartokjs/request-id";

const app = bartok()
  .use(requestId({ from: "x-request-id", header: true }))
  .get("/", (ctx) => text(`This is request ${ctx.requestId}`));
```

`from` is the header to read it from, like `x-request-id` behind many proxies or `cf-ray` behind Cloudflare. A request that doesn't have the header gets a random one. `header: true` sends the ID back in the response, so a user who reports a problem can tell you which request it was.

A header is something the client can write, unless a proxy that every request goes through overwrites it. So the ID is cut off at 128 characters, anything unusual in it is refused, and you shouldn't treat it as a secret or as proof of anything.

**`requestId()` goes first**, before the log and before anything else that might respond, so that whatever they write or send has the ID.

## The request log

`requestLog()` does two things. It writes a line when a request is done, and it gives your handlers a logger, `ctx.log`.

The line has the method, the path, the pattern of the route, the status, and the time it took. The level follows the status: `error` from 500 up, `warn` from 400, and `info` for the rest. A client that disconnected is a 499, which is an `info` line too. No header and no query string is written, since those are where tokens and email addresses end up.

`ctx.log` has `debug`, `info`, `warn`, and `error`. Each takes a message, or some fields and a message. With `requestId()` before it, every line has the ID, which is why you'd use it instead of `console.log`.

Some things you'll want sooner or later:

- **No line for the health check.** A load balancer requests it every few seconds, and nobody reads those lines. A route can opt out with `logOptions(false)`:

  ```ts
  import { bartok, text } from "bartokjs";
  import { logOptions, requestLog } from "bartokjs/log";

  const app = bartok()
    .use(requestLog())
    .get("/health", logOptions(false), () => text("OK"));
  ```

- **More fields in the line**, like the client's user agent. `fields` is a function that's called when the response is ready:

  ```ts
  import { bartok } from "bartokjs";
  import { requestLog } from "bartokjs/log";

  const app = bartok().use(
    requestLog({
      fields: (ctx) => ({ agent: ctx.request.headers.get("user-agent") }),
    }),
  );
  ```

- **JSON or text.** Lines are JSON, except in a terminal. `format: "json"` or `format: "text"` settles it either way, and `level` sets the lowest level that's written. `level: "silent"` writes nothing, which keeps the output of a test run clean.

### Why the 404s need `onNoRoute()`

The example at the top has an `.onNoRoute()` after the log. Without it, a request that no route matches isn't logged at all, because [no hook runs for those](hooks.md#when-no-route-matches). That's fine on a server that's hammered by bots, and confusing when you're looking for the request that your frontend sent to the wrong URL. With `onNoRoute()` after `requestLog()`, the 404s and the 405s get a line too. They have no `route`, since they have no route.

### Using pino

The built-in logger writes to the console, which is what most platforms collect. If you have a logger already, give it to `requestLog`. Anything with the four level methods and `child` will do, and a pino logger has them already:

```ts
import { bartok } from "bartokjs";
import { logUnhandledError, requestLog } from "bartokjs/log";
import { requestId } from "bartokjs/request-id";
import { serve } from "bartokjs/serve";
import { pino } from "pino";

const logger = pino();

const app = bartok().use(requestId()).use(requestLog({ logger }));

serve(app, { onUnhandledError: logUnhandledError(logger) });
```

`logUnhandledError` sends [what was thrown and not handled](errors.md#reporting) through the logger too, with the ID of its request, instead of printing it with `console.error`.

## Tracing

A log tells you what happened in one process. When a request passes through several services, you want to see all of it in one place, with the time that each part took. That's what OpenTelemetry is for, and `tracing()` makes a span for every request:

```ts
import * as api from "@opentelemetry/api";
import { bartok, json } from "bartokjs";
import { tracing } from "bartokjs/tracing";
import { findLink } from "./links.ts";

const app = bartok()
  .use(tracing(api))
  .get("/links/{id}", async (ctx) => json(await findLink(ctx.params.id)));
```

The span is the active one while the request is handled. Whatever your handler starts in the meantime, like a database query from a library with instrumentation, shows up under it.

You may wonder why you have to hand it the API. Bartok doesn't depend on OpenTelemetry, and it shouldn't bring a copy of its own. Instrumentation only connects when everybody uses the same copy of `@opentelemetry/api`, and that copy is your app's.

**Setting OpenTelemetry up is your app's job**: where the spans are sent, and how a trace that started in another service is picked up. That's a few lines with `NodeSDK` from `@opentelemetry/sdk-node`, and they have to run before the first request. `tracing()` only makes the spans.

## Summary

1. `requestId()` goes first. It gives each request an ID, its own or one from a header.
2. `requestLog()` writes a line per request and gives handlers `ctx.log`. With an ID before it, every line has the ID.
3. Add `onNoRoute()` after the log if you want to see the 404s.
4. `logOptions(false)` on a route keeps it out of the log.
5. `tracing(api)` makes an OpenTelemetry span per request. Setting OpenTelemetry up is your app's job.
