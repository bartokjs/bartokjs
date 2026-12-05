# TODO: package title

TODO: one-paragraph description of the package.

## What a hook may return

A hook or a handler returns a value or a promise of one. **What has a `then` is waited for**, as `await` does: a `Promise`, a promise of another realm (such as one that the platform made and that a function returns as it is inside the sandbox of a test runner), and an object that is no promise and can be waited for, such as the builder of a query:

```ts
app.derive("users", () => db.select().from(users)); // ctx.users is the rows
```

So an object with a `then` cannot be a value of the context as it is. A `derive` that is to give the builder itself, for a handler to add to, gives it inside another object: `derive("query", () => ({ builder }))`.

The types ask for a `Promise` where a hook answers with a response or with nothing, and the value of a `derive` has the type of what it resolves to.

## Routes that decline

A hook or a handler can return `NO_MATCH` where it could return a response. The request then goes to the next route that matches it, as if this one were not there.

```ts
import { bartok, NO_MATCH, text } from "@bartokjs/bartok";

const app = bartok()
  .derive("user", (ctx) => findUser(ctx.request))
  .get("/", (ctx) => (ctx.user?.admin ? text("The dashboard") : NO_MATCH))
  .get("/", (ctx) => (ctx.user ? text(`Hello, ${ctx.user.name}`) : NO_MATCH))
  .get("/", () => text("The landing page"));
```

So an app can have several routes with the same method and pattern, and which one answers is decided when the request comes.

- **Who can decline.** Whatever runs on the way to the handler and can return a response: `beforeHandler`, `derive`, `refine`, `wrap`, `wrapDerive`, `wrapRefine`, and the handler. It can be a promise. A hook of the whole chain that declines does so for every route after it.
- **Where the request goes.** First to the other routes with the same method and pattern, in the order they were added. Then to routes with a less exact pattern (`/users/me` before `/users/{id}` before `{+rest}`), and for each pattern to its routes for every method. When no route is left, `onNoRoute` answers, with a 404 or with a 405 that lists the methods of the routes that did not decline. Without `onNoRoute` it is the empty response with that status.
- **What the route that declined leaves behind.** None of its `afterHandler`, `onError` and `afterSerialization` hooks run, also not the ones of hooks that had already run. Only `onCleanup` does (see below). What the hooks did stays done: a body that was read is read. So decline as early as you can.
- **The next route starts over.** It gets a context of its own and its own parameters. A hook that both routes have runs once for each. If what it does is expensive, keep the result for the request, for example in a `WeakMap` with the request as the key.
- **The typed client** gives the responses of every route of the pattern, told apart by `status` and `contentType`. It does not know of a decline that goes on to another pattern.

Since a second route with the same method and pattern is not a mistake, it is not reported as one: it just never answers when the first one cannot decline. An app without routes that decline can ask for the check when it makes its handler:

```ts
const handler = app.createHandler({ rejectDuplicateRoutes: true });
```

## Rewrites

A hook or a handler can return `rewrite(path)` to have the route of another path answer. The client is not told, which is what makes it different from a redirect.

```ts
import { bartok, rewrite, text } from "@bartokjs/bartok";

const app = bartok()
  .get("/", () => rewrite("/index.html"))
  .get("/index.html", () => text("The home page"))
  // Every path that no route has is the app's.
  .onNoRoute((miss) =>
    miss.status === 404 ? rewrite("/index.html") : undefined,
  );
```

- **What changes.** The path, and nothing else: the method, the query string, the headers and the body stay. `ctx.request.path` is the new path from then on, and `ctx.request.originalPath` is the one that came. The new path is given without a query string, and is brought to canonical form like the path of a request.
- **Who can rewrite.** Whatever can decline, and `onNoRoute`.
- **What happens then.** The same as after a decline: nothing more of the route that rewrote runs except `onCleanup`, and the route of the new path starts over with a context of its own. A hook of the chain sees the request again, so one that rewrites must tell the requests it has rewritten apart, for example by comparing `path` and `originalPath`.
- **The path is the app's.** In an app that is used under a prefix, the target is still a path of the whole app.
- **What is refused.** A target with a query string, a target that is not a path, and an eleventh rewrite of one request. These are reported as unhandled errors and answered with a 500.
- **The types** do not follow a rewrite: the typed client does not know what the target answers.

A hook of the chain runs for a request that a route takes, or `onNoRoute`. So it cannot rewrite a path that nothing takes, such as `/en/about` when only `/about` is a route.

`ctx.request.rewrite(path)` changes the path of the request in place and does nothing else. It does not route the request again, so it is not what a route is after: return `rewrite(path)` there.

## Cleanup

A hook that takes something on the way in (a transaction, a lock, a connection) has to give it back however the request ends. `afterSerialization` is not the place: it does not run for a route that declines or rewrites. `onCleanup` always runs.

```ts
import { bartok } from "@bartokjs/bartok";

const app = bartok().wrapDerive("tx", async () => {
  const tx = await db.begin();
  return {
    value: tx,
    afterHandler: () => tx.commit(),
    onError: () => tx.rollback(),
    onCleanup: () => tx.release(),
  };
});
```

It is one of the hooks that `wrap`, `wrapDerive` and `wrapRefine` can return, and a hook of the chain, which is given the context:

```ts
const app = bartok()
  .derive("span", (ctx) => tracer.start(ctx.request.path))
  .onCleanup((ctx) => ctx.span.end());
```

