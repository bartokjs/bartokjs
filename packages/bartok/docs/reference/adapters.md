# Adapters

How to deploy on each platform (the entry, the configuration, the commands, and what to set behind a proxy) has a page each: see [Deploying](../deploying.md).

An app's handler knows nothing of the platform. An adapter, each in an entry of its own, makes of it what a platform's server wants, for a program that starts the server itself:

```ts
// Node
import { createServer } from "node:http";
import { createNodeListener } from "bartokjs/node";
createServer(createNodeListener(app.createHandler())).listen(3000);

// Bun
import { createBunHandler } from "bartokjs/bun";
Bun.serve({ port: 3000, fetch: createBunHandler(app.createHandler()) });

// Deno
import { createDenoHandler } from "bartokjs/deno";
Deno.serve({ port: 3000 }, createDenoHandler(app.createHandler()));
```

`ctx.request.adapter` has what only the platform has, told apart by its `name`: `"node-http"` (`req`, `res`), `"bun"` (`server`, `request`), `"deno"` (`info`, `request`), `"cloudflare"` (`env`, `ctx`, `request`), `"fastly"` (`event`, `request`), `"aws-lambda"` (`event`, `context`, `responseStream`), `"fetch"` (`request`, `platform`).

An adapter by itself keeps no track of the promises of `request.waitUntil()`: its `waitUntil` option is given each one, for who runs the server to wait for.

