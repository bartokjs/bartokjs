# Adapters

[Deploying](../deploying.md) has a page for each platform, with the entry file, the configuration, the commands, and what to set behind a proxy.

An app's handler doesn't depend on the platform. An adapter turns it into what a platform's server expects, for a program that starts the server itself. Each adapter is in an entry of its own:

```ts
// Node
import { createServer } from "node:http";
import { createNodeListener } from "bartokjs/node";
createServer(createNodeListener(app)).listen(3000);

// Bun
import { createBunHandler } from "bartokjs/bun";
Bun.serve({ port: 3000, fetch: createBunHandler(app) });

// Deno
import { createDenoHandler } from "bartokjs/deno";
Deno.serve({ port: 3000 }, createDenoHandler(app));
```

Every adapter takes an app, as `serve()` does, or a handler (`app.createHandler(options)`) when the handler needs options of its own.

`ctx.request.adapter` has the platform's own objects, and its `name` tells you which adapter it is: `"node-http"` (`req`, `res`), `"bun"` (`server`, `request`), `"deno"` (`info`, `request`), `"cloudflare"` (`env`, `ctx`, `request`), `"fastly"` (`event`, `request`), `"aws-lambda"` (`event`, `context`, `responseStream`), `"azure-functions"` (`request`, `context`), `"fetch"` (`request`, `platform`).

An adapter by itself doesn't keep track of the promises that are given to `request.waitUntil()`. It passes each one to its `waitUntil` option, so that whoever runs the server can wait for them.

