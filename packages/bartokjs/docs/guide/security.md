# Security

`cors` and `helmet` are the first two packages that go into most Express apps, often without a clear idea of what they protect from. And CORS is usually met as an error message in the browser's console that has to be made to go away. This chapter is about what those things are for, which of them Bartok already does without being asked, and which ones you have to turn on.

## What you already have

Some of it is in the defaults, and the other chapters have the details:

- **A body has a size limit**, and its content type is checked before it's parsed. See [Reading the request](reading-the-request.md#when-the-body-is-bad).
- **Keys like `__proto__` are dropped** from JSON bodies.
- **Cookies are `HttpOnly`, `Secure`, and `SameSite=Lax`** unless you say otherwise. See [Cookies, sessions, and signing in](cookies-and-sessions.md).
- **A 500 says nothing** about what went wrong. See [Errors](errors.md#what-the-client-sees-of-a-bug).
- **No header of a proxy is believed** until you say that there is one. More on that [below](#behind-a-proxy).

## CORS and CSRF aren't the same thing

Everyone mixes these two up, and it's not surprising, since both are about a page of one site talking to the server of another.

A browser lets any page _send_ a request to any server. A form on `evil.example` can post to your site, and the browser will attach your user's cookies to it. What the browser doesn't allow is for a script on that page to _read_ the response. That's the same-origin policy.

- **CORS loosens that policy.** It's your server telling the browser that scripts on some other origin may read its responses. You need it when your frontend and your API are on different origins. It doesn't protect you from anything. If anything, it's a hole that you open on purpose.
- **CSRF is the attack that the policy doesn't stop.** The form on `evil.example` can't read your response, but your server has already made the transfer by then. Protection from it means refusing requests that another site made the browser send.

So if your frontend is on the same origin as your API, you don't need CORS at all. And setting up CORS does nothing against CSRF.

## CORS

`cors()` lets scripts on other origins use the routes that come after it:

```ts
import { bartok, empty, json } from "bartokjs";
import { cors } from "bartokjs/cors";
import { authenticated } from "./auth.ts";

const app = bartok()
  .use(cors({ origin: "https://app.example.com", credentials: true }))
  .onNoRoute()
  .use(authenticated)
  .get("/links", () => json([]))
  .post("/links", () => empty({ status: 201 }));
```

`origin` says which origins may read the responses: one origin, a list of them, or a function that decides. The default is `"*"`, which is everybody, and that's right for a public API without a login. `credentials: true` allows cookies and the `authorization` header to be sent, and it requires the origins to be listed. Browsers don't accept it with `"*"`, so Bartok refuses the combination when your app starts.

**`cors()` must come before authentication**: Before a request like our `POST`, the browser sends a preflight, which is an `OPTIONS` request that asks whether the real one would be allowed. It sends it without cookies and without the `authorization` header. If your authentication sees it first, it answers with a 401, and the browser reports a CORS error for a request that would have worked. With `cors()` first, the preflight is answered there, and no hook after it runs.

The same goes for errors. The 401 of the example has the CORS headers, because it passes through `cors()` on its way out. A response without them can't be read by your frontend, and shows up in the console as a CORS error too, whatever it really was.

That's also what the `onNoRoute()` is for. By default no hook runs for a request that no route matches, so a 404 would have no CORS headers. With `onNoRoute()` right after `cors()`, a 404 goes through `cors()` and nothing else. [Hooks](hooks.md#when-no-route-matches) has more on it.

For a route that needs something else, `corsOptions` overrides the options of `cors()`:

```ts
import { bartok, json } from "bartokjs";
import { cors, corsOptions } from "bartokjs/cors";

const app = bartok()
  .use(cors({ origin: "https://app.example.com", credentials: true }))
  .get("/links", () => json([]))
  .get("/feed", corsOptions({ origin: "*", credentials: false }), () =>
    json([]),
  )
  .get("/internal", corsOptions(false), () => json([]));
```

## CSRF

`csrf()` refuses requests that a page of another site made the browser send:

```ts
import { bartok, text } from "bartokjs";
import { csrf } from "bartokjs/csrf";
import { parseFormData } from "bartokjs/forms";

const app = bartok()
  .use(csrf())
  .get("/transfer", () => text("A form"))
  .post("/transfer", parseFormData(), () => text("Transferred"));
```

If you've done this before, you're waiting for the hidden field with the token. There isn't one. Browsers now say where a request comes from, in a header that a page can't change: `Sec-Fetch-Site`. Every current browser sends it. `csrf()` checks it, and falls back to the `Origin` header where it's missing. Nothing is stored, and your forms don't change.

- **`GET`, `HEAD`, and `OPTIONS` pass.** A link or an image on another site sends those, and you can't stop that. So a `GET` route shouldn't change anything, with or without `csrf()`.
- **A request from another site is refused** with a 403. A page on a subdomain next to yours counts as another site.
- **A request with neither header passes.** It didn't come from a browser, so there are no cookies for it to abuse. That's your scripts, other servers, and webhooks.

Put it before whatever reads the body, so that a refused request does nothing.

Do you need it when your cookies are `SameSite=Lax` already? The browser doesn't send those with a form from another site, which covers most of it. `csrf()` covers the rest: a page on a neighbouring subdomain, a cookie that you had to make `SameSite=None`, and logins that don't use cookies. It costs a line and a header check, so we'd add it to any app that has forms or a session.

## Security headers

`helmet` sets a dozen response headers that tell the browser what your pages may not do. Bartok has no plugin for them. They're constants, and which of them fit depends on your app, so a hook of your own is clearer than options:

```ts
import { bartok, chain, text } from "bartokjs";

const securityHeaders = chain().afterSerialization((response) => {
  const { headers } = response;

  // Don't guess the type of a response from its content
  headers.set("x-content-type-options", "nosniff");
  // Tell other sites which site a visitor came from, but not which page
  headers.set("referrer-policy", "strict-origin-when-cross-origin");
  // Don't let other sites put your pages in a frame
  headers.set("x-frame-options", "SAMEORIGIN");
  // HTTPS only, for two years, once a browser has seen this
  headers.set(
    "strict-transport-security",
    "max-age=63072000; includeSubDomains",
  );
});

const app = bartok()
  .use(securityHeaders)
  .onNoRoute()
  .get("/", () => text("Home"));
```

An `afterSerialization` hook sees every response of the routes after it, including the 500 for something that was thrown. Take out what doesn't fit. `Strict-Transport-Security` isn't for a site that some people still reach over HTTP, for instance.

A `Content-Security-Policy` isn't in there, because it has to be written for your app. It's worth the time if you render HTML. For a policy with a nonce in an app with Bartok Pages, see [Content security policy](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/readme.md#content-security-policy) in the Bartok Pages readme.

## Behind a proxy

In production there's almost always something in front of your server: nginx, a load balancer, the router of your hosting platform. Your server then sees the proxy's address as the client's, and `http` where the user typed `https`. The proxy passes on what it saw in headers like `X-Forwarded-For`, but a client can write those headers too. If you believe them without knowing that a proxy is there, anyone can pretend to be any address, and your rate limiter counts whatever it's told.

So Bartok believes none of them until you tell it about the proxies in front of your server:

```ts
import { bartok, text } from "bartokjs";
import { serve } from "bartokjs/serve";

const app = bartok().get("/", (ctx) =>
  text(`You are ${ctx.request.remoteAddress}`),
);

// There's one proxy in front of this server
serve(app, { proxy: 1 });
```

A number says how many proxies there are, and a list says what their addresses are. There's no `true` for "just believe the header", unlike `trust proxy` in Express. [Going live](going-live.md) goes into more detail on this.

## Summary

1. CORS lets other origins read your responses. CSRF protection refuses requests that other sites make your users send. One doesn't replace the other.
2. `cors()` goes before authentication, with `onNoRoute()` after it, so that preflights and errors come out right.
3. `csrf()` needs no token. It checks what the browser says about the request.
4. Security headers are a hook of your own.
5. Headers like `X-Forwarded-For` aren't believed until you tell `serve()` about your proxy.
