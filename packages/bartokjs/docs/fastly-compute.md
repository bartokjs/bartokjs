# Fastly Compute

```ts
// src/service.ts
import { createFastlyListener } from "bartokjs/fastly";
import { app } from "./app.ts";

addEventListener("fetch", createFastlyListener(app));
```

A service is a single JavaScript file that Fastly's compiler, `@fastly/js-compute`, compiles to WebAssembly. So the build has two steps: Bundle the entry file with `platform: "neutral"` ([Bundling](bundling.md)), and run the compiler on the bundle.

```toml
# fastly.toml
manifest_version = 3
name = "my-app"
language = "javascript"

[scripts]
build = "node build.ts && npx js-compute-runtime dist/service.js bin/main.wasm"
```

```sh
npm install --save-dev @fastly/js-compute rolldown
fastly compute serve      # on your machine, in Viceroy
fastly compute publish
```

The CLI runs the build itself. On the first `publish`, it creates a service and writes its ID into `fastly.toml`.

- **The build script names the compiler with `npx`**, because the CLI runs the script in a shell that doesn't know the commands of `node_modules`.
- **The compiler needs its install script**, which downloads the Wasmtime that it runs. If your package manager asks before it runs install scripts, as pnpm and newer versions of npm do, allow this one.

- **A service starts from scratch for every request**, from a snapshot of its modules that's taken when it's compiled. Module-level state, like a counter, a cache, or a connection pool, is reset for each request. Keep such state in one of Fastly's own stores, like a KV store.
- **The client's address and the scheme** come from the platform, and the adapter reads them. There's nothing to configure.
- **The platform's types** are in `@fastly/js-compute`. Add it to `types` in `tsconfig.json`, or TypeScript doesn't know the `fetch` event.
- **A request has no `abortSignal`.** Fastly doesn't notify a service when a client disconnects.
- **There's no `AbortController`** (as of `@fastly/js-compute` 4.4), so any code that creates one fails. In Bartok, two things do:
  - `ctx.timeout.signal` of `timeout()`. The time limit itself works without it.
  - `serverSentEvents()` with a function, because the function is given a signal. An iterable doesn't need one, and neither does a `ServerSentEventsSource`.

  `proxy()` enforces its time limit without an `AbortController`. A library that's written to run on any platform may create one too. A polyfill makes all of this work, if the service imports it before anything else: `import "abortcontroller-polyfill/dist/abortcontroller-polyfill-only"`. The polyfill can't abort any of the platform's own operations, because Fastly's `fetch` doesn't accept a signal. It only lets code that expects an `AbortController` run. The polyfill has no types, and TypeScript reports an import of such a module from version 6 on, so a `.d.ts` file has to declare it: `declare module "abortcontroller-polyfill/dist/abortcontroller-polyfill-only";`.

- **`proxy()` needs a backend.** A service sends its requests to backends that it names, so give `proxy()` a `fetch` that names one: `proxy("https://api.example.com", { fetch: (url, init) => fetch(url, { ...init, backend: "api" }) })`. The host of the URL is sent to the other server as its `Host` header. Without that `fetch`, Fastly creates a backend from the URL itself, if dynamic backends are enabled for the service. `proxy()` doesn't wait for a response longer than its `timeout`, and Fastly has its own timeouts for a backend as well.
- **A session in a cookie can be signed, but not encrypted.** The platform's Web Crypto API doesn't support encryption (as of `@fastly/js-compute` 4.4), so `EncryptedCookieStore` fails there. Use `SignedCookieStore`, or a session store that isn't a cookie.

## Files

A service has no file system, so `file()` and `serveStatic()` don't work there. Fastly has its own package for serving a site's files, `@fastly/compute-js-static-publish`.

## Uploads

**A service can't keep uploaded files itself.** It has no disk, and the files that `parseFormData()` reads into memory are discarded when the request ends. Store uploads in an external service: [`s3Storage()`](reference/forms.md#storing-uploaded-files) works with any S3-compatible service, including Fastly's own Object Storage. It sends its requests with `fetch`, so it has to name a backend here, as `proxy()` does: `s3Storage({ ..., fetch: (url, init) => fetch(url, { ...init, backend: "storage" }) })`.

## What's different

[Fastly Compute](reference/adapters.md#fastly-compute) in the reference has the full list.

## What Fastly's edge does

Fastly's edge is in front of every published service, and `fastly compute serve` runs the service without it. This is what the edge does to requests and responses:

- **The service receives the public URL and the public `Host` header**, with the `https` scheme. The edge redirects a request over plain HTTP to HTTPS with a 308, and the service isn't run for it.
- **Fastly adds no headers to a request.** The service gets the headers that the client sent, and nothing else. So `X-Forwarded-For` and `Fastly-Client-IP` are whatever the client put in them: Don't read the client's address from a header. `request.remoteAddress` comes from the event, and it's the real address.
- **The path and the query string arrive as the client sent them**, with `//`, `%2F`, and a `%` that doesn't start an escape.
- **A request for another host, or without a `Host` header, gets a 421 from the edge.**
- **A response keeps its `Content-Length`, except the response to a `HEAD`**, which has none.
- **A response without a `Content-Type` stays without one.**
- **No response has a reason phrase.** Over HTTP/1.1, the status line has the code alone, whatever the response's `statusText` says.
- **A streamed response arrives while it's produced**, so server-sent events work. A request body arrives in pieces too, and a large one is accepted: A body of 30 MB arrives.
- **The edge compresses a response that has the header `x-compress-hint: on`**, with Brotli or gzip, as the client accepts, and removes the header. A response without the header is sent as it is. `compress()` doesn't run in a service, since it needs `node:zlib`, so a hook sets the header:

  ```ts
  import { bartok, chain } from "bartokjs";

  const compressHint = chain().afterSerialization((response) => {
    response.headers.set("x-compress-hint", "on");
  });

  const app = bartok().use(compressHint);
  ```

  Set it for the responses that are worth compressing, like JSON and HTML, and not for images. See [Compression](https://www.fastly.com/documentation/guides/concepts/compression/) in Fastly's docs.

- **A response whose body fails halfway is cut off**, as on a server, so the client can tell.
- **`request.waitUntil()` doesn't delay the response.**
