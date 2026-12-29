# Going live

It works on your machine. Then it's deployed, and the client's address is the load balancer's, the links in your emails say `http://`, and a redirect sends people to a host name that only exists inside your cluster. In Express, that's the day you learn about `trust proxy`. In Bartok it's two settings, and this chapter is mostly about them. The rest is a map of where to read on, depending on where your app is going.

## The app and its entry

Before anything else, split your file in two if you haven't. One has the app and exports it. The other one starts it:

```ts
import { serve } from "bartokjs/serve";
import { app } from "./server.ts";

serve(app);
```

The app knows nothing about where it runs. The entry is the only part that does, and it's a few lines. On another platform it's a different few lines, and the app stays as it is. Your tests import the app too, and never start a server.

## Behind a proxy

Almost every deployed server has something in front of it: nginx, a load balancer, the router of a hosting platform. The proxy is who connects to your server, so that's what your server sees:

| What you read               | What you get without help         |
| --------------------------- | --------------------------------- |
| `ctx.request.remoteAddress` | The proxy's address               |
| `ctx.request.scheme`        | `http`, since the proxy ended TLS |
| `ctx.request.rawHost`       | Possibly an internal name         |

The proxy passes on what it saw, in headers like `X-Forwarded-For`. The trouble is that a client can send those headers as well. A server that believes them without knowing that there's a proxy lets anyone claim any address. So Bartok believes nothing until it's told, and it's told with two environment variables:

```sh
ORIGIN=https://sho.rt TRUST_PROXY=1 node src/main.ts
```

- **`ORIGIN`** is the address that the public reaches your app by. If your app has one address, set it, and the scheme and the host are settled without believing anybody.
- **`TRUST_PROXY`** says who's believed for the client's address and the scheme. `1` means one proxy in front of you, and that's the right value behind a single nginx or a platform's router. It can also be a list of the proxies' addresses and ranges.

Both are options of `serve()` too, as `origin` and `proxy`, if you'd rather have them in code.

Here's what a request with forged headers looks like to an app, with and without the settings. The client sent `X-Forwarded-For: 6.6.6.6`, and the proxy added the real address, `203.0.113.9`, after it:

| Settings                     | Address       | URL                            |
| ---------------------------- | ------------- | ------------------------------ |
| None                         | The proxy's   | `http://internal:3000/whoami`  |
| `TRUST_PROXY=1`              | `203.0.113.9` | `https://internal:3000/whoami` |
| `ORIGIN` and `TRUST_PROXY=1` | `203.0.113.9` | `https://sho.rt/whoami`        |

Two things are worth pointing out:

- **The address is read from the right.** Each proxy appends the address that it saw, so the rightmost entry is the one your proxy wrote, and everything to the left of it is the client's word. That's why there's no setting for "just trust the header": It would mean trusting the client.
- **`X-Forwarded-Host` isn't believed** unless you ask for it by name. Proxies are usually set up to add the address, and they let a host header that the client wrote straight through.

Get this wrong, and things break quietly. The [rate limiter](timeouts-and-rate-limits.md#whos-being-counted) counts everybody as one client. [`csrf()`](security.md#csrf) refuses your own forms, because the page says `https` and the server thinks it's at `http`. Auth libraries build their callback URLs from the wrong host. So when something only fails in production, check these two first.

See [the page on proxies](../behind-a-proxy.md) for the details, including the setup for several proxies in a row and for proxies with headers of their own, like Cloudflare's.

## In a container

`serve()` already does what a container wants: It listens on every address, reads `PORT`, and shuts down gracefully on `SIGTERM`. Two things in the Dockerfile matter:

```dockerfile
FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "src/main.ts"]
```

- **Start the runtime itself**, like the last line does, and not `npm start`. A package manager between the system and your server may not pass the signal on, and then your graceful shutdown never starts.
- **Keep the shutdown shorter than the platform's patience.** `docker stop` waits 10 seconds before it kills the container, and Kubernetes waits 30. The default of `serve()` is 10 seconds, so raise the platform's limit or lower [yours](the-server.md#shutting-down-gracefully).

See [the page on servers](../server.md) for more.

## Without a server of your own

On platforms that run your code for each request, there's no `serve()`. The entry gives your app to an adapter instead. On Cloudflare Workers, it looks like this:

```ts
import { createCloudflareHandler } from "bartokjs/cloudflare";
import { app } from "./server.ts";

export default {
  fetch: createCloudflareHandler(app),
};
```

Each platform has a page with its entry and its configuration:

| Platform           | Page                                              |
| ------------------ | ------------------------------------------------- |
| Cloudflare Workers | [cloudflare-workers.md](../cloudflare-workers.md) |
| AWS Lambda         | [aws-lambda.md](../aws-lambda.md)                 |
| Netlify            | [netlify.md](../netlify.md)                       |
| Vercel             | [vercel.md](../vercel.md)                         |
| Fastly Compute     | [fastly-compute.md](../fastly-compute.md)         |
| Google Cloud Run   | [google-cloud-run.md](../google-cloud-run.md)     |
| Azure Functions    | [azure-functions.md](../azure-functions.md)       |

Some things in this guide need a second look there. A store in memory, for sessions, a cache, or a rate limit, is the memory of one instance, and these platforms start and stop instances as they please. Use the stores that keep their data somewhere else. And the platform is your proxy, so the adapters for Cloudflare and Fastly find the client's address by themselves.

## Compression

Bartok compresses responses when the app has `compress()`. Add it before everything else, so that the other plugins see the body before it's compressed:

```ts
import { bartok } from "bartokjs";
import { compress } from "bartokjs/compress";

const app = bartok().use(compress());
```

It uses Zstandard, Brotli, or gzip, whichever the client accepts, and a response that's streamed still arrives piece by piece. Whether you need it depends on what's in front of the app:

- **Cloudflare Workers, Vercel, and Netlify compress responses themselves.** You don't need `compress()` there.
- **AWS Lambda, Google Cloud Run, and Azure Functions don't**, and neither does a server on Node, Bun, or Deno.
- **A proxy or a CDN in front of your server may compress already.** Many only do it when they're configured to, so check yours. A response that `compress()` compressed is passed on as it is.

See [Compression](../reference/compress.md) for what gets compressed, for the options, and for the other order, which makes a response from a cache cheaper.

## What else people look for

- **Express middleware.** On Node, `helmet`, `morgan`, and most other Express middleware work around a Bartok app, through the [`middleware` option](../reference/adapters.md#node-middleware-around-the-app) of Node's `serve`.
- **OpenAPI.** [`@bartokjs/openapi`](https://github.com/bartokjs/bartokjs/tree/main/packages/openapi) makes an OpenAPI document from the schemas of each route and from the responses that the routes declare ([Declaring responses](../reference/declaring-responses.md)). [The typed client](the-typed-client.md) covers the case where both ends are TypeScript.

## Summary

1. Keep the app and its entry in separate files. Only the entry knows the platform.
2. Behind a proxy, set `ORIGIN` and `TRUST_PROXY`. Without them, the address, the scheme, and the host are the proxy's.
3. In a container, start the runtime directly, and give the shutdown less time than the platform does.
4. Where there's no server, the entry uses an adapter, and stores in memory don't last.
5. Add `compress()`, unless your platform or your proxy compresses already.
