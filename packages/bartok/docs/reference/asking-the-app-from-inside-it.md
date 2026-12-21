# Asking the app from inside it

A handler can ask its own app, as a client would, without the network. `selfFetch(ctx)` gives a `fetch` that does so on behalf of the reader whose request is being handled:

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

- **What is asked in the app.** An address without an origin, as in a browser on one of the app's pages, and one with the origin of the request that is being handled. Any other address goes to the real `fetch` as it was given.
- **What the reader's request lends.** Its `Cookie` and its `Authorization`, unless the request has its own or says `credentials: "omit"`, and its `Accept-Language`. That is what a browser would send from a page of the app, and nothing of it goes to another origin.
- **It is a request.** It has a context of its own and every hook of the app runs for it, so a guard holds, a log has a line for it and a rate limit counts it, against the reader's address. `parentOf(ctx.request)` gives the request that it was sent from, and `undefined` for one that a client sent, for a hook that is to leave such requests alone.
- **What it has of the platform** is what the reader's request has: its `adapter` (so the bindings of a worker), the address of the client, `waitUntil()`, `reportError()`. It is aborted when the reader's request is.
- **A redirect is followed** as `fetch` follows one, in the app or over the network by where it leads. `redirect: "manual"` gives it as it is.
- **What no route takes** is answered with the app's own 404 or 405. For an app whose platform serves files that the app knows nothing of, `selfFetch(ctx, { onNoRoute: (request) => fetch(request) })` asks elsewhere.
- **What differs from a `fetch` over the network.** The response has no `url` and is never `redirected`; a `Set-Cookie` in it can be read; a body is written and read again as it would be on the way, so nothing is saved there. A route that takes a connection over (a WebSocket) answers such a request with a 501.
- **The typed client takes it**: `createClient<typeof api>({ fetch: selfFetch(ctx) })`, for an app that was made before the one that asks. An app cannot name its own type inside its own routes.

Underneath is `dispatch(ctx, request)`, which sends a `Request` into the app and gives its `Response`. It lends nothing and follows nothing: the request is what the `Request` says, with the host of its URL. It is for what is no `fetch` on a reader's behalf, such as one request that carries several.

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

A request that sends a request that sends a request is refused at ten deep, so that a route which asks itself ends: `dispatch` throws there, and the request that it was called in is answered with a 500 unless its handler catches that.