- **When.** After every `afterSerialization` hook, the last one added first. It runs after a response, after an error, and after `NO_MATCH` or a rewrite.
- **Once for each run of the chain.** A request that goes on to another route runs the hooks of the chain again, and that route starts when the cleanups of the first run are done. So `onCleanup` is about one run, not about the request: do not give back there what you keep for the whole request.
- **Only for what the run got to.** A cleanup that was added after the hook that stopped the run does not run. In the second example the span is not ended when `derive` threw before there was one.
- **It is not told how the run ended**, and it cannot change the response. It may return a promise, which is waited for.
- **An error from it** is reported as an unhandled error. The other cleanups still run, and the response stays what it was.

## Meta

Meta is what a route says about itself when the app is put together. A hook reads it when a request comes, also a hook that was added before the route. So a plugin can be used once, with what holds for most routes, and single routes say what is different for them.

An entry is defined once, with the type of its value and, if it has one, a default:

```ts
import { bartok, compose, defineMeta, text } from "@bartokjs/bartok";

const bodyLimit = defineMeta("bodyLimit", 1_000_000);

const app = bartok()
  .beforeHandler((ctx) => check(ctx.request, bodyLimit.get(ctx)))
  .post("/notes", () => text("saved"))
  .post("/files", compose().meta(bodyLimit, 50_000_000), () => text("stored"));
```

The hook is given 1,000,000 for `/notes` and 50,000,000 for `/files`.

- **Setting.** `.meta(entry, value)` on an app, a plugin, a chain from `compose`, and so on a chain that is given to one route. It applies to the routes that come after it, as hooks do: a group keeps it to itself, a plugin passes it on.
- **Reading.** `entry.get(ctx)`, anywhere there is a context. It gives the value for the route of that context, or the default where nothing has set one. Without a default it gives `undefined` there, and the type says so.
- **The last one counts.** A function in place of a value is given what the entry is at that point and returns what it is to be, which is how a route changes one field of an object. An entry whose value is itself a function is therefore set with a function that returns it.
- **The entry is the object, not its name.** Two entries with the same name are two entries, and the name is only for messages and tools. Whoever defines an entry decides who can read and set it, by exporting it or not.
- **A default that is an object is frozen**, since every route without a value of its own gets the same one.
- **It is fixed when the handler is made.** A request for a route without meta pays nothing for the feature, and the types of a chain do not change when meta is set.

`schema()` and a `parseJson()` that is given a schema write what they check with into the entry `routeSchemas`, with the slots `body`, `query` and `params`. It is there for tools that describe an app. Nothing reads it to decide what to check, so setting it by hand checks nothing.

A plugin with a helper for single routes looks like this:

```ts
const cacheOptions = defineMeta<CacheOptions>("cache");

export const cache = (defaults: CacheOptions) =>
  compose()
    .meta(cacheOptions, defaults)
    .afterHandler((response, ctx) => {
      const options = cacheOptions.get(ctx);
      if (options) {
        response.headers.set("cache-control", `max-age=${options.maxAge}`);
      }
    });

export const cached = (overrides: Partial<CacheOptions>) =>
  compose().meta(cacheOptions, (current) => ({
    maxAge: 0,
    ...current,
    ...overrides,
  }));

const app = bartok()
  .use(cache({ maxAge: 60 }))
  .get("/a", () => text("a"))
  .get("/b", cached({ maxAge: 3600 }), () => text("b"));
```

## Route hooks

`onRoutesResolved` runs once, when the handler of an app is made, and is given the routes. It is for what can be settled before the first request: a check that every route says what it has to say, a description of the app, routes that follow from other routes.

```ts
import { bartok, defineMeta, text } from "@bartokjs/bartok";

const access = defineMeta<"public" | "members">("access");

const app = bartok()
  .onRoutesResolved(({ routes, add }) => {
    for (const route of routes) {
      if (!access.get(route)) {
        throw new Error(
          `${route.method} ${route.pattern} does not say who may call it`,
        );
      }
    }

    // One answer to OPTIONS for each path, with the methods it has.
    const methods = new Map<string, string[]>();
    for (const route of routes) {
      methods.set(route.pattern, [
        ...(methods.get(route.pattern) ?? []),
        route.method,
      ]);
    }
    for (const [pattern, list] of methods) {
      const allow = list.join(", ");
      add("OPTIONS", pattern, () =>
        text("", { status: 204, headers: { allow } }),
      );
    }
  })
  .meta(access, "members")
  .get("/notes", () => text("notes"))
  .post("/notes", () => text("saved"));

const handler = app.createHandler(); // The hook runs here.
```

The hook is given one object with `routes`, `add`, `use`, `find` and `prefix`.

