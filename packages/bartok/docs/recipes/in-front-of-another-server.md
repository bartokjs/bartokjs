# Putting your app in front of another server

Your app isn't always the last stop for a request. The statistics come from a service that somebody wrote in Python, the old server still has routes that nobody has moved, or another team's API should be reachable under your address and behind your sign-in. What you need is a reverse proxy, or an API gateway, depending on who you ask. In Express you'd install `http-proxy-middleware`, and in Fastify `@fastify/http-proxy`. In Bartok it's `proxy()`, which comes with Bartok and isn't tied to Node.

## A prefix for the other server

`proxy()` takes the address of the other server and gives you something to `use`:

```ts
import { bartok, text } from "bartokjs";
import { proxy } from "bartokjs/proxy";

const app = bartok()
  .get("/", () => text("Hello"))
  .use("/stats", proxy("http://127.0.0.1:4000/v2"));
```

Everything under `/stats` now belongs to the server on port 4000, whatever the method. The prefix is taken off, and the path of the address you gave is put in its place:

| The client requests           | The other server gets         |
| ----------------------------- | ----------------------------- |
| `GET /stats/visits?day=1`     | `GET /v2/visits?day=1`        |
| `POST /stats/reports`, a body | `POST /v2/reports`, that body |
| `GET /stats`                  | `GET /v2/`                    |
| `GET /`                       | Nothing. That one's yours     |

The request is passed on as it came: the method, the query, the body, and the headers, with the cookies and `Authorization` among them. The answer comes back the same way, with its status, its headers, every `Set-Cookie`, and its body. A redirect goes to the client and isn't followed. A 404 or a 500 from the other server is an answer like any other, and the client gets it.

Since the client's cookies and tokens go along, this is for a server of your own. Don't point it at somebody else's.

With `stripPrefix: false`, the other server gets the whole path, `/stats/visits`. And without a prefix, as in `.use(proxy(...))`, it gets every request that no route of yours takes, which is how you [move an old server over one route at a time](moving-from-express.md#when-the-old-server-isnt-express).

## Your routes and your hooks come first

What `proxy()` gives you is an app with one route, a catch-all for every method. So it follows the rules of every other route. A more specific route of yours wins, and the hooks before the `use` run for it:

```ts
import { bartok, json, text } from "bartokjs";
import { proxy } from "bartokjs/proxy";
import { findUser } from "./users.ts";

const app = bartok()
  .derive(
    "user",
    (ctx) =>
      findUser(ctx.request) ??
      json({ error: "Sign in first" }, { status: 401 }),
  )
  .afterSerialization((response) => {
    response.headers.set("x-served-by", "sho.rt");
  })
  .get("/stats/health", () => text("OK"))
  .use(
    "/stats",
    proxy("http://127.0.0.1:4000/v2", {
      headers: { "x-api-key": process.env.STATS_KEY ?? "" },
    }),
  );
```

Someone who isn't signed in gets your 401, and the other server never sees the request. `/stats/health` is answered by your app, because it's more specific than the catch-all. And the header that the `afterSerialization` hook sets is on the other server's answers too. A [rate limit](../guide/timeouts-and-rate-limits.md) or a [request log](../guide/logs-and-tracing.md) before the `use` works the same way.

`headers` in the options are sent to the other server with every request, and they replace what the client sent under the same name. That's where a key goes that tells the other server that the request came through you.

A header that depends on the request comes from a function, which is called with the context of each request. So the other server can be told who the user is:

```ts
import { bartok, type BaseContext } from "bartokjs";
import { proxy } from "bartokjs/proxy";
import { findUser, type User } from "./users.ts";

const app = bartok()
  .derive("user", (ctx) => findUser(ctx.request))
  .use(
    "/stats",
    proxy<BaseContext & { user: User | null }>("http://127.0.0.1:4000/v2", {
      headers: (ctx) => ({
        "x-api-key": process.env.STATS_KEY ?? "",
        "x-user": ctx.user?.name ?? null,
      }),
    }),
  );
```

The type parameter says what the function reads from the context, and the app must have it where the proxy is used. A string replaces what the client sent, and `null` takes the header out. The `?? null` matters here: `undefined` means "nothing to say", and then a client's own `X-User` would be passed on. With `null`, the other server only ever sees an `X-User` that you set, so it can believe one that comes with the key.

There's one hook that can't come before a proxy, and it's a body parser. A body can only be read once, and the proxy has to pass it on. With `.use(parseJson())` at the top of your app, every request to the proxy that has a body is a 500, and the error says why. So put the parser on the routes that need it, or after the proxy.

## When the other server doesn't answer

If the other server can't be reached, or breaks off before it answers, the client gets an empty 502. By default there's no limit on how long it may take. `timeout` sets one, in milliseconds, and a server that hasn't begun its answer by then is an empty 504 for the client:

```ts
import { bartok, json } from "bartokjs";
import { proxy } from "bartokjs/proxy";

const app = bartok().use(
  "/stats",
  proxy("http://127.0.0.1:4000/v2", {
    timeout: 5000,
    onError: () => json({ error: "stats_unavailable" }, { status: 503 }),
  }),
);
```

The time is for the start of the answer. Once the body has begun, it may take as long as it likes, so a download or an event stream isn't cut off.

Both failures are [reported](../guide/errors.md#reporting) like an unhandled error, so they reach your error tracker. `onError` answers in the place of the 502 and the 504. It gets the error and the context, and returns what a handler may return. The error isn't reported then, since you've dealt with it.

## A single route

When it's one route and not a whole prefix, use the `handler` of what `proxy()` returns:

```ts
import { bartok } from "bartokjs";
import { proxy } from "bartokjs/proxy";

const images = proxy("http://127.0.0.1:4100/img");

const app = bartok().get("/avatars/{id}", images.handler);
```

`GET /avatars/42?size=2` is forwarded to the other server as `/img/avatars/42?size=2`. There's no prefix to take off here, so it's the whole path. And it's only `GET`: A `DELETE` to the same address gets your app's 405.

## Good to know

- **The other server is told who the client is**, in `X-Forwarded-For`, `X-Forwarded-Host`, and `X-Forwarded-Proto`. They say what your server knows about the request, and what the client sent under those names is thrown away. If your server is behind a proxy itself, it has to [know that](../guide/going-live.md#behind-a-proxy). Then the headers name the client and the public address. Otherwise they name your proxy.
- **`Host` is the other server's own**, the one in the address you gave. If it picks a site by another name, set it in `headers: { host: "stats.internal" }`.
- **Nothing in the answer is rewritten.** The `Location` of a redirect and the `Domain` of a cookie are what the other server wrote. One that redirects to its own address sends the client to `127.0.0.1:4000`. The cure is on the other side: Most servers can be told their public address, or to believe `X-Forwarded-Host`.
- **A header that you don't name is passed on as the client sent it.** That includes an `X-User` that a client made up. If the other server believes a header, set it for every request, or take it out with `null`.
- **A compressed answer is passed on as it is** on Node and on Bun. On Deno and in a worker, `fetch` decodes it first. See [the reference](../reference/a-proxy.md) for the details, and for what to do on platforms where another service is reached through a binding and not an address.
- **WebSockets don't go through.** A request to upgrade reaches the other server as an ordinary one. On Node, `http-proxy-middleware` does it, as a [middleware of `serve()`](../reference/adapters.md#middleware-of-node-around-the-app). That's also why this isn't the way to a development server with hot reloading behind it.
