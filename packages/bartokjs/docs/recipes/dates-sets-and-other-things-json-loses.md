# Dates, sets, and other things that JSON loses

JSON has no dates. A `createdAt` leaves your server as a `Date` and arrives as a string. A `Set` arrives as `{}`, a `Map` too, and a `bigint` doesn't leave at all, because `JSON.stringify` throws. In Bartok's [typed client](../guide/the-typed-client.md), `body` has the type of what arrives, so `createdAt` is a `string` there.

If you've used tRPC, you know the usual answer as a "data transformer", which is mostly superjson. In Bartok it's a codec: an object that encodes and decodes a value, under a content type of its own. The server and the client import the same one.

## The codec

This one uses [devalue](https://github.com/sveltejs/devalue), which keeps dates, sets, maps, bigints, and repeated or cyclical references:

```ts
import { defineCodec } from "bartokjs/client";
import { parse, stringify } from "devalue";

export const rich = defineCodec({
  contentType: "application/vnd.devalue",
  encode: (value) => stringify(value),
  decode: (body) => parse(new TextDecoder().decode(body)) as unknown,
});
```

`encode` returns a string or bytes, and `decode` is given bytes. So a binary format like MessagePack or CBOR fits in the same three lines. The content type is yours to choose. It's how the two sides recognize the format, and nothing else has to know it.

## On the server

`encoded()` is `json()` for a codec, and `parseEncoded()` is `parseJson()`:

```ts
import { bartok, encoded, parseEncoded } from "bartokjs";
import { z } from "zod";
import { listLinks } from "./links.ts";
import { rich } from "./rich.ts";

const NewLink = z.object({
  url: z.url(),
  expiresAt: z.date().optional(),
});

export const app = bartok()
  .get("/links", async () => encoded(rich, await listLinks()))
  .post("/links", parseEncoded(rich, NewLink), (ctx) =>
    encoded(rich, { ...ctx.body, createdAt: new Date() }, { status: 201 }),
  );
```

Look at the schema. `expiresAt` is a `z.date()`, with no coercing from a string, because what the schema gets is what the codec read, and that's a `Date` already.

`parseEncoded()` has the limits and the errors of [`parseJson()`](../guide/reading-the-request.md#when-the-body-is-bad): a 413 for a body that's too large, a 415 for another content type, a 422 for one that doesn't pass the schema. A body that the codec can't read is a 400, by the name `invalidBody`.

## On the client

The client gets the codec in its options, and the type of the options as its second type argument:

```ts
import { createClient } from "bartokjs/client";
import { rich } from "./rich.ts";
import type { app } from "./server.ts";

const options = { baseUrl: "http://localhost:3000", codecs: [rich] };
const client = createClient<typeof app, typeof options>(options);

const result = await client.get("/links");

if (result.status === 200) {
  const first = result.body[0];
  console.log(first?.createdAt.getFullYear()); // A Date, in the type too
}

await client.post("/links", {
  body: { url: "https://example.com", expiresAt: new Date("2027-01-01") },
  contentType: "application/vnd.devalue",
});
```

The second type argument is there because the types depend on it. A response in a format that the client can't read has a `body` of `undefined`, and one that it can read has the type of the value as the server made it. TypeScript only knows which is which if it knows the codecs, and it tells you so when you leave the argument out.

## Offering JSON as well

Anybody who isn't your client gets something like `[[1],{"id":2,"createdAt":3},"1",["Date","2026-12-20T09:00:00.000Z"]]` from that route, which isn't pleasant with `curl`. A route can offer both, and let the `Accept` header decide. That's [`negotiate()`](content-negotiation.md):

```ts
import { bartok, encoded, json, negotiate } from "bartokjs";
import { listLinks } from "./links.ts";
import { rich } from "./rich.ts";

const app = bartok().get("/links", async (ctx) => {
  const links = await listLinks();

  return negotiate(ctx, {
    "application/json": () => json(links),
    "application/vnd.devalue": () => encoded(rich, links),
  });
});
```

A client that doesn't say what it wants gets the first, which is JSON here. Your client requests the other, with `headers: { accept: "application/vnd.devalue" }` in its options. The result then has both possibilities in its type, and `result.contentType` tells them apart: Once you've checked that it's `"application/vnd.devalue"`, `createdAt` is a `Date`.

For bodies, `parseBody(parseJson(NewLink), parseEncoded(rich, NewLink))` takes either. The JSON side needs a schema that makes a `Date` out of a string, of course.

## Good to know

- **What a codec reads is taken as it is.** `parseJson()` drops keys like `__proto__`. With a codec, that's the codec's job, so pick one that's safe for untrusted input. devalue refuses a body with a `__proto__` key, and the client gets the 400.
- **A proxy or a CDN sees a content type that it doesn't know.** Many of them decide by the content type what to compress. Check yours if the responses are large.
