# Behind a proxy

When a server is behind nginx, a load balancer, or a hosting platform's router, the proxy connects to it, and the client doesn't. Unless you configure the server for this, every request has `http` as its scheme, the proxy's address as the client's address, and possibly an internal host like `127.0.0.1:3000`. As a result, the links that the app generates are wrong, cookies aren't marked `Secure`, a rate limit by address counts all clients as one, and [`csrf()`](reference/csrf.md) may reject a visitor's own form.

There are two settings, and most servers need both. [Behind a proxy](reference/serve.md#behind-a-proxy) in the reference describes them in full.

```sh
ORIGIN=https://example.com   # the scheme and the host, as a constant
TRUST_PROXY=1                # trust one proxy for the client's address
```

- **Set `ORIGIN` when the app has a single public address.** It's a constant, so the server doesn't have to trust a header for the scheme or the host, and neither can be forged.
- **Set `TRUST_PROXY` to get the client's address**, and to get the scheme when there's no `ORIGIN`. The number is the number of proxies between the client and the server: `1` for a single nginx, `2` for a CDN in front of a load balancer.
- **Never set it higher than the actual number of proxies.** Each proxy appends the address that it saw to the end of `X-Forwarded-For`. Everything before those entries is what the client wrote. If the number is too high, the server trusts the client's own entry.
- **`TRUST_PROXY` doesn't make the server trust `X-Forwarded-Host`.** In a typical setup, the proxy passes on an `X-Forwarded-Host` header that the client wrote. With `ORIGIN`, the host is a constant, and the header isn't read.

## nginx

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Use this with `TRUST_PROXY=1`. The `Host` line sends the server the host that the client requested, instead of `127.0.0.1:3000`. Server-sent events need no further configuration. [Events behind a proxy](reference/server-sent-events.md#events-behind-a-proxy) describes how nginx and other proxies handle an event stream.

## Caddy

```
example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Use this with `TRUST_PROXY=1`. Caddy passes the `Host` header on, and sets `X-Forwarded-For` and `X-Forwarded-Proto` by itself.

## A Unix domain socket

When the proxy runs on the same machine, the server can listen on a Unix domain socket instead of a port. The server then has no open port, and only a process with write permission on the socket file can connect.

```ts
serve(app, { unix: "/run/links/app.sock", unixMode: 0o660 });
```

In nginx, the `proxy_pass` line names the socket, and the other lines stay the same:

```nginx
proxy_pass http://unix:/run/links/app.sock;
```

In Caddy:

```
example.com {
    reverse_proxy unix//run/links/app.sock
}
```

`TRUST_PROXY=1` works as it does on a port. The proxy's user must have write permission on the socket file. Without `unixMode`, only the server's own user has it, and nginx responds with a 502 when its worker processes run as another user. `0o660` gives the permission to the file's group. [Listening on a Unix domain socket](reference/serve.md#listening-on-a-unix-domain-socket) in the reference describes both options.

## WebSockets

Caddy proxies WebSocket connections without any configuration. nginx doesn't forward the two headers that request the upgrade, so the app receives an ordinary request, and [`@bartokjs/ws`](https://github.com/bartokjs/bartokjs/tree/main/packages/ws) responds with a 426. Add the two headers to the configuration:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    location / {
        # The lines above, and:
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
    }
}
```

- **A server that doesn't know its origin rejects connections from its own pages.** `@bartokjs/ws` compares the `Origin` header of the handshake with the origin of the request. Behind a proxy that terminates TLS, a server that wasn't configured assumes that the request came over `http`, so a page on `https://example.com` gets a 403. Set `ORIGIN`, or set `TRUST_PROXY` and use a proxy that sends the scheme, as you would for `csrf()`.
- **nginx closes a connection that's idle for a minute** (`proxy_read_timeout`, 60 seconds by default), and the client sees an abnormal closure (code 1006). A ping from the server counts as activity: With a `pingInterval` below the proxy's timeout, the connection stays open. On Deno and on Cloudflare Workers, a program can't send pings. Caddy keeps an idle connection open, for 70 seconds at least.
- Messages, text and binary, and the code and reason of a close arrive unchanged through both proxies.

## Load balancers and hosting platforms

A hosting platform that runs your container or process puts its own router in front of it. Most of them send the client's address in `X-Forwarded-For` and the scheme in `X-Forwarded-Proto`. The platform's documentation says how many proxies there are and which headers they set. If the platform has its own header for the client's address, name it in the `proxy` option:

```ts
serve(app, { proxy: { trust: 1, address: "x-real-ip" } });
```

If you know the addresses of your load balancer, list them instead of counting proxies: `TRUST_PROXY=10.0.0.0/8`.

## Checking what the server sees

Add a temporary route that returns what the server knows about a request. Call it from outside, and remove it afterwards:

```ts
const app = bartok().get("/whoami", (ctx) =>
  json({
    scheme: ctx.request.scheme,
    host: ctx.request.rawHost,
    address: ctx.request.remoteAddress,
    forwardedFor: ctx.request.headers.get("x-forwarded-for"),
  }),
);
```

The address should be yours and not the proxy's, and the scheme and the host should be the ones that you typed. Then send the request again with a forged header: `curl -H "X-Forwarded-For: 1.2.3.4" https://example.com/whoami`. If the address is now `1.2.3.4`, the number of proxies is too high.

## Platforms that are the proxy

On Cloudflare Workers, Fastly Compute, and AWS Lambda, the adapter gets the client's address from the platform itself, and there's nothing to configure. On Netlify and Vercel, the entry file tells Bartok where to find the address. Their pages show how.
