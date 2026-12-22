# The typed client

You renamed a field on the server, and the frontend found out in production. The usual answers are a schema that you write by hand and generate a client from, or tRPC, if you're willing to give up plain HTTP routes. Hono's `hc` and Elysia's Eden do it with types alone: The client is typed by the app, and nothing is generated. Bartok has one of those too. Since Bartok's routes say what they return, **the errors included**, its client knows more than most.

Here's the server that we'll call. It's the link shortener as the previous chapters left it:

```ts
import { bartok, empty, json, parseJson, schema } from "bartokjs";
import { z } from "zod";
import { createLink, findLink, listLinks } from "./links.ts";
import { NewLink } from "./schemas.ts";
import { findUser } from "./users.ts";

const Page = z.object({
  page: z.coerce.number().int().min(1).default(1),
});

export const app = bartok()
  .get("/health", () => json({ ok: true }))
  .derive("user", (ctx) => findUser(ctx.request) ?? empty({ status: 401 }))
  .get("/links", schema({ query: Page }), async (ctx) =>
    json({ page: ctx.query.page, links: await listLinks() }),
  )
  .get("/links/{id}", async (ctx) => {
    const link = await findLink(ctx.params.id);

    return link
      ? json(link)
      : json({ error: "link_not_found" }, { status: 404 });
  })
  .post("/links", parseJson(NewLink), async (ctx) =>
    json(await createLink(ctx.body), { status: 201 }),
  );
```

And the client:

```ts
import { createClient } from "bartokjs/client";
import type { app } from "./server.ts";

const client = createClient<typeof app>({
  baseUrl: "https://example.com",
});

const result = await client.get("/links/{id}", { params: { id: "42" } });

if (result.status === 200) {
  console.log(result.body.url);
} else if (result.status === 404) {
  console.log(result.body.error);
} else {
  console.log("Something else went wrong:", result.status);
}
```

**It's only a type.** `import type` brings in nothing from the server, so none of your server code ends up in the browser. The client doesn't have a list of your routes either. It builds each request from the pattern that you give it, and TypeScript makes sure that it's one of the server's.

## Calling a route

You call a route by its method and its pattern, the same string that the server has. Hono and Elysia turn the path into a chain of properties, like `client.links[":id"].$get()`. A string has one advantage: When you search your project for `"/links/{id}"`, you find the route and everyone who calls it.

What comes after depends on the route:

```ts
// The pattern has a parameter, so `params` is required
await client.get("/links/{id}", { params: { id: "42" } });

// The route has a parser, so `body` is what its schema takes
await client.post("/links", {
  body: { url: "https://bartok.dev", slug: "docs" },
});

// The route has a schema for its query
await client.get("/links", { query: { page: "2" } });
```

- **`params`** are encoded for you. An `id` of `a/b` is sent as `a%2Fb`.
- **`body`** is sent as JSON. Its type is what the schema accepts, which isn't always what the handler gets: A field with a default is optional here.
- **`query`** is typed as it's written in a URL. The server's schema turns `page` into a number, but what's sent is a string, so the client expects `"2"`.

All of it is checked. A typo in the pattern, a missing parameter, a `url` that's a number, a body for a route that doesn't take one: None of them compiles.

```ts
// @ts-expect-error: There's no such route
await client.get("/linx");

// @ts-expect-error: The url has to be a string
await client.post("/links", { body: { url: 42 } });
```

## Reading the result

The client doesn't throw for a 404 or a 500. A response is a result, whatever its status, and you get it back with four things in it: `status`, `body`, `contentType`, and `response`, which is the `Response` that `fetch` returned.

The `status` tells the responses of the route apart. Once you've checked it, the `body` has the type that goes with it:

```ts
const result = await client.get("/links/{id}", { params: { id: "42" } });

if (result.status === 200) {
  // { id: string; slug: string; url: string; createdAt: string }
  console.log(result.body.slug);
} else if (result.status === 404) {
  // { error: string }
  console.log(result.body.error);
} else if (result.status === 401) {
  // Nothing: The response is empty
  console.log("Sign in first");
}
```

Three things in there are worth a closer look.

**The 401 isn't in the handler.** It comes from the `derive` that looks for the user, a few lines above the route. A hook that responds adds its response to the type of every route behind it. `/health` comes before the hook, so its result has no 401. That's where returning your errors pays off: The client knows about each one, and about the routes it can come from.

