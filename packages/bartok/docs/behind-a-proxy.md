# Behind a proxy

**Tested:** the options, against requests with the headers that a proxy adds, by the tests of the repository. The configurations of nginx and Caddy below are the usual ones and were not run for this page. No hosting platform was tried.

A server behind nginx, a load balancer or the router of a hosting platform is connected to by the proxy and not by the client. Unless it is told where it stands, a request says `http` as its scheme, the proxy's address as the client's, and perhaps a host that only the proxy knows. Then a link that the app writes is wrong, a cookie is not marked `Secure`, a limit by address counts everybody as one, and [`csrf()`](../readme.md#csrf) may refuse a visitor's own form.

There are two things to say, and most servers want both. The whole of what they mean is in [Behind a proxy](../readme.md#behind-a-proxy) in the readme.

```sh
ORIGIN=https://example.com   # the scheme and the host, as a constant
TRUST_PROXY=1                # one proxy is believed for the client's address
```

- **`ORIGIN` when the app has one public address.** Nothing has to be believed for it, so nothing can be forged.
- **`TRUST_PROXY` for the address of the client**, and for the scheme where there is no `ORIGIN`. The number is how many proxies stand between the public and the server: `1` for one nginx, `2` for a CDN in front of a load balancer.
- **Never more than there are.** Each proxy adds the address that it saw to the right of `X-Forwarded-For`; what is left of those is what the client wrote. A number that is too large believes the client.
- **The host is not believed with the rest.** A proxy that is set up the usual way lets an `X-Forwarded-Host` through that the client wrote. With an `ORIGIN` the question does not come up.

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

With `TRUST_PROXY=1`. The line for `Host` gives the server the host that the client asked for, in place of `127.0.0.1:3000`. A stream of events needs nothing more: see [Events behind a proxy](../readme.md#events-behind-a-proxy) for what nginx does to one.

## Caddy

```
example.com {
    reverse_proxy 127.0.0.1:3000
}
```

With `TRUST_PROXY=1`. Caddy passes the host on and sets `X-Forwarded-For` and `X-Forwarded-Proto` by itself.

## A load balancer, and a platform that runs a server

A hosting platform that runs a container or a process puts a router of its own in front of it, and most say the client's address in `X-Forwarded-For` and the scheme in `X-Forwarded-Proto`. Its documentation says how many proxies there are and which headers they set; where it names a header of its own for the address, name that one in the program:

```ts
serve(app, { proxy: { trust: 1, address: "x-real-ip" } });
```

A load balancer whose addresses are known is better named by them than counted: `TRUST_PROXY=10.0.0.0/8`.

## To see what a server makes of a request

A route that says it, to ask from outside once and to remove:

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

The address is to be yours, not the proxy's, and the scheme and host what you typed. Then ask again with a header of your own, `curl -H "X-Forwarded-For: 1.2.3.4" https://example.com/whoami`: if the address is now `1.2.3.4`, the number of proxies is too large.

## Where the platform is the proxy

On Cloudflare Workers, Fastly Compute and AWS Lambda the adapter knows who the client is by the platform's own word, and nothing is to be set. On Netlify and Vercel the entry says where the address is to be found: their pages show the line.