- **Which routes.** The ones that a `beforeHandler` in the same place would run for. In an app, the routes added after the hook. In a group, or in an app that is used in another, only routes of that group or app. From a plugin, the routes after the place where the plugin is used. In a chain that is given to one route, that route. A plugin that is used in two places runs once for each, with the routes of that place.
- **What a route shows.** Its `method` (empty for a route that is for every method), its `pattern` as the handler matches it, so with every prefix it was put under, and whether a route hook added it (`generated`). An entry of the meta reads its value for the route: `entry.get(route)`.
- **Adding routes.** `add(method, pattern, handler)`, while the hook runs. As with a route that is written out, chains for that route can come before the handler, and a pattern that is written as a literal gives the handler its parameters. The route is as if it had been added where the hook was: the hooks before that place apply to it, and the ones after it do not. The pattern is taken as it is; `prefix` is the prefix that the place is under, for a route that does not follow from another. An added route comes after every route that was written out, so a route of the app for the same requests is tried first, and it is not one too many for `rejectDuplicateRoutes`. It is not in the type of the app, so the typed client does not know it.
- **Using a chain for one route.** `use(route, chain)`, while the hook runs, for a route that the hook was given. It is as if the chain had been used where the hook was, for that route only: its hooks run after the ones before that place and before the ones after it. Only that route pays for it, and the type of the route does not change. This is how a request is given what the hook has worked out for its route; see below.
- **Asking where a request goes.** `find(method, path)` gives the route that a request with that method and path goes to first, or `undefined`. It is for what the hook leaves behind, a handler that it adds or a chain that it uses, to ask while a request is answered; while the hook runs it throws, since the routes are not all there yet. It looks at every route of the handler, not only the ones that the hook was given, and a `HEAD` finds the `GET` route of a path without a route for `HEAD`. `cors()` asks it for the route that a preflight is about.
- **Order.** The hook that was added last runs first, and each runs once. A hook is not shown the routes that it adds; the hooks that were added before it are.
- **When.** Each time `createHandler` is called, and the app stays as it was. The hook cannot wait for anything, and an error from it is thrown by `createHandler`. A hook with no routes after it does not run.

### Something worked out for a route

`use(route, chain)` is how a hook hands a request what it has worked out for its route when the handler was made, so that it is not worked out for every request. Meta is the usual way:

```ts
const spanName = defineMeta<string>("spanName");

const tracing = compose()
  .onRoutesResolved(({ routes, use }) => {
    for (const route of routes) {
      use(route, compose().meta(spanName, `${route.method} ${route.pattern}`));
    }
  })
  .wrap((ctx) => {
    const span = startSpan(spanName.get(ctx) ?? "no route");
    return { onCleanup: () => span.end() };
  });
```

## The route of a request

`ctx.route` is the route that a request is for:

```ts
const app = bartok().use(
  "/blog",
  bartok().get("/posts/{id}", (ctx) => {
    ctx.route.method; // "GET"
    ctx.route.pattern; // "/blog/posts/{id}"
    ctx.route.prefix; // "/blog"
    return text("post");
  }),
);
```

- **`method`** is empty for a route that is for every method.
- **`pattern`** is the pattern as the handler matches it, with every prefix that the route was put under. It is what to name a span or a metric with, in place of the path, which is different for every request.
- **It is also what to tell routes apart by**, not `request.path`: a check in a hook, the key of a cache or of a rate limit. The router does not look at slashes at the end of a path, and `request.path` keeps them, so `/admin`, `/admin/` and `/admin//` are three paths for one route. A hook that asks `ctx.request.path === "/admin"` lets the other two through to the same handler.
- **Dots are resolved before a route is looked for.** `/x/../admin`, `/%2e%2e/admin` and `/public/.%2E/admin` are `/admin` for the router, as they are for a browser, and `ctx.request.path` is `/admin` for them. (An encoded slash is not a slash: `/public/..%2Fadmin` stays as it is.) Express and Fastify look for a route with the path as it came, and have none for these. So what stands in front and lets requests through by the start of their path, a proxy or a firewall, has to resolve the dots as well: one that does not takes `/public/../admin` for something under `/public`, and the app answers it as `/admin`.
- **`prefix`** is what the route was put under: the part of the pattern that was not written where the route was, from the prefixes of the groups and the apps that it is in, and `/` where there are none. An app that can be used anywhere finds its own paths with it.
- **`generated`** says whether an `onRoutesResolved` hook added the route.
- **It is one object for each route**, made when the handler is made, and it cannot be changed. It is the same kind of object that `onRoutesResolved` shows, so an entry of the meta reads it too.
- **Every hook of the route has it**, also one that was added to the app before the route. A handler has it in its type. A hook of the app does not: it also runs for `onNoRoute`, where there is no route. A chain that wants it says so, as it does for anything else it needs:

```ts
import {
  compose,
  type BaseContext,
  type ResolvedRoute,
} from "@bartokjs/bartok";

const metrics = compose<BaseContext & { route?: ResolvedRoute }>().wrap(
  (ctx) => {
    const timer = startTimer(ctx.route?.pattern ?? "no route");
    return { onCleanup: () => timer.stop() };
  },
);
```

`route` is a key of the context like `params`: a hook that defines a key of that name replaces it.

## Cookies

`cookie()` gives the routes after it `ctx.cookie`, a jar for the request. What is set or deleted on it is sent as `Set-Cookie` headers of the response.

```ts
import { bartok, cookie, text } from "@bartokjs/bartok";

const app = bartok()
  .use(cookie())
  .get("/", (ctx) => {
    const visits = Number(ctx.cookie.get("visits") ?? 0) + 1;
    ctx.cookie.set("visits", String(visits), { maxAge: 86400 });
    return text(`Visit ${visits}`);
  });
```