**`createdAt` is a string.** It's a `Date` on the server, and JSON has no dates. The client's type is what arrives, not what was sent: Bartok maps the type of the value that you gave to `json()` to what `JSON.stringify` and `JSON.parse` make of it. A `Date` becomes a string, a `Map` or a `Set` becomes `{}`, and functions and `undefined` properties are dropped. To have a `Date` arrive, the two sides need a format other than JSON, and [there's a recipe for that](../recipes/dates-sets-and-other-things-json-loses.md).

That mapping is right for plain data, which is what most routes return. It isn't perfect, though, and it can't be, because what `JSON.stringify` does depends on things that a type doesn't say. A `number` can be `NaN` or `Infinity`, and both arrive as `null`. A getter of a class isn't sent, and an `Error` arrives as `{}`, but their properties are still in the client's type, because a type doesn't say which properties are an object's own. And an object can have more properties than its type names, and all of them are sent.

**There's always another branch.** After you've checked every status that the route declares, there's still one branch left. A proxy can answer with a 502, an older version of your server can answer with something else, and a bug is a 500. For those, the `body` is `unknown`.

The body is parsed when the response is JSON. For anything else, `body` is `undefined`, and you read it from `result.response` yourself, or give the client [a reader or a codec](#when-it-isnt-json) for it.

The promise only rejects when a request gets no response at all, like when the network is down. That's `fetch`'s own error, and it comes through as it is.

## When it isn't JSON

By itself, the client reads `application/json` and nothing else, and it sends a body as JSON, as a form, or as bytes. For any other content type, you need to tell it how to handle it. To read one, give it a reader:

```ts
import { bartok, empty, parseText, text } from "bartokjs";
import { createClient, readText, type ClientOptions } from "bartokjs/client";

let notice = "Back at noon";

const app = bartok()
  .get("/notice", () => text(notice))
  .put("/notice", parseText(), (ctx) => {
    notice = ctx.body;
    return empty();
  });

const options = {
  baseUrl: "https://example.com",
  readers: { "text/plain": readText },
} satisfies ClientOptions;

const client = createClient<typeof app, typeof options>(options);

const result = await client.get("/notice");

if (result.status === 200) {
  console.log(result.body.toUpperCase()); // A string, not undefined
}

await client.put("/notice", {
  body: "Back at one",
  contentType: "text/plain",
});
```

A reader is a function that takes the `Response` and returns the body, and the key is the content type that it reads. `readText` and `readBytes` come with the client.

**The type of the options is the second type argument.** The type of every `body` depends on what the client can read, so TypeScript has to know the readers. If you leave the argument out, the error says "Give the type of the options second".

**The `put` names its content type.** The type of `body` comes from the route's parser: a value that the schema accepts for `parseJson()`, a `FormData` or a `URLSearchParams` for `parseFormData()`, bytes for `parseBytes()`. The client can tell those apart by the value. It can't for a string, so a call to a route with `parseText()` must have a `contentType`, and leaving it out is a type error. One route is stricter: A webhook that reads JSON as text, with `parseText({ contentTypes: ["application/json"] })`, takes bytes and not a string, as in `body: new TextEncoder().encode(raw)`. The client would write a string of that type as JSON, with quotes around it.

Three more cases have a ready-made solution:

- **A stream of events.** `eventStreamReader()` is a reader for `text/event-stream`. It makes the body an async iterable of events, and it can reconnect when the stream breaks. See [Realtime](realtime.md#reading-the-stream-without-a-browser) for an example.
- **JSON under another content type**, like `application/problem+json`. That's `codecs: [jsonCodec("application/problem+json")]` in the options, and the body keeps the type that the route declares.
- **A format that the server and the client share**, like MessagePack, or one that keeps a `Date` a `Date`. That's a codec: an object that encodes and decodes a value, under a content type of its own. The server reads and writes bodies with it, and the client gets the same one in `codecs`. Unlike a reader, a codec also sends: A call that names the codec's content type has its body encoded with it. [Dates, sets, and other things that JSON loses](../recipes/dates-sets-and-other-things-json-loses.md) builds one with devalue, and [Writing a parser](../extending/writing-a-parser.md#another-format-a-codec) has one for CSV.

## Headers and other options

`headers` can be an object or a function. A function is called for each request, which is what you want for a token that changes:

```ts
import { createClient } from "bartokjs/client";
import type { app } from "./server.ts";

let token = "";

const client = createClient<typeof app>({
  baseUrl: "https://example.com",
  headers: () => ({ authorization: `Bearer ${token}` }),
});
```

You can also give it a `fetch` of your own. That's how the client calls your app [in a test](testing.md), without a server.

And if the server reads the query with [a parser of its own](reading-the-request.md#nested-queries-like-filterownerada), the client needs the matching `querySerializer`, so that it writes a query the way the server reads it.

## Summary

1. `createClient<typeof app>()` makes a client from the type of your app. No server code is imported.
2. A route is called by its method and pattern, with `params`, `body`, and `query` as the route defines them.
3. The result has a `status` and a `body`. Checking the status gives the body its type.
4. The responses of hooks are in the type too, for the routes behind them.
5. A response never throws. A status that the route doesn't declare has a body of `unknown`.
6. The client reads JSON by itself. A reader or a codec in its options covers any other content type, and the type of the options is the second type argument.

<!-- snippets
import { createClient } from "bartokjs/client";
import type { app } from "./server.ts";

const client = createClient<typeof app>({
  baseUrl: "https://example.com",
});
-->
