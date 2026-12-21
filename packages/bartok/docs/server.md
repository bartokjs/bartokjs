# A server on Node, Bun or Deno

**Tested:** on Node, Bun and Deno themselves, by the tests of the repository: `serve()`, its options and what is said here of signals. The container below was not built.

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

The same file runs on all three: `bartokjs/serve` chooses the server of the runtime that runs it. Node runs TypeScript by itself from 22.18, as long as the file has only types to take out. Everything that `serve()` takes and returns is in [A server](reference/a-server.md) in the reference; this page is about what surrounds it.

## The environment

`serve()` reads three variables, each only when the option of the same meaning is not given:

| Variable      | What it is                                                                                                                            | Without it                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `PORT`        | The port to listen on.                                                                                                                | 3000                      |
| `ORIGIN`      | The scheme and the host that the public reaches the app by, such as `https://example.com`.                                            | What the connection says. |
| `TRUST_PROXY` | Who is believed for the client's address and the scheme: a number of proxies (`1`), or addresses and ranges with commas between them. | Nobody.                   |

One that is not what it is to be (a `PORT` of `abc`) is an error that `serve()` throws, not a server on another port.

The server listens on every address of the machine (`::`), which is what a container wants. `hostname: "127.0.0.1"` keeps it to the machine itself, for a server that only a proxy on the same machine is to reach.

**A server that the public does not connect to directly needs `ORIGIN` or `TRUST_PROXY`**, or its requests say `http`, the proxy's address and perhaps a host of the inside: see [behind-a-proxy.md](behind-a-proxy.md). That is nearly every server that is deployed.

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

- **Start the runtime itself**, as the last line does, and not a script of a package manager (`npm start`): a package manager between the system and the server may not pass on the signal that asks it to stop.
- **The server closes by itself when it is asked to stop.** On SIGTERM it takes no more connections, gives the requests that are being answered 10 seconds, and ends the process. What stops a container waits only so long before it ends it the hard way: 10 seconds for `docker stop`, 30 for Kubernetes unless told otherwise. Keep `gracefulShutdown` (in ms) under that time, or raise the platform's.
- **A container's disk goes with the container.** What `diskStorage()` writes is lost at the next deployment, and isn't shared between two instances of the app. Give its directory a volume, one that every instance mounts if there's more than one, or store the files in a bucket with [`s3Storage()`](reference/forms.md#files-that-are-not-to-be-in-memory).
- **A response that goes on for long**, as a stream of events, ends by itself when the server closes if it listens to `request.closingSignal`. Server-sent events do.

## On each runtime

- **Node.** `http2: true` makes it an HTTP/2 server. Browsers only speak HTTP/2 over TLS, so give it `tls` as well if browsers connect to it directly. The options that `node:http` takes for its server, like `keepAliveTimeout` and `maxHeaderSize`, go into the third argument of the `serve` that you import from `bartokjs/node`. If you'd rather create the server yourself, `createNodeListener` from `bartokjs/node` returns a listener for `node:http`, `node:https`, and `node:http2`.
- **Bun**, 1.5 or later. `maxRequestBodySize` and `idleTimeout` are Bun's own options. The `serve` that you import from `bartokjs/bun` takes them in its third argument, along with everything else that `Bun.serve` takes. `http2: true` enables HTTP/2, which Bun calls experimental. The server still accepts HTTP/1.1 on the same port, with or without `tls`. HTTP/3 is an option of Bun's own (`http3: true` in the third argument, together with `tls`), and it's experimental too. It responded when it was tried by hand, but no test here covers it.
- **Deno.** `-A` grants the program every permission. A server only needs access to the network, to the environment, and to the files that it serves. With `tls`, Deno accepts HTTP/2 without an option for it. Two things work differently on Deno, and the reference explains both: Once a server is closing, [it can't close the connections of the requests that it's still waiting for](reference/a-server.md), and [a request's signal](reference/adapters.md) is only read when something asks for it.
