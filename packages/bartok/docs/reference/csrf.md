# CSRF

`csrf()` refuses a request that a page of another site made a browser send: a form there that posts here, or a script that fetches, with what the visitor's browser keeps for this site.

```ts
import { bartok, csrf } from "bartokjs";
import { parseFormData } from "bartokjs/multipart";

const app = bartok()
  .use(csrf())
  .get("/transfer", transferForm)
  .post("/transfer", parseFormData(), transfer);
```

- **No token, and nothing is kept.** It goes by what the browser says of a request, which a page cannot change: `Sec-Fetch-Site`, and `Origin` where that is missing. So a form needs no hidden field, and a script no header.
- **A `GET`, a `HEAD` and an `OPTIONS` pass.** They are what a link, an image and a preflight send, so a route for them should change nothing, with `csrf()` or without.
- **With `Sec-Fetch-Site`**, `same-origin` passes, and so does `none`, which is what the visitor did themselves (an address that was typed, a bookmark). Everything else is refused: `cross-site`, and `same-site` too, which is a page of a subdomain beside this one, or of another port. Every current browser sends the header over HTTPS and to `localhost` (Chrome since 76, Firefox since 90, Safari since 16.4).
- **Without it, the `Origin` has to be the one that the request was made to**: scheme, host and port, as `request.toURL()` has them. That is the case over plain HTTP to anything but `localhost`, and in a browser from before those. A server behind a proxy that ends TLS takes itself to be at `http://`, and refuses such a request from its own pages, unless it is told where it is: see [Behind a proxy](a-server.md#behind-a-proxy).
- **With neither header a request passes.** It is not from a browser, so nothing was kept for it to ride on: a script, another server, a webhook. Or it is from a browser so old that it says nothing, which this does not protect.
- **`origins`** names other origins whose requests are taken as the site's own: one origin, a list, or a function that is given the origin and the context and says whether it is one; it can return a promise. An origin is written as a browser sends it (`https://app.example.com`), and one that is not is an error when the chain is made. The function is asked only for a request that would be refused, and never for the origin `null`. An origin that `cors()` lets in with `credentials` is to be named here as well, or what it sends is refused.
- **What is refused** is answered with the error `crossSiteRequest` (403), an empty response until an error map says otherwise. Its details say what was looked at: `site`, `origin`, and `own`, the origin that `origin` was compared with.
- **Use it before what reads the body**, and before the routes that it is for: a request that is refused runs nothing after it.
- **Beside `SameSite`.** The cookies that Bartok sets are `SameSite=Lax` unless said otherwise, which a browser does not send with a form of another site. `csrf()` is for what that leaves: a page of a subdomain beside this one, a cookie that was made `SameSite=None`, what is not a cookie (HTTP authentication, an address that is trusted), and a form that needs no cookie to do harm, as one that logs the visitor in as somebody else.
