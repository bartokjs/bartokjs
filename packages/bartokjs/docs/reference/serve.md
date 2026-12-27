# The server

`serve()` starts a server for an app on the runtime that runs the program: Node, Bun, or Deno.

```ts
import { serve } from "bartokjs/serve";

const server = serve(app, { port: 3000 });
await server.ready;
console.log(server.address); // { hostname: "::", port: 3000 }
```

`serve()` takes an app, or a handler (`app.createHandler(options)`) when the handler needs options of its own. Without a `port`, it listens on the port in the `PORT` environment variable, or on 3000 if that isn't set. `port: 0` asks the system for a free port. An invalid `PORT` (`abc`, `99999`) makes `serve()` throw. It doesn't fall back to 3000. Without a `hostname`, it listens on the address in the `HOST` environment variable, or on every address of the machine if that isn't set. `tls: { key, cert }` makes it an HTTPS server. `http2: true` is for Node and for Bun, which calls its HTTP/2 support experimental. Deno accepts HTTP/2 without an option.

`serve()` returns the server immediately. The server is listening when `ready` resolves, and `ready` rejects when the server can't listen, for example because the port is in use. A program that never reads `ready` still finds out: The error is printed, and the exit code of the process is set to 1, so `serve(app)` by itself doesn't fail silently. `serve()` doesn't end the process. A process that has other work (another server, a timer) keeps running, and exits with that code when the work ends. `state` is `"starting"`, `"listening"`, `"closing"`, or `"closed"`.

**Closing.** `await server.close()` stops accepting connections, waits for the requests in progress and for the promises that were given to `request.waitUntil()`, and resolves when the server is closed. `close({ force: true })` closes the open connections immediately and waits for nothing. `await using server = serve(app)` closes the server at the end of the block.

