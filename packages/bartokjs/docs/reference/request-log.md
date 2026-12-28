# Request log

`requestLog()` writes a log line for every request, and gives the handlers a logger, `ctx.log`.

```ts
import { bartok, json } from "bartokjs";
import { requestLog } from "bartokjs/log";
import { requestId } from "bartokjs/request-id";

const app = bartok()
  .use(requestId())
  .use(requestLog())
  .get("/notes/{id}", async (ctx) => {
    const note = await db.note(ctx.params.id);
    ctx.log.info({ note: ctx.params.id, found: !!note }, "read a note");
    return json(note ?? null);
  });
```

```
{"level":"info","time":1797431557180,"requestId":"0190…","note":"7","found":true,"msg":"read a note"}
{"level":"info","time":1797431557181,"requestId":"0190…","method":"GET","path":"/notes/7","route":"/notes/{id}","status":200,"ms":0.6,"msg":"request"}
```

- **A request's log line** has the method, the path, the route's pattern, the status, and the duration in milliseconds. Its level depends on the status: `error` from 500, `warn` from 400, and `info` below that. A request whose client [disconnected](errors.md#when-the-client-disconnects) before there was a response has the status 499, and its line is an `info` line, like the line of a request that succeeded. By default, nothing that could be private is logged: no headers and no query string.
- **`ctx.log`** has `debug`, `info`, `warn`, and `error`. Each of them takes a message, or fields and a message. `child(fields)` returns a logger that adds those fields to every line. Pass a caught error as the `err` field: `ctx.log.error({ err: error }, "The mail was not sent")`.
- **With [a request ID](request-id.md) before it**, the request's line and every line that's written through `ctx.log` have the ID.
- **The lines go to the console**, unless you give `requestLog()` another logger. Each level uses its own console method (`console.info`, `console.warn`…), because platforms tell the levels apart by the method. A line is JSON, except in a terminal, where it's readable text:

  ```
  14:32:37.184 INFO  request requestId=0190… method=GET path=/notes/7 route=/notes/{id} status=200 ms=1.2
  ```

  `format: "json"` or `"text"` selects one of the two, whatever the output is. A runtime that can't tell whether its output is a terminal (Cloudflare Workers) writes JSON. `level` is the lowest level that's written, and it's `"info"` by default. `level: "silent"` writes nothing, which keeps the output of a test run clean. `ctx.log` is still there. `consoleLogger()` returns this logger by itself, with the same two options, for logging outside of a request.

- **Another logger** goes into the `logger` option. It can be anything that has those five methods, and a pino logger has them as it is.

  ```ts
  import { logUnhandledError, requestLog } from "bartokjs/log";
  import { pino } from "pino";

  const logger = pino();
  const app = bartok().use(requestId()).use(requestLog({ logger }));
  serve(app, { onUnhandledError: logUnhandledError(logger) });
  ```

- **An unhandled error** is printed with `console.error`, as it is without a log, and its request's line has the status 500. `logUnhandledError(logger)` returns a function for `onUnhandledError` that writes the error as an `error` line instead. It writes through the logger of the error's request, so the line has the ID. When there's no request with a logger, it writes through the logger that it was given.
- **A route overrides its log line** in its [meta](meta.md). `logOptions(false)` turns the line off, for example for a health check that a load balancer calls every few seconds. `logOptions(level)` sets the level of the line for a request that succeeded. A request that failed is still logged at the level of its status, and `ctx.log` is available either way.

  ```ts
  app.get("/health", logOptions(false), () => text("ok"));
  ```

- **`fields` adds fields to the line**, like the user or the tenant. The function is called when the response exists, with the context as it is at that point. So the context has the values that the hooks after the log added, but the type can't know their keys. Name them in the type argument of `requestLog()`. Each value is optional in the function, because a hook that responds early leaves the later values out: A guard that sends a 401 never sets the user. Without the type argument, every key of the context is `unknown`, and a misspelled key isn't an error.

  ```ts
  requestLog<{ user: User }>({
    fields: (ctx) => ({ user: ctx.user?.id }),
  });
  ```

- **The line is written when the response exists**, not when it has been sent. For a streamed body, the duration is the time until the headers, and an error that happens while the body is sent isn't in the line.
- **Where to put it**: after the request ID, and before [a timeout](timeout.md) and any other hook that can respond instead of a handler, so that the line has the response that the client gets. A request that no route matches only gets a line with `onNoRoute`, as with every hook.