- **Reading.** `get(name)` gives the value or `null`, and `getAll()` gives every cookie as an object. The `Cookie` header is parsed the first time one of them is called: its cookies are parted by `;`, with a blank after it or without, and a name or a value that is not percent-encoded well is given as it came. Both see what was set or deleted on the jar since, and a cookie that was set with a `maxAge` of zero or less, or with an `expires` that is past, is a deleted one for them.
- **Writing.** `set(name, value, attributes?)` and `delete(name, attributes?)`. A cookie that was set with a `domain` or a `path` is deleted with the same ones. Both are written as they are, so one with a `;` or a control character in it is refused with a `TypeError`: it would carry another attribute. So is a `maxAge` that is not a whole number and an `expires` that is not a date, which a browser would take for no attribute at all.
- **The defaults are the safe ones:** `path: "/"`, `sameSite: "lax"`, `secure: true`, `httpOnly: true`. `cookie(defaults)` changes them for every cookie of the jar, and `set` for one. An attribute that is given as `undefined` keeps its default.
- **What is refused,** with a `TypeError`: `sameSite: "none"` with `secure: false`, and `expires` together with `maxAge`.
- **Name prefixes are enforced.** A cookie named `__Secure-…`, `__Host-…`, `__Http-…` or `__Host-Http-…` gets the attributes that its prefix demands, whatever the case of the prefix's letters (a browser holds `__host-x` to what `__Host-x` is). Where you gave one that contradicts the prefix, `set` throws.
- **The jar is for one run of the hooks.** When a route returns `NO_MATCH` or a rewrite, what it had set is dropped, and the route that the request goes on to gets a jar of its own.

## CORS

`cors()` lets scripts of other origins use the routes that come after it. What it says for all routes, `corsOptions()` changes for one.

```ts
import { bartok, cors, corsOptions, text } from "@bartokjs/bartok";

const app = bartok()
  .use(cors({ origin: "https://app.example.com", credentials: true }))
  .use(authentication)
  .get("/notes", listNotes)
  .post("/notes", corsOptions({ maxAge: 600 }), addNote)
  .get("/feed", corsOptions({ origin: "*", credentials: false }), feed)
  .get("/internal", corsOptions(false), internal)
  .onNoRoute(() => undefined);
```

- **Preflights are answered for each path, with what its routes allow.** When the handler is made, a route for `OPTIONS` is added for every path that has routes after `cors()`. It answers a preflight with the options of the route that the request which it asks about would go to, and names that method and the others of that route's path whose options are the same: a browser keeps the answer for every method that it names, so a method that is shared with other origins, or with other headers, is not among them. So a preflight for `POST /notes` above allows `POST` and may be kept for 600 seconds, and one for `GET` allows `GET, HEAD`. A preflight for a path without routes gets a 404, and one for a method that the path does not have is not allowed. Where two patterns have the same path (`POST /files/upload` and `GET /files{+rest}`), a preflight for `GET /files/upload` is answered by the options of the second, as the request is.
- **A preflight does not run the hooks that come after `cors()`.** The browser sends it without credentials, so it must not reach `authentication` above. Use `cors()` before what a preflight should not run.
- **A path that answers `OPTIONS` itself still does, for what is not a preflight.** Where a path has a route for `OPTIONS`, preflights are answered in front of it, and every other `OPTIONS` request goes to the route. The same holds for a path with a route for every method (`any`): for such a route a preflight for any method is allowed, or, when the route says its methods (`corsOptions({ methods: ["GET", "POST"] })`), for those. With `corsOptions(false)` on such a route, preflights are left to it as well. So are they to a route for `OPTIONS` that is written before `cors()`: it is no route of `cors()`, and it takes the preflights of the routes that come after `cors()` with the same path. Write it after.
- **Options.** `origin`: `"*"` (the default), one origin, a list, or a function that is given the origin and the context and says whether it may; it can return a promise. `credentials`, which needs the origins to be named: with `"*"` it is an error when the app is written or the handler is made. `allowHeaders`: without it a preflight is allowed the headers it asks for, and with an empty list none. `exposeHeaders`, `maxAge` in whole seconds (anything else is an error, as a browser would not read it), `privateNetworkAccess`. A response that has `Vary: Origin` already is not given it twice.
- **`corsOptions()`** changes what it is given and leaves the rest. It is a chain like any other: given to one route, or used in a group or an app for the routes after it. `corsOptions(false)` turns sharing off for a route: its responses get no headers, preflights are not allowed its method, and a path that has only such routes gets no route for `OPTIONS`.
- **Errors get the headers.** So does what no route answers, when `onNoRoute` is given after `cors()`: it runs inside the hooks before it. Without it a 404 has no headers, and the browser reports it as a failed request and not as a 404.
- **`Vary: Origin`** is added whenever the answer depends on the origin, which is always unless `origin` is `"*"`. With `"*"` every response has `Access-Control-Allow-Origin: *`, also to a request without an `Origin`, so a cache can give its copy to anyone.

## Files

`file()` makes the response that sends one file. It is in an entry of its own, since it needs a file system:

```ts
import { bartok } from "@bartokjs/bartok";
import { file } from "@bartokjs/bartok/static";

const app = bartok().get("/robots.txt", (ctx) =>
  file(ctx.request, "public/robots.txt"),
);
```

- **The body is a stream that says that it is a file.** A hook that reads the body of a response reads it as any stream: it is an async iterable of the file's bytes, opened when it is first read and not before, so a response that is not sent opens nothing. An adapter sees that it is a file and sends it the way that is best where it runs: on Bun as a file of Bun's (`Bun.file`), which Bun sends without reading it into the program, on Deno as a file that Deno has open (for a whole file), on Node with a stream of the file system.
- **It answers as a file server does.** The response has `content-type`, `content-length`, `etag`, `last-modified` and `accept-ranges`. A request that has a copy which is still good (`If-None-Match`, or `If-Modified-Since` where there is no tag) gets a 304. The date has to be one as `Last-Modified` is sent, or it is ignored: `2030` is no date here. A request for a part (`Range` with one range, and `If-Range`) gets a 206 with that part, or a 416 when the file has no such part; for more than one range it gets the whole file. A `HEAD` gets the headers, and the file is not opened.
- **The content type** follows from the end of the name, for the usual types of what a web server sends, and is `application/octet-stream` for the rest. The option `contentType` says another, and `headers` adds headers such as `cache-control`: to the file, a part of it and a 304, and not to a 416.
- **What is known about the file can be given**: `size`, `lastModified`, `etag`. With `size` the file system is not asked about the file, and `file()` returns the response and not a promise.
- **The path is taken as it is.** What a request says must not become part of it unchecked. A file that is not there is an error, so a 500: for a file that may not be there, look first and return `NO_MATCH`.

