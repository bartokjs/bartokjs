# Moving from Express, a route at a time

You have an Express app that works, and you'd like to try Bartok without rewriting it in one go. You don't have to. A Bartok app can run inside the Express app, as a middleware, and take over one route at a time while everything stays in production. When most of the routes have moved, you turn it around: Bartok's server is in front, and what's left of Express runs behind it. This recipe goes through both stages.

## Stage one: Bartok inside Express

`createNodeMiddleware` makes an Express middleware out of a Bartok app. Add it before your routes, and move the first one:

```ts
import express from "express";
import { bartok, json } from "bartokjs";
import { createNodeMiddleware } from "bartokjs/node";
import { findLink, listLinks } from "./links.ts";

// The new app, with the first route that moved
const app = bartok().get("/links", async () => json(await listLinks()));

// The old app
const server = express();

server.use(createNodeMiddleware(app));
server.use(express.json());

server.get("/links/:id", async (req, res) => {
  const link = await findLink(req.params.id);

  if (link) res.json(link);
  else res.status(404).json({ error: "link_not_found" });
});

server.listen(3000);
```

`GET /links` is answered by Bartok now, and `GET /links/1` by Express, as before. Here's what decides who gets a request:

- **A request that no Bartok route takes goes on to Express**, with nothing written and its body unread. That includes a path that Bartok knows with a method that it doesn't have for it, which Bartok would answer with a 405 if it were alone. So you can move `GET /links` and leave `POST /links` where it is.
- **What a route returns is sent, whatever its status.** A 404 that your handler returns for a link that doesn't exist is the route's response, and so is the 422 of a [parser](../guide/reading-the-request.md#when-the-body-is-bad). Express doesn't see those requests again.
- **An error that nothing in Bartok handled goes to `next(error)`.** Your Express error handler gets it, as it gets the errors of your Express routes, so your error pages and your error reporting keep working. An [`onError`](../guide/errors.md#when-something-throws) hook in the Bartok app comes first, if there is one.

**Put the middleware before the body parsers.** A body can be read once. If `express.json()` has read it, a Bartok route with `parseJson()` can't, and it fails with an error that says so. In the other order, Bartok reads the bodies of its own routes, and the rest reach `express.json()` unread.

If the Express app mounts it under a path, as in `server.use("/api", middleware)`, the Bartok app sees the paths without the `/api`, as an Express router does.

## What your Express middleware knows

Your Express app probably has middleware that every route counts on, and the first that a moved route will miss is the one that finds the user. As long as it runs before Bartok's middleware, what it left on `req` is still there. Node's request is at `ctx.request.adapter.req`, and a `derive` can put the user into the context with a type:

```ts
import { bartok, chain, empty, json } from "bartokjs";
import type { User } from "./users.ts";

const user = chain().derive("user", (ctx) => {
  const { adapter } = ctx.request;
  if (adapter.name !== "node-http") return null;

  return (adapter.req as { user?: User }).user ?? null;
});

const app = bartok()
  .use(user)
  .get("/me", (ctx) => (ctx.user ? json(ctx.user) : empty({ status: 401 })));
```

This is the only place that knows where the user came from. The routes read `ctx.user`, and they won't change when you replace the Express middleware with [a session of Bartok's own](../guide/cookies-and-sessions.md#signing-in) later. You only swap the `derive`.

## Moving a route

Most routes translate line by line. This one, in Express:

```ts
import express from "express";
import { createLink } from "./links.ts";

const server = express();

server.post("/links", express.json(), async (req, res) => {
  const link = await createLink(req.body);
  res.status(201).json(link);
});
```

is this one in Bartok:

```ts
import { bartok, json, parseJson } from "bartokjs";
import { createLink } from "./links.ts";
import { NewLink } from "./schemas.ts";

const app = bartok().post("/links", parseJson(NewLink), async (ctx) =>
  json(await createLink(ctx.body), { status: 201 }),
);
```

The response is returned and not written, and the body is checked against a schema before your handler sees it, which the Express version left for later. [What's it called in Bartok?](../whats-it-called-in-bartok.md) lists the names for everything else that you'll look for. A few differences don't announce themselves, though:

- **A parameter is `{id}`, not `:id`.** [Routes](../guide/routes.md#why-braces-instead-of-a-colon) explains why. Bartok takes `/links/:id` without a complaint, as a route for the path that's spelled that way, so a pattern that you copied over without changing it never matches. In stage one that's easy to miss, because Express still answers.
- **The order of the routes doesn't matter.** The [most specific](../guide/routes.md) pattern wins, so `/links/new` beats `/links/{id}` wherever it stands. An Express app that relied on the order to shadow a route will behave differently.
- **`all` isn't a place for middleware.** In Express, `server.all("/admin/*splat", check)` with a `next()` runs before the routes under it. In Bartok that's a [hook](../guide/hooks.md), and `all` is just a route for every method.
- **There's no `req.query` until you ask for it**, with [`schema({ query })`](../guide/reading-the-request.md#parameters-and-the-query).
- **Cookies are stricter by default**: `HttpOnly`, `Secure`, and `SameSite=Lax` unless [you say otherwise](../guide/cookies-and-sessions.md#cookies). If the old app's frontend reads a cookie from JavaScript, say so when you set it.

## Stage two: Express behind Bartok

At some point the Express app is the smaller one. Then Bartok's own server can take its place, with what's left of Express behind the app, and with the Express middleware that you'd like to keep, such as `compression`, in front of it:

```ts
import compression from "compression";
import express from "express";
import { bartok, json } from "bartokjs";
import { serve } from "bartokjs/node";
import { listLinks } from "./links.ts";

const app = bartok().get("/links", async () => json(await listLinks()));

// What's left of the old app
const old = express();

old.get("/reports", (req, res) => {
  res.send("Still from Express");
});

serve(
  app,
  { port: 3000 },
  { middleware: { before: [compression()], after: [old] } },
);
```

The Express app isn't listening any more. It's a middleware now, which is what an Express app has been all along.

- **`before`** runs in front of the app, with Node's request and response. A middleware that answers ends the request there. One that wraps the response, as `compression` does, sees everything that the app writes.
- **`after`** gets the requests that no Bartok route takes, as Express did in stage one. When the Express app has no route for one either, it passes the request on, and the client gets the 404 or the 405 that Bartok would have sent by itself.

What changes is who handles errors. An error in the Bartok app is the app's own business now: `onError`, then the empty 500 and [`onUnhandledError`](../guide/errors.md#reporting). The Express error handler only hears of what goes wrong in Express. So move your error reporting before you turn the two around.

This `serve` comes from `bartokjs/node`, because middleware of this kind only exists on Node, and it's the third argument, where [the options of one runtime](../guide/the-server.md#options-of-one-runtime) go. Everything else about it is what [The server](../guide/the-server.md) describes, graceful shutdown included.

## When Express is gone

When the last route has moved, take the `after` list out. `before` can stay for as long as you like: `compression`, `helmet`, and `morgan` work there. [`compress()`](../reference/compress.md) can take the place of `compression`. And when that list is empty too, there's no third argument, and `serve` can come from `bartokjs/serve`, which runs on Bun and Deno as well.

## When the old server isn't Express

The same plan works for an old server that can't be a middleware, because it's written in something else, or because you'd rather leave its process alone. Bartok stands in front of it, and [`proxy()`](in-front-of-another-server.md) forwards whatever no route takes to it:

```ts
import { bartok, json } from "bartokjs";
import { proxy } from "bartokjs/proxy";
import { serve } from "bartokjs/serve";
import { listLinks } from "./links.ts";

const app = bartok()
  .get("/links", async () => json(await listLinks()))
  .use(proxy("http://127.0.0.1:4000"));

serve(app);
```

`GET /links` is Bartok's, and everything else is forwarded to the server on port 4000 as it came: the method, the path and the query, the body, and the headers with the cookies among them. The old server gets the client's address in `X-Forwarded-For`, and its response goes to the client as it is. If it can't be reached, the client gets a 502.

Under a prefix, as in `.use("/legacy", proxy("http://127.0.0.1:4000"))`, the old server gets the path without the prefix. WebSockets don't go through.
