# Responses

In Express, you answer a request by calling methods on `res`. Nothing checks that you did: If one branch of your handler forgets to send a response, the request just hangs. In Bartok, a handler returns its response, like it does in Hono with `c.json()`.

Fastify and Elysia go one step further and let you return a plain object. Bartok doesn't, and there's a reason for that, which we'll get to in a minute.

```ts
import { bartok, json } from "bartokjs";
import { findLink } from "./links.ts";

export const app = bartok().get("/links/{id}", async (ctx) => {
  const link = await findLink(ctx.params.id);

  if (!link) {
    return json({ error: "No such link" }, { status: 404 });
  }

  return json(link);
});
```

`json` creates a response with a JSON body. There are three more like it: `text` for plain text, `html` for HTML, and `empty` for a response without a body, which is a 204 unless you say otherwise.

A handler can be `async`, like this one, or return its response right away.

## Status and headers

All four take the status and the headers as options. They come second for `json`, `text`, and `html`, after the body:

```ts
import { bartok, json } from "bartokjs";

const app = bartok().post("/links", () =>
  json(
    { id: "2", slug: "docs" },
    { status: 201, headers: { location: "/links/2" } },
  ),
);
```

Without a status, you get a 200. The `content-type` header is set for you: `application/json`, or `text/plain` and `text/html` with UTF-8 as their charset.

If you need another content type of the same kind, like CSV, which is text, set it with `contentType`:

```ts
import { bartok, text } from "bartokjs";

const app = bartok().get("/links.csv", () =>
  text("slug,url\nbartok,https://github.com/bartokjs/bartokjs\n", {
    contentType: "text/csv",
  }),
);
```

## Redirects

A link shortener doesn't do much without redirects. Where Express has `res.redirect()`, a Bartok handler returns `redirect()`:

```ts
import { bartok, redirect, text } from "bartokjs";
import { findLink } from "./links.ts";

const app = bartok().get("/{slug}", async (ctx) => {
  const link = await findLink(ctx.params.slug);

  return link ? redirect(link.url) : text("No such link", { status: 404 });
});
```

Without a status, you get a 302. The `status` option sets a 301, a 303, a 307, or a 308: `redirect(link.url, { status: 301 })`.

A redirect is an empty response with a status and a `location` header, so it's a typed response like the others, and the route's type says that it can answer with a 302. `redirect()` also percent-encodes the characters that a header can't carry, such as a space or a letter outside ASCII: `redirect("/çay")` sends `/%C3%A7ay`. See [Redirects](../reference/responses.md#redirects) for the details.

## Why not a plain object?

When you write `json(link, { status: 200 })`, the status and the type of the body become a part of the route's type. The route in our first example is known to answer with either a 200 and a link, or a 404 and an error message. Nothing else.

That's what makes [the typed client](the-typed-client.md) possible: Code that calls your API can check the status and get the right type for the body, without you writing any of it down a second time. A plain object could tell TypeScript about the body, but not about the status or the content type.

It's also why these are called **typed responses**. Your object is still in there as it was, and it's serialized later. Hooks can make use of that, as you'll see in [Hooks](hooks.md#after-the-handler).

The client gets what `JSON.stringify` makes of your object. The `createdAt` of our link is a `Date` on the server and a string on the client. The typed client knows that too.

## Responses without a type

Not everything is JSON or text. You can return a Fetch API `Response` from a handler, which is handy when a library gives you one:

```ts
import { bartok } from "bartokjs";

const app = bartok().get("/avatar/{user}", (ctx) =>
  fetch(`https://avatars.example.com/${ctx.params.user}.png`),
);
```

For a body that you create piece by piece, there's `BartokResponse`. It takes a string, bytes, or an async iterable of bytes, so you can stream from a generator:

```ts
import { bartok, BartokResponse } from "bartokjs";
import { listLinks } from "./links.ts";

async function* csv() {
  const encoder = new TextEncoder();
  yield encoder.encode("slug,url\n");
  for (const link of await listLinks()) {
    yield encoder.encode(`${link.slug},${link.url}\n`);
  }
}

const app = bartok().get(
  "/export",
  () => new BartokResponse(csv(), { headers: { "content-type": "text/csv" } }),
);
```

These work, but Bartok only knows them as "some response". The typed client can't tell you what's in them, and `afterHandler` hooks don't see them. So use `json` and its siblings when you can.

Files have a helper of their own. See [Files](files.md).

## A response is for one request

It may be tempting to create a response once and return it for every request, especially for something like a 404 that never changes. But hooks can change the headers of a response before it's sent, so the cookie of one client could end up in the response for another. That's why Bartok refuses to send the same response twice, and answers with a 500.

If you want to reuse one, reuse a function that creates it:

```ts
import { bartok, json } from "bartokjs";
import { findLink } from "./links.ts";

const notFound = () => json({ error: "No such link" }, { status: 404 });

const app = bartok().get("/links/{id}", async (ctx) => {
  const link = await findLink(ctx.params.id);
  return link ? json(link) : notFound();
});
```

## Summary

1. A handler returns its response, or a promise of it.
2. `json`, `text`, `html`, and `empty` create typed responses. The status, the content type, and the type of the body become a part of the route's type.
3. The status and the headers are options. `redirect(url)` creates a redirect, with a 302 unless you set another status.
4. A `Response` or a `BartokResponse` works too, for what a library returns and for streams, but without a type.
5. Create a new response for each request.