The kinds of body a response can have stay what they were: nothing, a string, bytes, or an async iterable of bytes. A body that is a file is the last of these, with the mark `FILE` that gives its path, the first and the last byte to send, and whether that is the whole file.

### A directory

`serveStatic()` is an app that sends the files of a directory. Use it where the files are to be found:

```ts
import { bartok, text } from "@bartokjs/bartok";
import { serveStatic } from "@bartokjs/bartok/static";

const app = bartok()
  .use(
    "/assets",
    serveStatic("public/assets", {
      headers: { "cache-control": "public, max-age=31536000, immutable" },
    }),
  )
  .get("/api/hello", () => text("Hello"))
  .use(serveStatic("public"));
```

- **It is one route, whatever the number of files**: a `GET` (so a `HEAD` too) for everything under the place where it is used. The directory is a path, read against the directory that the program runs in, or a `file:` URL (`new URL("./public", import.meta.url)`).
- **The file system is asked for every request**, so a file that is added, changed or removed while the server runs is seen. Each file is sent as `file()` sends one: with a 304 for a copy that is still good, with parts, with a tag of its size and time.
- **`prescan: true` reads the directory once instead**, when `serveStatic()` is called, and a request is answered from what was found then, without asking the file system. It is for a directory that does not change while the server runs, such as what a build has made: a file that is added is not found, and one that is changed is sent with the size it had: no further than that when it has grown, and with the connection closed where it ends when it has shrunk, since the response has said how long it is. A directory that is not there is then an error at the start.
- **Where there is no file, the request goes on.** The route returns `NO_MATCH`, so a route that is added later for the same path gets the request, and `onNoRoute` after the last. A static app at the root can stand before the routes of the app or after them; it takes only what it has a file for.
- **A directory sends its `index.html`.** Asked for without a slash at its end, it is answered with a redirect (301) to the path with one, so that the links in the page are read against the right path. A file asked for with a slash at its end is not found. For a request that was rewritten, the redirect is to the path that came, not to the one where the files are, and it is that path's slash that counts. The option `index` names another file, or is `false` for none. One whose name starts with a dot is sent with `dotfiles` only.
- **A path cannot leave the directory.** Dots in a path are resolved before a route is looked for, encoded or not, so `/assets/../secret` never reaches this route. What is left is decoded name by name, and a name that is empty, or has a slash, a backslash or a NUL in it once decoded, is not found. A link in the directory is followed, wherever it leads: do not let those who upload make links.
- **Names that start with a dot are not sent**, neither files nor what is under such a directory, unless `dotfiles` is `true`.
- **`contentType` and `headers`** can be functions that are given the file (its path, size and time of last change): for a type that the table lacks, or for headers that differ by file. They are called for every request, and with `prescan` or a manifest once for a file, at the start.

### A manifest

`scanStatic()` reads a directory and says what it has, as an object that can be written down as JSON. A script that builds the app writes it once:

```ts
import { writeFileSync } from "node:fs";
import { scanStatic } from "@bartokjs/bartok/static";

writeFileSync("dist/static.json", JSON.stringify(scanStatic("dist/client")));
```

And the app is given it when it runs:

```ts
import manifest from "./static.json" with { type: "json" };

const app = bartok().use(serveStatic("dist/client", { manifest }));
```

- **The directory is not read at the start**, and no file is asked about: a request is answered from the manifest, and the file is opened when it is sent. What the manifest lacks is not sent, whatever the directory has.
- **A tag of what is in the file.** `scanStatic()` reads each file and gives it an `etag` made of its content, so the tag is the same after the app is built again with the file unchanged, on another machine too, where the time of a file means little. Such a file has no `last-modified`. With `hash: false` the files are not read, and the manifest has the time in place of the tag.
- **`dotfiles` is an option of `scanStatic()`** then, since it decides what the manifest has. `index`, `contentType` and `headers` stay options of `serveStatic()`.
- **The manifest is plain**: `{ version: 1, files: { "/css/site.css": { size, etag } } }`, each file by its path under the directory. It can be made by other means, such as from what a bundler says it wrote.

`prescan: true` is the same without the file: `scanStatic()` at the start, with `hash: false`.

## Forms

`parseFormData()` reads the form that a request has as its body, and puts it in the context as `body`: a `FormData`, which is what a library that validates forms takes. It reads `multipart/form-data`, with or without files, and `application/x-www-form-urlencoded`.

```ts
import { parseFormData } from "@bartokjs/bartok/multipart";

app.post("/articles", parseFormData(), ({ body }) => {
  const title = body.get("title"); // a string
  const cover = body.get("cover"); // a File
  // Or all of it to a library: parseWithZod(body, { schema })
});
```

