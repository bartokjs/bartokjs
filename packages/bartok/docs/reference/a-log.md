# A log

`requestLog()` writes a line for every request, and gives the handlers a logger, `ctx.log`.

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

- **The line of a request** has the method, the path, the pattern of the route, the status and the time in milliseconds. Its level is by the status: `error` from 500, `warn` from 400, `info` below. Nothing is written unasked that could be private: no header and no query.
- **`ctx.log`** has `debug`, `info`, `warn` and `error`, each given a message, or fields and a message, and `child(fields)` for a logger that writes those fields with every line. Something that was thrown is given as the field `err`: `ctx.log.error({ err: error }, "The mail was not sent")`.
- **With [a request ID](a-request-id.md) before it**, the line and everything that is written through `ctx.log` have the ID.
- **Where it is written**, unless another logger is given: to the console, through the method of the level (`console.info`, `console.warn`…), which is what a platform tells the levels by. A line is JSON, except in a terminal, where it is one to read:

  ```
  14:32:37.184 INFO  request requestId=0190… method=GET path=/notes/7 route=/notes/{id} status=200 ms=1.2
  ```

  `format: "json"` or `"text"` says which, whatever the output is; a runtime that cannot tell what its output is (Cloudflare Workers) writes JSON. `level` is the lowest level that is written, `"info"` unless said. `consoleLogger()` is that logger by itself, with the same two options, for what is written outside a request.

- **Another logger** is given as `logger`: anything with those five methods, which a logger of pino is as it is.

  ```ts
  import { logUnhandledError, requestLog } from "bartokjs/log";
  import { pino } from "pino";

  const logger = pino();
  const app = bartok().use(requestId()).use(requestLog({ logger }));
  serve(app, { onUnhandledError: logUnhandledError(logger) });
  ```

- **What was thrown** and nobody answered is printed with `console.error`, as without a log, and the line of its request says 500. `logUnhandledError(logger)` is a function for `onUnhandledError` that writes it as an `error` instead: through the logger of its request, so with the ID, and through the one that it is given where no request has one.
- **A route says what its line is**, in its [meta](meta.md): `logOptions(false)` for none, for what a load balancer asks every few seconds, or a level for the line of a request that went well. One that failed is written at its own level still, and `ctx.log` is there either way.

  ```ts
  app.get("/health", logOptions(false), () => text("ok"));
  ```

- **More fields** for the line with `fields`: who asked, which tenant. The function is called when the response is there, with the context as it is then, so with what the hooks after the log defined, whose keys the type cannot know.

  ```ts
  requestLog({
    fields: (ctx) => ({ user: (ctx.user as User | undefined)?.id }),
  });
  ```

- **When it is written**: when the response is there, not when it has been sent. For a body that is streamed, the time is the time until its headers, and what goes wrong while it is sent is not in the line.
- **Where to put it**: after the request ID, and before [a timeout](a-timeout.md) and whatever else may answer in the place of a handler, so that the line has the answer that the client gets. What no route takes has a line only with `onNoRoute`, as with every hook.
