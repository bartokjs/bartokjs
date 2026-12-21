# Calling your own app

A handler can send a request to its own app, as a client would, without going through the network. `selfFetch(ctx)` returns a `fetch` function that does this on behalf of the user whose request is being handled:

```ts
import { bartok, html, json } from "bartokjs";
import { selfFetch } from "bartokjs/fetch";

const app = bartok()
  .get("/api/me", (ctx) => json(userOf(ctx)))
  .get("/dashboard", async (ctx) => {
    const fetch = selfFetch(ctx);
    const me = await fetch("/api/me").then((response) => response.json());
    return html(dashboard(me));
  });
```

- **Which requests go to the app.** A URL without an origin, as in a browser on one of the app's pages, and a URL with the origin of the request that's being handled. Any other URL is passed to the real `fetch` unchanged.
- **What's copied from the user's request.** Its `Cookie` and `Authorization` headers, unless the new request has its own or sets `credentials: "omit"`, and its `Accept-Language` header. That's what a browser would send from one of the app's pages, and none of it is sent to another origin.
- **It's a real request.** It has its own context, and every hook of the app runs for it. So a guard applies to it, the log has a line for it, and a rate limit counts it against the user's address. `parentOf(ctx.request)` returns the request that it was sent from, and `undefined` for a request that a client sent. A hook that should skip such requests can check that.
- **Its platform features** are the ones that the user's request has: its `adapter` (and with it a worker's bindings), the client's address, `waitUntil()`, and `reportError()`. It's aborted when the user's request is aborted.
- **A redirect is followed** as `fetch` follows one, inside the app or over the network, depending on where it leads. `redirect: "manual"` returns the redirect itself.
- **A request that no route matches** gets the app's own 404 or 405. If the app's platform serves files that the app doesn't know about, `selfFetch(ctx, { onNoRoute: (request) => fetch(request) })` sends such a request elsewhere.
- **Differences from a `fetch` over the network.** The response has no `url`, and its `redirected` is never `true`. A `Set-Cookie` header in it can be read. A body is serialized and parsed again, as it would be over the network, so nothing is saved there. A route that takes over the connection (a WebSocket) responds to such a request with a 501.
- **The typed client accepts it**: `createClient<typeof api>({ fetch: selfFetch(ctx) })`, for an app that was created before the app that calls it. An app can't refer to its own type inside its own routes.

`selfFetch` is built on `dispatch(ctx, request)`, which sends a `Request` into the app and returns its `Response`. `dispatch` copies no headers and follows no redirects: The request is exactly what the `Request` says, with the host of its URL. Use it when you aren't fetching on a user's behalf, for example for a single request that carries several requests.

```ts
import { dispatch } from "bartokjs/fetch";

app.post("/batch", parseJson(), async (ctx) => {
  const origin = ctx.request.toURL()!.origin;
  const responses = await Promise.all(
    (ctx.body as string[]).map((path) =>
      dispatch(ctx, new Request(origin + path)),
    ),
  );
  return json(await Promise.all(responses.map((response) => response.json())));
});
```

Nested requests are limited to a depth of ten, so that a route that sends a request to itself terminates. At that depth, `dispatch` throws, and the request that it was called in gets a 500 unless its handler catches the error.