A multipart body is read as it comes, and the limits hold while it is, so a form that is too large is refused where it passes a limit: `maxFileSize` (4 MiB), `maxFiles` (16), `maxFieldSize` (64 KiB), `maxFieldsSize` (1 MiB for all the fields together: their values, and the names of the fields and the files, which are kept as well), `maxParts` (1024) and `maxSize`, for the whole body with what is skipped (none by default: the others say how much is kept). A limit of `0` is none.

A form that is `application/x-www-form-urlencoded` has no parts to tell apart while it comes, and is read whole, so **`maxSize` and `maxParts` are the limits that hold for it**: 1 MiB by default, and 1024 pairs of a name and a value. The limits of a field and of a file have nothing to hold there.

A form over a limit is answered with the error `payloadTooLarge` (413), whose details say which `limit`; a body that is not a whole form with `invalidFormData` (400); another content type with `unsupportedMediaType` (415). An error map says what these look like.

### Files that are not to be in memory

Without more, a file is read into memory. `upload` says what else becomes of one: it is given each file while it comes, with the form so far, and returns what the form is to have for it.

```ts
import { parseFormData, StoredFile } from "@bartokjs/bartok/multipart";

const articleForm = parseFormData({
  maxFileSize: 100 * 1024 * 1024,
  upload: async (file, form) => {
    // The fields before the file input are in the form already.
    const key = form.get("project") + "/" + crypto.randomUUID();
    const size = await bucket.put(key, file.stream);

    return new StoredFile({
      name: file.filename,
      type: file.contentType,
      size,
      open: (start, end) => bucket.read(key, start, end),
      remove: () => bucket.delete(key),
    });
  },
});

app.post("/articles", articleForm, async ({ body }) => {
  const cover = StoredFile.from(body.get("cover"));
  await cover.keep();
  // ...
});
```

**A stored file is temporary until it is kept.** When the request is done, however it ends, every `StoredFile` of the form is removed unless `keep()` was called on it. So nothing is left behind when a schema refuses the form, when the handler throws, or when a file came in a field that nobody looks at, which a schema drops without a word. A file that is not kept cannot be read after the handler has returned, not by a response that streams it either. The response does not wait for the removals: they are given to `request.waitUntil()`.

- **A `StoredFile` is a `File`** whose content is where it was stored. It has the `name`, the `type` and the `size` that it is given, so a schema's checks of those read nothing. `stream()`, `bytes()`, `arrayBuffer()` and `text()` ask `open(start, end)` for the bytes, and `slice()` gives a blob that asks for its own range when it is read. A stream that is made and never read opens nothing, and a read fails when the storage gives another number of bytes than the size says. `keep()` says that it stays, and has the storage do what that takes (`keep` of what it is made of, such as moving it out of a temporary place); `remove()` takes it away from where it is, and a file that was removed cannot be kept: `keep()` fails then.
- **`StoredFile.from(file)` is the file as a stored one**, where the types say `File`: the same object, or a `TypeError` for what is not one. A schema that the browser uses too has to say `z.file()`, since a browser has plain files, and what it gives is a `File`; a schema for the server alone can say `z.file().pipe(z.instanceof(StoredFile))` and give the type itself.
- **The handler may return a string instead**, such as the key that the file was stored under: nothing is known of what it names then, and nothing removes it. Or nothing, for a file that is not wanted: that one is skipped, unread. **Skip the files of fields that you do not expect**: removing them afterwards still costs a write for every request that sends one.
- **`maxFileSize` holds while the handler reads**: `file.stream` fails with a `FormDataLimitError` when it passes the limit. What the handler had begun to store by then is for it to take away.
- **When the form fails while it is read**, by a limit or because the body ends early, the files that were stored by then are removed. The answer does not wait for that: the removals are given to `request.waitUntil()`.
- **A removal that fails** is reported, as an unhandled error is, and changes no response.
- **A stored file is not copied.** What makes a new blob of a file (`new Blob([file])`, `structuredClone`, `formData.append(name, file, anotherName)`) reads the memory behind it, where a stored file has nothing. Read it, or `slice()` it.

`collectFormData(request, options)` is the same as a function: it gives `{ form, cleanup }`, and throws a `FormDataLimitError` or a `MultipartError`. Use the plugin unless you know why not: with the function, calling `cleanup()` on every way out is yours, and a file is left behind for each time that it is not called. `createFormData()` gives the `FormData` that a parsed form is: the runtime's own, but on Bun, whose `FormData` gives back an empty copy of a file that is not in memory, one that keeps the files that it is given.

### A form as it comes

`readFormData(request)` reads a `multipart/form-data` body as it comes: it gives the fields and the files of a form one by one, in the order that the client sent them, and keeps nothing of them in memory.

```ts
import { readFormData } from "@bartokjs/bartok/multipart";
import { writeFile } from "node:fs/promises";

app.post("/projects/upload", async ({ request }) => {
  const fields: Record<string, string> = {};

  for await (const part of readFormData(request)) {
    if (part.filename === undefined) {
      fields[part.name] = await part.text(64 * 1024);
    } else {
      // The fields that came before the file are at hand here.
      await writeFile(pathFor(fields.project, part.name), part.stream);
    }
  }

  return empty();
});
```

A part has `name`, `filename` (`undefined` for a field) and `contentType`, its raw `headers`, and its body in the three forms that a request has its own: `stream`, `bytes(maxSize)` and `text(maxSize)`.

