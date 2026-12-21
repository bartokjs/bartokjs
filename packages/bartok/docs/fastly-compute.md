# Fastly Compute

**Tested:** The repository's tests run a service that was compiled as shown below in Viceroy, Fastly's local server. **Not yet tested:** Fastly's edge network.

```ts
// src/service.ts
import { createFastlyListener } from "bartokjs/fastly";
import { app } from "./app.ts";

addEventListener("fetch", createFastlyListener(app.createHandler()));
```

A service is a single JavaScript file that Fastly's compiler, `@fastly/js-compute`, compiles to WebAssembly. So the build has two steps: Bundle the entry file with `platform: "neutral"` ([Bundling](bundling.md)), and run the compiler on the bundle.

```toml
# fastly.toml
manifest_version = 3
name = "my-app"
language = "javascript"

[scripts]
build = "node build.ts && js-compute-runtime dist/service.js bin/main.wasm"
```

```sh
npm install --save-dev @fastly/js-compute rolldown
fastly compute serve      # on your machine, in Viceroy
fastly compute publish
```

The CLI runs the build itself. On the first `publish`, it creates a service and writes its ID into `fastly.toml`.

- **A service starts from scratch for every request**, from a snapshot of its modules that's taken when it's compiled. Module-level state, like a counter, a cache, or a connection pool, is reset for each request. Keep such state in one of Fastly's own stores, like a KV store.
- **The client's address and the scheme** come from the platform, and the adapter reads them. There's nothing to configure.
- **A request has no `abortSignal`.** Fastly doesn't notify a service when a client disconnects.
- **There's no `AbortController`** (as of `@fastly/js-compute` 4.4), so any code that creates one fails. In Bartok, two things do:
  - `ctx.timeout.signal` of `timeout()`. The time limit itself works without it.
  - `serverSentEvents()` with a function, because the function is given a signal. An iterable doesn't need one, and neither does a `ServerSentEventsSource`.

  `proxy()` enforces its time limit without an `AbortController`. A library that's written to run on any platform may create one too. A polyfill makes all of this work, if the service imports it before anything else: `import "abortcontroller-polyfill/dist/abortcontroller-polyfill-only"`. The polyfill can't abort any of the platform's own operations, because Fastly's `fetch` doesn't accept a signal. It only lets code that expects an `AbortController` run.

- **`proxy()` needs a backend.** A service sends its requests to backends that it names, so give `proxy()` a `fetch` that names one: `proxy("https://api.example.com", { fetch: (url, init) => fetch(url, { ...init, backend: "api" }) })`. The host of the URL is sent to the other server as its `Host` header. Without that `fetch`, Fastly creates a backend from the URL itself, if dynamic backends are enabled for the service. `proxy()` doesn't wait for a response longer than its `timeout`, and Fastly has its own timeouts for a backend as well.
- **A session in a cookie can be signed, but not encrypted.** The platform's Web Crypto API doesn't support encryption (as of `@fastly/js-compute` 4.4), so `EncryptedCookieStore` fails there. Use `SignedCookieStore`, or a session store that isn't a cookie.

## Files

A service has no file system, so `file()` and `serveStatic()` don't work there. Fastly has its own package for serving a site's files, `@fastly/compute-js-static-publish`. It wasn't tried with Bartok.

## Uploads

**A service can't keep uploaded files itself.** It has no disk, and the files that `parseFormData()` reads into memory are discarded when the request ends. Store uploads in an external service: [`s3Storage()`](reference/forms.md#storing-uploaded-files) works with any S3-compatible service, including Fastly's own Object Storage. It sends its requests with `fetch`, so it has to name a backend here, as `proxy()` does: `s3Storage({ ..., fetch: (url, init) => fetch(url, { ...init, backend: "storage" }) })`. This wasn't tried in a service.

## What's different

[Fastly Compute](reference/adapters.md#fastly-compute) in the reference has the full list.

## Not verified on a deployment yet

- The reason phrase after a status code, which Viceroy sets itself.
- What the edge does with a request before it reaches the service.
- `s3Storage()` in a service: whether the platform's Web Crypto API supports what it signs with, and a file that's uploaded in parts.
- `proxy()` with a backend that the service names, and without one (a dynamic backend). Both were only tested in Viceroy.
- `waitUntil()` called by code that outlived the response: In Viceroy, a timer that was started during the request still runs, and the call throws. Whether a service on the edge runs such a timer at all wasn't verified.
