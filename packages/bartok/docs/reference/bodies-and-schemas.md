# Bodies and schemas

`parseJson()` reads a JSON body and puts it in the context as `body`. It accepts a body of up to 1 MiB (`maxSize`), requires a JSON content type on the request, and drops the keys that could cause prototype pollution (`__proto__`, and a `constructor` with a `prototype`).

With a schema, `ctx.body` is the schema's output, with its type. Any library that implements [Standard Schema](https://standardschema.dev) works: Zod, Valibot, and ArkType, for example.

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

`schema({ body, query, params })` validates parts of a request, and replaces them in the context with the schemas' outputs:

- **`params`** validates the pattern's parameters, which are strings.
- **`body`** validates `ctx.body`, so a parser has to come before it. When the parser is in the route's own chain, pass the schema to the parser instead, as above.
- **`query` validates the query as an object.** A key that occurs once has a string, and a key that occurs more than once has an array of strings: `?tag=a&tag=b&limit=5` is `{ tag: ["a", "b"], limit: "5" }`.

A fourth option, `response`, validates nothing: It declares what the route's handler returns. [Declaring responses](declaring-responses.md) describes it.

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

A browser's form, `URLSearchParams`, and OpenAPI (the `form` style, exploded) all write the query in this format, and it's the only format that they agree on. A key that should have one value but occurs twice doesn't match its schema, so the response is a 422. Taking the last value would hide the mistake. Brackets and dots in a key are part of the key. `parseQuery()` is the function that does this parsing, and you can call it yourself.

**To use another query parser**, name it with `queryParser()`. It applies to the routes that come after it, as a hook does: in an app to the app's routes, in a group to the group's routes, and in a route's own chain to that route. The last one wins. The parser is given the query string without its `?`:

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

A handler without a schema reads `ctx.request.queryString`, and parses it with `parseQuery()` or `URLSearchParams`. There's no `ctx.query` without a schema, so there's never an unvalidated one.

**A parser that depends on the schema** is a plugin. A route's schemas are in its meta (`routeSchemas`), so a [route hook](route-hooks.md) can create a parser for each route from the route's schema. It does that once, when the handler is created:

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

A route that names a query parser in its own chain keeps that parser.

An invalid request gets a named error: `invalidJson` (400), `payloadTooLarge` (413), `unsupportedMediaType` (415), or `schemaMismatch` (422). Each one is an empty response with that status until an error map defines its response.

A route's type has the bodies that the route accepts, **by content type**, for the [typed client](the-typed-client.md). For `parseJson()`, that's the input type of the parser's schema as `application/json`. The sections below describe it for the other parsers.

## Bodies that aren't JSON

`parseText()` puts the body in the context as a string, and `parseBytes()` puts it there as a `Uint8Array`. Both accept a body of up to 1 MiB (`maxSize`) and check its content type: `text/plain` for `parseText()` and `application/octet-stream` for `parseBytes()`, unless `contentTypes` names others.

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

- **Every parser takes `contentTypes`, a list**, including `parseJson()`. An entry is a media type without its parameters (`text/csv`), every subtype of a type (`image/*`), or `*` for any type. `*` also accepts a request without a `Content-Type` header.
- **Text is decoded as UTF-8**, whatever `charset` the request names, and a byte order mark at its start is removed. This is the same on every runtime.
- **A request without a body** results in `""` or an empty `Uint8Array`, whatever its content type, unless it's a `POST`.
- **The content type check of `parseText()` doesn't protect against cross-site requests**, because a form on any page can post `text/plain`. The check of `parseJson()` does, because a form can't send `application/json`. [`csrf()`](csrf.md) protects a route whatever the content type is.
- **A body that's too large for memory** can be read from `request.stream` without a parser, or sent as a form with a [storage](forms.md#the-storage-interface).

## More than one content type

A request's body can only be read once, so a route has one parser. `parseBody()` combines several parsers into one: It reads the body with the parser that accepts the body's content type.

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

- **Each parser keeps its own options, limits, and schema.** Pass the parsers as you'd create them for a route: `parseJson()`, `parseFormData()`, `parseText()`, `parseBytes()`, or `parseEncoded()`.
- **The type of `ctx.body` is the union of their outputs.** When two schemas have the same output, as above, the handler doesn't need to know which format was sent. Otherwise, distinguish the bodies by their class (`ctx.body instanceof FormData`) or by a property that the schemas add.
- **When two parsers accept the same content type, the first one reads the body.** The first parser also handles a request whose content type none of them accepts. It responds as it would by itself: with `unsupportedMediaType` (415), whose details name the content types of all the parsers, or with its own result for a request without a body.
- **A route that accepts a form is open to forms on other sites.** A JSON parser by itself rejects them, because a form can't send `application/json`. Combined with a form parser, it doesn't: The route is as open as any route that accepts a form. [`csrf()`](csrf.md) protects both.
- **`schema({ body })` after it** validates the output of whichever parser read the body. That's useful for an app that has one parser for all of its routes.

## Codecs

A codec is a serialization format that takes the place of JSON: MessagePack, CBOR, or a format that keeps a `Date` a `Date`. You define it as a single object, in a file that the server and the client both import:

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

- **`parseEncoded(codec, schema?)`** is the codec's counterpart of `parseJson()`. The size limit (`maxSize`), the content type check, the handling of a request without a body, and the schema all work as they do there. When the codec throws for a body, the result is the error `invalidBody` (400). The codec's output is used as it is, so dropping the keys that could cause prototype pollution is the codec's job.
- **`encoded(codec, value, options?)`** is the codec's counterpart of `json()`: It creates a typed response with the codec's content type. For the typed client, the body has the value's type unchanged, because Bartok can't know how a codec's format changes a value.
- **A route that accepts JSON as well** combines both parsers: `parseBody(parseJson(NewEvent), parseEncoded(msgpack, NewEvent))`.
- **You can leave out `encode` or `decode`** in a program that only reads or only writes. A codec that only has `decode` works as a parser for any content type that Bartok has no parser for.
