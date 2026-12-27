# The server

Every Node tutorial ends with `app.listen(3000)`. What comes later is found in a blog post, usually after a deploy has cut off somebody's request: a handler for `SIGTERM` that stops taking connections, waits for the ones in flight, and gives up after a while. Fastify's `app.close()` does the waiting, but listening for the signal and calling it is still up to you. Bartok's `serve()` does all of that when you give it nothing but your app, and it does it the same way on Node, Bun, and Deno.

```ts
import { bartok, text } from "bartokjs";
import { serve } from "bartokjs/serve";

const app = bartok().get("/", () => text("Hello"));

serve(app);
```

Here's what you get from that one line:

- It listens on the port in the `PORT` environment variable, or on 3000, on every address of the machine.
- It prints where it listens.
- On Ctrl+C or `SIGTERM`, it shuts down gracefully.

A `PORT` that isn't a port, like `abc`, is an error. It doesn't quietly fall back to 3000. The `HOST` environment variable selects the address: With `HOST=127.0.0.1`, the server only accepts connections from the same machine, which is what a server behind a reverse proxy on that machine needs.

## Why there's a `serve()` at all

Node has `http.createServer`, Bun has `Bun.serve`, and Deno has `Deno.serve`. They start differently, they stop differently, and they report errors differently. `serve()` is the same function for all three, so the file that you wrote for one runs on the others. Which server it uses is decided when the package is imported, and your code doesn't have to check.

You don't have to use it. Each runtime has an adapter that turns your app into what its own server wants, like `createNodeListener` for `http.createServer`. But then the shutdown is yours to write.

## Shutting down gracefully

When your hosting platform deploys a new version, it sends `SIGTERM` to the old one. A process that just exits takes the requests that it was working on with it, and each of those is an error for somebody. So `serve()` does this:

1. It stops taking new connections.
2. It waits for the requests that are being handled, for up to 10 seconds.
3. It ends the process.

```
Shutting down in 10 seconds... Press Ctrl+C again to force.
Server closed.
```

In a terminal the first line counts down the seconds. Where the output goes to a file or to a platform's logs, it's printed once, and it mentions Ctrl+C only if that's what stopped the server.

A second Ctrl+C doesn't wait, for when it's you at the keyboard and not a platform. The time can be changed, or the whole thing turned off:

```ts
// Give them 30 seconds
serve(app, { gracefulShutdown: 30_000 });
```

With `gracefulShutdown: false`, `serve()` leaves the signals alone, and you're back to writing your own handler. There's one good reason to do that, and it's [below](#closing-your-database).

### Work that goes on after the response

Sometimes you don't want the client to wait for something. Our link shortener records every visit, and the redirect shouldn't be held up by it. `waitUntil` takes a promise that the response doesn't wait for:

```ts
import { bartok, empty } from "bartokjs";
import { recordVisit } from "./links.ts";

const app = bartok().get("/{slug}", (ctx) => {
  ctx.request.waitUntil(recordVisit(ctx.params.slug));

  return empty({
    status: 302,
    headers: { location: "https://example.com" },
  });
});
```

