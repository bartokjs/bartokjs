# Tracing

`tracing()` creates an [OpenTelemetry](https://opentelemetry.io/) span for every request. The span is the active span while the request is handled, so everything that a handler starts in the meantime (a query, a `fetch`, any call into an instrumented library) becomes its child.

```ts
import * as api from "@opentelemetry/api";
import { bartok, json } from "bartokjs";
import { tracing } from "bartokjs/tracing";

const app = bartok()
  .use(tracing(api))
  .get("/notes/{id}", async (ctx) => json(await db.note(ctx.params.id)));
```

`tracing()` takes the OpenTelemetry API as its argument, and imports nothing. Bartok doesn't depend on OpenTelemetry, and the API that it traces with is the app's own copy, which is the copy that the rest of the app's instrumentation uses. **The app has to set OpenTelemetry up** before the first request: where the spans are exported to, what makes a span the active one (a context manager), and what reads the caller's trace from a request (a propagator). Done by hand, the setup looks like this, and `NodeSDK` of `@opentelemetry/sdk-node` does the same:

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

- **The span is named after the route**, `GET /notes/{id}`, and not after the path, which is different for every note. It has the attributes that the HTTP semantic conventions define for a server: `http.request.method`, `url.path`, `url.scheme`, `http.route`, `http.response.status_code`, and the client's `user_agent.original`. The query string is left out, because that's where secrets end up.
- **The span joins the caller's trace**, through the request's `traceparent` header, if a propagator is set up.
- **A status from 500 up is an error**: The span's status is set to error, and `error.type` is the status code. An unhandled error is recorded as the span's exception, and `error.type` is the error's name. A 404 or a 401 is the client's mistake, and not a server error. A request whose client [disconnected](errors.md#when-the-client-disconnects) has the status 499, and its error isn't recorded.
- **`attributes` adds attributes.** The function is given the context when the request arrives. A handler adds its own attributes to the active span. Inside an app's `use()` call, `ctx` has the type of the app's context. A `tracing()` that's created anywhere else declares what the function reads in its type argument, as in `tracing<BaseContext & { tenant: string }>(api, { … })`, and the app must provide it.

  ```ts
  tracing(api, {
    attributes: (ctx) => ({ "url.query": ctx.request.queryString.slice(1) }),
  });

  api.trace.getActiveSpan()?.setAttribute("note.id", ctx.params.id);
  ```

- **If a request already has a span, `tracing()` uses that span** and creates no other. Deno creates one for every request when its own tracing is on (`OTEL_DENO=true`), and so does the `node:http` instrumentation. Such a span knows everything about the request except its route. `tracing()` renames it after the route and sets its `http.route`, adds the attributes of `attributes` and the unhandled error, and leaves the rest to the span's creator. `span: "new"` creates a child span anyway.
- **The lines of [the log](request-log.md) get the trace's IDs** with `fields`, when the log comes after the tracing:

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

- **The span ends when the response exists**, not when it has been sent. The time that a streamed body takes isn't in the span, and the spans that such a body starts while it's sent aren't its children.
- **Where to put it**: first. A route before it has no span, and the time of a hook before it isn't in the span. A route that [declines](declining-a-request.md) ends its span without a status, and the route that then handles the request gets a span of its own.
- **The context manager makes a span the active one**, and it's built on `AsyncLocalStorage`. Without a context manager, a request still has its span, but the span has no children.
- **Most of the cost is OpenTelemetry's.** With the setup above, `tracing()` costs about 1.5 µs per request on Node and 0.7 on Bun. Starting a span, making it the active one, and ending it by hand takes 1.0 and 0.6. With nothing set up, `tracing()` costs about 0.25 µs.

`tracing()` works with version 1.10 of the API, with `sdk-trace-base` and `core` 2.12, and with `context-async-hooks` 3.1, on Node, Bun, and Deno. It also works with Deno's own tracing in place of those packages. It has nothing for metrics.
