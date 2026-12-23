# Routes

You've probably written `app.get("/links/:id", ...)` a hundred times. Routes in Bartok look almost the same, with `{id}` in place of `:id` (there are [reasons](#why-braces-instead-of-a-colon) for that). The big difference is that **the order doesn't matter**. In Express and Hono, the first route that matches a request gets it, so `/links/new` has to come before `/links/:id`. Here the most specific route wins, like in Fastify and Elysia.

We'll build a link shortener in this guide. These are its first routes:

```ts
import { bartok, text } from "bartokjs";

export const app = bartok()
  .get("/{slug}", (ctx) => text(`Going where ${ctx.params.slug} points`))
  .get("/links", () => text("All your links"))
  .get("/links/{id}", (ctx) => text(`Link ${ctx.params.id}`))
  .get("/links/new", () => text("A form for a new link"));
```

A route has a method, a pattern, and a handler. The handler gets the context, which we'll call `ctx`, and returns a response. `text` creates a plain text response, and [Responses](responses.md) has the others.

Both `/{slug}` and `/links/{id}` come before a route that they could shadow, and it works anyway:

| Request          | Which route responds |
| ---------------- | -------------------- |
| `GET /bartok`    | `/{slug}`            |
| `GET /links`     | `/links`             |
| `GET /links/42`  | `/links/{id}`        |
| `GET /links/new` | `/links/new`         |

## Patterns

`{id}` is a parameter. It matches one segment of the path, or a part of one, and it never crosses a slash. You'll find its value in `ctx.params`:

```ts
const app = bartok()
  .get("/links/{id}", (ctx) => text(`Link ${ctx.params.id}`))
  .get("/links/{id}/visits/{day}", (ctx) => {
    const { id, day } = ctx.params;
    return text(`Visits of ${id} on ${day}`);
  })
  .get("/links/{id}.json", (ctx) => text(`Link ${ctx.params.id} as JSON`));
```

The values are decoded, so a request for `/links/caf%C3%A9` gives you `café`. They're always strings. If you need a number, or want to refuse anything that isn't one, see [Reading the request](reading-the-request.md).

TypeScript knows the parameters of each pattern, so a typo gets caught quickly:

```ts
const app = bartok().get("/links/{id}", (ctx) => {
  // @ts-expect-error: The pattern has no {slug}
  return text(ctx.params.slug);
});
```

`{+path}` matches the rest of the path, slashes included. That's what other frameworks call a wildcard, a splat, or a catch-all:

```ts
const app = bartok().get("/files{+path}", (ctx) =>
  text(`You asked for ${ctx.params.path}`),
);
```

For `/files/2026/logo.png`, `ctx.params.path` is `/2026/logo.png`. For `/files`, it's empty. Unlike other parameters, it's not decoded, because you can't tell a slash from an encoded one afterwards.

Literal text can follow a `{+name}`, and then the path has to end with that text:

```ts
const app = bartok()
  .get("/files{+path}.png", (ctx) => text(`The image ${ctx.params.path}`))
  .get("/docs{+page}/edit", (ctx) => text(`Editing ${ctx.params.page}`));
```

For `/files/2026/logo.png`, `path` is now `/2026/logo`, and for `/docs/guide/routes/edit`, `page` is `/guide/routes`. Literal text is all that can follow, so a pattern has one `{+name}` at most, and no `{name}` after it.

There are no optional parameters and no regular expressions in patterns. For an optional one, add two routes. For anything else, check the value yourself or with a schema.

## Why braces instead of a colon?

`:id` is what nearly every framework uses, so you may wonder why Bartok doesn't.

**A colon says where a name starts, but not where it ends.** Take `/visits/:year-:month`. Express and Fastify find two parameters in it, `year` and `month`. Hono and Elysia find one, and they call it `year-:month`. With an underscore in place of the dash, none of the four finds two. Each has its own rule for the characters that a name can have, and you learn it when a route doesn't match.

Braces leave nothing to guess:

```ts
const app = bartok()
  .get("/visits/{year}-{month}", (ctx) => {
    const { year, month } = ctx.params;
    return text(`Visits in month ${month} of ${year}`);
  })
  .get("/compare/{first}_{second}", (ctx) => {
    const { first, second } = ctx.params;
    return text(`${first} against ${second}`);
  });
```

`/visits/2026-12` gives you `2026` and `12`, and `/compare/bartok_hattip` gives you `bartok` and `hattip`. If the text between two parameters comes up more than once, as in `/visits/2026-12-20`, the first parameter takes as little as it can, so the month would be `12-20`.

Braces also allow TypeScript to infer the types of the parameters in `ctx.params`. Without a closing brace, one would need to list every possible character that can separate parameters.

