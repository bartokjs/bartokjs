# Writing a parser

In Fastify, you teach the server a new kind of body with `addContentTypeParser("text/csv", …)`, once for the whole instance. In Express, it's `express.text({ type: "text/csv" })` and a middleware of your own behind it that replaces `req.body`. Hono has no parsers, and the handler calls `c.req.text()`. In Bartok, a parser is a [chain](../guide/splitting-up-your-app.md#hooks-to-share) that puts `body` in the context, and it goes on the route, where [`parseJson()`](../guide/reading-the-request.md) goes.

You'll rarely write one from nothing. A codec covers a body in another format, and a chain that starts with `parseText()` or `parseBytes()` covers most of what's left. This page goes through those two first, and then reads a body by hand.

## Another format: a codec

When the body is a value written in something other than JSON (MessagePack, CBOR, YAML, CSV), all you have to write is how to decode the bytes into that value. That's a codec, and `parseEncoded()` makes a parser out of it:

```ts
import { bartok, json, parseEncoded } from "bartokjs";
import { defineCodec } from "bartokjs/client";
import { z } from "zod";

const csv = defineCodec({
  contentType: "text/csv",
  decode(body) {
    const text = new TextDecoder().decode(body).trim();
    const [header = "", ...rows] = text.split("\n");
    const names = header.split(",");

    return rows.map((row) => {
      const cells = row.split(",");
      if (cells.length !== names.length) throw new Error("A row is short");
      return Object.fromEntries(names.map((name, i) => [name, cells[i]]));
    });
  },
});

const NewLinks = z.array(z.object({ slug: z.string().min(3), url: z.url() }));

const app = bartok().post("/links/import", parseEncoded(csv, NewLinks), (ctx) =>
  json({ imported: ctx.body.length }),
);
```

Everything else is what `parseJson()` does. A body over 1 MiB is a 413, another content type is a 415, and rows that don't pass the schema are a 422. When `decode` throws, the client gets a 400 with the error name `invalidBody`. The options are the same too: `parseEncoded(csv, { schema: NewLinks, maxSize: 10 * 1024 * 1024 })`.