You could just call `recordVisit` and not await it. The difference is that the server knows about a promise that was given to `waitUntil`. A graceful shutdown waits for it, and if it rejects, the error is [reported](errors.md#reporting) instead of becoming an unhandled rejection. On platforms like Cloudflare Workers, where the code stops when the response is sent, it's also what keeps the work alive. For that to work everywhere, call `waitUntil` while the request is still being answered, as the handler above does. A timer that fires after the response is too late on those platforms: A worker has stopped by then, and Fastly throws.

### Responses that take long

Ten seconds is plenty for most requests, but not for a download or a stream that stays open for minutes. A handler like that can find out that the server is closing, and finish early instead of being cut off:

```ts
import { bartok, BartokResponse } from "bartokjs";

const app = bartok().get("/ticks", (ctx) => {
  const closing = ctx.request.closingSignal;

  async function* ticks() {
    const encoder = new TextEncoder();

    while (!closing?.aborted) {
      yield encoder.encode(`${new Date().toISOString()}\n`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  return new BartokResponse(ticks());
});
```

`closingSignal` is an `AbortSignal` that's aborted when the server starts to close. It's `undefined` where there's no server, like in a test. [Server-sent events](realtime.md) watch it by themselves.

### Closing your database

It's natural to want to close the database after the last request. `onClosed` is the place for it. It's called when the server has closed, and the process waits for the promise that it returns before it exits:

```ts
import { bartok, text } from "bartokjs";
import { serve } from "bartokjs/serve";
import { db } from "./db.ts";

const app = bartok().get("/", () => text("Hello"));

serve(app, {
  async onClosed() {
    await db.close();
  },
});
```

The wait has a limit: as long again as the requests were given, so 10 seconds unless `gracefulShutdown` says otherwise. A second signal ends it at once. An error from it is reported, and the process still exits.

If that's not enough, because the limit doesn't fit or the process shouldn't exit by itself, take over the signals instead:

```ts
import { bartok, text } from "bartokjs";
import { serve } from "bartokjs/serve";
import { db } from "./db.ts";

const app = bartok().get("/", () => text("Hello"));

const server = serve(app, { gracefulShutdown: false });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await server.close();
    await db.close();
    process.exit(0);
  });
}
```

`server.close()` does what a graceful shutdown does, without the time limit: It stops taking connections, and resolves when the last request and the last `waitUntil` are done. `server.close({ force: true })` doesn't wait for anything.

## Your own log lines

`serve()` prints three kinds of lines: where it listens, a countdown while it closes, and that it closed. Each has a hook that replaces it, and `silent: true` turns them all off:

```ts
serve(app, {
  onListening({ hostname, port }) {
    console.log(`Up on ${hostname}, port ${port}`);
  },
  onClosing() {
    console.log("Going down");
  },
  onClosed() {
    console.log("Bye");
  },
});
```

## Starting and stopping it yourself

`serve()` returns the server right away. That's mostly useful in tests and scripts:

```ts
const server = serve(app, { port: 0, silent: true });
await server.ready;

console.log(server.address); // { hostname: "::", port: 49152 }

await server.close();
```

- **`port: 0`** asks the system for a free port.
- **`ready`** resolves when the server listens. It rejects when it can't, for example because the port is taken.
- **`address`** is where it listens, once it does.
- **`await using server = serve(app)`** closes it at the end of the block. [Testing](testing.md#when-you-need-a-real-server) uses that.

If the port is taken and you never looked at `ready`, the error is printed and the exit code is set to 1. With nothing else to keep it running, the process then exits, and a server that didn't start doesn't go unnoticed. Bartok doesn't call `process.exit()` for this, so a process that has other work, like a second server or a timer, keeps running and exits with code 1 when that work is done.

## HTTPS and HTTP/2

Most apps leave these to the proxy in front of them. When there isn't one:

```ts
import { readFileSync } from "node:fs";
import { bartok, text } from "bartokjs";
import { serve } from "bartokjs/serve";

const app = bartok().get("/", () => text("Hello"));

serve(app, {
  tls: {
    key: readFileSync("key.pem", "utf8"),
    cert: readFileSync("cert.pem", "utf8"),
  },
  http2: true,
});
```

`http2` is for Node and Bun. Deno supports HTTP/2 without an option.

## Options of one runtime

`serve` from `bartokjs/serve` only takes options that mean the same thing everywhere. For the options of a single runtime, import `serve` from that runtime's entry. It takes a third argument, which is passed to the runtime's own server:

```ts
import { bartok, text } from "bartokjs";
import { serve } from "bartokjs/node";

const app = bartok().get("/", () => text("Hello"));

serve(app, { port: 3000 }, { keepAliveTimeout: 65_000 });
```

`bartokjs/bun` and `bartokjs/deno` work the same way, with the options of `Bun.serve` and `Deno.serve`. The import says which runtime the file is for, so nobody is surprised when it doesn't run on another.

## Summary

1. `serve(app)` listens on `PORT` or 3000, on Node, Bun, and Deno.
2. On `SIGTERM` or Ctrl+C it stops taking connections, waits up to 10 seconds for the requests in flight, and exits.
3. `ctx.request.waitUntil()` is for work that the response doesn't wait for. The shutdown waits for it.
4. To close a database after the last request, use `onClosed`. The process waits for the promise that it returns before it exits.
5. `ready`, `address`, `close()`, and `port: 0` are for starting and stopping a server from code.
6. Options of a single runtime go in the third argument of that runtime's own `serve`.

<!-- snippets
import { bartok, text } from "bartokjs";
import { serve } from "bartokjs/serve";

const app = bartok().get("/", () => text("Hello"));
-->
