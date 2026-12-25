# Security headers

There's no plugin for the headers that restrict what a browser may do with a page. They're constants, and which of them are right depends on your app. A chain with a single hook sets them:

```ts
import { bartok, chain } from "bartokjs";

const securityHeaders = chain().afterSerialization((response) => {
  const headers = response.headers;
  // The type that is said is the type: nothing is guessed from the content.
  headers.set("x-content-type-options", "nosniff");
  // Another site is told where a visitor came from, and not which page.
  headers.set("referrer-policy", "strict-origin-when-cross-origin");
  // Not in a frame of another site, nor a resource or a window of one.
  headers.set("x-frame-options", "SAMEORIGIN");
  headers.set("cross-origin-resource-policy", "same-origin");
  headers.set("cross-origin-opener-policy", "same-origin");
  // Over HTTPS alone for two years, once a browser has seen this.
  headers.set(
    "strict-transport-security",
    "max-age=63072000; includeSubDomains",
  );
});

const app = bartok().use(securityHeaders).get("/", home).onNoRoute();
```

- **`afterSerialization` sees every response of the routes after it**: a typed response, a `Response`, a redirect, and the 500 for an error that a handler threw.
- **The response to a request that no route matches only has the headers with `onNoRoute`**, called after the chain, as with `cors()`. Without it, no hook runs for a 404 or a 405. `Strict-Transport-Security` is the one header that should be on every response.
- **Remove the headers that don't fit your app.** Don't send `Strict-Transport-Security` for a site that some visitors still reach over HTTP, and don't add `includeSubDomains` for a domain that has such a site under it. Don't send `Cross-Origin-Resource-Policy: same-origin` with images or scripts that other sites should be able to use.
- **A page that needs to be isolated** from other origins (for `SharedArrayBuffer`, or for high-resolution timers) also sends `cross-origin-embedder-policy: require-corp`. This pair is what `secureContext` of Hattip's CORS plugin set.
- **A `Content-Security-Policy`** has to be written for the app that it protects, so there isn't one here. A policy with a nonce needs a new value for each request, which a `derive` can create before the page is rendered. Bartok Pages reads the nonce from `ctx.cspNonce`, and writes it on every script and style of a page's document. See [Content security policy](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/readme.md#content-security-policy) in the Bartok Pages readme for the hook and for what gets the nonce.
