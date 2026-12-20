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

The same file runs on all three: `bartokjs/serve` chooses the server of the runtime that runs it. Node runs TypeScript by itself from 22.18, as long as the file has only types to take out. Everything that `serve()` takes and returns is in [A server](../readme.md#a-server) in the readme; this page is about what surrounds it.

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
- **A response that goes on for long**, as a stream of events, ends by itself when the server closes if it listens to `request.closingSignal`. Server-sent events do.

## On each runtime

- **Node.** `http2: true` for HTTP/2, with `tls` for what a browser speaks. What `node:http` takes for its server (`keepAliveTimeout`, `maxHeaderSize`) is the third argument of `serve` of `bartokjs/node`. To start the server yourself, `createNodeListener` of `bartokjs/node` is a listener for `node:http`, `node:https` and `node:http2`.
- **Bun**, from 1.5 on. `maxRequestBodySize` and `idleTimeout` are Bun's own: `serve` of `bartokjs/bun` takes them in its third argument, with the rest of what `Bun.serve` takes. `http2: true` for HTTP/2, which Bun says is experimental: the server takes HTTP/1.1 on the same port as well, with `tls` and without. HTTP/3 is Bun's own option (`http3: true` in the third argument, with `tls`), experimental there too: it answered when it was tried, and nothing here tests it.
- **Deno.** `-A` gives the program every permission; what a server needs of them is the network, the environment, and the files that it serves. Deno takes HTTP/2 with `tls` by itself. Two things are different there and in the readme: a server that is closing [cannot close the connections of requests that it waits for](../readme.md#a-server), and [the signal of a request](../readme.md#adapters) is read only when asked for.