**It's a standard.** The braces come from URI Templates ([RFC 6570](https://www.rfc-editor.org/rfc/rfc6570)), and OpenAPI writes its paths the same way. `{+path}` is from the RFC too: The plus means that slashes are left as they are. A URI Template is made for building a URL out of values, and that's what [the typed client](the-typed-client.md) does with the pattern you wrote for the route.

**A colon is just a colon.** `/links/{id}:archive` is a route for `POST /links/42:archive`, and there's nothing to escape.

The price is a habit to unlearn. If your fingers type `/links/:id` anyway, Bartok takes it for a path that literally contains `:id`. It doesn't complain, and the route never matches.

## Which route wins

The pattern decides first: Literal text beats a parameter, and a parameter beats the rest of the path. So `/links/new` wins over `/links/{id}`, which wins over `/links{+rest}`. A `{+name}` with literal text after it beats one without, so `/files{+path}.png` wins over `/files{+path}`.

When two routes have the same pattern, the method decides. A route for the method of the request, like `get`, wins over `all`. For a `HEAD` request, a `head` route comes first, then a `get` route, then `all`.

The method only decides between routes with the same pattern. With `all("/links/new")` and `get("/links/{id}")`, `GET /links/new` goes to the `all` route, because its pattern is the more specific one.

A route for another method isn't in the race at all. That can surprise you:

```ts
const app = bartok()
  .post("/links/new", () => text("Created"))
  .get("/links/{id}", (ctx) => text(`Link ${ctx.params.id}`));
```

Here, `GET /links/new` isn't refused. It goes to the second route, which will look for a link called "new".

If you add the same method and pattern twice, the first one responds and the second one never gets a request, unless the first one [lets it](hooks.md#letting-another-route-respond). You can have Bartok check for this when your app starts:

```ts
const app = bartok()
  .get("/links", () => text("All your links"))
  .get("/links", () => text("Oops"));

// Throws: Route GET /links is already registered
const handler = app.createHandler({ rejectDuplicateRoutes: true });
```

## Methods

There's a function for each of the common methods: `get`, `post`, `put`, `patch`, `delete`, `head`, and `options`. For any other, use `route` with the name of the method. `all` adds a route that takes every method:

```ts
import { bartok, empty, text } from "bartokjs";

const app = bartok()
  .delete("/links/{id}", () => empty())
  .route("PURGE", "/cache/{key}", () => empty())
  .all("/echo", (ctx) => text(ctx.request.method));
```

Usually, you don't need a separate route for `HEAD`. If you don't give it its own route, Bartok answers it with the `get` route of the same path and leaves the body out.

If you've used `app.all` as a kind of middleware in Express or Hono, that won't work here. Since the most specific route wins, an `all` only gets what your other routes don't take. [Hooks](hooks.md) are for what should happen before them.

## What a path has to look like

Bartok cleans up the path before it looks for a route, so you don't have to add a route for every way of writing it:

- **A trailing slash doesn't matter.** `/links/` goes to the same route as `/links`. If you want a page to have a single URL, [`trailingSlash()`](../reference/trailing-slash.md) can redirect one to the other.
- **Dots are resolved**, like a browser does: `/links/../bartok` is `/bartok`.
- **The query string isn't a part of it.** `/links?page=2` is `/links`.

Other than that, the match is exact. `/Links` isn't `/links`, and `/links//42` isn't `/links/42`.

## When no route matches

If no route has the path, the client gets an empty 404. If the path exists but not for that method, it's a 405 with an `Allow` header that lists the methods it does have. Most frameworks send a 404 for both, so your client code may be in for a small surprise. Bartok follows HTTP here, because "there's no such thing" and "you can't `POST` to this" are different mistakes, and the second one is easier to fix when you're told which methods would have worked. And if a parameter can't be decoded, as in `/links/%ff`, it's a 400.

These responses are empty, and your hooks don't run for them. [Hooks](hooks.md#when-no-route-matches) explains why, and how to change both with `onNoRoute`. A catch-all route isn't a replacement for it. See [A catch-all route or `onNoRoute`?](hooks.md#a-catch-all-route-or-onnoroute) for the difference.

A pattern that Bartok can't read isn't one of these cases. It's an error that's thrown when you add the route, so you'll see it as soon as your app starts:

```
Invalid route pattern "/links/{id": a { without a } after it
```

## Summary

1. A pattern is made of literal text, `{name}` for a part of a segment, and `{+name}` for the rest of the path, which only literal text can follow. It's the syntax of URI Templates, and a colon has no meaning in it.
2. The most specific pattern wins, whatever the order: literal text, then a parameter, then the rest of the path.
3. For the same pattern, a route for the request's method wins over `all`, and a `HEAD` request takes a `head` route before a `get` route. Routes for other methods don't count.
4. Trailing slashes are ignored, dots are resolved, and the rest is matched exactly.
5. An unmatched request gets an empty 404, 405, or 400, and no hooks run for it.

<!-- snippets
import { bartok, text } from "bartokjs";
-->
