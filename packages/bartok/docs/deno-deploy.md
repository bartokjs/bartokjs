# Deno Deploy

**Tested:** The repository's tests run the program below on Deno itself, listening on the address in `DENO_SERVE_ADDRESS`, which is how Deno Deploy passes the address to a program. **Not yet tested:** Deno Deploy. The commands come from the reference of its CLI.

A Deno Deploy app is a program that calls `Deno.serve`, so the Deno adapter is all you need:

```ts
// src/main.ts
import { createDenoHandler } from "bartokjs/deno";
import { app } from "./app.ts";

Deno.serve(createDenoHandler(app.createHandler(), { scheme: "https" }));
```

```sh
deno deploy create --org <org> --app my-app --source local --runtime-mode dynamic --entrypoint src/main.ts --region eu
deno deploy --org <org> --app my-app --prod
```

The first command creates the app, and you only run it once. `--region` is required, and takes `us`, `eu`, or `global`. The CLI may write a `deno.json` file with the names of the organization and the app.

- **Use `Deno.serve`, and not `serve()`.** Without a port, `Deno.serve` listens on the address that the platform gives it.
- **`scheme: "https"` is required.** Deno doesn't tell a handler which scheme a request came over, and Deno Deploy only accepts HTTPS.
- **To run the same program locally**, set the address yourself: `DENO_SERVE_ADDRESS=tcp:127.0.0.1:8000 deno run -A src/main.ts`. Requests have the `https` scheme there too, because the entry file sets it.
- **To deploy a single file** instead of the sources, bundle with `external: [/^node:/]` ([Bundling](bundling.md)), which is what the repository's tests do.

## Files

An app's file system has the files that were deployed with it. `serveStatic()` serves a folder next to the program:

```ts
import { bartok } from "bartokjs";
import { serveStatic } from "bartokjs/static";
import { app } from "./app.ts";

const appWithFiles = bartok()
  .use(app)
  .use(serveStatic(new URL("./public", import.meta.url)));
```

## Uploads

**Don't keep uploaded files on the app's disk.** The platform runs more than one instance of an app, and it starts and stops them as it needs to. A file that one instance wrote doesn't exist for another instance, or for the same app after its next deployment. Store uploads in an external service: [`s3Storage()`](reference/forms.md#storing-uploaded-files) works with any S3-compatible service, and it only needs `fetch` and the Web Crypto API.

## What's different

What the reference says about Deno under [Adapters](reference/adapters.md) applies here too: A request's signal is only read when something asks for it, and the only limit on the size of a body is the body parser's.

## Not verified on a deployment yet

- Whether an app whose entry file was bundled beforehand needs any configuration besides its entrypoint.
- Whether an app can write to its disk at all, and whether `s3Storage()` works there.
- The client's address and the `Host` header behind the platform's router.
- A WebSocket of [`@bartokjs/ws`](https://github.com/bartokjs/bartok/tree/main/packages/ws) through the platform's router. It's tested on Deno itself.