**Signals.** On SIGINT and SIGTERM, the server closes in the same way, gives the requests 10 seconds, and ends the process. A second Ctrl+C ends it without waiting. `gracefulShutdown: 30_000` changes the time. `gracefulShutdown: false` turns the signal handling off, which is what a test needs when it starts a server in its own process. The default is the same everywhere, including CI. Windows has no SIGTERM. Ctrl+C in a terminal still sends SIGINT there, but a process that another program terminates ends immediately. See [Node.js's documentation on signal events](https://nodejs.org/api/process.html#signal-events) for the details.

**A handler that responds for a long time** can listen to `request.closingSignal`. The signal is aborted when the server starts to close, so the handler can end by itself instead of being cut off when the time is up. (It's the server's `closingSignal`, and it's `undefined` on a platform that has no server to provide one.) Server-sent events do this automatically.

The server logs the address that it listens on, a countdown while it closes, and a line when it has closed. The countdown is one line per second in a terminal and a single line anywhere else, and it only mentions Ctrl+C after a SIGINT. `onListening`, `onClosing`, and `onClosed` each replace one of these log lines, and `silent: true` turns all three off. If `onClosing` throws, the error is reported as an unhandled error, and the server still closes. If `onClosed` returns a promise, the process waits for it before it exits after a signal. That wait ends when the promise settles, it's never longer than the time that the connections were given, and another signal ends it immediately. `close()` and `closed` don't wait for the promise. If `onClosed` throws, or if its promise rejects, the error is reported too.

**Runtime-specific options.** The `serve` of `bartokjs/serve` takes the options that mean the same thing on Node, Bun, and Deno, and it selects the server through the package's export conditions `node`, `bun`, and `deno`. The `serve` of `bartokjs/node`, `/bun`, and `/deno` is the same function for a single runtime, and it takes a third argument with that runtime's own options. So a program that tunes a runtime names the runtime in its import.

```ts
import { serve } from "bartokjs/node";

const server = serve(
  app,
  { port: 3000 },
  { keepAliveTimeout: 65_000, maxHeaderSize: 32 * 1024 },
);
```

- **The third argument takes the options of the runtime's own server, and a few of Bartok's.** On Node, these are the options of `createServer()` from `node:http` (with `tls`, those of `node:https`), `backlog` and `exclusive` of `listen()`, and Bartok's `middleware` and `dropPreRequestSockets`. On Bun, they're the options of `Bun.serve`: `idleTimeout`, `maxRequestBodySize` (which is passed to the body parsers as well), `development`, and the limits in `websocket`. On Deno, they're the options of `Deno.serve`, and Bartok's `lazyAbort`.
- **It's typed with the runtime's own types.** Node's types are always used. Bun's and Deno's types are used when the program has them (`@types/bun`, or Deno's own type checker). When the program doesn't have them, the argument accepts anything. Bartok doesn't reference the types of either runtime, so a program on Node doesn't get them.
- **The options that `serve()` sets itself can't be given there**: the address to listen on (`port`, `hostname`, `reusePort`, and the path of a Unix domain socket, which is [`unix`](#listening-on-a-unix-domain-socket) in the second argument), the handlers for requests and errors, the signal that stops the server, and Bun's `routes`. They aren't in the type, and when one is given, `serve()` throws with a message that says where the option belongs.
- **TLS keys can be given there, in the formats that only one runtime takes**: `pfx` on Node, a `tls` with `serverName` on Bun, `keyFormat` on Deno. They create an HTTPS server, as `tls` does. Give a key in only one of the two places: `serve()` throws when a key is in both.
- **The runtime's own server** is `server.node`, `server.bun`, or `server.deno`, for the features that only it has.

On Deno, a server that's already waiting for its requests can't close their connections. A `close({ force: true })` after a `close()`, and the end of the grace period after a signal, both close the server, and leave those connections to end by themselves or with the process.

## Behind a proxy

When a server is behind nginx, a load balancer, or a hosting platform's router, the proxy connects to it, and the client doesn't. So `request.scheme` is `http`, `rawHost` may be a name that only the proxy uses, and `remoteAddress` is the proxy's address. A proxy reports what it saw in headers, but a client can send the same headers. So the server trusts none of them until you tell it which proxies are in front of it:

```ts
// The app has one public address. No header is believed for it.
serve(app, { origin: "https://example.com" });

// One proxy in front, believed for the client's address and for the scheme.
serve(app, { proxy: 1 });

// Proxies by their addresses, believed for the host as well.
serve(app, {
  proxy: { trust: ["10.0.0.0/8", "127.0.0.1"], host: "x-forwarded-host" },
});
```

With either option, a request's `scheme`, `rawHost`, and `remoteAddress` have the public values, and so do `toURL()` and `toWebRequest()`. A [mounted](mounting-a-fetch-handler.md) handler that builds links from the URL that it receives, or that decides from the URL whether a cookie is secure, gets the right URL. The connection's own values are still available through `request.adapter`.

- **`origin` is the scheme and the host as a constant**, for an app that has a single public address. It requires no trust in any header, and it takes precedence over the scheme and the host that a proxy reports.
- **`proxy` says which proxies are trusted.** A number means that many proxies, counted from the server: `1` for a single nginx, or for a platform's router. A list has the proxies' addresses and ranges, in IPv4 or IPv6. A function `(address, hop) => boolean` covers every other case, and `hop` is `0` for the peer that connected to the server. **There is no `true`.** Each proxy appends the address that it saw to the end of `X-Forwarded-For`, so the start of the header is what the client wrote, and trusting the whole header means trusting the client.
- **The client's address** is found by reading the header from the end and skipping the trusted proxies. It's the first address that isn't a trusted proxy, or the last address that there is. A port or brackets on an entry are removed. An entry that isn't an address ends the search.
- **The scheme is trusted along with the address, but the host isn't**, unless you ask for it with `host`. In a typical setup, a proxy adds the client's address, but it passes on an `X-Forwarded-Host` header that the client wrote. Name the header when you know that your proxy sets it, or set `origin`.
- **Which headers.** By default, `address` is `"x-forwarded-for"` and `scheme` is `"x-forwarded-proto"`. `false` means that no header is trusted for that value. `"forwarded"` is the header of RFC 7239, and it can be named for any of the three. If your proxy has its own header for the address, name it the same way: `address: "cf-connecting-ip"`, `"x-real-ip"`. In a header that each proxy appends to, the entry of the proxy nearest to the client is used.
- **Environment variables.** Without `origin`, `serve()` reads the `ORIGIN` environment variable, and without `proxy`, it reads `TRUST_PROXY`: a number of proxies (`1`), or a comma-separated list of addresses and ranges. An invalid value makes `serve()` throw, as with `PORT`. `proxy: 0` trusts no proxy, whatever the environment variable says.
- **The adapters take the same two options**, for a program that starts its server itself: `createNodeListener`, `createNodeMiddleware`, `createBunHandler`, `createDenoHandler`, `createFetchHandler`, and the adapter of `@bartokjs/uwebsockets`. They don't read the environment variables. A server that's given neither option has the same requests as before, at no extra cost.
- **A list needs the address of the peer that connected.** A Fetch API handler only has one when its `remoteAddress` option provides it, so use a number there. A server on a [Unix domain socket](#listening-on-a-unix-domain-socket) has no such address either, and it trusts the peer without one.
- **On Cloudflare Workers and Fastly Compute**, the platform is the proxy, and their adapters provide the client's address themselves.
- **Not read:** `X-Forwarded-Port` and `X-Forwarded-Prefix`. A public port is part of the `origin`, or of the host that the proxy reports.

## Listening on a Unix domain socket

`unix` makes the server listen on a Unix domain socket instead of a host and a port. A reverse proxy on the same machine connects to the socket's path, and the server has no open port.

```ts
const server = serve(app, {
  unix: "/run/links/app.sock",
  unixMode: 0o660,
  proxy: 1,
});
await server.ready;
console.log(server.address);
// { hostname: "", port: 0, unix: "/run/links/app.sock" }
```

- **`unix` replaces the address.** `serve()` throws when `port`, `hostname`, `reusePort`, or `ipv6Only` is given with it, and it doesn't read the `PORT` and `HOST` environment variables. The other options work as they do on a port, except for `tls` on Deno.
- **`serve()` removes a stale socket file.** A server that's killed leaves its socket file behind, and no server can listen on a path that exists. When the path exists, `serve()` connects to it. If the connection is refused, no server is listening there, so `serve()` removes the file and listens. If a server accepts the connection, or if the file isn't a socket, `ready` rejects, and the file stays. `close()` removes the file.
- **`unixMode` sets the permissions of the socket file.** A process needs write permission on the file to connect. Without `unixMode`, the file has the permissions that the process's umask allows, usually `0o755`, so only the server's own user can connect. nginx's worker processes typically run as another user, and nginx then responds with a 502. `0o660` lets the file's group connect. `serve()` sets the mode after the server starts to listen and before `ready` resolves, and `serve()` throws when `unixMode` is given without `unix`.
- **`server.address`** has the path as `unix`, an empty `hostname`, and `0` as the `port`. `onListening` receives the same object, and the log line is `Listening on unix:/run/links/app.sock`.
- **A connection on the socket has no address.** `request.remoteAddress` is `null` without `proxy`. With `proxy`, the peer that connects on the socket is trusted as the first proxy, whether `proxy` is a number, a list, or a function: Only a process on the same machine with write permission on the file can connect. A list or a function then only applies to the proxies before that one.
- **TLS.** `tls` makes it an HTTPS server on Node and on Bun. Deno serves a Unix domain socket without TLS, so on Deno, `serve()` throws when `tls` is given with `unix`.
- **The adapters take `unixSocket: true`**, for a program that starts its own server on a Unix domain socket: `createNodeListener`, `createBunHandler`, `createDenoHandler`, and the adapter of `@bartokjs/uwebsockets`. With it, `proxy` trusts the peer without an address, as `serve()` does.
