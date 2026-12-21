# Fastly Compute

**Tested:** in Viceroy, the platform's local server, with a service that was compiled as below, by the tests of the repository. **Not yet:** Fastly's edge.

```ts
// src/service.ts
import { createFastlyListener } from "bartokjs/fastly";
import { app } from "./app.ts";

addEventListener("fetch", createFastlyListener(app.createHandler()));
```

A service is one file of JavaScript that Fastly's compiler, `@fastly/js-compute`, makes into WebAssembly. So there are two steps: one file of the entry ([bundling.md](bundling.md), `platform: "neutral"`), and the compiler on that.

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

The CLI runs the build itself. At the first `publish` it makes a service and writes its id into `fastly.toml`.

- **A service starts anew for every request**, from what its modules were when it was compiled. What an app keeps at the top of a module (a counter, a cache, a pool) is what it was then, each time: keep it in a store of the platform.
- **The address of the client and the scheme** are the platform's to say, and the adapter takes them from it: nothing is to be set.
- **A request has no `abortSignal`**: the platform tells a service nothing of a client that goes away.
- **There is no `AbortController`** (as of `@fastly/js-compute` 4.4), so what makes one fails. Of Bartok that is the signal of a request's time (`ctx.timeout.signal` of `timeout()`; the time itself is kept without it) and `serverSentEvents()` with a function, which is given a signal (an iterable needs none, and neither does a `ServerSentEventsSource`). `proxy()` keeps its time limit without one. A library that is written for anywhere may make one too. A polyfill that the service imports before anything else lets all of it run: `import "abortcontroller-polyfill/dist/abortcontroller-polyfill-only"`. It ends nothing of the platform's own, whose `fetch` takes no signal: it is there so that code which asks for one runs.
- **`proxy()` asks a backend.** The other server of a service is a backend that the service names, so the proxy is given a `fetch` that names it: `proxy("https://api.example.com", { fetch: (url, init) => fetch(url, { ...init, backend: "api" }) })`, where the host of the URL is what the other server is told as its host. Without one the platform makes a backend of the URL by itself, where the service is allowed to (dynamic backends). The answer is not waited for longer than `timeout`, and the platform has times of its own for a backend.
- **A session in a cookie is signed, not encrypted.** The platform's Web Crypto API does not encrypt (as of `@fastly/js-compute` 4.4), so `EncryptedCookieStore` fails there: use `SignedCookieStore`, or a store.

## Files

A service has no disk, so `file()` and `serveStatic()` are not for it. Fastly has a package of its own for the files of a site, `@fastly/compute-js-static-publish`, which was not tried with Bartok.

## Uploads

**A service has nowhere to keep an uploaded file**, and what `parseFormData()` reads into memory is gone with the request. Store them somewhere else: [`s3Storage()`](reference/forms.md#files-that-are-not-to-be-in-memory) works with any service that has S3's API, Fastly's own Object Storage included. It sends its requests with `fetch`, so here it has to name a backend, as `proxy()` does: `s3Storage({ ..., fetch: (url, init) => fetch(url, { ...init, backend: "storage" }) })`. It wasn't tried in a service.

## What is different

The whole list is under [Fastly Compute](reference/adapters.md#fastly-compute) in the reference.

## To be seen on a deployment

- The words beside a status, which Viceroy puts there itself.
- What the edge does with a request before the service is asked.
- `s3Storage()` in a service: whether the platform's Web Crypto API has what it signs with, and a file that is sent in parts.
- `proxy()` with a backend of the service, and with none named (a dynamic backend): both were asked in Viceroy alone.
- `waitUntil()` from what outlived the response: Viceroy runs such a timer and the call throws, and whether a service on the edge runs it at all was not seen.
