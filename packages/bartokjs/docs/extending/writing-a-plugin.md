# Writing a plugin

In Express, a plugin is a function that returns a middleware, and what it adds to `req` is between you and its readme. Fastify has `fastify-plugin` and decorators, with a `declare module` block for the types. In Bartok, a plugin is a function that returns a [chain](../guide/splitting-up-your-app.md#hooks-to-share), and you already know how to write one if you've read the guide. This page is about what's different when the chain is for other people's apps: options, types that travel, settings for single routes, and a few hooks that an app rarely needs.

We'll write a plugin that measures how long each request takes and reports it in a `Server-Timing` header.

```ts
import { bartok, chain, text } from "bartokjs";

interface ServerTimingOptions {
  /** The name of the metric. Default: `"app"` */
  name?: string;
}

export function serverTiming(options: ServerTimingOptions = {}) {
  const name = options.name ?? "app";

  return chain().wrap(() => {
    const started = performance.now();

    return {
      afterSerialization(response) {
        const ms = (performance.now() - started).toFixed(1);
        response.headers.append("server-timing", `${name};dur=${ms}`);
      },
    };
  });
}

const app = bartok()
  .use(serverTiming())
  .get("/", () => text("Hello"));
```

That's a complete plugin. The function takes the options and returns a chain. `wrap` is the hook for anything with a before and an after: Its function runs on the way in, and the hooks that it returns share its variables.

## Choosing the hook

The same plugin could be written with `afterHandler`, and it would be wrong in a way that's easy to miss. Which hook you choose decides which responses you see:

| You want to                             | Use                  | Because                                            |
| --------------------------------------- | -------------------- | -------------------------------------------------- |
| Look at the request, maybe refuse it    | `beforeHandler`      |                                                    |
| Put something in the context            | `derive`, `refine`   | The type goes to the routes after it               |
| Change the data that a handler returned | `afterHandler`       | It sees typed responses, before they're serialized |
| Set a header on every response          | `afterSerialization` | It also sees files, streams, redirects, and 500s   |
| Release what you acquired               | `onCleanup`          | It runs however the request ends                   |

**A hook that should see everything is an `afterSerialization` hook.** A file, a stream, and a `Response` from a mounted handler never reach `afterHandler`.

One kind of response isn't seen by any of them: the 404 or 405 for a request that no route matched. No hook runs for those unless the app has an [`onNoRoute()`](../guide/hooks.md#when-no-route-matches) after your plugin. If your plugin matters for those responses, as a CORS or a logging plugin does, say so in its docs.

## Putting something in the context

A plugin that adds to the context needs nothing special. The type of what a `derive` returns goes to whoever uses the chain:

```ts
import { bartok, chain, text } from "bartokjs";

export function locale(supported: string[], fallback: string) {
  return chain().derive("locale", (ctx) => {
    const wanted = ctx.request.headers.get("accept-language") ?? "";
    const first = wanted.split(",")[0]?.trim().slice(0, 2) ?? "";

    return supported.includes(first) ? first : fallback;
  });
}

const app = bartok()
  .use(locale(["en", "tr"], "en"))
  .get("/", (ctx) => text(ctx.locale === "tr" ? "Merhaba" : "Hello"));
```

There's no `declare module` and nothing to export beside the function. `ctx.locale` is a `string` in the routes after the `use`, and it doesn't exist before it.

### Needing something from the context

A plugin that reads what another one wrote declares it in the type argument of `chain`. Bartok takes its word inside the plugin, and checks it where the plugin is used:

```ts
import { chain, empty, type BaseContext } from "bartokjs";

export function only(...roles: string[]) {
  return chain<BaseContext & { user: { role: string } }>().beforeHandler(
    (ctx) => {
      if (!roles.includes(ctx.user.role)) return empty({ status: 403 });
    },
  );
}
```

Require as little as you can. This one needs a user with a `role`, and it'll work with any app whose user has one, whatever else is in there.

### Writing the return type

You don't have to write what a plugin returns, because TypeScript infers it. Some builds ask for it anyway: `isolatedDeclarations` does, and so does publishing to JSR. `Chain` is the type to write then. Its first argument is what the plugin adds to the context:

```ts
import { chain, type Chain } from "bartokjs";

export function locale(fallback: string): Chain<{ locale: string }> {
  return chain().derive(
    "locale",
    (ctx) => ctx.request.headers.get("accept-language") ?? fallback,
  );
}
```

The second argument is what the plugin needs from the context, and the third is what it can respond with. A plugin that needs nothing but the request and never responds leaves both out. `only()` from above has both:

```ts
import {
  chain,
  empty,
  type BaseContext,
  type Chain,
  type TypedResponse,
} from "bartokjs";

type WithUser = BaseContext & { user: { role: string } };
type Forbidden = TypedResponse<null, 403, undefined, undefined>;

export function only(...roles: string[]): Chain<{}, WithUser, Forbidden> {
  return chain<WithUser>().beforeHandler((ctx) => {
    if (!roles.includes(ctx.user.role)) return empty({ status: 403 });
  });
}
```

### Taking something and giving it back

If what you put in the context has to be released, `wrapDerive` is `derive` and `wrap` in one. It returns the value, and the hooks that go with it:

```ts
import { bartok, chain, json } from "bartokjs";
import { pool } from "./pool.ts";

export function connection() {
  return chain().wrapDerive("db", async () => {
    const connection = await pool.connect();

    return {
      value: connection,
      onCleanup: () => connection.release(),
    };
  });
}

const app = bartok()
  .use(connection())
  .get("/links", async (ctx) => json(await ctx.db.query("select …")));
```

Release in `onCleanup`, and nowhere else. `afterSerialization` doesn't run when a route [lets another route respond](../guide/hooks.md#letting-another-route-respond), and then your connection would leak. `onCleanup` runs after a response, after an error, and when another route takes over.

One limit to know: `onCleanup` runs when the response is ready, which is before a streamed body is sent. A stream that reads from your connection would find it released. `wrapRefine` is the same thing for `refine`.

## Options for a single route

Sooner or later somebody wants your plugin for all routes but one, and they shouldn't have to restructure their app for it. The way is a [meta](../guide/splitting-up-your-app.md#when-one-route-is-different) entry, and a helper that sets it:

```ts
import { bartok, chain, defineMeta, meta, text } from "bartokjs";

const timing = defineMeta(true);

export function serverTiming(name = "app") {
  return chain().wrap((ctx) => {
    if (!timing.get(ctx)) return;
    const started = performance.now();

    return {
      afterSerialization(response) {
        const ms = (performance.now() - started).toFixed(1);
        response.headers.append("server-timing", `${name};dur=${ms}`);
      },
    };
  });
}

/** Turns the header on or off for a route, or for the routes after it. */
export const serverTimingOptions = (enabled: boolean) => meta(timing, enabled);

const app = bartok()
  .use(serverTiming())
  .get("/", () => text("Hello"))
  .get("/health", serverTimingOptions(false), () => text("OK"));
```

This is how `corsOptions`, `rateLimitOptions`, and `logOptions` work. The entry isn't exported, so the only way to set it is your helper, and you stay free to change what's inside.

A request for a route that doesn't set the entry pays nothing for it. Meta is resolved when the app starts, and `timing.get(ctx)` is a lookup.

## Failing by name

When your plugin refuses a request, the app will want the response to look like its other errors. Your plugin has no access to the app's error format, so a body that it builds would be the odd one out. Fail with an error [by name](../guide/errors.md#errors-by-name), and let the app's error map define the response:

```ts
import { chain, fail, failsWith } from "bartokjs";

export function maintenance(isDown: () => boolean) {
  return chain().beforeHandler(
    failsWith({ maintenance: 503 }, (ctx) => {
      if (isDown()) return fail(ctx, "maintenance", 503, { retryAfter: 60 });
    }),
  );
}
```

`fail()` takes the context, a name of your choice, a status, and optionally some details. Without an entry in the app's map, the response is an empty 503, or what the map's [fallback](../guide/errors.md#one-response-for-every-other-name) returns. With an entry, the response is what the entry returns:

```ts
const apiErrors = errorMap({
  maintenance: ({ retryAfter }: { retryAfter: number }) =>
    json({ error: "maintenance", retryAfter }, { status: 503 }),
});
```

Document the name and the shape of the details, since that's what the entry is written against.

`failsWith()` declares the errors that the function can return, each with its status, and the type checker verifies that the function returns only those errors. Tools that describe an app read the declaration: [`@bartokjs/openapi`](https://github.com/bartokjs/bartokjs/tree/main/packages/openapi) adds a 503 to every route behind your plugin, and an app that checks whether all of its responses are [declared](../reference/declaring-responses.md) doesn't report your plugin's 503 as undeclared. If your plugin fails with the error in more than one hook, call `failsWith({ maintenance: 503 })` without a function. It returns a chain that you `use()` once.

## Knowing the routes

Everything so far runs for each request. `onRoutesResolved` runs once, when the app starts, and it's given the routes that your plugin applies to. It's for what can be settled before the first request:

```ts
import { bartok, defineMeta, meta, plugin, text } from "bartokjs";

const access = defineMeta<"public" | "members">();

export const allow = (who: "public" | "members") => meta(access, who);

export function requireAccess() {
  return plugin().onRoutesResolved(({ routes }) => {
    for (const route of routes) {
      if (!access.get(route)) {
        throw new Error(
          `${route.method} ${route.pattern} doesn't say who may call it`,
        );
      }
    }
  });
}

