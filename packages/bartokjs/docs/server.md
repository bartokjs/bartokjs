# A server on Node, Bun, or Deno

```ts
// src/server.ts
import { serve } from "bartokjs/serve";
import { app } from "./app.ts";

serve(app);
```

```sh
node src/server.ts
bun src/server.ts
deno run -A src/server.ts
```

The same file runs on all three runtimes, because `bartokjs/serve` resolves to the server of the runtime that loads it. Node runs TypeScript files directly from 22.18 on, as long as they only use TypeScript syntax that can be erased, like type annotations.

[The server](reference/serve.md) in the reference documents every option and return value of `serve()`. This page covers what's around it: environment variables, containers, and the options that are specific to one runtime.

## Environment variables

`serve()` reads four environment variables. Each one is only used when the corresponding option isn't given:

| Variable      | Meaning                                                                                                                                     | Default                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `PORT`        | The port to listen on.                                                                                                                      | 3000                                    |
| `HOST`        | The hostname or address to listen on, such as `127.0.0.1`.                                                                                  | Every address of the machine.           |
| `ORIGIN`      | The app's public scheme and host, such as `https://example.com`.                                                                            | The scheme and host of each connection. |
| `TRUST_PROXY` | The proxies to trust for the client's address and the scheme: a number of proxies (`1`), or a comma-separated list of addresses and ranges. | No proxy is trusted.                    |

An invalid `PORT`, `ORIGIN`, or `TRUST_PROXY`, like `PORT=abc`, makes `serve()` throw. It doesn't fall back to the default. A `HOST` that the machine can't listen on fails when the server starts, like a port that's taken.

By default, the server listens on every address of the machine (`::`), which is what a container needs. Set `HOST=127.0.0.1`, or `hostname: "127.0.0.1"`, to only accept connections from the same machine, for example when a proxy on that machine is the server's only client. Some shells export `HOST` as the machine's name. If the server listens on an address that you didn't choose, check that variable, or set `hostname`. With [`unix`](behind-a-proxy.md#a-unix-domain-socket), the server listens on a Unix domain socket for that proxy, and has no port.

**If clients don't connect to the server directly, set `ORIGIN` or `TRUST_PROXY`.** Otherwise, requests report `http` as the scheme, the proxy's address as the client's, and possibly an internal host name. This applies to nearly every deployed server. [Behind a proxy](behind-a-proxy.md) explains both settings.

## A container

```dockerfile
FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "src/server.ts"]
```

- **Start the runtime directly**, as the last line does, and not through a package manager script like `npm start`. A package manager that sits between the system and the server may not forward the signal that tells the server to stop.
- **The server shuts down gracefully.** On SIGTERM, it stops accepting connections, gives the requests in progress 10 seconds to finish, and exits. A container runtime only waits for a limited time before it kills the process: 10 seconds for `docker stop`, and 30 for Kubernetes by default. Keep `gracefulShutdown` (in milliseconds) below that time, or raise the platform's limit.
- **A container's disk is deleted with the container.** Files that `diskStorage()` writes are lost at the next deployment, and aren't shared between two instances of the app. Mount a volume at its directory (one that every instance mounts, if there's more than one), or store the files in a bucket with [`s3Storage()`](reference/forms.md#storing-uploaded-files).
- **A long-lived response**, like an event stream, ends when the server shuts down if it listens to `request.closingSignal`. Server-sent events do.

## On each runtime

- **Node.** `http2: true` makes it an HTTP/2 server. Browsers only speak HTTP/2 over TLS, so give it `tls` as well if browsers connect to it directly. The options that `node:http` takes for its server, like `keepAliveTimeout` and `maxHeaderSize`, go into the third argument of the `serve` that you import from `bartokjs/node`. If you'd rather create the server yourself, `createNodeListener` from `bartokjs/node` returns a listener for `node:http`, `node:https`, and `node:http2`.
- **Bun**, 1.5 or later. `maxRequestBodySize` and `idleTimeout` are Bun's own options. The `serve` that you import from `bartokjs/bun` takes them in its third argument, along with everything else that `Bun.serve` takes. `http2: true` enables HTTP/2, which Bun calls experimental. The server still accepts HTTP/1.1 on the same port, with or without `tls`. HTTP/3 is an option of Bun's own (`http3: true` in the third argument, together with `tls`), and it's experimental too. Bartok passes the option on and promises nothing about it.
- **Deno.** `-A` grants the program every permission. A server only needs access to the network, to the environment, and to the files that it serves. With `tls`, Deno accepts HTTP/2 without an option for it. Two things work differently on Deno, and the reference explains both: Once a server is closing, [it can't close the connections of the requests that it's still waiting for](reference/serve.md), and [a request's signal](reference/adapters.md) is only read when something asks for it. Deno can compress responses itself, with gzip or Brotli: `automaticCompression: true` in the third argument of the `serve` that you import from `bartokjs/deno`. See [Automatic body compression](https://docs.deno.com/runtime/fundamentals/http_server/#automatic-body-compression) in Deno's docs for what it compresses. [`compress()`](reference/compress.md) works on Deno too.
