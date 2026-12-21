# Deno Deploy

**Tested:** the program below, on Deno itself, listening where it is told as Deno Deploy tells it (`DENO_SERVE_ADDRESS`), by the tests of the repository. **Not yet:** Deno Deploy. The commands are from the reference of its tool.

An app of Deno Deploy is a program that calls `Deno.serve`, so the adapter for Deno is all it takes:

```ts
// src/main.ts
import { createDenoHandler } from "bartokjs/deno";
import { app } from "./app.ts";

Deno.serve(createDenoHandler(app.createHandler(), { scheme: "https" }));
```

```sh
deno deploy create --org <org> --app my-app --source local --runtime-mode dynamic --entrypoint src/main.ts
deno deploy --org <org> --app my-app --prod
```

The first command makes the app, once. The tool may write a `deno.json` with the organization and the app.

- **`Deno.serve` and not `serve()`**: called without a port, it listens where the platform says.
- **`scheme: "https"` has to be said.** Deno tells a handler nothing of the scheme, and Deno Deploy takes nothing but HTTPS.
- **To try the same program on your machine**: `DENO_SERVE_ADDRESS=tcp:127.0.0.1:8000 deno run -A src/main.ts`. A request says `https` there too, since the entry says so.
- **For one file** in place of the sources, bundle with `external: [/^node:/]` ([bundling.md](bundling.md)), which is what the tests of the repository run.

## Files

An app has a disk, with what was deployed with it. `serveStatic()` serves a folder beside the program:

```ts
import { bartok } from "bartokjs";
import { serveStatic } from "bartokjs/static";
import { app } from "./app.ts";

const appWithFiles = bartok()
  .use(app)
  .use(serveStatic(new URL("./public", import.meta.url)));
```

## Uploads

**Don't keep uploaded files on the app's disk.** An app runs in more than one place and is started and stopped as the platform sees fit, so a file that one instance wrote isn't there for another, or for the same app after its next deployment. Store them somewhere else: [`s3Storage()`](reference/forms.md#files-that-are-not-to-be-in-memory) works with any service that has S3's API, and it needs nothing but `fetch` and the Web Crypto API.

## What is different

What is said of Deno under [Adapters](reference/adapters.md) in the reference holds here: the signal of a request is read only when asked for, and there is no limit for a body but that of a body parser.

## To be seen on a deployment

- Whether an app whose entry is a file that was bundled beforehand needs more than its entrypoint.
- Whether an app can write to its disk at all, and `s3Storage()` from there.
- The address of the client and the `Host` header behind the platform's own router.
- A WebSocket of [`@bartokjs/ws`](https://github.com/bartokjs/bartok/tree/main/packages/ws) through the platform's router: on Deno by itself it is tested.