const app = bartok()
  .use(requireAccess())
  .get("/", allow("public"), () => text("Home"))
  .get("/links", () => text("Oops"));

// Throws: GET /links doesn't say who may call it
const handler = app.createHandler();
```

A mistake that would have been a hole in production is an error at startup.

`requireAccess()` returns a `plugin()` and not a `chain()`, because only apps and plugins have `onRoutesResolved`. A chain can be given to a single route, or finished with a handler of its own, and the hook would have no routes to receive there. For an app, nothing changes: `use` adds a plugin's hooks as it adds a chain's. A chain can't use your plugin, though, and nobody can give it to a single route. If you write out the return type, it's `Plugin<…>`, with the type arguments of `Chain<…>`.

The object that the hook gets has more than `routes`:

- **`add(method, pattern, handler)`** adds a route. That's how `cors()` answers preflights: one `OPTIONS` route for each path it finds.
- **`use(route, chain)`** uses a chain for one route. With `meta()`, that's how you give a request something that you computed for its route at startup, instead of computing it again each time.
- **`alias(route, pattern, options)`** adds a route again under another pattern, with the same hooks and handler: an old path, a translated one, or the next version of an API.
- **`find(method, path)`** returns the route that a request would go to. It's for the handlers and hooks that you leave behind, to call when a request comes in.

Inside a hook, **`ctx.route.pattern` is how you tell routes apart**, not `ctx.request.path`. `/admin` and `/admin/` are two paths and one route, and a check that compares paths lets one of them through. An alias has a pattern of its own and the original's in `ctx.route.aliasOf`, so compare `ctx.route.aliasOf ?? ctx.route.pattern`.

## When a hook isn't enough

A hook can respond, but then the rest doesn't run. The one thing it can't do is respond _and_ let the rest go on. A cache needs that to refresh an entry behind a response, and a timeout needs it to answer while the handler is still busy. For those there's [middleware](../guide/hooks.md#middleware), a function with a `next()`:

```ts
import { chain, text } from "bartokjs";

export function impatient(ms: number) {
  return chain().use(async (_ctx, next) => {
    const late = new Promise<"late">((resolve) =>
      setTimeout(() => resolve("late"), ms),
    );

    const result = await Promise.race([next(), late]);
    return result === "late" ? text("Too slow", { status: 503 }) : result;
  });
}
```

It costs every request a little more than a hook does, and it sees the response only after serialization. So reach for it when nothing else will do, which is how Bartok's own `cache()` and `timeout()` use it.

## Before you publish

- **Return a chain from a function**, even when there are no options yet. Adding one later won't break anybody.
- **Depend on `bartokjs` as a peer dependency.** Two copies of it in one app are two sets of types.
- **Test it the way an app would use it**: an app that uses the plugin, with a route that returns what the plugin made. [Testing](../guide/testing.md) shows the pattern.
- **Document where it goes.** Before authentication or after it, before the cache or after it: The order is half of what your users need to know.

<!-- snippets
import { bartok, chain, errorMap, json, text } from "bartokjs";
-->
