# Tracing

`tracing()` makes a span of [OpenTelemetry](https://opentelemetry.io/) for every request. It is the active one while the request is handled, so what a handler starts meanwhile (a query, a `fetch`, anything that a library with instrumentation does) is under it.

```ts
import * as api from "@opentelemetry/api";
import { bartok, json } from "bartokjs";
import { tracing } from "bartokjs/tracing";

const app = bartok()
  .use(tracing(api))
  .get("/notes/{id}", async (ctx) => json(await db.note(ctx.params.id)));
```

It is given the API of OpenTelemetry and imports nothing: Bartok does not depend on it, and the API that it traces with is the app's own copy, which is the one that the rest of the app's instrumentation uses. **Setting OpenTelemetry up is the app's**, before the first request: where the spans go, what makes a span the active one, and what reads the trace of a caller from a request. By hand that is this, and `NodeSDK` of `@opentelemetry/sdk-node` does the same:

```ts
import { context, propagation, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import {
  BasicTracerProvider,
  BatchSpanProcessor,
  ConsoleSpanExporter,
} from "@opentelemetry/sdk-trace-base";

trace.setGlobalTracerProvider(
  new BasicTracerProvider({
    spanProcessors: [new BatchSpanProcessor(new ConsoleSpanExporter())],
  }),
);
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
propagation.setGlobalPropagator(new W3CTraceContextPropagator());
```

- **The span is named after the route**, `GET /notes/{id}`, and not after the path, which is another for every note. It says what the conventions for HTTP ask of a server: `http.request.method`, `url.path`, `url.scheme`, `http.route`, `http.response.status_code`, and the client's `user_agent.original`. The query string is left out, since that is where secrets end up.
- **It is on the trace of the caller**, by the `traceparent` of the request, where a propagator is set up.
- **A status from 500 is an error**: the span's status says so, and `error.type` is the status. What was thrown and nobody answered is recorded as the span's exception, and `error.type` is its name. A 404 or a 401 is the client's doing and no error of the server.
- **More attributes** with `attributes`, which is given the context when the request arrives. A handler adds its own to the active span.

  ```ts
  tracing(api, {
    attributes: (ctx) => ({ "url.query": ctx.request.queryString.slice(1) }),
  });

  api.trace.getActiveSpan()?.setAttribute("note.id", ctx.params.id);
  ```

- **Where a request has a span already, that one is used** and no other is made. Deno makes one for every request when its own tracing is on (`OTEL_DENO=true`), and so does the instrumentation of `node:http`: such a span knows everything of the request but its route. `tracing()` names it after the route and sets its `http.route`, adds what `attributes` says and what was thrown, and leaves the rest to who made it. `span: "new"` makes one under it all the same.
- **The lines of [the log](a-log.md) have the IDs of the trace** with `fields`, where the log is after the tracing:

  ```ts
  bartok()
    .use(tracing(api))
    .use(
      requestLog({
        fields: () => {
          const span = api.trace.getActiveSpan()?.spanContext();
          return span ? { trace_id: span.traceId, span_id: span.spanId } : {};
        },
      }),
    );
  ```

- **It ends when the response is there**, not when it has been sent. The time that a body which is streamed takes is not in it, and what such a body starts while it is sent is not under it.
- **Where to put it**: first. A route before it has no span, and the time of a hook before it is not in the span. A route that [declines](routes-that-decline.md) ends its span with no status, and the route that takes the request then has a span of its own.
- **A span is the active one through the context manager**, which is made of `AsyncLocalStorage`. Without one, a request still has its span, and nothing is under it.
- **What it costs** is mostly OpenTelemetry's: with the setup above, about 1.5 µs a request on Node and 0.7 on Bun, where starting a span, making it the active one and ending it by hand takes 1.0 and 0.6. With nothing set up it is about 0.25 µs.

It was run with the API 1.10, `sdk-trace-base` and `core` 2.12 and `context-async-hooks` 3.1 on Node, Bun and Deno, and with Deno's own tracing in the place of those. It was not run with `NodeSDK`, nor with the instrumentation of `node:http`. There is nothing here for metrics.