**uWebSockets.js** has its adapter in a separate package, [`@bartokjs/uwebsockets`](https://github.com/bartokjs/bartokjs/tree/main/packages/uwebsockets), because it needs the library installed. That package has its own `serve()` as well.

**A body that fails while it's being sent.** A server sends the headers of a response together with the first part of its body. So when a body is an async iterable, an adapter asks it for its first chunk before it sends anything. If the body fails before it has produced anything, the client gets a bare 500. The same goes for a file that can't be opened when it's about to be sent. If the body fails later, its status has already been sent, so the adapter breaks the connection, and the client can't mistake what it received for the whole body. In both cases, the error goes to the adapter's `onUnhandledError`.

On Bun and Deno, the platform handles two things itself:

- **A web stream that a handler created** (a `ReadableStream` as the body) is passed to the platform as it is, which is the fastest way to send it. When the stream fails, Bun breaks the connection, and Deno sends what it has and then breaks the connection. Both do the same when the stream fails before its first chunk. Deno calls the `onError` of its server, which `serve()` connects to `onUnhandledError`. Bun prints the error and notifies nobody.
- **Bun opens a file when it sends it.** If it can't open the file, it calls the `error` function of `Bun.serve`. Without that function, it responds with an error page of its own, which shows the file's path unless Bun is told that it's running in production. `serve()` provides that function: It responds with a bare 500, and passes the error to `onUnhandledError`. A program that calls `Bun.serve` itself is better off with one too.

On Deno:

- **The path doesn't come from the `Host` header.** Deno builds the URL of a request by putting the `Host` header in front of the request target as it was sent. A header like `evil/admin?` would therefore change the path for a program that reads the URL. The adapter removes the header from the URL by its length. A header with a non-ASCII byte can't be removed that way, because Deno decodes it one way for the URL and another way as a header. A request with such a header gets a 400, since no host name has such a byte.
- **You have to give the scheme**: `createDenoHandler(handler, { scheme: "https" })` for a server with a certificate. Without the option, the scheme is `"http"`. Deno doesn't tell a handler which scheme a request came over, and the URL of a request can't be relied on: A client that sends an absolute URL as its request target controls what the URL says. `serve()` sets the option itself.
- **The only limit on the size of a body is the body parser's.** Deno has no limit of its own.
- **A request's signal is Deno's own.** Unless Deno runs with `--unstable-no-legacy-abort`, the signal is aborted when the client disconnects, and also when a response has been sent. Deno prints a notice when the signal is first read.
- **An app that reads the signal should run Deno with `--unstable-no-legacy-abort`.** The signal is then aborted only when the client disconnects, Deno prints no notice, and reading the signal costs about a sixth as much (as of Deno 2.9). See [Deno's documentation of the flag](https://docs.deno.com/go/unstable-no-legacy-abort).
- **The adapter doesn't read the signal unless it's told to.** Deno creates the signal when it's first read. A signal that's created after the client disconnected doesn't report that immediately, but a moment later: The first read of `request.aborted` returns `false` for a client that left before anything read the signal. A read after the next `await` is correct, and a listener on `abortSignal` is called. A handler that decides with a single check should read `abortSignal` or `aborted` when it starts. `lazyAbort: false` makes the adapter read the signal for every request, so that `aborted` is correct whenever it's read. It's an option of `createDenoHandler`, and one of the Deno options of `serve()` (its third argument). It costs a third of the time of a small request, and the notice appears with the first request. A client that disconnects while its body is read is detected without the signal: The read throws a [`RequestAbortedError`](errors.md#when-the-client-disconnects).

## Express and Connect

`createNodeMiddleware` turns a handler into a middleware for Express, for Connect, and for anything else that takes their middleware, such as Vite's development server:

```ts
import express from "express";
import { createNodeMiddleware } from "bartokjs/node";

const server = express();
server.use(createNodeMiddleware(app));
server.use(express.static("public"));
server.listen(3000);
```

- **A request that no route handles goes to `next()`,** with nothing written and its body unread. That's a request whose path has no route, a request whose path has no route for its method, or a request that every route declined. Whatever comes after the middleware responds to it, or Express's own 404 if nothing does.
- **A route's response is sent, whatever its status.** A 404 that a route returns for a note that doesn't exist is that route's response, and so is what `onNoRoute` returns. Only the plain response that the app would send by default is passed on, including when `onNoRoute` returned nothing. To make the app respond to such requests itself, give it an `onNoRoute` that returns a response.
- **An unhandled error goes to `next(error)`,** with nothing written. That's an error that was thrown and that no `onError` hook responded to, where the app by itself would respond with the empty 500. So Express's error handlers receive it, and Vite's development server shows it. To make the app respond to its errors itself, give it an `onError` that returns a response. A response that a route returns is never such an error, whatever its status, and neither is an error of the error map.
- **Bartok doesn't print an error that it passes on**, because whoever receives it does. If an `onUnhandledError` was given, to the middleware or to `createHandler`, it's still called. Errors that can't be passed on are reported the way the listener reports them: a response that can't be written, a body that fails while it's being sent, and an error from a cleanup.
- **Put it before the body parsers.** A body that `express.json()` has read can't be read again. A route with one of Bartok's body parsers after it fails with an error that says so.
- **A body that was saved as `req.rawBody` can be read.** Some hosts read every body before the middleware runs and keep its bytes in that property: Google's Functions Framework does, and so does a body parser whose `verify` option saves them. Bartok's body parsers then read `rawBody`, `request.stream` yields it as a single chunk, and a parser's `maxSize` applies to it. See [Google Cloud Run](../google-cloud-run.md#what-the-functions-framework-does) for what that framework does to a request.
- **Mounted under a path** (`server.use("/api", middleware)`), the app sees the path as Express leaves it, without the `/api`, as an Express router does. The full URL is Express's `originalUrl`, on `ctx.request.adapter.req`.
- **The request is Node's own, unchanged.** The scheme and the address come from the connection, and not from Express's `trust proxy` setting.

The options are those of `createNodeListener`, except for `middleware`.

## Node middleware around the app

It works the other way round too: Bartok's own server takes middleware that was written for Express and Connect. That's useful for what already exists for Node and what an app would otherwise have to implement again, compression above all.

```ts
import compression from "compression";
import express from "express";
import { serve } from "bartokjs/node";

// An app of Express that is moved over, a route at a time.
const old = express();
old.get("/reports", (req, res) => {
  res.send("still from Express");
});

serve(
  app,
  { port: 3000 },
  {
    middleware: {
      before: [compression()],
      after: [old],
    },
  },
);
```

A plain list is the list that runs before the app: `middleware: [compression()]`. `middleware` is one of [Node's options](serve.md) in the third argument of the `serve()` of `bartokjs/node`, and an option of `createNodeListener`. It only exists on Node. The app itself still runs anywhere, and the server defines what surrounds it.

- **Before the app**, each middleware is called in turn with Node's request and response and a `next`. A middleware that responds ends the request there, and the app isn't called. A middleware that wraps the response sees everything that the app writes.
- **After the app**, the middleware gets the requests that no route handles, where the app would respond with its plain 404, 405, or 400. That response is sent when every middleware passes the request on as well, which an Express app does for a path that it has no route for. A route's response is sent, whatever its status, as with `createNodeMiddleware`.
- **An error of a middleware** (one that it throws, one that its promise rejects with, or one that it passes to `next`) goes to the next error middleware, in either list, and the app is skipped. An error middleware has four parameters, as in Express. Put it in a list through `errorMiddleware()`, which only exists for the types. If no error middleware takes the error, it goes to `onUnhandledError`, and the client gets a bare 500.
- **Errors in the app are the app's to handle**, as without middleware: `onError`, the empty 500, `onUnhandledError`. No error middleware receives them. If you need that, use the app as a middleware of an Express app, as shown above.
- **A property that a middleware adds to the request**, like `req.user`, is on `ctx.request.adapter.req`, untyped.
- **A middleware that reads the body takes it away from the app.** The option is meant for middleware that responds early, and for middleware that wraps the response.
- **A WebSocket upgrade request doesn't pass through the middleware.**
- **On an HTTP/2 server**, the middleware gets Node's HTTP/2 request and response objects instead of the HTTP/1.1 ones. `compression`, `helmet`, and `morgan` work there as they usually do.

A server without the option uses the listener that has no code for middleware, and pays nothing for it.

**`compression`** (1.8) works as that middleware. Bartok has [`compress()`](compress.md) of its own, which works on every runtime. An app that moves from Express can keep the middleware. A large body is compressed, a small body passes through uncompressed, a `HEAD` response has its headers, a file gets its 304, a body that the app encoded itself is left alone, a body that fails is cut off for the client, and a client that disconnects is handled. Three things to know:

- **A body that's sent in pieces is flushed after each piece.** A compressor buffers what it's given until it has enough, so a piece would only reach the client together with the last one. `compression` gives the response a `flush()` method for this, and the listener calls it after every piece. Server-sent events also set `no-transform`, so they aren't compressed at all.
- **A range of a file is compressed as the range that it is**, under a `Content-Range` header that describes the uncompressed file. It works the same way behind Express. A range under a kilobyte is sent as it is.
- **A body that passes through uncompressed has no `Content-Length`**: It's sent with chunked encoding.

**These work too**, each used as its package provides it:

- **`helmet`**: Its headers are on every response, including the app's plain 404.
- **`morgan`**: It writes a line for each request. The line doesn't have the length of the response (`-`), because `morgan` reads the `Content-Length` header from the response, and Bartok leaves the length of a complete body for Node to set.
- **`serve-static`**, after the app: It serves a file for a request that no route handles, with ranges and 304s. A route takes precedence over a file with the same name.
- **`http-proxy-middleware`**, after the app: It forwards a request that no route handles to another server, with its body, which nothing has read.

**Middleware that requires Express itself goes inside an Express app**, which is a middleware like any other. `express-rate-limit` is one of these: It reads `req.ip` and responds with `res.status()`, which Node's own request and response don't have, so by itself it fails when the limit is reached.

```ts
const limits = express();
limits.disable("x-powered-by");
limits.use(rateLimit({ windowMs: 60_000, limit: 100 }));

serve(app, {}, { middleware: [limits] });
```

### When the response has been sent

The app has no hook for this, but Node reports it: Its response emits `close` when everything was sent, or when the client disconnected before that. A middleware before the app can listen for that event, which makes it the place for a request log with the time that each request really took.

```ts
serve(
  app,
  {},
  {
    middleware: [
      (req, res, next) => {
        const start = performance.now();

        res.on("close", () => {
          const ms = Math.round(performance.now() - start);
          // Not finished: the client went away before the end.
          const how = res.writableFinished ? "sent" : "cut off";
          console.log(
            `${req.method} ${req.url} ${res.statusCode}, ${how} after ${ms} ms`,
          );
        });

        next();
      },
    ],
  },
);
```

- **`close` is emitted once for every response**, also on a keep-alive connection, and whatever responded: a route, an error of the app, the plain 404, or another middleware.
- **`writableFinished` means that the whole response was handed to the operating system**, not that the client has received it. It's false for a streamed body that the client didn't wait for.
- **Put it first**, so that it also sees the responses of the middleware after it.
- **On other platforms, nothing reports this.** [Cleanup](cleanup.md) describes what works everywhere: A stream releases what it holds in its own `finally`, and `waitUntil()` is for work that the response doesn't wait for.

## Cloudflare Workers

```ts
import { createCloudflareHandler } from "bartokjs/cloudflare";

export default {
  fetch: createCloudflareHandler(app),
};
```

- **`request.waitUntil()` calls the `waitUntil` of the worker's execution context**, the context of the request that it's called for. The response isn't delayed, and the work continues for as long as Cloudflare lets a worker run.
- **`bindings<Env>()` makes the bindings available as `ctx.env`**, for the routes after it: `bartok().use(bindings<Env>())`. It's exported from the same entry. You provide the type, for example the `Env` that `cf workers types` generates, and nothing checks it.
- **The bindings and the execution context** are also on the request's adapter: `ctx.request.adapter.env` and `.ctx`, after you've checked that `adapter.name === "cloudflare"`. `adapter.request` is the worker's own request, with Cloudflare's `cf` property.
- **The `onNoRoute` option passes on a request that no route handles**, to the worker's static assets or to an origin behind the worker: `createCloudflareHandler(app, { onNoRoute: (request, env: Env) => env.ASSETS.fetch(request) })`. It receives the worker's own arguments and, as its last argument, the plain response that it's called in place of. It returns a `Response`, because a worker has to respond. A route's response is sent, whatever its status. See [static assets](#static-assets) below.
- **The client's address** is the `cf-connecting-ip` header, or `null` when there's none. The scheme is the scheme of the URL, which Cloudflare creates.
- **A `HEAD` response** has the `content-length` of the body that a `GET` would return, when that body is a string or bytes. The runtime doesn't set it by itself.
- **Not available:** reading a file from a disk (`file()`, `serveStatic()`), a `closingSignal`, and `compileRouteMatcher`. A worker has no disk, and the platform serves its static files, which is what [static assets](#static-assets) below is about. Workers doesn't allow generating code from strings, which is why the default matcher doesn't generate any. The same matcher, written to a file when the worker is built (`writeRouteMatcher()`, see [A faster matcher](routes.md#a-faster-matcher)), is a module like any other, and it runs in a worker.
- **Cloudflare's network is in front of a deployed worker**, and it changes some requests and responses on the way: see [What Cloudflare's network does](../cloudflare-workers.md#what-cloudflares-network-does).

### Static assets

Cloudflare serves a worker's static files itself. They're the files in the project's `public` folder, and the worker accesses them through a binding.

```ts
// cloudflare.config.ts
import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/worker.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "my-app",
    compatibilityDate: "2026-12-01",
    entrypoint,
    assets: { runWorkerFirst: true },
    env: {
      ASSETS: bindings.assets(),
    },
  },
});
```

A `wrangler.jsonc` has the same options under other names: see [With Wrangler](../cloudflare-workers.md#with-wrangler).

```ts
import { bartok, json } from "bartokjs";
import { bindings, createCloudflareHandler } from "bartokjs/cloudflare";

interface Env {
  ASSETS: Fetcher;
}

const app = bartok()
  .use(bindings<Env>())
  .get("/api/hello", () => json({ hello: "world" }))
  // A file behind a hook of the app.
  .useGroup("/members", (group) =>
    group
      .beforeHandler(membersOnly)
      .get("{+rest}", (ctx) =>
        ctx.env.ASSETS.fetch(ctx.request.toWebRequest()),
      ),
  )
  // One file for every address under a path.
  .get("/app{+rest}", (ctx) =>
    ctx.env.ASSETS.fetch(ctx.request.toWebRequest("/")),
  );

export default {
  fetch: createCloudflareHandler(app, {
    // And the files for what no route takes, or the app's 405 where its
    // path has routes for other methods and the files have nothing.
    onNoRoute: async (request, env: Env, _ctx, plain) => {
      const asset = await env.ASSETS.fetch(request);
      return plain.status === 405 && asset.status >= 400 ? plain : asset;
    },
  }),
};
```

- **The configuration decides whether the assets or the worker gets a request first**, and that decides what the app can do with a file. Without `runWorkerFirst`, the assets come first: A request for a file that exists never reaches the worker, so none of the app's hooks run for it. **A guard in the app doesn't protect such a file**, no hook sets a header on it, and a route with the same path as a file is never called. With `runWorkerFirst: true`, the routes come first, and `onNoRoute` passes on the requests that none of them handles. In between, `runWorkerFirst` can be a list of the paths for which the worker comes first, such as `["/api/*", "/members/*"]`.
- **A route serves a file by returning the binding's response**, which is a `Response`. The hooks after the route run for it, so an `afterSerialization` hook can set its headers. Give the binding the request, as `ctx.request.toWebRequest()` does, and not only a URL: The assets are served with an `etag`, and a visitor whose cached copy is still valid only gets a 304 when the binding receives the headers of the visitor's request.
- **To serve a different file than the one that was requested**, name it by the URL that the assets serve it at: `toWebRequest("/")` and `toWebRequest("/about")`, not `/index.html` and `/about.html`. The assets redirect from those two, and the redirect would be sent to the visitor.
- **A request that the assets have no file for either** gets the assets' own response: an empty 404, or what `assets.notFoundHandling` in the configuration specifies, which is a page from the folder (`"404-page"`) or the folder's `index.html` for every URL (`"single-page-application"`).
- **A request with a method that its path's routes don't handle is passed on too**, like every request that no route handles, because a page in the folder and the route that handles its form may share a path. With `(request, env: Env) => env.ASSETS.fetch(request)` alone, the response is then the assets' response, and not the app's 405 with its `allow` header. The last argument, `plain`, is the response that the app would have sent by itself. The option above sends it when it's a 405 and the assets have nothing.
- **A form that's submitted to the URL of its own page** only reaches its route when the worker comes first. Otherwise, the assets respond to it themselves with a 405, because the page exists.

## Fastly Compute

```ts
import { createFastlyListener } from "bartokjs/fastly";

addEventListener("fetch", createFastlyListener(app));
```

`createFastlyHandler()` returns the response for an event, and the service calls `event.respondWith()` itself. Use it when the service gets some of its responses from another source, such as a static file server. It takes the same options as `createFastlyListener()`.

```ts
import { createFastlyHandler } from "bartokjs/fastly";

const respond = createFastlyHandler(app);

addEventListener("fetch", (event) => {
  event.respondWith(
    staticFile(event.request).then((file) => file ?? respond(event)),
  );
});
```

- **`request.waitUntil()` calls the `waitUntil` of the fetch event**, and the event is on the request's adapter: `ctx.request.adapter.event`, after you've checked that `adapter.name === "fastly"`. The event accepts a promise while it's active: while the response is being created, while its body is being sent, and while a promise that it was given earlier is pending. So a handler can call it after an `await`, and a body can call it while it's being sent. Code that outlived the response with nothing keeping the event active (a timer, a promise that wasn't given to anything) gets an exception, `FetchEvent#waitUntil called on inactive event`. That's the rule of a service worker's event. On a server, the same call is accepted, and in a Cloudflare worker, such code never runs.
- **The client's address** comes from the event. **The scheme** is `https` for a client that connected with TLS, which the event reports as well, and the `scheme` option sets it when the event's value shouldn't be used. It's never taken from the URL: The platform builds the URL from the `Host` header and the request target as they were sent, and the adapter removes the header by its length, as on Deno.
- **A request has no `abortSignal`, and `aborted` stays `false`.** The platform has no signals, and it doesn't notify a service when a client disconnects.
- **There's no `AbortController`** (as of `@fastly/js-compute` 4.4), so any code that creates one fails. In Bartok, two things do: `ctx.timeout.signal` of `timeout()` (the time limit itself works without it), and `serverSentEvents()` with a function, because the function is given a signal (an iterable doesn't need one, and neither does a `ServerSentEventsSource`). `proxy()` enforces its time limit without an `AbortController`. A library that's written to run on any platform may create one too. A polyfill makes all of this work, if the service imports it before anything else: `import "abortcontroller-polyfill/dist/abortcontroller-polyfill-only"`. The polyfill can't abort any of the platform's own operations, because Fastly's `fetch` doesn't accept a signal. It only lets code that expects an `AbortController` run.
- **`proxy()` needs a backend.** A service sends its requests to backends that it names, so give `proxy()` a `fetch` that names one: `proxy("https://api.example.com", { fetch: (url, init) => fetch(url, { ...init, backend: "api" }) })`. The host of the URL is sent to the other server as its `Host` header. Without that `fetch`, Fastly creates a backend from the URL itself, if dynamic backends are enabled for the service. `proxy()` doesn't wait for a response longer than its `timeout`, and Fastly has its own timeouts for a backend as well.
- **A service starts from scratch for every request**, from a snapshot of its modules that's taken when it's built. Module-level state, like a counter, a cache, or a connection pool, is reset for each request. Bartok doesn't defer any of its setup to the first request.
- **Not available:** reading a file from a disk (`file()`, `serveStatic()`), and a `closingSignal`. The platform's Web Crypto API can sign, but it can't encrypt (as of `@fastly/js-compute` 4.4). So keep a session with `SignedCookieStore` there, or in a session store that isn't a cookie: `EncryptedCookieStore` fails.
- **Fastly's edge is in front of a published service**: see [What Fastly's edge does](../fastly-compute.md#what-fastlys-edge-does).

## AWS Lambda

For a function that's invoked through a function URL or through an HTTP API of API Gateway, both of which send events in payload format 2.0:

```ts
import { createLambdaHandler } from "bartokjs/aws-lambda";

export const handler = createLambdaHandler(app);
```

And for a function that streams its response, behind a function URL with the invoke mode `RESPONSE_STREAM`:

```ts
import { createStreamingLambdaHandler } from "bartokjs/aws-lambda";

export const handler = createStreamingLambdaHandler(app);
```

- **Which one to use.** `createLambdaHandler` returns a complete response, which is what an HTTP API expects, and a function URL too unless it's configured otherwise. A streamed body is buffered to its end first, and Lambda accepts up to 6 MB. `createStreamingLambdaHandler` sends a body as it's produced, and it only works with a function URL that streams: An HTTP API can't stream, and a streaming handler doesn't return a usable response to an invocation that isn't a streaming one.
- **`request.waitUntil()` delays the response in the first handler, and not in the second.** Lambda suspends a function when it returns, so the first handler doesn't return until that work is done, and the response waits with it. The second handler ends the response and then waits. This applies to everything that uses `waitUntil()`, like `cache()`, which stores its entries that way.
- **The request is the event,** which is in memory. No `Request` is created from it, and the text of a body is the event's string. A body limit still applies to what the app receives of the body. `ctx.request.adapter` has the `event`, the `context` that came with it, and the `responseStream` of a streaming function, after you've checked that `adapter.name === "aws-lambda"`.
- **The path** arrives as the client sent it from a function URL, and decoded from an HTTP API, and the events of both have the same shape. The adapter recognizes a function URL's event by its domain name (`….lambda-url.….on.aws`), and encodes the path of every other event again, so that the adapter doesn't decode anything once more. What an HTTP API decoded is lost before the function is invoked, and on AWS it decodes twice: A client's `%2F` and `%252F` both arrive as a slash, and `//` arrives as `/`. [What AWS does](../aws-lambda.md#what-aws-does) has the details. The `encodedPath` option tells the adapter which of the two an event is, when the adapter can't know.
- **A named stage** comes before the path in API Gateway's event (`/prod/books`), and the app receives that path. Mount the app under the stage's name (`bartok().use("/prod", app)`), or use the `$default` stage.
- **The client's address** comes from the event, the scheme is `https`, and the host is the `Host` header. If something else is in front of the function, like CloudFront in front of a function URL, the `origin` and `proxy` options work as they do for a server: see [Behind a proxy](serve.md#behind-a-proxy).
- **A complete response** has a string body as it is. A body of bytes is sent as text when the bytes are valid UTF-8, and in Base64 otherwise. Each cookie is an entry in the result's `cookies`. The `Content-Length` is left to the platform, except for a `HEAD`, which gets the length that a `GET` would have. On AWS, a function URL and an HTTP API both replace that with 0.
- **A streamed response** is given a `Content-Length` when the length is known: for a complete body, for a file, and when the response sets the header itself. A function URL doesn't send it: It sends every streamed response in chunks. If a body fails after its first chunk, the function fails too, after the work of `waitUntil()` is done. Lambda counts that as an error of the function, but a function URL ends the response normally, so the client can't tell that the body is incomplete. The error is reported before that.
- **The headers of a connection are left out of a response:** `Connection`, `Keep-Alive`, `Proxy-Connection`, `Transfer-Encoding`, and `Upgrade`. A function has no connection, and an HTTP API passes those headers on to the client. Over HTTP/2, a client treats a response with `Upgrade` as a protocol error.
- **A request has no `abortSignal`, and `aborted` stays `false`:** Lambda doesn't notify a function when a client disconnects. There's no `closingSignal`.
- **An event of another shape** (payload format 1.0 of a REST API, an event of a load balancer, or anything that isn't a request) isn't handled: The function fails with an error that says which events it accepts.
- **The types** of the event, the context, and the result are declared in the entry, so you don't have to install anything for them. The types of `@types/aws-lambda` are compatible with them.
- **Lambda can also run an app as a server**, for which `serve()` is enough and no adapter is needed. A function like the ones above costs nothing while there's no traffic, which makes it a good fit for low traffic and for traffic in bursts.
- **AWS changes some requests and responses on the way**, and a function URL and an HTTP API don't do the same: see [What AWS does](../aws-lambda.md#what-aws-does).

## Azure Functions

For an HTTP function in the Node.js programming model v4 (`@azure/functions`):

```ts
import { app as azure } from "@azure/functions";
import { createAzureHandler } from "bartokjs/azure-functions";

azure.http("app", {
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
  authLevel: "anonymous",
  route: "{*path}",
  handler: createAzureHandler(app),
});
```

- **The request is Azure's `HttpRequest`,** and the adapter reads the method, the URL, the headers, and the body from it. No `Request` is created from it, unless the app asks for one with `toWebRequest()` or mounts a Fetch API handler. `ctx.request.adapter` has that `request` and the invocation's `context`, after you've checked that `adapter.name === "azure-functions"`.
- **The response is the object that Azure's library accepts from a function,** and no `Response` is created. A body that's a string or bytes is passed on as it is.
- **The status must be from 200 to 599.** Azure's library creates a `Response` from what the function returns, and a `Response` can't have another status. A response with another status, or with a header that a `Response` rejects, gets a bare 500, and the error goes to `onUnhandledError`.
- **A response that sets two or more cookies has them in the result's `cookies`,** parsed from its `Set-Cookie` headers, because Azure's library sends only the last of several headers with the same name. Azure writes those cookies itself. A response that sets one cookie keeps its header. See [Cookies](../azure-functions.md#cookies) for what Azure changes.
- **The scheme and the host** come from the request's URL and its `Host` header. Azure Functions passes no client address to a function, so the address is `null` unless `proxy` is set: Azure's front end reports it in `X-Forwarded-For`. The `origin` and `proxy` options work as they do for a server: see [Behind a proxy](serve.md#behind-a-proxy).
- **The `Content-Length` is left to the platform,** except for a `HEAD`, which gets the length that a `GET` would have.
- **A body that fails after its first chunk ends there**, and the adapter doesn't break the connection, because a function has none. The client gets the part that was produced, and a normal end. The error is reported before that.
- **`request.waitUntil()` doesn't delay the response**, and nothing waits for the work.
- **A request has no `abortSignal`, and `aborted` stays `false`:** Azure Functions doesn't notify a function when a client disconnects. There's no `closingSignal`.
- **The types** of the request, the context, and the result are declared in the entry. The types of `@azure/functions` are compatible with them.
- **Azure changes some requests and responses on the way**, it answers CORS preflights itself, and it sends a response as it's produced only with HTTP streams: see [HTTP streams](../azure-functions.md#http-streams), [CORS](../azure-functions.md#cors), and [What Azure does](../azure-functions.md#what-azure-does).

## A Fetch API handler

`createFetchHandler` turns a handler into a function that takes a `Request` and returns a `Response`. Use it where such a function is expected: on a runtime that has no adapter of its own, in a route of another framework that passes its requests on, and in tests, which need no server this way ([Testing](testing.md)).

```ts
import { createClient } from "bartokjs/client";
import { createFetchHandler } from "bartokjs/fetch";

const handle = createFetchHandler(app);

// In a test
const response = await handle(new Request("http://localhost/notes/7"));

// The typed client, without a server
const client = createClient<typeof app>({
  baseUrl: "http://localhost",
  fetch: (url, init) => Promise.resolve(handle(new Request(url, init))),
});

// In a Hono app
hono.all("/api/*", (c) => handle(c.req.raw));
```

- **The request** has the path and the query string of the `Request`'s URL. Its host is the `Host` header, or the host of the URL for a request without that header, like one that a test creates. Its `adapter` has the name `"fetch"`, and the `request` that the function received.
- **The second argument** is whatever the platform passes along with the request: the context of a function on Netlify or Vercel, or Deno's `info`. The function accepts it as it is, so you can export the function directly (`export default handle`). It's the adapter's `platform`, and it's passed to the `remoteAddress` option. When it has a `waitUntil` method, `request.waitUntil()` calls that method, each request with its own second argument, and the `waitUntil` option isn't called.
- **When the function runs behind a proxy**, or behind anything else that clients connect to instead, the `origin` and `proxy` options work as they do for a server: see [Behind a proxy](serve.md#behind-a-proxy). With `proxy`, the `remoteAddress` option provides the address of the peer that connected, and the request has the address that the proxies report.
- **The `onNoRoute` option passes on a request that no route handles**, in place of the plain 404, 405, or 400. It receives the `Request`, the second argument, and that plain response as a `Response`, and the function returns whatever it returns. The plain response is there for an `onNoRoute` that looks somewhere else and finds nothing there: `(request, _platform, plain) => …` can return it, and its status distinguishes a path that the app doesn't have from a path that doesn't have the method. `onNoRoute` can also return nothing, on a platform that treats that as "continue", as Netlify and Vercel do for code that runs in front of a site: `createFetchHandler(app, { onNoRoute: () => undefined })`. The type of the function says that it may return nothing only in that case. A route's response is sent, whatever its status, and so is the response of the app's own `onNoRoute`. The body of the request is unread, unless one of the app's hooks read it.
- **Options.** `scheme` defaults to the scheme of the URL. Set it when the URL doesn't show how the client connected, as behind a proxy that terminates TLS. `remoteAddress` is a function that receives the `Request` and the second argument and returns the client's address, for when one of them has it (`(_, context) => context.ip`). Without it, the address is `null`. (On every adapter, the address of a client that connected over IPv4 to a server that also accepts IPv6 is given without the `::ffff:` prefix that the system adds.) `waitUntil`, `onUnhandledError`, and `closingSignal` are the same as on every adapter.
- **A `HEAD` response** has the body that a `GET` would return, when that body is a string or bytes: A Fetch API server sends its length and leaves the body out. A stream isn't read for a `HEAD`.
- **On Bun, on Deno, and in workerd, the function has that runtime's own code.** The package's export conditions (`bun`, `deno`, `workerd`) select it, and nothing is detected when the program runs. A file is sent the way Bun and Deno send one, and a request's adapter names the runtime (`adapter.runtime`, which is `undefined` elsewhere), which is how `@bartokjs/ws` knows how to create a WebSocket there. A bundle for one of these runtimes has to name the condition: see [Bundling](../bundling.md).
- **To serve on Node, Bun, or Deno, use their own adapters.** They know what this one can't: the client's address, the server's limits, and on Deno, that a request's signal has to be read before the client can disconnect.

## Writing your own adapter

An adapter consists of three things: a request (a class that implements `BartokRequest`), a call to the handler (`handler.createContext()`, putting the request on the context, and `handler.run(ctx)`), and a writer for the result, which is a `BartokResponse` or a Fetch `Response`. The adapters in this package and `@bartokjs/uwebsockets` serve as examples.

`bartokjs/adapter` exports what they're written with, in addition to what the main entry exports:

- `parseRequestTarget(target)` returns the path of a request in canonical form and its query string, or `undefined` for a target that should get a 400. `stripAbsoluteForm(target, host)` converts a target in absolute form (a whole URL) into a target that `parseRequestTarget` accepts. `parseRewriteTarget(path)` is for the request's `rewrite()`.
- `isValidHost(rawHost)` tells you whether a `Host` header can be made into a URL, for `toURL()` and `toWebRequest()`.
- `clientAddress(address)` removes the `::ffff:` prefix from an IPv4 address.
- `printError` is where an error goes when no `onUnhandledError` was given, and `RequestOwner` is the type of the object that a request is given for its `waitUntil()` and `reportError()`.
- `HANDLER` is the key under which a request exposes the handler that it was given to (`get [HANDLER]() { return handler; }`). `dispatch()` and `selfFetch()` find the app through it, and reject a request that has no handler.

A Bartok response can be written without creating its headers object. `response.peekHeaders()` returns the headers when the response has any, with `flat` as their names and values in turn, and `response.contentType` is the content type of a response that has none. A response belongs to one request: An adapter rejects a response whose `used` is set, and sets it. An adapter that can pass unhandled requests on to something else checks `noRoute`, which is only set on the plain 404, 405, or 400 that an app sends by itself. An adapter that can pass errors on to something else checks `unhandled`, which is set on the plain 500 for an unhandled error, with the error as `thrown`. A body that's marked with `UPGRADE` isn't written. The adapter calls the mark's function with the request and the response, and that function takes over the connection (see [WebSockets](websockets.md)). Code that creates such a body creates it for the adapters that it knows: `@bartokjs/ws` responds with a 501 behind any other adapter.

**To write a `serve()` of your own**, for a server that isn't one of the runtimes' own, use `bartokjs/server-base`. Its `AbstractServer` class has everything that the `serve()` of this package does except the server itself: the states, the closing sequence, `waitUntil()`, the log lines, and the signal handling. A class that extends it starts its server, reports what happens to the server (`onNativeListening`, `onNativeError`, `onNativeClose`), and implements how to close it (`closeNative`, `forceCloseConnections`). `portOf`, `hostnameOf`, and `forwardingOf` read `PORT`, `HOST`, `ORIGIN`, and `TRUST_PROXY` as the other servers do. The entry uses `node:process`. `@bartokjs/uwebsockets` is an example.
