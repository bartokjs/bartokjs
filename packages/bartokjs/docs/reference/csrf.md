# CSRF

`csrf()` rejects a request that a page on another site made the visitor's browser send: a form there that posts to your site, or a script that calls `fetch`, with the cookies and other credentials that the visitor's browser keeps for your site.

```ts
import { bartok } from "bartokjs";
import { csrf } from "bartokjs/csrf";
import { parseFormData } from "bartokjs/forms";

const app = bartok()
  .use(csrf())
  .get("/transfer", transferForm)
  .post("/transfer", parseFormData(), transfer);
```

- **There's no token, and nothing is stored.** `csrf()` relies on what the browser says about a request, which a page can't change: the `Sec-Fetch-Site` header, and the `Origin` header when that one is missing. So a form needs no hidden field, and a script needs no extra header.
- **`GET`, `HEAD`, and `OPTIONS` requests pass.** They're what a link, an image, and a preflight send, so a route for them shouldn't change anything, with or without `csrf()`.
- **With `Sec-Fetch-Site`**, `same-origin` passes, and so does `none`, which means that the visitor started the request themselves (by typing a URL, or from a bookmark). Everything else is rejected: `cross-site`, and `same-site` too, which is a page on a sibling subdomain, or on another port. Every current browser sends the header over HTTPS and to `localhost` (Chrome since 76, Firefox since 90, Safari since 16.4).
- **Without it, the `Origin` header has to be the origin that the request was sent to**: scheme, host, and port, as `request.toURL()` has them. That's the case over plain HTTP to anything but `localhost`, and in a browser that's older than those versions. A server behind a proxy that terminates TLS assumes that its own origin starts with `http://`, and rejects such a request from its own pages, unless it's configured with its origin. [Behind a proxy](serve.md#behind-a-proxy) explains how.
- **A request with neither header passes.** It doesn't come from a browser, so there are no stored credentials for it to abuse: It comes from a script, another server, or a webhook. Or it comes from a browser that's too old to send either header, and `csrf()` doesn't protect such a browser.
- **`origins`** names other origins whose requests are treated as the site's own: a single origin, a list, or a function that receives the origin and the context and returns whether the origin is one of them. The function can return a promise. Write an origin as a browser sends it (`https://app.example.com`). An origin that's written differently is an error when the chain is created. The function is only called for a request that would be rejected, and never for the origin `null`. An origin that `cors()` allows with `credentials` has to be named here as well, or its requests are rejected.
- **A rejected request** gets the error `crossSiteRequest` (403), which is an empty response unless an error map has an entry for it. The error's details say what was checked: `site`, `origin`, and `own`, which is the origin that `origin` was compared with.
- **Use it before anything that reads the body**, and before the routes that it protects: Nothing after it runs for a rejected request.
- **`csrf()` and `SameSite`.** The cookies that Bartok sets are `SameSite=Lax` by default, and a browser doesn't send such a cookie with a form from another site. `csrf()` covers what that leaves open: a page on a sibling subdomain, a cookie that was set with `SameSite=None`, credentials that aren't cookies (HTTP authentication, a trusted IP address), and a form that needs no cookie to do harm, like one that logs the visitor in as somebody else.