**uWebSockets.js** has its adapter in a package of its own, [`@bartokjs/uwebsockets`](https://github.com/bartokjs/bartok/tree/main/packages/uwebsockets), since it needs the library installed. It has a `serve()` of its own there as well.

**A body that fails while it is sent.** A server sends the headers of a response with the first of its body, so an adapter asks a body that is an async iterable for its first chunk before anything is sent. One that fails before it has given anything is answered with a bare 500, and so is a file that cannot be opened when it is to be sent. One that fails later has had its status sent: the connection is broken, so that the client does not take what it got for the whole. Either way the error goes to the adapter's `onUnhandledError`.

Two things are the platform's, on Bun and Deno:

- **A web stream that a handler made** (a `ReadableStream` as the body) is given to the platform as it is, which is the fastest way for it. When it fails, Bun breaks the connection and Deno sends what it has and breaks it, also before the first chunk. Deno tells the `onError` of its server, which `serve()` gives to `onUnhandledError`. Bun prints the error and tells nobody.
- **Bun opens a file when it sends it.** For one that it cannot open it asks the `error` function of `Bun.serve`, and without one it answers with a page of its own, which says where the file is unless Bun is told that it runs in production. `serve()` gives that function: a bare 500, and the error to `onUnhandledError`. A program that calls `Bun.serve` itself is better off with one.

On Deno:

- **The path does not come from the `Host` header.** Deno makes the URL of a request by putting the header before the target as it came, so a header of `evil/admin?` would move the path of a program that reads the URL. The adapter cuts the header off by its length. A header with a byte above ASCII cannot be cut off, since Deno reads it in one way for the URL and in another as a header, and is answered with a 400: no host has such a byte.
- **The scheme has to be told**: `createDenoHandler(handler, { scheme: "https" })` for a server with a certificate, and `"http"` without the option. Deno says nothing about it to a handler, and the URL of a request is no witness: a client that sends a whole URL as its target chooses what it says. `serve()` gives the option itself.
- **There is no limit for a body but that of a body parser**: Deno has none of its own.
- **The signal of a request is Deno's.** Unless Deno runs with `--unstable-no-legacy-abort`, it is aborted not only when the client goes away but also when a response has been sent, and Deno prints a notice when the signal is first read.
- **The adapter does not read the signal unless told to.** Deno makes the signal when it is first read, and one that is made after the client went away says so a moment later, not at once: the first look at `request.aborted` is `false` for a client that left before anything looked. A look after the next `await` is right, and a listener on `abortSignal` is called. A handler that decides by one look reads `abortSignal` or `aborted` when it starts. `lazyAbort: false`, an option of `createDenoHandler` and one of Deno's options of `serve()` (its third argument), has the adapter read the signal for every request, so that `aborted` is right whenever it is asked. That costs a third of a small request, and the notice comes with the first one.

## Express and Connect

`createNodeMiddleware` makes of a handler a middleware for Express, Connect and what takes theirs, such as the development server of Vite:

```ts
import express from "express";
import { createNodeMiddleware } from "bartokjs/node";

const server = express();
server.use(createNodeMiddleware(app.createHandler()));
server.use(express.static("public"));
server.listen(3000);
```

- **A request that no route takes goes to `next()`,** with nothing written and its body unread: one whose path no route has, one whose method its path does not have, and one that every route declined. So what comes after the middleware answers it, and Express's own 404 when nothing does.
- **What a route answers is sent, whatever its status.** A 404 that a route returns for a note that is not there is that route's answer, and so is what `onNoRoute` returns. Only the plain answer that the app would give by itself is handed on, also when `onNoRoute` returned nothing. To have the app answer such requests itself, give it an `onNoRoute` that answers.
- **An error that nothing handled goes to `next(error)`,** with nothing written: what was thrown and answered by no `onError` hook, where the app by itself would answer with the empty 500. So the error handlers of Express hear of it, and the development server of Vite shows it. To have the app answer its errors itself, give it an `onError` that answers. What a route returns is no such error, whatever its status, and neither is an error of the error map.
- **Bartok does not print an error that it hands on**, since who gets it does. An `onUnhandledError` that was given, to the middleware or to `createHandler`, is still told. What leaves nothing to hand on is reported as with the listener: a response that cannot be written, a body that fails while it is sent, an error from a cleanup.
- **Put it before the body parsers.** A body that `express.json()` has read cannot be read again: a route with a body parser of Bartok after it fails with an error that says so.
- **Under a path** (`server.use("/api", middleware)`) the app sees the path as Express leaves it, without the `/api`, as a router of Express does. The whole is Express's `originalUrl`, on `ctx.request.adapter.req`.
- **The request is Node's as it came:** the scheme and the address are the connection's, not what Express makes of them with `trust proxy`.

The options are those of `createNodeListener`, but for `middleware`.

## Middleware of Node around the app

The other way round: a server of Bartok's own takes the middleware that was written for Express and Connect, for what Node has already and an app would have to do again. Compression, above all.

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

A list by itself is the one before the app: `middleware: [compression()]`. It is one of [Node's options](a-server.md) of `serve()` of `bartokjs/node`, its third argument, and an option of `createNodeListener`. It is of Node alone: the app stays what runs anywhere, and the server says what stands around it.

- **Before the app**, each is called in turn with Node's request and response and a `next`. One that answers ends the request there, and the app is not asked. One that wraps the response sees everything that the app writes.
- **After the app** come the requests that no route takes, where the app would answer with its plain 404, 405 or 400. That answer is sent when they all pass the request on too, which an app of Express does with what it has no route for. What a route answers is sent, whatever its status, as with `createNodeMiddleware`.
- **An error of a middleware** (what it throws, what a promise of it rejects with, what it gives to `next`) goes to the next middleware for errors, in either list, and the app is passed by. Such a one has four parameters, as in Express, and is put in a list through `errorMiddleware()`, which is for the types alone. Without one that takes it, the error goes to `onUnhandledError` and is answered with a bare 500.
- **What goes wrong in the app is the app's**, as without middleware: `onError`, the empty 500, `onUnhandledError`. No middleware for errors hears of it. For that, the app is the middleware of an Express app, above.
- **What a middleware leaves on the request** (`req.user`) is on `ctx.request.adapter.req`, without a type.
- **One that reads the body takes it from the app.** The place is for what answers early and what wraps the response.
- **A request for a WebSocket does not pass through them.**
- **On a server of HTTP/2** they are given what Node has there in place of a request and a response of HTTP/1.1. `compression`, `helmet` and `morgan` were run so, and did what they do.

A server without the option is the one that knows nothing of it, and pays nothing.

**Tried with `compression`** (1.8), by the tests of the repository. A large body is compressed and the same when decoded, a small one passes, a `HEAD` has its headers, a file gets its 304, what the app encoded itself is left alone, a body that fails is cut off for the client, and a client that leaves is seen to. Three things to know:

- **A body that comes in pieces is flushed after each.** What compresses holds what it is given until it has enough, so a piece would reach the client with the last one. It gives the response a `flush()` for this, which the listener calls after every piece. Server-sent events say `no-transform` besides, and are not compressed at all.
- **A part of a file is compressed as the part that it is**, under a `Content-Range` that speaks of the file: so it is behind Express too. A part under a kilobyte is sent as it is.
- **The length of a body that passes uncompressed is not said**: it is sent in chunks.

**Tried with these too**, each as it comes from its package:

- **`helmet`**: its headers are on everything that is sent, the app's plain 404 too.
- **`morgan`**: a line for each request. The length of the response is not in it (`-`): it asks the response for the header, and Bartok leaves the length of a whole body to Node.
- **`serve-static`**, after the app: a file for what no route takes, with its parts and its 304. A route comes before a file of the same name.
- **`http-proxy-middleware`**, after the app: what no route takes goes to another server, with its body, which nothing has read.

**What asks for Express itself goes inside an app of Express**, which is a middleware as any other. `express-rate-limit` is such a one: it reads `req.ip` and answers with `res.status()`, which Node's own do not have, so by itself it fails when the limit is reached.

```ts
const limits = express();
limits.disable("x-powered-by");
limits.use(rateLimit({ windowMs: 60_000, limit: 100 }));

serve(app, {}, { middleware: [limits] });
```

### When a response has been sent

The app has no hook for it, and Node tells: its response closes when everything was sent, or when the client went away before that. A middleware before the app can wait for that, which is the place for a log of requests with the time that they really took.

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

- **It closes once for every response**, also on a connection that is kept for the next request, and for whatever answers: a route, an error of the app, the plain 404, another middleware.
- **`writableFinished` says that all of it was given to the system**, not that the client has it. It is false for a body in pieces that the client did not wait for.
- **Put it first**, so that it also sees what a middleware after it answers.
- **Elsewhere nothing tells.** What runs anywhere is in [Cleanup](cleanup.md): a stream gives back what it took in its own `finally`, and `waitUntil()` is for work that the response does not wait for.

## Cloudflare Workers

```ts
import { createCloudflareHandler } from "bartokjs/cloudflare";

export default {
  fetch: createCloudflareHandler(app.createHandler()),
};
```

- **`request.waitUntil()` is the `waitUntil` of the worker's context**, the one of the request that it is called for: the response is not held back, and the work goes on for as long as Cloudflare lets a worker.
- **`bindings<Env>()` puts the bindings into the context**, as `ctx.env`, for the routes after it: `bartok().use(bindings<Env>())`, from the same entry. The type is the program's to say, as the `Env` that `wrangler types` writes; nothing checks it.
- **The bindings and the context** are also on the request's adapter: `ctx.request.adapter.env` and `.ctx`, once `adapter.name === "cloudflare"` has been looked at. `adapter.request` is the worker's own request, with Cloudflare's `cf` on it.
- **The option `onNoRoute` hands on a request that no route takes**, to the static assets of the worker or to an origin behind it: `createCloudflareHandler(app.createHandler(), { onNoRoute: (request, env: Env) => env.ASSETS.fetch(request) })`. It is given what the worker was given and, last, the plain answer that it is asked in place of, and returns a `Response`, since a worker has to answer. What a route answers is sent, whatever its status. See [static assets](#static-assets) below.
- **The address of the client** is the header `cf-connecting-ip`, and `null` where there is none. The scheme is that of the URL, which Cloudflare makes.
- **A `HEAD`** has the `content-length` of the body that a `GET` would get, for a string or bytes. The runtime does not say it by itself.
- **Not there:** a file from a disk (`file()`, `serveStatic()`), since a worker has none and its static files are the platform's to serve, which is what [static assets](#static-assets) below is about; a `closingSignal`; and `compileRouteMatcher`, since a worker cannot make code of strings, which is why the default matcher does not. The same matcher written when the worker is built (`writeRouteMatcher()`, see [A faster matcher](routes.md#a-faster-matcher)) is a module like any other, and runs there.
- **Tested in workerd**, the runtime of Workers, through Miniflare. What stands in front of a worker that is deployed, Cloudflare's edge, was not there: what it does with a request line that is no URL, and whether a client that goes away is told to the worker, is not known from these tests.

### Static assets

The static files of a worker are Cloudflare's to serve: a folder that the configuration of the worker names, which the worker reaches through a binding.

```jsonc
// wrangler.jsonc
{
  "main": "src/worker.ts",
  "assets": {
    "directory": "./public",
    "binding": "ASSETS",
    "run_worker_first": true,
  },
}
```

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
  fetch: createCloudflareHandler(app.createHandler(), {
    // And the files for what no route takes, or the app's 405 where its
    // path has routes for other methods and the files have nothing.
    onNoRoute: async (request, env: Env, _ctx, plain) => {
      const asset = await env.ASSETS.fetch(request);
      return plain.status === 405 && asset.status >= 400 ? plain : asset;
    },
  }),
};
```

- **Which of the two is asked first is in the configuration**, and it decides what the app can do with a file. Without `run_worker_first` the files are: a request for a file that is there never reaches the worker, so no hook of the app runs for it. **A guard in the app does not guard such a file**, no hook sets a header on it, and a route with the path of a file is never asked. With `run_worker_first: true` the routes are asked first, and `onNoRoute` hands on what none of them takes. In between is a list of the paths that the worker is asked first for, such as `["/api/*", "/members/*"]`.
- **A route gives a file by returning what the binding answers**, which is a `Response`: the hooks after the route run for it, so an `afterSerialization` sets its headers. Give the binding the request, as `ctx.request.toWebRequest()` does, and not an address alone: the files are served with an `etag`, and a visitor whose copy is still good is answered with a 304 only when the binding is told what the visitor has.
- **Another file than the one that was asked for** is named by the address that the assets serve it at: `toWebRequest("/")` and `toWebRequest("/about")`, not `/index.html` and `/about.html`, from which the assets redirect, and the redirect would go to the visitor.
- **What the assets do not have either** is theirs to answer: with an empty 404, or with what `not_found_handling` in the configuration says, a page of the folder (`"404-page"`) or its `index.html` for every address (`"single-page-application"`).
- **A method that a path's routes do not have is handed on as well**, as everything that no route takes, since a page of the folder and the route that takes its form may share a path. With `(request, env: Env) => env.ASSETS.fetch(request)` alone the answer is then the assets' and not the app's 405 with its `allow`. The last argument, `plain`, is what the app would have answered by itself: the option above sends it when it is a 405 and the assets have nothing.
- **A form that is sent to the address of its page** reaches its route only when the worker is asked first: otherwise the assets answer it themselves, with a 405, since the page is there.
- **Tested in workerd** through Miniflare, which serves a folder as Cloudflare does and gives the worker the binding. What Cloudflare's edge keeps of a file was not there.

## Fastly Compute

```ts
import { createFastlyListener } from "bartokjs/fastly";

addEventListener("fetch", createFastlyListener(app.createHandler()));
```

- **`request.waitUntil()` is the `waitUntil` of the event**, and the event is on the request's adapter: `ctx.request.adapter.event`, once `adapter.name === "fastly"` has been looked at. The event takes a promise while it is active: while the response is being made, while its body is being sent, and while a promise that it was given before is pending. So a handler may call it after an `await`, and a body in its middle. What outlived the response with nothing that holds it (a timer, a promise that nobody was given) is thrown at, `FetchEvent#waitUntil called on inactive event`: that is the rule of a service worker's event, and the same call is taken on a server, and never runs in a worker of Cloudflare.
- **The address of the client** is the one that the event says. **The scheme** is `https` for a client that came with TLS, as the event says too, and the option `scheme` says it where that is not to be gone by. It is never what the URL claims: the platform makes the URL of the `Host` header and the target as they came, and the adapter cuts the header off by its length, as on Deno.
- **A request has no `abortSignal`, and `aborted` stays `false`.** The platform has no signals, and tells a service nothing of a client that goes away.
- **There is no `AbortController`** (as of `@fastly/js-compute` 4.4), so what makes one fails. Of Bartok that is the signal of a request's time (`ctx.timeout.signal` of `timeout()`; the time itself is kept without it) and `serverSentEvents()` with a function, which is given a signal (an iterable needs none, and neither does a `ServerSentEventsSource`). `proxy()` keeps its time limit without one. A library that is written for anywhere may make one too. A polyfill that the service imports before anything else lets all of it run: `import "abortcontroller-polyfill/dist/abortcontroller-polyfill-only"`. It ends nothing of the platform's own, whose `fetch` takes no signal: it is there so that code which asks for one runs.
- **`proxy()` asks a backend.** The other server of a service is a backend that the service names, so the proxy is given a `fetch` that names it: `proxy("https://api.example.com", { fetch: (url, init) => fetch(url, { ...init, backend: "api" }) })`, where the host of the URL is what the other server is told as its host. Without one the platform makes a backend of the URL by itself, where the service is allowed to (dynamic backends). The answer is not waited for longer than `timeout`, and the platform has times of its own for a backend.
- **A service starts anew for every request**, from what its modules were when it was built. What an app keeps at the top of a module (a counter, a cache, a pool) is what it was then, each time. Nothing of Bartok waits for a first request.
- **Not there:** a file from a disk (`file()`, `serveStatic()`) and a `closingSignal`. The platform's Web Crypto API signs and does not encrypt (as of `@fastly/js-compute` 4.4), so a session is kept with `SignedCookieStore` there, or in a store: `EncryptedCookieStore` fails.
- **Tested in Viceroy**, the platform's local server, with a service that is compiled as one for the platform is. Fastly's edge was not there.

## AWS Lambda

For a function that is invoked by a function URL or by an HTTP API of API Gateway, which send events of payload format 2.0:

```ts
import { createLambdaHandler } from "bartokjs/aws-lambda";

export const handler = createLambdaHandler(app.createHandler());
```

And for a function whose response is streamed, behind a function URL with the invoke mode `RESPONSE_STREAM`:

```ts
import { createStreamingLambdaHandler } from "bartokjs/aws-lambda";

export const handler = createStreamingLambdaHandler(app.createHandler());
```

- **Which of the two.** `createLambdaHandler` answers with a response that is whole, which is what an HTTP API takes, and a function URL unless it is told otherwise. A body that comes over time is read to its end first, and Lambda takes 6 MB. `createStreamingLambdaHandler` sends a body as it comes, and is for a function URL that streams alone: an HTTP API cannot stream, and a function that is made for a stream answers nothing useful to an invocation that is not one.
- **`request.waitUntil()` holds the response back in the first, and not in the second.** A function is stopped when it returns, so the first does not return before that work is done, and the response waits with it. The second ends the response and then waits. This counts for whatever uses `waitUntil()`, as `cache()` does for what it keeps.
- **The request is the event,** which is in memory: no `Request` is made of it, and the text of a body is the string of the event. A limit for a body holds all the same, for what the app is given of it. `ctx.request.adapter` has the `event`, the `context` that came beside it, and the `responseStream` of a function that streams, once `adapter.name === "aws-lambda"` has been looked at.
- **The path** is as the client sent it from a function URL, and decoded from an HTTP API, in events of one shape. The adapter takes an event for that of a function URL by its domain name (`….lambda-url.….on.aws`), and encodes the path of every other again, so that nothing is decoded twice: a `%252F` of a client is one segment either way. What an HTTP API decoded is lost before the function is asked: a `%2F` arrives as a slash. The option `encodedPath` says which it is, for what the adapter cannot know.
- **A stage with a name** is before the path as API Gateway gives it (`/prod/books`), and the app is asked for that path: put the app under the name (`bartok().use("/prod", app)`), or use the stage `$default`.
- **The address of the client** is the one that the event says, the scheme is `https`, and the host is the `Host` header. Behind something else that the public comes by, as CloudFront in front of a function URL, the options `origin` and `proxy` are what they are for a server: see [Behind a proxy](a-server.md#behind-a-proxy).
- **A response that is whole** has a text as it is, and bytes as a text where they are one in UTF-8 and in base64 otherwise. Each cookie is an entry of the result's `cookies`. Its length is left to the platform, but for a `HEAD`, which is told the length that a `GET` would get.
- **A response that is streamed** says its length where that is known: of a body that is whole, of a file, and what the response itself says. A body that fails after its first chunk fails the function, once the work of `waitUntil()` is done: that is how the client hears that what it has is not the whole, and Lambda counts it as an error of the function. The error is reported before.
- **A request has no `abortSignal`, and `aborted` stays `false`:** nothing tells a function of a client that goes away. There is no `closingSignal`.
- **An event of another shape** (payload format 1.0 of a REST API, a load balancer, anything that is no request) is not answered: the function fails, with an error that says what it takes.
- **The types** of the event, the context and the result are written out in the entry, so that nothing has to be installed for them. Those of `@types/aws-lambda` fit them.
- **Lambda also runs an app as a server**, for which `serve()` is enough and no adapter is needed. A function as above costs nothing while nobody comes, which is what it is good for: little traffic, and traffic in bursts.
- **Tested with events that were made by hand, and through a stand-in for a function URL** that was written after AWS's documentation and the source of Lambda's runtime. AWS itself was not there: what an HTTP API does to a path, and what a function URL makes of a length that a streamed response says, is not known from these tests.

## A function of the Fetch API

`createFetchHandler` makes of a handler a function that takes a `Request` and answers with a `Response`. It is for where such a function is what is asked for: a runtime that has no adapter of its own, a route of another framework that hands its requests on, and tests, which need no server this way ([Testing](testing.md)).

```ts
import { createClient } from "bartokjs/client";
import { createFetchHandler } from "bartokjs/fetch";

const handle = createFetchHandler(app.createHandler());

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

- **The request** has the path and the query string of the `Request`'s URL. Its host is the `Host` header, or the host of the URL for a request without one, as one that a test makes. Its `adapter` is `"fetch"`, with the `request` that the function was given.
- **A second argument** is what a platform gives beside the request: the context of a function on Netlify or Vercel, the `info` of Deno. The function takes it as it comes, so it can be exported as it is (`export default handle`). It is the adapter's `platform`, and the `remoteAddress` option is given it. When it has a `waitUntil`, that is where `request.waitUntil()` goes, for each request its own, and the `waitUntil` option is not asked.
- **Where the function runs behind something** that the public reaches in its place, the options `origin` and `proxy` are what they are for a server: see [Behind a proxy](a-server.md#behind-a-proxy). With `proxy`, the `remoteAddress` option gives the address of what connected, and the request has the one that the proxies say.
- **The option `onNoRoute` hands on a request that no route takes**, in place of the plain 404, 405 or 400: it is given the `Request`, the second argument and that plain answer as a `Response`, and what it returns is what the function returns. The plain answer is for one that asks elsewhere and finds nothing there: `(request, _platform, plain) => …` can return it, and its status tells a path that the app does not have from a method that its path does not have. That can be nothing, where a platform takes nothing for "carry on", as Netlify and Vercel do for what runs in front of a site: `createFetchHandler(app.createHandler(), { onNoRoute: () => undefined })`. The type of the function says that it may return nothing only then. What a route answers is sent, whatever its status, and so is what the app's own `onNoRoute` answers. The request has its body unread, unless a hook of the app read it.
- **Options.** `scheme`: without it, the scheme of the URL; give it where the URL does not say how the client came, as behind a proxy that ends TLS. `remoteAddress`: a function that is given the `Request` and the second argument, and says the address of the client, for where one of them knows (`(_, context) => context.ip`); without it the address is `null`. (On every adapter, a client that came over IPv4 to a server that takes IPv6 as well has its address without the `::ffff:` that the system puts before it.) `waitUntil`, `onUnhandledError` and `closingSignal` are those of every adapter.
- **A `HEAD`** is answered with the body that a `GET` would get when that is a string or bytes: a server of the Fetch API says its length and leaves it out. A stream is not read for it.
- **On Bun, on Deno and in workerd the function is that runtime's**, by the conditions of the package (`bun`, `deno`, `workerd`), and by nothing that is asked when it runs: a file is sent as Bun and Deno send one, and the adapter of a request says the runtime (`adapter.runtime`, `undefined` elsewhere), by which `@bartokjs/ws` knows how a WebSocket is made there. A bundle for one of them names the condition: see [bundling.md](../bundling.md).
- **To serve on Node, Bun or Deno, use their own adapters,** which know what this one cannot: the address of the client, the limits of the server, and on Deno that the signal of a request has to be read before the client can leave.

## An adapter of your own

An adapter is three things: a request (a class that implements `BartokRequest`), a call of the handler (`handler.createContext()`, the request put on it, `handler.run(ctx)`), and a writer of what comes back, which is a `BartokResponse` or a Fetch `Response`. The adapters of this package and `@bartokjs/uwebsockets` are the examples.

`bartokjs/adapter` has what they are written with, beside what the main entry exports:

- `parseRequestTarget(target)` gives the path of a request in canonical form and its query string, or `undefined` for a target that is to be answered with a 400. `stripAbsoluteForm(target, host)` makes a target that is a whole URL into one that it takes. `parseRewriteTarget(path)` is for the request's `rewrite()`.
- `isValidHost(rawHost)` says whether a `Host` header can be made into a URL, for `toURL()` and `toWebRequest()`.
- `clientAddress(address)` takes the `::ffff:` off an address of IPv4.
- `printError` is where an error goes when no `onUnhandledError` was given, and `RequestOwner` the type of what a request is given for its `waitUntil()` and `reportError()`.
- `HANDLER` is the name under which a request says the handler that it was given to (`get [HANDLER]() { return handler; }`). `dispatch()` and `selfFetch()` find the app by it, and refuse a request that has none.

A response of Bartok is written without making its headers: `response.peekHeaders()` gives them when the response has any, with `flat` as their names and values in turn, and `response.contentType` is the type of one that has none. A response is for one request: an adapter refuses one whose `used` is set, and sets it. An adapter that has somewhere else to send what no route takes looks at `noRoute`, which is set on the plain 404, 405 or 400 that an app answers by itself and on nothing else. One that has somebody else to give an error to looks at `unhandled`, which is set on the plain 500 for an error that nothing handled, with the error as `thrown`. A body that has `UPGRADE` is not written: its function is called with the request and the response, and takes the connection over (see [WebSockets](websockets.md)). Who makes such a body makes it for the adapters that it knows: `@bartokjs/ws` answers with a 501 behind any other.

**A `serve()` of your own**, on a server that is none of the runtimes', is made of `bartokjs/server-base`: `AbstractServer` has everything that the `serve()` of this package does but the server itself, which are the states, the order of closing, `waitUntil()`, the lines that are logged and the signals. A class that extends it starts its server, tells what happens to it (`onNativeListening`, `onNativeError`, `onNativeClose`) and says how to close it (`closeNative`, `forceCloseConnections`). `portOf` and `forwardingOf` read `PORT`, `ORIGIN` and `TRUST_PROXY` as the others do. It uses `node:process`. `@bartokjs/uwebsockets` is the example.