- **A part is read before the next one is asked for.** What is left of its body then is skipped, and the part cannot be read any more. A read that is still going then, because nothing waited for it, fails with a `TypeError`: it does not end as if the body were whole. The same holds for a file once its upload handler has returned.
- **The order is the client's.** A browser sends the controls of a form in the order of the document, so a field that a file depends on (a token, the id of what it belongs to) goes before the file input, and is there when the file comes.
- **The limits are the caller's**, which sees every part: how many there are, how large a field or a file may be, which types are taken. A `maxSize` given to `bytes` or `text` throws a `RangeError` for a larger body, and the parts after it can still be read. The reader's own options are `maxHeaderSize` (8 KiB), for the headers of one part, and `maxSize`, for the whole body with what is skipped (no limit by default). The headers are kept, so they always have a limit: a `maxHeaderSize` of `0` is an error, not no limit.
- **A file name is what the client sent**, with nothing made safe: do not use it as a path.
- **An empty file input** is a part with the file name `""` and no content. A part with that name and content is a file that a script sent (`new File([…], "")`).
- **What is refused** is thrown as a `MultipartError` with a `code`: `contentType` for a request that is not such a form (thrown by the call, before anything is read), and `malformed` or `truncated` while reading. A body that ends before its closing delimiter is `truncated`, which is what an upload that was cut off looks like. A part whose `Content-Disposition` could be read in more than one way is `malformed`: a `name` or a `filename` that comes twice, the header itself twice, text behind a closing quote, a quote that is not closed, and a `filename*`, which a form must not have. Another reader of the same bytes, a proxy or a scanner, could take such a part for another field, or for a file where this sees none.

Under it is `readMultipart(stream, boundary)`, which reads any multipart body and knows nothing of forms: a part there has `headers` and a body. `multipartBoundary(contentType, subtype?)` gets the boundary from a header. A part's `stream` can be given to another `readMultipart`, for a body with multipart parts in it.

## Server-sent events

A source sends events to any number of clients. Its `handler` is the handler of a route:

```ts
import { ServerSentEventsSource } from "@bartokjs/bartok/sse";

const events = new ServerSentEventsSource({
  open(peer) {
    peer.sendMessage("welcome");
  },
});

app.get("/events", events.handler);

// From anywhere:
events.broadcast({ event: "tick", data: String(Date.now()) });
```

An event has `data`, and may have a name (`event`), an `id` and a `retry` time. A peer is one client: `peer.send(event)`, `peer.sendMessage(data)`, `peer.close()`. `source.peers` is the set of the open ones, and `broadcast(event, filter?)` sends to all of them, or to those that the filter lets through.

**`upgrade(ctx)`** runs for each request before there is a stream. What it returns is the peer's `data`, unless it is a response, which is then the answer in place of the stream:

```ts
const events = new ServerSentEventsSource<User, BaseContext & { user?: User }>({
  upgrade: (ctx) => ctx.user ?? text("Who are you?", { status: 401 }),
  open: (peer) => peer.sendMessage(`hello ${peer.data.name}`),
});

events.broadcast({ data: "for the admins" }, (peer) => peer.data.admin);
```

The second type parameter is what `upgrade` needs of the context: a route whose context does not have it is a type error. `upgrade` is also where a client that connects again is seen: it says the last `id` that it got in the `Last-Event-ID` header, and what it missed is the program's to send.

The other parts of a source:

- **`close(peer)`** is called when a stream is over, whichever side ended it. A client that goes away is noticed by its stream being given up, on every runtime.
- **`shutdown(peer)`** is called for each open peer when the server starts to close, for a last event; the peer is closed after it. Without it the peers are just closed. Either way a server that closes does not wait for the clients to leave. A stream that starts when the server has begun to close (its `upgrade` was still waited for) is opened, gets the same last word, and is closed.
- **`pingInterval`** sends a comment to each peer that often (in milliseconds), for a proxy that closes a silent connection. Bun's own limit for that (`idleTimeout`) is turned off for the request of a stream.
- **`maxBufferBytesPerClient`** (64 KiB) is how much may wait for a client that does not read. One that would be further behind is closed, and what waited for it is dropped; it connects again if it wants. An event that is larger than the limit is still sent to a client that keeps up: it is taken when nothing waits before it.
- **`headers`** are added to the response's own, `content-type: text/event-stream` and `cache-control: no-cache`. Behind nginx, `{ "x-accel-buffering": "no" }` keeps it from holding the events back.

A stream starts when the response is being sent, not when it is made: `open` is called then, and if it sends nothing a comment is sent, so that the client has the response and knows that it is connected. A response that never gets that far (a HEAD, a hook that answers something else) opens no peer.

For a stream that belongs to one request there is `serverSentEvents(request, { onOpen, onClose, onShutdown, ... })`, which returns the response:

```ts
import { serverSentEvents } from "@bartokjs/bartok/sse";

app.get("/clock", ({ request }) => {
  let timer: ReturnType<typeof setInterval>;
  return serverSentEvents(request, {
    onOpen(peer) {
      timer = setInterval(() => peer.sendMessage(String(Date.now())), 1000);
    },
    onClose() {
      clearInterval(timer);
    },
  });
});
```

## A server

`serve()` starts a server for an app, on the runtime that the program runs on: Node, Bun or Deno.

```ts
import { serve } from "@bartokjs/bartok/serve";

const server = serve(app, { port: 3000 });
await server.ready;
console.log(server.address); // { hostname: "::", port: 3000 }
```

It takes an app, or a handler (`app.createHandler(options)`) when the handler has options of its own. Without a `port` it listens on the `PORT` of the environment, and on 3000 without that; `port: 0` asks the system for a free one. A `PORT` that is no port (`abc`, `99999`) is an error that `serve()` throws: it does not listen on 3000 in its place. `tls: { key, cert }` makes it an HTTPS server. `http2: true` is for Node; Deno takes HTTP/2 with `tls` by itself, and Bun has none.

