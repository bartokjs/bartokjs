# Reading the request

In Express, you add `express.json()` at the top of your app, and from then on `req.body` is `any`. In Hono, you call `await c.req.json()` in the handler and get whatever was sent, whatever its size and whatever its content type said. Hono 5 can check the body against a schema with `defineHandler()`, which is experimental, and which doesn't limit the body's size either. Fastify does more: It parses the body, limits its size, and checks it against a schema that you give to the route. Bartok works like Fastify here. **A parser goes on the route that needs it**, with a schema from the library you already use, and your handler gets the schema's output, with its type.

```ts
import { bartok, json, parseJson } from "bartokjs";
import { z } from "zod";
import { createLink } from "./links.ts";

const NewLink = z.object({
  url: z.url(),
  slug: z.string().min(3).max(40).optional(),
});

const app = bartok().post("/links", parseJson(NewLink), async (ctx) => {
  // ctx.body is { url: string; slug?: string }
  const link = await createLink(ctx.body);
  return json(link, { status: 201 });
});
```

`parseJson` reads the body, parses it, and puts it in the context as `ctx.body`. The schema can come from any library that follows [Standard Schema](https://standardschema.dev): Zod, Valibot, ArkType, and many others. Without a schema, `parseJson()` still parses, and `ctx.body` is `unknown`.

A route without a parser has no `ctx.body`, and TypeScript won't let you read it. The body isn't even read then, so a route that doesn't want one doesn't pay for it.

## Why the parser is on the route

A parser at the top of the app is one line, and here it's one for each route that takes a body. There are two reasons for that.

The first one is the type. What's in `ctx.body` depends on the schema, and the schema is different for each route. A parser that's given to the route can say what the handler gets.

The second one is that routes don't want the same thing. One takes JSON of a few hundred bytes, another takes a form with a file in it, and a webhook needs the body exactly as it was sent to check its signature. A body can only be read once, so whoever reads it first decides for everyone after.

If all your routes take JSON, you can still parse it in one place. `schema({ body })` checks what the parser left in `ctx.body`:

```ts
import { bartok, json, parseJson, schema } from "bartokjs";
import { createLink } from "./links.ts";
import { NewLink } from "./schemas.ts";

const app = bartok()
  .use(parseJson())
  .post("/links", schema({ body: NewLink }), async (ctx) =>
    json(await createLink(ctx.body), { status: 201 }),
  );
```

## When the body is bad

Your handler doesn't run unless the body is what you asked for. Here's what the client gets otherwise:

| What's wrong                              | Status |
| ----------------------------------------- | ------ |
| It's not valid JSON, or there's no body   | 400    |
| It's larger than 1 MiB                    | 413    |
| The content type isn't `application/json` | 415    |
| It's JSON, but it doesn't fit the schema  | 422    |

These responses are empty. [Errors](errors.md) shows how to give them a body that says what's wrong, in the shape that your API uses for its errors.

The limit is an option, and `0` turns it off. When you need options, the schema becomes one of them:

```ts
const app = bartok().post(
  "/links",
  parseJson({ schema: NewLink, maxSize: 16 * 1024 }),
  async (ctx) => json(await createLink(ctx.body), { status: 201 }),
);
```

`parseJson` does two more things that are easy to miss until they bite you:

- **The content type check keeps other sites out.** A form on somebody else's page can post to your route with the cookies of your user, but a form can't send `application/json`. A parser that takes JSON whatever the content type says has lost that protection.
- **Keys that can change a prototype are dropped**, like `__proto__`. Fastify refuses such a body with a 400. Express, Hono, and Elysia let it through.

## Parameters and the query

A parameter of the path is always a string, and the query hasn't been parsed yet. `schema` checks both, the same way:

```ts
import { bartok, json, schema } from "bartokjs";
import { z } from "zod";
import { countVisits } from "./links.ts";

const Visits = {
  params: z.object({ id: z.coerce.number().int() }),
  query: z.object({
    days: z.coerce.number().int().min(1).max(90).default(7),
  }),
};

const app = bartok().get("/links/{id}/visits", schema(Visits), async (ctx) => {
  const { id } = ctx.params; // A number now
  const { days } = ctx.query; // A number too, and 7 if it wasn't sent
  return json(await countVisits(id, days));
});
```

`/links/42/visits?days=30` gets you `42` and `30`, as numbers. `/links/abc/visits` and `/links/42/visits?days=0` get the client a 422, and your handler doesn't run.

The schema for the query is given an object with a string for each key. A key that comes more than once is an array of strings: `?tag=a&tag=b` is `{ tag: ["a", "b"] }`. So `?days=7&days=30` doesn't fit the schema above, and that's a 422 too. Bartok doesn't pick one of them for you.

### Where is `ctx.query`?

`req.query` in Express and `c.req.query()` in Hono are always there. In Bartok, `ctx.query` only exists after a schema has checked it. That takes some getting used to, so here's the reason.

The query is whatever somebody typed into the address bar. Every key can be missing, a string, or an array, and that's the actual type of `req.query.days`. You'd have to check it before you use it anyway. Most code doesn't, and breaks when a key comes twice. With a schema you write that check once, and what you get has the type you asked for.

When you really want one value without any of that, the raw query string is on the request:

```ts
const app = bartok().get("/search", (ctx) => {
  const query = new URLSearchParams(ctx.request.queryString);
  return text(`You searched for ${query.get("q")}`);
});
```

### Nested queries, like `filter[owner]=ada`

Bartok reads a query the way `URLSearchParams` does: flat, with brackets and dots as ordinary characters of a key. That's the one form that browsers, forms, and OpenAPI agree on. If your clients write nested queries, which is what Express 4 read by default and the `qs` library is known for, use another parser with `queryParser()`:

```ts
import { bartok, json, queryParser, schema } from "bartokjs";
import { parse } from "qs";
import { z } from "zod";

const Filter = z.object({
  filter: z.object({
    owner: z.string().optional(),
    tag: z.array(z.string()).default([]),
  }),
});

const app = bartok()
  .use(queryParser(parse))
  .get("/links", schema({ query: Filter }), (ctx) => json(ctx.query.filter));
```

`/links?filter[owner]=ada&filter[tag][]=docs` gives the handler `{ owner: "ada", tag: ["docs"] }`. The parser is given the query string and returns whatever the schema should see. It applies to the routes after it, like a hook, so it can be for the whole app, for a group, or for one route.

The [typed client](the-typed-client.md) has to write a query the way the server reads it, so it needs the matching serializer: `createClient<typeof app>({ querySerializer: stringify })`, with the `stringify` of `qs`.

## The request itself

`ctx.request` has the method, the path, the headers, and the address of the client:

```ts
const app = bartok().get("/whoami", (ctx) => {
  const { method, path, headers, remoteAddress } = ctx.request;
  const agent = headers.get("user-agent");

  return text(`${method} ${path} from ${remoteAddress} with ${agent}`);
});
```

`headers` works like the `Headers` of the Fetch API: `get`, `has`, and you can loop over it. `remoteAddress` is where the connection came from. If your app is behind a proxy, that's the proxy's address, until you [tell the server about it](the-server.md).

### Why it's not a Fetch `Request`

If you're coming from Hono or Elysia, you'd expect `ctx.request` to be a `Request`. It looks like one in places, but it isn't one, for two reasons.

A `Request` has to be made. Bun, Deno, and Cloudflare Workers hand you one, but Node doesn't, and building one for every request costs more than most handlers get out of it. They read the path and a header or two. So `ctx.request` gives you what the platform already has, and makes nothing until you ask.

The other reason is the body. `request.json()` reads as much as the client sends, and all of it goes into memory. On an edge platform that's probably fine, since the platform has limits of its own. A long-running server is another story. A client that keeps sending, out of malice or because of a bug, can use up the memory of the process. When it crashes, every other request that it was handling goes down with it. So here the body is read by a parser, and a parser has a limit unless you turn it off.

When a library wants a real `Request`, `ctx.request.toWebRequest()` makes one. And if the library is a whole handler of its own, like an auth library or a GraphQL server, you can [mount it](../recipes/mounting-a-fetch-handler.md).

## Forms and other bodies

JSON isn't the only thing a client sends. Each of these is used like `parseJson`, and puts what it read in `ctx.body`:

- **`parseFormData()`** reads what a `<form>` sends, with or without files, and gives you a `FormData`. It's imported from `bartokjs/forms`. [Files](files.md) has more on uploads.
- **`parseText()`** gives you the body as a string, and **`parseBytes()`** as a `Uint8Array`. That's what you need for a webhook whose signature is made from the exact bytes.
- **`parseBody()`** takes several parsers and uses the one that fits the content type, for a route that accepts both JSON and a form.

```ts
import { bartok, text } from "bartokjs";
import { parseFormData } from "bartokjs/forms";

const app = bartok().post("/links", parseFormData(), (ctx) => {
  const url = ctx.body.get("url");
  return text(`You sent ${String(url)}`);
});
```

Like `parseJson`, they limit the size and check the content type unless you tell them otherwise. For a kind of body that none of them reads, [Writing a parser](../extending/writing-a-parser.md) shows how to write one of your own.

## Summary

1. A parser, like `parseJson(schema)`, goes on the route. It reads the body, checks it, and gives the handler a typed `ctx.body`.
2. A bad body never reaches your handler. The client gets a 400, 413, 415, or 422.
3. `schema({ params, query })` does the same for the path's parameters and the query. There's no `ctx.query` without it.
4. `ctx.request` has the method, path, headers, and client address. It's not a Fetch `Request`, but it can make one.
5. `parseFormData`, `parseText`, `parseBytes`, and `parseBody` read bodies that aren't JSON.

<!-- snippets
import { bartok, json, parseJson, text } from "bartokjs";
import { z } from "zod";
import { createLink } from "./links.ts";

const NewLink = z.object({
  url: z.url(),
  slug: z.string().min(3).max(40).optional(),
});
-->
