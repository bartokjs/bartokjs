# Deploying a Bartok app

An app knows nothing of where it runs. What differs from one platform to the next is a file of a few lines, the entry, which gives the app's handler to an adapter, and what the platform's own tool wants around it. There is a page for each:

| Where                                                                                   | The entry uses                              | Page                                           |
| --------------------------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------- |
| A server on Node, Bun or Deno: a machine, a container, a hosting platform that runs one | `serve()`                                   | [server.md](server.md)                         |
| The same behind nginx, Caddy, a load balancer or a platform's router                    | `origin`, `proxy`                           | [behind-a-proxy.md](behind-a-proxy.md)         |
| Cloudflare Workers                                                                      | `@bartokjs/bartok/cloudflare`               | [cloudflare-workers.md](cloudflare-workers.md) |
| AWS Lambda                                                                              | `@bartokjs/bartok/aws-lambda`, or `serve()` | [aws-lambda.md](aws-lambda.md)                 |
| Netlify: Functions and Edge Functions                                                   | `@bartokjs/bartok/fetch`                    | [netlify.md](netlify.md)                       |
| Vercel                                                                                  | `@bartokjs/bartok/fetch`                    | [vercel.md](vercel.md)                         |
| Deno Deploy                                                                             | `@bartokjs/bartok/deno`                     | [deno-deploy.md](deno-deploy.md)               |
| Fastly Compute                                                                          | `@bartokjs/bartok/fastly`                   | [fastly-compute.md](fastly-compute.md)         |

Not a platform, and in the readme: [inside Express or Connect](../readme.md#express-and-connect), [a function of the Fetch API](../readme.md#a-function-of-the-fetch-api) for a runtime that is not here, and [an adapter of your own](../readme.md#an-adapter-of-your-own). uWebSockets.js has a package of its own, [`@bartokjs/uwebsockets`](https://github.com/bartokjs/bartok/tree/main/packages/uwebsockets).

Where a platform takes one file and not a folder with `node_modules`, [bundling.md](bundling.md) says how to make it.

## The app of these pages

Every page starts from the same two files: the app, and beside it the entry for the platform.

```ts
// src/app.ts
import { bartok, json } from "@bartokjs/bartok";

export const app = bartok().get("/", () => json({ hello: "world" }));
```

Keep the app free of anything that only one platform has, and it moves from one to another by its entry alone. What a platform has beyond the others is on `ctx.request.adapter`, told apart by its `name`: see [Adapters](../readme.md#adapters) in the readme.

## What each page says was tested

Every page begins with what its content was tested on. An adapter is tested in the platform's own runtime where that can be started on a developer's machine (workerd for Cloudflare, Viceroy for Fastly, Lambda's container image, Deno and Bun themselves), by the tests in [`tests/e2e`](https://github.com/bartokjs/bartok/tree/main/tests/e2e) of the repository. What stands in front of a deployed app, the platform's edge, is not there in such a test. Where a page says something of it that was not seen on a deployment, it says so.