The server is returned at once and listens when `ready` resolves, which rejects when it cannot (the port is taken). A program that never reads `ready` is told in another way: the error is printed and the process ends with code 1, so `serve(app)` by itself does not fail without a word. `state` is `"starting"`, `"listening"`, `"closing"` or `"closed"`.

**Closing.** `await server.close()` stops taking connections, waits for the requests that are being answered and for the promises that were given to `request.waitUntil()`, and resolves when the server is closed. `close({ force: true })` closes the open connections at once and waits for nothing. `await using server = serve(app)` closes at the end of the block.

**Signals.** On SIGINT and SIGTERM the server closes in the same way, gives the requests 10 seconds, and ends the process. A second Ctrl+C does not wait. `gracefulShutdown: 30_000` gives another time, and `gracefulShutdown: false` leaves the signals alone (the default where the environment has `CI` or `TEST`, set to something other than `0` or `false`).

**A handler that answers for a long time** listens to `request.closingSignal`, which is aborted when the server starts to close, and ends by itself instead of being cut off when the time is up. (It is the server's `closingSignal`, and `undefined` where no server tells.) Server-sent events do this by themselves.

It logs where it listens, a countdown while it closes, and that it closed. `onListening`, `onClosing` and `onClosed` take the place of each line, and `silent: true` of all three. What `onClosing` throws is reported as an unhandled error, and the server closes.

`serve` of `@bartokjs/bartok/node`, `/bun` and `/deno` is the same for one runtime, with the options that only that one has: `dropPreRequestSockets` and `lazyAbort` on Node, `maxRequestBodySize` and `idleTimeout` on Bun, `lazyAbort` on Deno. `@bartokjs/bartok/serve` chooses among them by the conditions `node`, `bun` and `deno` of the package.

On Deno a server that already waits for its requests cannot close their connections: a `close({ force: true })` after a `close()`, and the end of the time after a signal, close the server and leave them to end by themselves, or with the process.

## Adapters

An app's handler knows nothing of the platform. An adapter, each in an entry of its own, makes of it what a platform's server wants, for a program that starts the server itself:

```ts
// Node
import { createServer } from "node:http";
import { createNodeListener } from "@bartokjs/bartok/node";
createServer(createNodeListener(app.createHandler())).listen(3000);

// Bun
import { createBunHandler } from "@bartokjs/bartok/bun";
Bun.serve({ port: 3000, fetch: createBunHandler(app.createHandler()) });

// Deno
import { createDenoHandler } from "@bartokjs/bartok/deno";
Deno.serve({ port: 3000 }, createDenoHandler(app.createHandler()));
```

`ctx.request.adapter` has what only the platform has, told apart by its `name`: `"node-http"` (`req`, `res`), `"bun"` (`server`, `request`), `"deno"` (`info`, `request`).

An adapter by itself keeps no track of the promises of `request.waitUntil()`: its `waitUntil` option is given each one, for who runs the server to wait for.

**A body that fails while it is sent.** A server sends the headers of a response with the first of its body, so an adapter asks a body that is an async iterable for its first chunk before anything is sent. One that fails before it has given anything is answered with a bare 500, and so is a file that cannot be opened when it is to be sent. One that fails later has had its status sent: the connection is broken, so that the client does not take what it got for the whole. Either way the error goes to the adapter's `onUnhandledError`.

Two things are the platform's, on Bun and Deno:

- **A web stream that a handler made** (a `ReadableStream` as the body) is given to the platform as it is, which is the fastest way for it. When it fails, Bun breaks the connection and Deno sends what it has and breaks it, also before the first chunk. Deno tells the `onError` of its server, which `serve()` gives to `onUnhandledError`. Bun prints the error and tells nobody.
- **Bun opens a file when it sends it.** For one that it cannot open it asks the `error` function of `Bun.serve`, and without one it answers with a page of its own, which says where the file is unless Bun is told that it runs in production. `serve()` gives that function: a bare 500, and the error to `onUnhandledError`. A program that calls `Bun.serve` itself is better off with one.

On Deno:

- **The path does not come from the `Host` header.** Deno makes the URL of a request by putting the header before the target as it came, so a header of `evil/admin?` would move the path of a program that reads the URL. The adapter cuts the header off by its length. A header with a byte above ASCII cannot be cut off, since Deno reads it in one way for the URL and in another as a header, and is answered with a 400: no host has such a byte.
- **The scheme has to be told**: `createDenoHandler(handler, { scheme: "https" })` for a server with a certificate, and `"http"` without the option. Deno says nothing about it to a handler, and the URL of a request is no witness: a client that sends a whole URL as its target chooses what it says. `serve()` gives the option itself.
- **There is no limit for a body but that of a body parser**: Deno has none of its own.
- **The signal of a request is Deno's.** Unless Deno runs with `--unstable-no-legacy-abort`, it is aborted not only when the client goes away but also when a response has been sent, and Deno prints a notice when the signal is first read.
- **The adapter reads the signal for every request**, so the notice comes with the first one. Deno makes the signal when it is first read, and one that is made after the client went away does not say so: without the read, `request.aborted` would be `false` for a client that left before anything looked. The option `lazyAbort` of `createDenoHandler` and of `serve()` leaves the read to the program, for one that never asks or that reads `abortSignal` at the start of what will ask.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartok/graphs/contributors).