`defineCodec` comes from `bartokjs/client` because a codec works in both directions. Give it an `encode` as well, and the [typed client](../guide/the-typed-client.md#when-it-isnt-json) can send that format and read it, from the same object.

## Building on `parseText()`

A webhook is the usual case that a codec can't cover. The sender signs the body, so you need the text exactly as it was sent, a header, and a secret before you parse anything. `parseText()` gives you the text. A chain that uses it and then replaces `body` is a new parser:

```ts
import { createHmac, timingSafeEqual } from "node:crypto";
import { bartok, chain, fail, json, parseText, schema } from "bartokjs";
import { z } from "zod";

export function parseSigned(secret: string) {
  return chain()
    .use(parseText({ contentTypes: ["application/json"], maxSize: 64 * 1024 }))
    .derive("body", (ctx) => {
      const expected = createHmac("sha256", secret).update(ctx.body).digest();
      const given = Buffer.from(
        ctx.request.headers.get("x-signature") ?? "",
        "hex",
      );

      if (
        given.length !== expected.length ||
        !timingSafeEqual(given, expected)
      ) {
        return fail(ctx, "badSignature", 401);
      }

      try {
        return JSON.parse(ctx.body) as unknown;
      } catch {
        return fail(ctx, "invalidJson", 400);
      }
    });
}

const PaymentEvent = z.object({
  type: z.enum(["paid", "refunded"]),
  user: z.string(),
});

const app = bartok().post(
  "/hooks/payments",
  parseSigned("s3cret"),
  schema({ body: PaymentEvent }),
  (ctx) => json({ received: ctx.body.type }),
);
```

Inside the `derive`, `ctx.body` is the string that `parseText()` read. After it, `body` is what the function returned, because a key that's set again replaces the one before it, in the type too. The handler never sees the string.

You didn't write the size limit, the check of the content type, the 413 or the 415. They're `parseText()`'s, and so is the rule that a route has one parser: A second one on the same route is a type error.

The parser has no option for a schema, and it doesn't need one. Its `body` is `unknown`, and `schema({ body })` after it checks whatever a parser produced. That works with any parser, yours included.

## Reading the body yourself

What's left is a body that shouldn't be in memory at all, like an import of a few million links. For that you read the request yourself, and this is what there is to read it with:

- **`ctx.request.text(maxSize)`** reads the whole body as a string. It's always UTF-8.
- **`ctx.request.bytes(maxSize)`** reads the whole body as a `Uint8Array`.
- **`ctx.request.stream`** is an async iterable of `Uint8Array` chunks, as they arrive.

The first two take the limit as a required argument, so there's no way to forget it. `0` means no limit. When the body is larger, they throw a `RangeError`, and you can still respond after that. Both may return the value or a promise of it, depending on whether the platform has the body at hand already, and `await` takes care of either.

The stream has no limit. You count the bytes yourself.

A body can be read once. A second read throws a `TypeError`, whichever of the three it is.

If the client disconnects before the whole body has arrived, the read throws a `RequestAbortedError`. Let it through: Bartok [doesn't report it](../guide/errors.md#when-the-client-disconnects) as a bug.

Here's a parser that writes the body to a file as it arrives and gives the handler the path:

```ts
import { randomUUID } from "node:crypto";
import { createWriteStream, mkdirSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { bartok, chain, fail, json, type UnreadBody } from "bartokjs";

class TooLarge extends Error {}

async function* limited(stream: AsyncIterable<Uint8Array>, maxSize: number) {
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > maxSize) throw new TooLarge();
    yield chunk;
  }
}

export function parseToFile(options: { directory: string; maxSize: number }) {
  const { directory, maxSize } = options;
  mkdirSync(directory, { recursive: true });

  return chain<UnreadBody>().wrapDerive("body", async (ctx) => {
    const type = ctx.request.headers.get("content-type") ?? "";
    if (!/^text\/csv\s*(;|$)/i.test(type)) {
      return fail(ctx, "unsupportedMediaType", 415, { accepted: ["text/csv"] });
    }

    const path = join(directory, `${randomUUID()}.part`);
    const onCleanup = () => rm(path, { force: true });

    try {
      await pipeline(
        Readable.from(limited(ctx.request.stream, maxSize)),
        createWriteStream(path),
      );
    } catch (error) {
      await onCleanup();
      if (error instanceof TooLarge) {
        return fail(ctx, "payloadTooLarge", 413, { maxSize });
      }
      throw error;
    }

    return { value: { path }, onCleanup };
  });
}

const app = bartok().post(
  "/imports",
  parseToFile({ directory: "./imports", maxSize: 1024 ** 3 }),
  async (ctx) => {
    const id = randomUUID();
    await rename(ctx.body.path, join("./imports", `${id}.csv`));

    return json({ id }, { status: 202 });
  },
);
```

There are three things to look at.

**`chain<UnreadBody>()` says what the parser needs:** a context that has no `body` yet. That's what makes a second parser on the same route a type error, and Bartok's own parsers declare the same. The types can't see everything, so the `TypeError` of a second read is still there for what they miss.

**The parser reads the whole body before the handler runs.** It could have handed the stream to the handler and let it do the reading. But then a body that's too large would be found in the middle of the handler, where the only thing left to do is throw. This way the 413 is a response that the parser returns, with a name that the app's [error map](../guide/errors.md#errors-by-name) knows, and it's in the type of the route.

**`wrapDerive` is `derive` with a cleanup.** It returns the value together with an `onCleanup`, which runs when the request is over. Here it removes the file. If the handler has moved the file by then, there's nothing to remove, and that's how the handler keeps it. If the handler throws, or just doesn't want the file, it's gone. When the parser itself answers with an error, there's no value and no cleanup, so it removes the file before it returns.

Anything else that the stream throws is thrown again. The usual one is a client that disconnected in the middle of its upload. Bartok's own parsers do the same with it.

This parser needs a file system, so it's for Node, Bun, and Deno. The three ways of reading the body are the same on every platform.

## What the typed client sends

A route with `parseJson(NewLink)` tells the [typed client](../guide/the-typed-client.md) that it wants a `NewLink`, as JSON. The chain that provides `body` is also the one that says what a request has to send for it. The parser that we built on `parseText()` got that from `parseText()`. The one that reads the stream has declared nothing so far, and it does that with `takes()`:

```ts
import { chain, takes, type SentBytes, type UnreadBody } from "bartokjs";

export function parseToFile(options: { directory: string; maxSize: number }) {
  return chain<UnreadBody>()
    .use(takes<SentBytes, "text/csv">())
    .wrapDerive("body", async (ctx) => {
      // ...
      return { value: { path: "" } };
    });
}
```

The first type is what the client has to send, and the second is the content type that it's sent as. `SentBytes` is what `fetch` sends as it is: an `ArrayBuffer`, a view of one, or a `Blob`. For a parser that reads text, it would be `string`.

With that, the client knows the route:

```ts
const file = new Blob(["slug,url\n"]);

const result = await client.post("/imports", {
  body: file,
  contentType: "text/csv",
});
```

A string for `body` or another `contentType` is a type error. Nothing checks that your parser does take what it says, as nothing checks any type that Bartok is told.

## Behaving like the other parsers

An app's error map and its clients know Bartok's parsers. Yours fits in when it fails the way they do:

- **Use their error names**, with their details. `payloadTooLarge` (413) has `{ maxSize }`, `unsupportedMediaType` (415) has `{ accepted }`, a list of content types, and `invalidBody` (400) has `{ contentType }`. `invalidJson` (400) and a name of your own have none. `fail()` checks the details of the names that it knows.
- **Compare the content type without its parameters and in lower case.** `Text/CSV; charset=utf-8` is `text/csv`.
- **Decide what a request without a body is.** For Bartok's parsers it's an empty string or no bytes, whatever its content type, unless the method is `POST`. A `POST` has to say what it sends.
- **Take options as an object**, with `maxSize` in bytes and `0` for no limit.

## Good to know

`parseBody()`, which reads a body with the parser that takes its content type, accepts Bartok's own parsers only. Given one of yours, it throws when the app starts. A parser made with `parseEncoded()` is one of Bartok's, which is one more reason to start with a codec. For a parser that you read the body in yourself, look at the content type in your own function and read accordingly.

On some platforms, the whole body is in memory before your code runs. AWS Lambda is one. `text()` and `bytes()` still apply the limit there, so your API answers the same everywhere, but it's the platform's own limit that keeps a large body out of memory.

<!-- snippets
import { bartok, json } from "bartokjs";
import { createClient } from "bartokjs/client";
import { parseToFile } from "./parse-to-file.ts";
const app = bartok().post(
	"/imports",
	parseToFile({ directory: "./imports", maxSize: 1024 }),
	() => json({ id: "" }, { status: 202 }),
);
const client = createClient<typeof app>({ baseUrl: "http://localhost:3000" });
-->
