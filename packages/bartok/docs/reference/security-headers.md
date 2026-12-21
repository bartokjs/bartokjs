# Security headers

There is no plugin for the headers that tell a browser what a page may not do: they are constants, and which of them fit is the app's to say. A chain with one hook sets them:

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

- **`afterSerialization` sees every response of the routes after it**: a typed one, a `Response`, a redirect, and the 500 for what a handler threw.
- **What no route answers has them only with `onNoRoute`**, given after the chain, as with `cors()`: without it no hook runs for a 404 or a 405. `Strict-Transport-Security` is the one that should be on everything.
- **Take out what does not fit.** `Strict-Transport-Security` is not for a site that some still reach over HTTP, and `includeSubDomains` not for a domain with such a site under it. `Cross-Origin-Resource-Policy: same-origin` is not for images or scripts that other sites are to use.
- **A page that needs to be isolated** from other origins (for `SharedArrayBuffer`, or exact timers) also says `cross-origin-embedder-policy: require-corp`. This pair is what `secureContext` of Hattip's CORS plugin set.
- **A `Content-Security-Policy`** is written for the app that it is for, so it is not here. One with a nonce needs a value for each request, from a `derive` before the page is made.
