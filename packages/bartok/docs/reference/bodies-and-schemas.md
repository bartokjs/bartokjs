# Bodies and schemas

`parseJson()` reads a JSON body and puts it in the context as `body`. It takes a body of 1 MiB at most (`maxSize`), wants the request to say that it is JSON, and leaves out keys that could change a prototype (`__proto__`, and a `constructor` with a `prototype`).

With a schema, `ctx.body` is what the schema gives, with its type. Any library that follows [Standard Schema](https://standardschema.dev) will do: Zod, Valibot, ArkType.

```ts
import { bartok, json, parseJson, schema } from "bartokjs";
import { z } from "zod";

const NewNote = z.object({
  title: z.string().min(1).max(200),
  body: z.string(),
});
const NoteId = z.object({ id: z.coerce.number().int() });

const app = bartok()
  .post("/notes", parseJson(NewNote), (ctx) =>
    json(createNote(ctx.body), { status: 201 }),
  )
  .get(
    "/notes/{id}",
    schema({ params: NoteId }),
    (ctx) => json(getNote(ctx.params.id)), // a number now
  );
```

`schema({ body, query, params })` checks parts of a request and replaces them in the context by what the schemas give:

- **`params`** is given the parameters of the pattern, which are strings.
- **`body`** is given `ctx.body`, so a parser comes before it. Where the parser is given to the route, hand the schema to the parser as above.
- **`query` is given the query as an object**: a string for a key that comes once, and an array of strings for a key that comes more than once (`?tag=a&tag=b&limit=5` is `{ tag: ["a", "b"], limit: "5" }`).

```ts
const Page = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  // One tag comes as a string, two as an array.
  tag: z
    .union([z.string(), z.array(z.string())])
    .transform((tag) => [tag].flat())
    .default([]),
});

app.get("/notes", schema({ query: Page }), (ctx) =>
  json(listNotes(ctx.query.limit, ctx.query.tag)),
);
```

That is the form that a form of a browser, `URLSearchParams` and OpenAPI (the style `form`, exploded) all write, and the only one that they agree on. So a key that is to be one value and comes twice does not fit its schema, and is a 422, where taking the last one would say nothing. Brackets and dots in a key are part of the key, and `parseQuery()` is the function by itself.

**Another parser** is named with `queryParser()`, for the routes that come after it, as a hook is: in an app for its routes, in a group for the group's, in the chain of one route for that route, and the last one counts. It is given the query string without its `?`:

```ts
import { parse } from "qs";

const app = bartok()
  .use(queryParser(parse)) // filter[status]=open, for these routes
  .get("/notes", schema({ query: Filter }), listNotes)
  // The string as it came, for this one.
  .get(
    "/search",
    queryParser((raw) => raw),
    schema({ query: Raw }),
    search,
  );
```

A handler without a schema has `ctx.request.queryString`, and `parseQuery()` or `URLSearchParams` for it: there is no `ctx.query` that nothing has checked.

**A parser that goes by the schema** is a plugin. The schemas of a route are in its meta (`routeSchemas`), so a [route hook](route-hooks.md) can make a parser for each route of what its schema says, once, when the handler is made:

```ts
const bySchema = chain().onRoutesResolved(({ routes, use }) => {
  for (const route of routes) {
    const query = routeSchemas.get(route).query;
    if (!query) continue;

    // What can be read of a schema is its library's to say.
    const arrays = arrayKeysOf(query);
    use(
      route,
      queryParser((raw) => {
        const parsed = parseQuery(raw);
        for (const key of arrays) parsed[key] = [parsed[key] ?? []].flat();
        return parsed;
      }),
    );
  }
});

const app = bartok().use(bySchema); // One tag is ["a"] where the schema has an array
```

A route that names a parser itself still has its own.

What does not fit is answered with an error by name: `invalidJson` (400), `payloadTooLarge` (413), `unsupportedMediaType` (415), `schemaMismatch` (422). Each is an empty response with that status until an error map says what it looks like.

A route's type says what it takes, **by content type**, for the [typed client](the-typed-client.md): the input type of the parser's schema as `application/json` here, and for the other parsers what the sections below say.

## A body that is not JSON

`parseText()` puts the body in the context as a string, and `parseBytes()` as a `Uint8Array`. Both take a body of 1 MiB at most (`maxSize`) and check its content type: `text/plain` for a text and `application/octet-stream` for bytes, unless `contentTypes` names others.

```ts
import { bartok, empty, json, parseBytes, parseText } from "bartokjs";

const app = bartok()
  .put(
    "/avatars/{id}",
    parseBytes({ contentTypes: ["image/*"], maxSize: 256 * 1024 }),
    (ctx) => json(saveAvatar(ctx.params.id, ctx.body)),
  )
  // The body as it was sent, for a signature that is made of it.
  .post(
    "/webhook",
    parseText({ contentTypes: ["application/json"] }),
    (ctx) => {
      if (!signed(ctx.body, ctx.request.headers.get("x-signature"))) {
        return empty({ status: 401 });
      }
      return json(received(JSON.parse(ctx.body)));
    },
  );
```

- **`contentTypes` is a list for every parser**, `parseJson()` too: a type without its parameters (`text/csv`), every subtype of a type (`image/*`), or `*` for anything, which also takes a request that does not say what it sends.
- **A text is UTF-8**, whatever `charset` the request names, and a byte order mark at its start is left out, on every runtime.
- **A request without a body** gives `""` or no bytes whatever its content type, unless it is a `POST`.
- **Checking the type of a text keeps no other site out**: a form on any page can post `text/plain`. For JSON it does, since a form cannot send `application/json`. What keeps them out whatever is sent is [`csrf()`](csrf.md).
- **A body that is too large for memory** is read from `request.stream` without a parser, or sent as a form with a [storage](forms.md#a-storage).

## More than one kind of body

A request's body can be read once, so a route has one parser. `parseBody()` is one parser made of several: it reads the body with the one that takes its content type.

```ts
import { bartok, json, parseBody, parseJson } from "bartokjs";
import { parseFormData } from "bartokjs/multipart";

app.post(
  "/articles",
  parseBody(
    parseJson(NewArticle),
    parseFormData({ schema: NewArticleForm, files: ["cover"] }),
  ),
  (ctx) => json(createArticle(ctx.body), { status: 201 }),
);
```

- **Each parser keeps its own options, limits and schema.** It is given parsers as they are made: `parseJson()`, `parseFormData()`, `parseText()`, `parseBytes()`, `parseEncoded()`.
- **`ctx.body` is what any of them gives.** Two schemas that give the same thing, as above, leave a handler that need not know what was sent. Otherwise the body is told apart by what it is (`ctx.body instanceof FormData`) or by what the schemas put in it.
- **A content type that two of them take is read by the first**, and a request whose content type none of them takes is left to the first as well. It answers as it does alone: with `unsupportedMediaType` (415), whose details name the content types of all of them, or with what it makes of a request without a body.
- **A route that takes a form is open to a form of another site.** A parser for JSON alone keeps one out, since a form cannot send `application/json`. Beside a parser for forms it does not: such a route is as open as a route that takes a form. [`csrf()`](csrf.md) closes both.
- **`schema({ body })` after it** checks what any of them gave, which is for an app that has one parser for all its routes.

## Another notation

A codec is another notation for what JSON is the usual one for: MessagePack, CBOR, one that keeps a `Date` a `Date`. It is one object, in a file that the server and the client both import:

```ts
import { defineCodec } from "bartokjs/client";
import { decode, encode } from "@msgpack/msgpack";

export const msgpack = defineCodec({
  contentType: "application/msgpack",
  encode: (value) => encode(value), // a string or bytes
  decode: (body) => decode(body), // from bytes
});
```

```ts
import { encoded, parseEncoded } from "bartokjs";

app.post("/events", parseEncoded(msgpack, NewEvent), (ctx) =>
  encoded(msgpack, record(ctx.body), { status: 201 }),
);
```

- **`parseEncoded(codec, schema?)`** is `parseJson()` for that notation: the size limit (`maxSize`), the content type, a request without a body, and the schema are as they are there. What the codec throws for a body is the error `invalidBody` (400). What it gives is taken as it is: keys that could change a prototype are the codec's to leave out.
- **`encoded(codec, value, options?)`** is `json()` for it: a typed response with the codec's content type. For the typed client its body has the type of the value as it is, since what a notation does to a value is not known of a codec.
- **A route that takes JSON as well** has both: `parseBody(parseJson(NewEvent), parseEncoded(msgpack, NewEvent))`.
- **Either half can be left out**, by a program that only reads or only writes. A codec with `decode` alone is a parser for any content type that has none here.
