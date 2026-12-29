# End-to-end tests

Bartok where it needs a tool or a platform to run. Two kinds of tests live here:

- **The suite of the core's adapters** (`src/cloudflare`, `src/fastly`), run where the core's own tests cannot go: in workerd, the runtime of Cloudflare Workers, and in Viceroy, the local server of Fastly Compute. These run the core's source. Beside the suite, `src/cloudflare` has the cache on the platform's own `caches` and in a namespace of Workers KV that Miniflare keeps (`web-cache.test.ts`), and a worker with static assets (`assets.test.ts`, with the folder `assets/` as the worker's assets and the binding `ASSETS`).
- **The testbed** (`src/testbed`): one app with an entry for every platform, and tests that use nothing but `fetch` and a `WebSocket`. It names the package as a program does and runs what was built. The tests start it on every platform that can be started on this machine, or run against one that is there already: a deployment.

```sh
pnpm build                                   # the testbed runs the built package
pnpm --filter @bartokjs/tests-e2e test       # everything
pnpm --filter @bartokjs/tests-e2e testbed    # the testbed alone
```

## What has to be installed

Node runs the tests. Whatever else is missing is skipped, and its tests with it. With `CI=true` nothing is skipped: a missing tool fails the run.

| What                           | For                                  | Where it comes from                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Bun, Deno                      | the testbed on each                  | on the `PATH`                                                                                                                                                                                                                                                                                                                                                                        |
| workerd                        | Cloudflare Workers                   | a dependency (through Miniflare)                                                                                                                                                                                                                                                                                                                                                     |
| The compiler of Fastly Compute | Fastly Compute                       | a dependency (`@fastly/js-compute`, whose install script downloads Wasmtime)                                                                                                                                                                                                                                                                                                         |
| Viceroy                        | Fastly Compute                       | not on npm: on the `PATH`, or where the Fastly CLI keeps the one that `fastly compute serve` downloads. `BARTOK_TEST_FASTLY` names another, as JSON: `{ "viceroy": "<path>" }`                                                                                                                                                                                                       |
| Docker                         | AWS Lambda's own runtime             | running. The image `public.ecr.aws/lambda/nodejs:24` is pulled when it is missing. The function runs in AWS's runtime for Node.js, and the tests stand in for the rest: the Runtime API that hands it events, and a function URL                                                                                                                                                     |
| Google's Functions Framework   | a function of Cloud Run              | a dependency (`@google-cloud/functions-framework`): the program that runs a function on Cloud Run functions too, without Google's front end                                                                                                                                                                                                                                          |
| The Azure Functions Core Tools | a function of Azure Functions        | not a dependency: `func` on the `PATH` (Homebrew's `azure-functions-core-tools@4`, or the package of that name on npm). They start the Functions host, which is the program that runs a function on Azure too, without Azure's front end, and the worker for Node.js with the `node` of the `PATH`. The library that a function is written with is a dependency (`@azure/functions`) |
| uWebSockets.js                 | `serve()` of `@bartokjs/uwebsockets` | a dependency, from GitHub                                                                                                                                                                                                                                                                                                                                                            |

## The testbed

`src/testbed/app.ts` is the app, and `tests.ts` what is asked of it: the request as the app sees it (the URL, the address of the client, the path in every encoding, the headers), responses (their length, their type, bodies that come in pieces, a body that fails on the way), files, the bodies of requests, cookies and sessions, the typed client, server-sent events, the cache, CORS, `waitUntil()`, a WebSocket (`@bartokjs/ws`), and a client that goes away.

`platforms.ts` lists the platforms. Each says what it is known to **lack**, and a test of such a thing is expected to fail there (`test.fails`). So a platform that starts to do what it did not is noticed: the test fails for having passed, and the entry in `platforms.ts` is to be taken out.

| `TEST_PLATFORM`                                        | What                                                                               | Started by the tests     |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------- | ------------------------ |
| `node`, `bun`, `deno`                                  | `serve()`, by the condition of the package that each runtime gives                 | yes                      |
| `node-on-bun`, `node-on-deno`                          | the adapter for Node, on the other two                                             | yes                      |
| `uwebsockets`                                          | uWebSockets.js                                                                     | yes                      |
| `fetch`                                                | `createFetchHandler`, called without a server                                      | yes                      |
| `workerd`                                              | a worker, through Miniflare                                                        | yes                      |
| `viceroy`                                              | a service of Fastly Compute                                                        | yes, with Viceroy        |
| `lambda-runtime`, `lambda-runtime-streaming`           | a function in Lambda's runtime, with a whole response and with a streamed one      | yes, with Docker         |
| `functions-framework`                                  | a function in Google's Functions Framework, through the adapter for Node           | yes                      |
| `azure-functions-host`, `azure-functions-host-streams` | a function in the Azure Functions host, without HTTP streams and with them         | yes, with the Core Tools |
| `cloudflare`                                           | a worker that is deployed                                                          | no                       |
| `lambda-url`, `lambda-url-streaming`                   | a function URL, in `BUFFERED` and in `RESPONSE_STREAM`                             | no                       |
| `lambda-http-api`                                      | an HTTP API of API Gateway                                                         | no                       |
| `netlify`, `netlify-edge`                              | a function of Netlify, and one of Netlify Edge                                     | no                       |
| `vercel`                                               | a function of Vercel                                                               | no                       |
| `fastly`                                               | a service that is deployed                                                         | no                       |
| `cloud-run-function`                                   | a function of Cloud Run that is deployed                                           | no                       |
| `azure-functions`, `azure-functions-streams`           | a function of Azure Functions that is deployed, without HTTP streams and with them | no                       |

### Against what is there already

```sh
TEST_HOST=https://bartok-testbed.example.workers.dev TEST_PLATFORM=cloudflare pnpm run testbed
```

- `TEST_HOST` is where the testbed answers. With it nothing is started, and the tests run against it alone, each up to three times, since a request over a network fails now and then.
- `TEST_PLATFORM` says what it is, by a name of the table above: which adapter the request is to name, and what is expected to fail.
- `TEST_IP` is the address that the app is to see as the client's. Without it any address that is not the machine's own passes. The tests ask no service for it.

A server that was started by hand is tested the same way: `TEST_HOST=http://127.0.0.1:3000 TEST_PLATFORM=node`.

Over HTTPS the two tests of the words beside a status are skipped: `fetch` speaks HTTP/2 where the server does (Node's since Node 26), and a status has no words there.

### What a platform compresses

```sh
pnpm run compression https://bartok-testbed.example.workers.dev
```

`src/testbed/compression.ts` requests the routes under `/compress` of the app, each with several `Accept-Encoding` headers, and prints a table: the `Content-Encoding` of each response, the size of the body as it was sent, its `Content-Length`, `ETag`, `Vary`, and `Cache-Control`, and when the first piece and the end of the body arrived. It speaks HTTP/2 where the server offers it, and HTTP/1.1 with `--http1` after the address. It isn't a test, since nothing here depends on what a platform compresses: the results are written down under each platform, below.

The routes are about 300 kB of JSON and as much HTML, 11 bytes of text, the JSON with the status 201, with `cache-control: no-transform`, with a strong `ETag`, with `x-compress-hint: on` (which Fastly reads), and compressed by the app itself, then a page and server-sent events in ten pieces that are 200 ms apart. The script also requests 300 kB of `application/octet-stream` (`/large`).

## Deploying

Nothing here deploys by itself. For each platform there is a build, which makes what the platform is given out of the testbed and the built package, and the configuration that the platform's tool reads, in `deploy/<platform>`. The tool is yours to install and to log in.

```sh
pnpm build                          # at the root
cd tests/e2e
pnpm run build-for <platform>       # cloudflare, aws, netlify, netlify-edge, vercel, fastly, google, azure
cd deploy/<platform>                # then the platform's own command, below
```

**What was built says which build it is**: the name and the time, at `/build` of the app, and in `deploy/dist/<platform>.json` here. The first test compares the two, so the tests of a site that was not deployed again fail there, and do not pass for the deployment before. A deployment from another machine is held to the name alone.

**The docs do not say how anything was tested.** A platform's page says what the platform does, as a fact. What ran on a deployment, when, and what was not seen there yet is here, under the platform: correct it, and the page, when a platform has been tried.

**Whether a platform's page can be followed is asked in `as-written/`**: a project for each page, made of what the page shows, which the platform's own tool installs, bundles and deploys. They are no part of this package. See the readme there.

**What a deployed platform is said to lack in `platforms.ts` is a guess** until the tests have run there. A test that fails, or one that fails for having passed, says what the platform does: correct the entry.

### Cloudflare Workers

```sh
pnpm run build-for cloudflare
cd deploy/cloudflare
pnpm dlx wrangler deploy
```

`wrangler.jsonc` names the worker (`dist/worker.mjs`, already one module) and the files of `src/testbed/public` as its static assets: a path that is one of them is answered without the worker. It has the compatibility flag `enable_request_signal`, by which the signal of a request says that the client went away, and no `nodejs_compat`: the testbed needs nothing of Node there.

Run there on 2026-12-21, on a `workers.dev` address: 55 tests pass, and one is expected to fail, a body that fails after it began, which ends for the client as a whole one does. A client that goes away is heard of, which was guessed not to be. The testbed has no binding, no Durable Object and not the platform's cache: those are asked of the project of `as-written/cloudflare`.

The page as it is written ran there on 2026-12-21, on a `workers.dev` address, deployed by Wrangler 4.176 from `as-written/cloudflare`: Wrangler bundled the entry file and made the three KV namespaces, and the eleven checks pass (a session in KV, one in a signed cookie with a secret from `cloudflare:workers`, a response cached in `caches.default` and one in KV, a binding, work behind a response, which was answered in 56 ms where the work takes 500, a file of the assets, the scheme and the address of a request, a WebSocket of the worker, and a hub in a Durable Object with two clients). The one thing that the check had wrong: the `cf-ray` of a request is the ID alone, and the response's has the data center after it.

The same worker in a project of `cf`, Cloudflare's new CLI, which the page shows first (`as-written/cloudflare-cf`: a `cloudflare.config.ts`, Vite with Cloudflare's plugin, the room as a class of `DurableObject` behind `ctx.exports`), ran there on the same day, deployed by `cf` 1.2: `cf deploy` built it and made the three namespaces, and the eleven checks pass (an answer in 69 ms with 500 ms of work behind it).

Seen in workerd alone, on a machine (the build of 2026-12-17): the signal of a request fires for a client that went away without the flag `enable_request_signal` when the compatibility date is 2026-12-01, and does not at 2026-07-01, where only the body's `cancel` is called; and with `cf`, the assets behind the worker (`assets.runWorkerFirst`) and through a binding (`bindings.assets()`), in `cf dev` and in what `cf build` wrote: a route guards a file, one file answers for a path, and `onNoRoute` passes the rest on.

The logs of that worker for one run of the checks, as the dashboard copies them (read on 2026-12-21, from the user): a line of `requestLog()` is an entry of its own beside Cloudflare's entry for the request, with the line's JSON read into fields (`requestId`, `method`, `path`, `route`, `status`, `ms`, `msg` as the entry's message); its `requestId` is the entry's `rayId`, and what Cloudflare names `requestId` is another ID; a handler that waits for nothing has `ms` 0 where Cloudflare counts 1 ms of wall time, and the first visit with a session in KV has 161 of 176. A response that `cache()` answers from `caches.default` or from KV still has a line, with a few milliseconds. The routes outside the app with the log have Cloudflare's entry alone. Each request to the room has two entries, the worker's and the object's (`entrypoint` `Room`). Both are `canceled` for the two clients of the last check, whose sockets were closing when the check's process ended; the socket of the check before is `ok`. And Cloudflare's record of a request's headers has `x-forwarded-proto: https` where the check sent `http`, an `x-real-ip` that nobody sent, and `x-forwarded-for` and `x-forwarded-host` as they were sent: that is the log's record, and no worker was asked for its own view of those headers.

An app with pages ran there on 2026-12-22, on a `workers.dev` address: `examples/pages-cloudflare`, built by Vite with Cloudflare's plugin and deployed by the user. The page that the build wrote is an asset (the same bytes as the file, `public, max-age=0, must-revalidate`, compressed as the client asks: Brotli, gzip, Zstandard), and so are its data and `robots.txt`; what Vite built is `immutable`, by the `_headers` file, which is itself a 404; `/index.html` is redirected (307) to `/`; the other pages, their data and the two kinds of 404 are the worker's, in about 40 ms. **An asset that is HTML has no `ETag` and no `content-length` there**, with any `accept-encoding` and none, where workerd on a machine sends both: the data and `robots.txt` have a strong one, a weak one when compressed, and a 304 for it. Two reports of others say the same of Pages and of static assets, and that no setting changes it. On a domain of one's own it was the same with the zone's settings as they came. The user then turned two of them off, Email Address Obfuscation and "Replace insecure JavaScript libraries": some minutes later the page had a strong `ETag` and its length there, a weak one when compressed, and a 304 for it. With the second on again both were gone within minutes, and with the first on and the second off they were back. So on that zone it was the second setting alone, for a page with no script of a CDN in it. That is one zone and one page: Cloudflare's page on ETag headers names more settings (Automatic HTTPS Rewrites, Rocket Loader) and says that Email Address Obfuscation removes one too, so the docs name no setting. The `workers.dev` address has neither still.

A static site with the `_redirects` file that Bartok Pages writes (`prerender`'s `redirectsFile`) was served by `wrangler pages dev` on a machine on 2026-12-27, and not deployed: a path of a page with a parameter is answered with the page's shell and a 200 (`/notes/42`, by `/notes/:id /_app/shells/notes/id 200`), a path with one segment more and a path of no page with `404.html` and a 404, and a line of the app's own `public/_redirects` still redirects. A placeholder there is one segment without a slash after it: `/notes/42/` was answered with `404.html` and a 404 until the file had a second line for it (`/notes/:id/ /_app/shells/notes/id 200`), with which the page is rendered at both. A rule of `_headers` is applied by the path that was requested and not by the shell's: with `/notes/*` there, `/notes/42` has the rule's header and `/_app/shells/notes/id` does not. On Netlify the file was not tried, and Netlify's documentation says that a path matches a rule with and without a slash at its end, so the second line would be of no use there.

A site with that file was then deployed to Cloudflare Pages, by a user of 0.7.1 who reported it on 2026-12-28 (their app, a preview deployment and production; nothing of the repository ran there): Pages answered as `wrangler pages dev` had. A path of a page with a parameter has the page's shell and a 200, with and without a slash at its end, and so does one whose parameter has `%2F` in it (`/a8/emu/library/some%2Fdir%2FBruce%20Lee.xex`, for `:id`); a path with one segment more and a path of no page have `404.html` and a 404; a prerendered page's path with a slash at its end is a 308 to the path without it. A rule of `_headers` is applied by the path that was requested there too: the rewritten paths have the `Cache-Control: no-cache` of the app's `/a8/*`, the shell at its own path (`/_app/shells/a8/emu/keys/command`) has Cloudflare's `public, max-age=0, must-revalidate`, and a hashed file the app's `immutable` for `/_app/assets/*`. No other host was tried: not Netlify, and not nginx with the rewrite in its configuration.

Compression was looked at on 2026-12-29, with `pnpm run compression` (a `workers.dev` address, over HTTP/2). Cloudflare compressed the JSON and the HTML with the encoding that the client accepts, gzip, Brotli, or Zstandard, and with Zstandard for what a browser accepts (about 39 kB of 307 kB with each), and sent them without a length. It left five responses as they were: the 11 bytes, the JSON with the status 201, the JSON with `cache-control: no-transform`, the bytes of `application/octet-stream`, and the server-sent events. A strong `ETag` became a weak one on the compressed response (`W/"probe"`) and stayed strong on the one that wasn't compressed. The page in ten pieces was compressed, and its pieces still came as they were written (the first after 54 ms, the last after 1854). The HTML had no length even when it wasn't compressed. `x-compress-hint` changed nothing.

**A body that the app compressed itself was compressed again there.** The runtime takes the `Content-Encoding` header of a worker's response as the encoding to apply to the body (`encodeBody` of a `Response` is `"automatic"` unless the worker says `"manual"`, which the adapter didn't say then). A client that accepts gzip was sent the gzip of the app's gzip as `content-encoding: gzip`, a client that accepts Brotli was sent the Brotli of the app's gzip as `content-encoding: br`, and a client that accepts no encoding was sent the app's gzip without the header. Each of the three decodes to gzip bytes with the type `application/json`. workerd on this machine compresses such a body again as well. Nothing in the packages sent a compressed body from a worker then: `proxy()` removes the header from what `fetch` decoded, and `serveStatic()` needs a file system. The adapter says `"manual"` since, for a response with the header, and workerd on this machine then passes the app's gzip on as it is (a test of the adapters' suite). That wasn't deployed.

The first run, some seconds after `wrangler deploy`, had a 404 without a body for about half of its requests, presumably from the version before, which has no such routes. A second run some minutes later had none.

Not seen there yet: whether a rewrite of `_redirects` on Cloudflare Pages is followed for a path that has a file; what `caches.default` keeps on a domain of one's own; a worker without the flag `enable_request_signal` and a client that goes away; the assets behind a worker that `cf` deployed; whether a worker sees the `x-forwarded-proto` that the logs have; `s3Storage()` with R2; `tracing()` in a worker; the Redis stores with a client that runs in a worker; `kvCacheStore()` since it writes bytes (2026-12-25), which was run in workerd alone.

### AWS Lambda

```sh
pnpm run build-for aws
cd deploy/aws
sam deploy --stack-name bartok-testbed --resolve-s3 --capabilities CAPABILITY_IAM
```

`template.yaml` has two functions on the runtime for Node.js 24, each with `public` beside its code: one that answers with a whole response, behind a function URL and behind an HTTP API, and one that streams, behind a function URL. The three addresses are the outputs of the stack, each with the `TEST_PLATFORM` that it is tested as. The function URLs are open to anyone (`AuthType: NONE`): `sam delete --stack-name bartok-testbed` takes everything down.

What the tests do not ask, and is worth a look there:

- `curl -i <HttpApi>/unstreamed/text`: the HTTP API sends this path to the streaming function, to see what a function that was made for a stream answers where there is none.
- `curl -iN "<StreamingFunctionUrl>/bin-stream?delay=100"`: whether the pieces come one by one, and `curl -i <StreamingFunctionUrl>/text`: whether the length that the response says is sent, with or without `Transfer-Encoding: chunked` beside it.
- `curl -i <StreamingFunctionUrl>/broken`: what a client sees of a body that fails after its first piece.
- `curl -N <StreamingFunctionUrl>/abort`, stopped with Ctrl-C: the function's log says after how many of its 100 pieces the body ended (`sam logs --stack-name bartok-testbed --name Streaming`). A hundred means that the function heard nothing of the client.
- `curl -s -o /dev/null -w "%{time_total}\n" -X POST <url>/work/x` beside the same for `<url>/text`: whether the response is over for the client before the work of `waitUntil()` is, which takes 100 ms.
- The other runtimes: `Runtime` in the template.

Not in the template: a stage with a name, a domain of one's own with an API mapping, and CloudFront in front of a function URL.

Run there on 2026-12-21: 49 tests pass at each function URL and 47 at the HTTP API. What is expected to fail is in `platforms.ts`, with what was seen: a function URL refuses a query with `%zz` in it, an HTTP API decodes a path twice, the response to a HEAD says a length of 0, bytes without a type are given one, and a streamed body that fails ends for the client as a whole one. An account has a limit of copies that run at once, which twenty requests at once went over: that test is left out there. An HTTP API sent the `upgrade` of a 426 on, which a client over HTTP/2 takes for a protocol error: the adapter leaves the headers of one connection out since.

The page as it is written ran there on 2026-12-21, from `as-written/aws`: the two entry files bundled by the script of `bundling.md`, and the page's template with an HTTP API and the function that streams, deployed by SAM. The checks pass at all three addresses: the function, the scheme and the address of a request, the ID of a request from Lambda's context, a file of the folder that was copied beside `index.mjs` (`serveStatic()` with `import.meta.url`), a response that waits for the work behind it (592 ms, the work takes 500) and a body that arrives whole from the first, and a response that does not wait (88 ms) and a body in pieces from the one that streams (the first piece after 109 ms, the end after 1614).

Compression was looked at on 2026-12-29, with `pnpm run compression` at the three addresses (`eu-west-3`, the function URLs over HTTP/1.1 and the HTTP API over HTTP/2): none of them compressed a response. The JSON and the HTML were sent as they were to a client that accepts gzip, Brotli, Zstandard, or what a browser accepts, with their length and a strong `ETag` unchanged. A body that the app compressed itself was sent as it was, also to a client that accepts no encoding. The function URL that streams sent the ten pieces as they were written, and the other two addresses sent them whole.

Not seen there yet: `s3Storage()` with the credentials of a function's role; a Web Function as a whole (whether `serve()` listens in time, the address and the scheme of a request, what happens on SIGTERM); CloudFront in front of a function URL, with `origin` or `proxy`; an HTTP API with a stage that has a name.

### Netlify

```sh
pnpm run build-for netlify          # or: netlify-edge
cd deploy/netlify
pnpm --package=netlify-cli dlx netlify deploy --prod
```

One site, of the files of `public`, with one of two things, whichever was built last: a function behind it, which is asked for every path that is not a file of the site (`preferStatic`), or a function of Netlify Edge in front of it, which hands on what no route of the app takes. The second is the one use here of `onNoRoute` that returns nothing. It hands on a method that a path does not have as well, so the 405 is the platform's there, and its test is expected to fail.

Netlify bundles both again when it deploys, and reads `config` out of the text of the file: the build writes it at the end, as it stands in Netlify's examples.

Run there on 2026-12-21, as a function: 48 tests pass. What is expected to fail is in `platforms.ts`, with what was seen: a `//` arrives as one slash, the URL has the scheme of a client's `X-Forwarded-Proto`, no response has a length, bytes without a type are given one, and a body that fails ends as a whole one. A copy of the function answers one request at a time and hears nothing of a client that went away.

Run there on the same day as a function of Netlify Edge: 49 tests pass. It differs from the function: it hears of a client that went away, a body that fails is broken off, the scheme is not a client's to say, a body of 30 MB arrives in pieces, and a part of a query with `%zz` in it is left out. Its request has headers of Netlify's own with tokens in them (`x-nf-purge-api-token`, `x-nf-blobs-info`), which `/headers` of the testbed shows to whoever asks: take the site down after the tests.

The page as it is written ran there on 2026-12-21, from `as-written/netlify`: Netlify bundled the function and the edge function from their source, with their imports that end in `.ts`, and the seven checks pass. The function, given `scheme: "https"`, has that scheme whatever a client's `X-Forwarded-Proto` says; the edge function runs on Deno, answers what its app has a route for and hands the rest on to the function, a `POST` to a path that it has for `GET` too; work behind a response was answered in 253 ms where it takes 500.

Compression was looked at on 2026-12-29, with `pnpm run compression` (the function, at a `netlify.app` address, over HTTP/2). Netlify compressed the JSON and the HTML with gzip or Brotli as the client accepts, and with Brotli for what a browser accepts (about 32 kB of 307 kB), and sent a client that accepts Zstandard alone the body as it was. It also compressed the 11 bytes (16 with Brotli) and the JSON with `cache-control: no-transform`. It left the JSON with the status 201, the bytes of `application/octet-stream`, and the server-sent events as they were. A strong `ETag` became a weak one on the compressed response (`W/"probe"`) and stayed strong on the one that wasn't compressed. The page in ten pieces was compressed, and its pieces still came as they were written (the first after 447 ms, the last after 2253). A body that the app compressed itself with gzip was sent as it was to every client, also to one that accepts Brotli alone or no encoding. A response of a type that Netlify compresses had `vary: Accept-Encoding`, compressed or not, and each without a `Cache-Control` of its own had `no-cache`.

The function of Netlify Edge was looked at the same day, at the same address, and differs from the function. It compressed the JSON with the status 201 too, and left the JSON with `cache-control: no-transform` as it was. A strong `ETag` was a weak one on every response, compressed or not. A body that the app compressed itself with gzip was sent as gzip to a client that accepts gzip and to one that accepts Brotli alone, and decoded to a client that accepts no encoding. Every response had `vary: Accept-Encoding`, and none was given a `Cache-Control`. The rest was as with the function: gzip or Brotli and no Zstandard (about 34 kB of 307 kB with Brotli), the 11 bytes compressed, the bytes of `application/octet-stream` and the server-sent events as they were, and the page compressed with its pieces as they were written.

Not seen there yet: `netlify dev`; why no WebSocket opens to the edge function.

### Vercel

```sh
pnpm run build-for vercel
cd deploy/vercel
pnpm dlx vercel deploy --prod
```

A project without a framework: `api/index.mjs` is the function, with the `fetch` that Vercel takes as a default export, and `vercel.json` sends every path to it that is not a file of `public`. The address of the client and `waitUntil` come from `@vercel/functions`, which is bundled in. `supportsCancellation` is on, so that the signal of a request says that the client went away. Deploy to production: other deployments are behind Vercel's own login by default.

Run there on 2026-12-21: the function is given the path that the client asked for, and 47 tests pass. What is expected to fail is in `platforms.ts`, with what was seen: a `//` is redirected, a query is written again, no response has a length, a body that fails ends as a whole one, and after a client went away in the middle of a body the next requests found nothing in memory (the function's log was not read: `vercel logs`).

The page as it is written ran there on 2026-12-21, from `as-written/vercel`, which Vercel installed (the package from a file) and built: every request was a 500 at first, since the built `api/index.js` still imported `../src/app.ts`. With `rewriteRelativeImportExtensions` in `tsconfig.json` (the page says so now) the four checks pass: the function, the scheme and the address of a request, a file of `public`, and work behind a response, which was answered in 309 ms where the work takes 500.

Compression was looked at on 2026-12-29, with `pnpm run compression` (a `vercel.app` address, over HTTP/2). Vercel compressed the JSON and the HTML with gzip or Brotli as the client accepts, and with Brotli for what a browser accepts (about 38 kB of 307 kB), and sent a client that accepts Zstandard alone the body as it was. It also compressed the 11 bytes (17 with Brotli), the JSON with `cache-control: no-transform`, and the bytes of `application/octet-stream`. It left the JSON with the status 201 and the server-sent events as they were. A strong `ETag` became a weak one on the compressed response (`W/"probe"`) and stayed strong on the one that wasn't compressed. The page in ten pieces was compressed, and its pieces still came as they were written (the first after 221 ms, the last after 2031). A body that the app compressed itself with gzip was sent as it was to a client that accepts gzip, as Brotli of the JSON to one that accepts Brotli alone, and decoded to one that accepts no encoding. No response had a length, and each without a `Cache-Control` of its own had `public, max-age=0, must-revalidate`.

Not seen there yet: `vercel dev`; why a copy has nothing in memory after a client went away, and whether `supportsCancellation` has a part in it.

### Fastly Compute

```sh
cd deploy/fastly
fastly compute publish
```

The CLI runs the build itself (`[scripts]` of `fastly.toml`), which compiles the service to `bin/main.wasm`, makes a service at the first run and writes its id into `fastly.toml`. A service has no disk and nothing in memory from one request to the next, and its Web Crypto API does not encrypt: the tests of those are expected to fail, as in Viceroy.

Run there on 2026-12-21: 50 tests pass, and what is expected to fail is as in Viceroy, with one more: the response to a HEAD says no length. The edge sends a request on as it came, adds no header to it, and a status has no words beside it. The CLI writes the service's id into `fastly.toml` and the file again as it likes: that is not checked in.

The page as it is written ran there on 2026-12-21, from `as-written/fastly`: the build of the page's `fastly.toml` stopped at `js-compute-runtime: command not found`, since the CLI runs the script in a shell that has nothing of `node_modules` on its path. With `npx` before it (the page says so now) the service was published, and the three checks pass: a session in a signed cookie, whose keys are made when the service is compiled, the scheme and the address of a request, and a signal made with the polyfill.

An app with pages ran there on 2026-12-22: `examples/pages-fastly`, deployed by the user with the four commands of its readme (CLI 18.0.0, `@fastly/compute-js-static-publish` 8.1.1). `fastly compute deploy` made the service and the KV Store of `[setup.kv_stores]`; its check for a 200 at the end failed after some 25 seconds, since the service answers 500 until the files are published, and the deploy went on. Then: the page that the build wrote and its data are files of the store (Brotli or gzip as the client asks, a strong `ETag` and a 304 for it, the entry's `cache-control` for each of the three kinds), `/index.html` is the same file (200, no redirect), the other pages, their data and the two kinds of 404 are the app's. A file and a rendered page take the same time from here (60 to 80 ms), so asking the store before the app is not seen. A file's response had no `vary: accept-encoding`, compressed or not (the publisher's own `vary` names its collection alone): the example's entry adds it since, which was seen in Viceroy and not on the deployment.

Compression was looked at on 2026-12-29, with `pnpm run compression` (an `edgecompute.app` address, over HTTP/2). Fastly compressed nothing by itself: the JSON and the HTML were sent as they were to a client that accepts gzip, Brotli, Zstandard, or what a browser accepts, with their length and a strong `ETag` unchanged, and the ten pieces came as they were written. The JSON with `x-compress-hint: on` was compressed, with gzip (45 kB of 307 kB) or Brotli (51 kB) as the client accepts and with Brotli for what a browser accepts, and sent without a length and with `vary: accept-encoding`. A client that accepts Zstandard alone, or no encoding, was sent that response as it was. The edge took `x-compress-hint` out of every response. A body that the app compressed itself was sent as it was, also to a client that accepts Brotli alone or no encoding.

Not seen there yet, the first two because the testbed keeps what it saw in memory, which a service has none of: whether the work that `waitUntil()` is given is done, and whether a service hears of a client that went away; `waitUntil()` from what outlived the response (in Viceroy such a timer runs, and the call throws); `s3Storage()` in a service; `proxy()` with a backend that has a name, and with a dynamic one.

### Google Cloud Run

```sh
pnpm run build-for google
cd deploy/google/dist
gcloud run deploy bartok-testbed --source . --function app \
  --base-image nodejs24 --region europe-west1 --allow-unauthenticated \
  --set-env-vars TRUST_PROXY=1
```

A function of Cloud Run (Cloud Run functions, which were Cloud Functions): the folder that Google builds, with the testbed as one module (`index.mjs`, which `package.json` names as `main`), `public` beside it, and Google's Functions Framework as the one dependency, which Google installs. The framework is left out of the module, since a function is registered with the copy that runs it. `TRUST_PROXY` is how many proxies the function is to trust for the scheme and the address of a request: the entry reads it, since the listener of the Node adapter reads no environment.

On this machine the same function runs in the Functions Framework, which is the program that runs it on Cloud Run too (`functions-framework` in the table above, started by the tests): 58 tests pass, and four are expected to fail. The framework reads every body before it calls the function and leaves it on the request (`rawBody`), which the Node adapter reads: as the body of the parsers, held to their limit, and as the one piece of `request.stream`. Its own parser takes JSON that is an object or an array alone, and answers anything else with a 400 before the function is called (`"JSON that is no object"`). Its server hands no connection over, so there is no WebSocket. It answers `/favicon.ico` and `/robots.txt` itself, with a 404, unless `IGNORED_ROUTES` is empty. What was built for a deployment ran in it as well (`TEST_HOST`, with `NODE_ENV=production`).

The page as it is written ran on this machine on 2026-12-25, from `as-written/google-cloud-run`: installed by npm, type-checked, and started with the page's own command (`npx functions-framework --target=app`), on Node 22, 24 and 26. The seven checks pass: the function, the scheme and the address of a request, a file of the folder (`serveStatic()` with `import.meta.url`), a body that the framework read, the app's 413 for one over the parser's limit, the framework's 400 for JSON that is a string, and work behind a response.

On Cloud Run the function ran on 2026-12-25 (`europe-west1`, the base image `nodejs24`, deployed with the command above by gcloud 596, at a `run.app` address, which has no path in front of the function): 53 tests pass, seven are expected to fail and two are left out (the words beside a status, over HTTP/2). Four of the seven are the framework's, as on this machine. The other three are Google's front end, each looked at by itself as well:

- A response that says no type is sent as `text/html`.
- A body that the function broke off is ended as a whole one is: over HTTP/1.1 the last chunk (`0`) follows what was sent, and over HTTP/2 the stream ends without an error.
- The function hears nothing of a client that left: the signal of the request is not aborted, and a body of five seconds was made to its end after the client was gone at 0.2 seconds (twice).

The front end adds one entry to `X-Forwarded-For`, after what the client sent in that header, so `proxy: 1` is the number. It writes `X-Forwarded-Proto` itself, over a client's own, adds a `Forwarded` header, and hands a client's `X-Forwarded-Host` on. A path and a query come as they were sent, a response keeps its length, and a body comes in pieces. `/favicon.ico` and `/robots.txt` are the framework's 404 there too.

The page as it is written was deployed the same day, from `as-written/google-cloud-run` with the page's command: Google's build took the `main` that is a TypeScript file, with no `build` script, and the seven checks pass there.

Compression was looked at on 2026-12-29, with `pnpm run compression` (the function, `europe-west1`, at its `run.app` address, over HTTP/2): Google's front end compressed nothing. The JSON and the HTML were sent as they were to a client that accepts gzip, Brotli, Zstandard, or what a browser accepts, with their length and a strong `ETag` unchanged. A body that the app compressed itself was sent as it was, also to a client that accepts no encoding, and the ten pieces came as they were written.

Not seen there yet: whether the work that `waitUntil()` is given is done after the response when no other request comes (the testbed asks again, which gives the instance its CPU back); `IGNORED_ROUTES` set to nothing with `gcloud`; a load balancer in front; a service (`serve()` in a container, with `PORT` and SIGTERM as the page says of them, and a WebSocket there).

### Azure Functions

```sh
pnpm run build-for azure
cd deploy/azure/dist
func azure functionapp publish <the function app> --javascript
az functionapp config appsettings set --name <the function app> --resource-group <its group> \
  --settings AZURE_HTTP_STREAMS=1 TRUST_PROXY=1
```

A function of the programming model v4 for Node.js: the folder that is published, with the testbed and Azure's library (`@azure/functions`) as one module (`index.mjs`, which `package.json` names as `main`), `public` and `host.json` beside it, and nothing to install (`--javascript`, since the folder has no `local.settings.json` to say the language). One module of the library is left out of the bundle (`@azure/functions-core`), since the worker has it. The function app is its owner's to make first, with Node as its runtime. `AZURE_HTTP_STREAMS` turns HTTP streams on (`azure-functions-streams`; without it, `azure-functions`), and `TRUST_PROXY` is how many proxies the function is to trust for the scheme and the address of a request: the entry reads both.

On this machine the same function runs in the Functions host, which the Core Tools start (`func start`, 4.17.0, with the runtime 4.1055.300 and the library 4.17.1): the two platforms `azure-functions-host` and `azure-functions-host-streams` of the table above, started by the tests. Without HTTP streams 50 tests pass and twelve are expected to fail, with them 52 and ten (2026-12-25). What the host does, as it was seen there:

- It gives a function no address of the client, and tells it nothing of a client that went away. A WebSocket is refused.
- It sends every response in chunks, without a length, but keeps the length that the response to a `HEAD` says. A status has its standard words.
- Without HTTP streams it has a whole response before it sends any, and a whole request before the function is called. A request's body that is sent in chunks, without a length, comes as no body at all. `%252F` in a path comes as `%2F`.
- With HTTP streams a response comes as it is written (a first byte after about 3 ms), and a request's body is still whole at the host before the function reads it. `%2F` in a path comes as `%252F`, and a `%` of a query that begins no escape as `%25`. The library puts the query's keys among the parameters of the route (`params`). A response has a header `x-ms-invocation-id`.
- The library sends one header for a name, so of several `Set-Cookie` headers the last alone: the adapter gives it two or more cookies as its `cookies`, which Azure writes again. With HTTP streams the library writes them (each value through `encodeURIComponent`, and no `Partitioned`), without them the host does, with the names of the attributes in lower case and `path=/` for a cookie without a path.
- With HTTP streams a body that throws after its first piece left the client waiting: the library stops writing and does not end the response (150 seconds, until the client gave up, and the invocation was logged as failed only then). So the adapter ends such a body where it failed and reports the error, in both modes, and the test of a body that is broken off is expected to fail.
- The host answers itself, and the function is not called: with a 400 for a `Host` header that is no host, for none, for an absolute target of another host, for a fragment, for bytes above ASCII in a path and for `CONNECT` (a 500 for an empty `Host`), and with a 404 for a method that the function does not list, for `/admin/…` and `/runtime/…`, and for a path that begins with two slashes. `OPTIONS *` comes as `/`, and the dot segments of a path are taken out.
- A client's own `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host` come as they were sent.

What was built for a deployment (`deploy/azure/dist`) ran in the host as well, in both modes (`TEST_HOST`, with `NODE_ENV=production`): every test does there what it does with the testbed's source, but the one of the build's name, which is for a deployment and fails for a platform of this machine.

The page as it is written ran on this machine on 2026-12-25, from `as-written/azure-functions`: installed by npm, type-checked against the types of `@azure/functions`, and started with the page's own command (`func start`), on Node 22, 24 and 26, with the TypeScript file as `main`. Its checks pass (fifteen, since the page was corrected for what Azure does, below): the function, the scheme, the URL and the address of a request, no signal, a file of the folder, one cookie that stays a header, three that Azure writes, a body in pieces, a request's body in chunks, an encoded slash that does not come as it was sent (encoded twice here), a preflight (the app's own answer here), no length for a `GET` and one for a `HEAD`, a body that fails and ends there, the host's 404 under `/admin`, and work behind a response.

An app with pages ran in the host too, with both renderers, without HTTP streams and with them: the modes `azure-functions` and `azure-functions-streams` of `tests/pages`.

On Azure the function ran on 2026-12-25 (the Flex Consumption plan, `swedencentral`, Node 24, published with the command above by Core Tools 4.17.0, at an `azurewebsites.net` address, over HTTP/1.1): without HTTP streams 49 tests pass and twelve are expected to fail, with them 51 and ten, and two are left out in each (the words beside a status, over HTTPS). What Azure's front end does beside what the host does on this machine, each looked at by itself as well:

- It adds one entry to `X-Forwarded-For`, an address with a port (`203.0.113.7:51571`), after what the client sent in that header, so `proxy: 1` is the number, and writes `X-Forwarded-Proto` itself, over a client's own. It hands a client's `X-Forwarded-Host` on. The URL that a function is given has `https` and the host of the function app. Without `TRUST_PROXY` the address is `null`.
- In a path it makes a slash of `%2F` and of `%5C`, and one slash of two (so `//request/a` is answered, where the host of this machine says 404). With HTTP streams `%252F` then comes as it was sent, and not as the host of this machine has it; without them it comes as `%2F`, as here. A query keeps its `%2F`, and with HTTP streams a `%` that begins no escape is `%25` there too.
- It answers a CORS preflight itself (an `OPTIONS` with `Origin` and `Access-Control-Request-Method`), and the function is not called: a 204 with no header of CORS when the function app has no allowed origins, and with them (`az functionapp cors add`) a 204 that allows the method and the headers that were asked for, without a `max-age`. With allowed origins it also writes `Access-Control-Allow-Origin` into every response for such an origin, of a route without `cors()` too. Another `OPTIONS` reaches the function. So the test of a preflight is one of its own now and expected to fail there (`"a preflight of its own"`).
- A request's body in chunks comes whole without HTTP streams, where the host of this machine loses it.
- It writes its own names of the original address into every request, over a client's own (`x-waws-unencoded-url`, `x-original-url`, `client-ip`). Nothing reads them.

As on this machine: no length but the one of a `HEAD`, a response in pieces with HTTP streams alone (and whole without), a body that fails is ended as a whole one (the last chunk follows what was sent), nothing of a client that left, no WebSocket, the cookies as the library writes them with HTTP streams and as the host does without (`path=/; secure; samesite=lax; httponly`), a 404 of the host under `/admin` and `/runtime` (a 401 at `/admin/host/status`), and no type added to a response that says none. A new subscription has no resource provider registered (`az provider register` for `Microsoft.Storage`, `Microsoft.Web`, `Microsoft.App`, `Microsoft.Insights` and `Microsoft.OperationalInsights`), and `westeurope` took no new customers that day.

The page as it is written was published the same day, from `as-written/azure-functions` with the page's command, after it was corrected for the above: Azure took the `main` that is a TypeScript file and `"type": "module"`, and the fifteen checks pass there.

Compression was looked at on 2026-12-29, with `pnpm run compression` (the Flex Consumption plan, `swedencentral`, Node 24, over HTTP/1.1), without HTTP streams and with them: Azure compressed nothing in either mode. The JSON and the HTML were sent as they were to a client that accepts gzip, Brotli, Zstandard, or what a browser accepts, with a strong `ETag` unchanged. A body that the app compressed itself was sent as it was, also to a client that accepts no encoding. The ten pieces came whole without HTTP streams, and as they were written with them.

Not seen there yet: another plan than Flex Consumption, and Windows; the limit of 230 seconds and what a client sees at it; whether the work that `waitUntil()` is given is done after the response when no other request comes; Azure Front Door in front, with a storage account for the files, as the page's "Files" says; a remote build (`func azure functionapp publish --build remote`).
