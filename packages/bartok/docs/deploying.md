# Deploying a Bartok app

The same app runs on every platform. Only the entry file changes: It's a few lines that pass the app's handler to the platform's adapter, plus whatever configuration the platform's own tool needs. Each platform has a page:

| Platform                                                                                                | The entry file uses                 | Page                                           |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------- | ---------------------------------------------- |
| A server on Node, Bun, or Deno: your own machine, a container, or a hosting platform that runs a server | `serve()`                           | [server.md](server.md)                         |
| The same server behind nginx, Caddy, a load balancer, or a platform's router                            | `origin`, `proxy`                   | [behind-a-proxy.md](behind-a-proxy.md)         |
| Cloudflare Workers                                                                                      | `bartokjs/cloudflare`               | [cloudflare-workers.md](cloudflare-workers.md) |
| AWS Lambda                                                                                              | `bartokjs/aws-lambda`, or `serve()` | [aws-lambda.md](aws-lambda.md)                 |
| Netlify: Functions and Edge Functions                                                                   | `bartokjs/fetch`                    | [netlify.md](netlify.md)                       |
| Vercel                                                                                                  | `bartokjs/fetch`                    | [vercel.md](vercel.md)                         |
| Deno Deploy                                                                                             | `bartokjs/deno`                     | [deno-deploy.md](deno-deploy.md)               |
| Fastly Compute                                                                                          | `bartokjs/fastly`                   | [fastly-compute.md](fastly-compute.md)         |

There are three more ways to run an app, and the reference documents them: [inside Express or Connect](reference/adapters.md#express-and-connect), [as a Fetch API handler](reference/adapters.md#a-fetch-api-handler) on a runtime that isn't listed here, and [with an adapter that you write yourself](reference/adapters.md#writing-your-own-adapter). uWebSockets.js has a separate package, [`@bartokjs/uwebsockets`](https://github.com/bartokjs/bartok/tree/main/packages/uwebsockets).

Some platforms require a single file instead of a folder with `node_modules`. [Bundling](bundling.md) shows how to create one.

## The example app

Every page starts with the same two files: the app, and the platform's entry file next to it.

```ts
// src/app.ts
import { bartok, json } from "bartokjs";

export const app = bartok().get("/", () => json({ hello: "world" }));
```

If the app doesn't use anything platform-specific, you can move it to another platform by replacing the entry file. Platform-specific features are on `ctx.request.adapter`, and `ctx.request.adapter.name` tells you which platform the app is running on. [Adapters](reference/adapters.md) in the reference lists what each adapter provides.

## What was tested

Every page begins with a note on how its content was tested. The tests in [`tests/e2e`](https://github.com/bartokjs/bartok/tree/main/tests/e2e) run each adapter in the platform's own runtime when that runtime can be started locally: workerd for Cloudflare, Viceroy for Fastly, Lambda's container image, and Deno and Bun themselves. These tests don't include the platform's edge network, which sits in front of a deployed app. When a page describes behavior that wasn't verified on a real deployment, it says so.
