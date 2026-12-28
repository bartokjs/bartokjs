# The typed client

`createClient` creates a client from the type of an app. It only imports the app's type, and none of the server's code:

```ts
import { createClient } from "bartokjs/client";
import type { app } from "./server.ts";

const client = createClient<typeof app>({
  baseUrl: "https://example.com",
  headers: () => ({ authorization: `Bearer ${token}` }),
});

const result = await client.get("/notes/{id}", { params: { id: "7" } });

if (result.status === 200) {
  show(result.body); // the type of what the route gives json()
} else if (result.status === 404) {
  showNotFound(result.body.id);
} else {
  throw new Error(`Unexpected answer: ${result.status}`);
}
```

- **You call a route by its method and its pattern**, which is the same string that the server has. A search for that string finds the route on both sides.
- **Every common method has a function**: `get`, `post`, `put`, `patch`, `delete`, `head`, and `options`. For any other method, or when the method is a variable, use **`request`**. It takes the method first, written as the route has it: `client.request("PURGE", "/cache/{key}", { params: { key } })`.
- **`head` calls the route that responds to a `HEAD` request on the server**: the path's `HEAD` route, or its `GET` route when it has none, with that route's options. The `body` of the result is `undefined` whatever the content type is, and the client doesn't read the response. Its headers are in `response`.
- **`params`** is required when the pattern has parameters, and the client encodes the values. **`body`** has the type that the route's parser accepts, which is the input type of its schema, and it's sent as JSON. A route without a parser doesn't accept a body.
- **A body that isn't JSON is sent in its own format**, for a route whose parser accepts it. A `FormData` is sent as `multipart/form-data` and a `URLSearchParams` as `application/x-www-form-urlencoded`, both for `parseFormData()`. Bytes are sent as `application/octet-stream`, for `parseBytes()`: an `ArrayBuffer`, a view of one, or a `Blob`, which can have its own type. Everything else is sent as JSON, including a string.
- **`contentType` in a call overrides the default**, and the types require it where the body wouldn't be sent correctly without it:
  - `{ body: "Hello", contentType: "text/plain" }` for `parseText()`, which accepts a `Blob` or bytes as well.
  - `{ body: bytes, contentType: "image/png" }` for a parser that accepts `image/*`.
  - The content type of a [codec](bodies-and-schemas.md#codecs), which you have to give to the client (see below). A client that has the codec also reads the responses of that type with it.

  A route that reads JSON as text, to verify a signature over it (`parseText({ contentTypes: ["application/json"] })`), only accepts bytes, with the content type given: `{ body: new TextEncoder().encode(raw), contentType: "application/json" }`, or a `Blob`. It doesn't accept a string, because the client serializes a string whose content type is `application/json` as JSON, with quotes around it. JSON under another content type (`application/merge-patch+json`) needs a codec too: Its codec is `jsonCodec(type)`, and without it the client refuses to send a value as that type, before anything is sent.

- **A route that accepts more than one kind of body** (`parseBody()`) can be called with any of them. Each one is checked against what the route accepts for that kind.
- **`query` is typed by the route's query schema**, from the schema's input type: its keys, and which of them are optional. A value has the type that it has when it's written in a URL. A string keeps the schema's type, with its literals (`sort?: "asc" | "desc"`). So does an array of strings, which is written as one key that's repeated for each value. Everything else is a string or an array of strings: The `limit` of `z.coerce.number()` is given as `"5"`, because that's what is sent. A key without a value is omitted. A route without a query schema accepts anything that the `URLSearchParams` constructor accepts, or a `URLSearchParams` object.
- **For a server that parses the query with its own parser**, give the client the matching serializer: `createClient<typeof app>({ querySerializer: stringify })`, with the `stringify` of `qs` for a server that has `queryParser(parse)`. The serializer receives a query that's an object, and returns the query string without its `?`. An object inside a query keeps its keys in the type. Without a serializer, the client refuses to send one, because there's no single way to write it.
- **The result is one of the route's responses, and `status` tells them apart.** Each one has its `body` and its `contentType`, and `response` is the `Response` itself. The client parses a body when its content type is `application/json`. It leaves any other body unread: `body` is `undefined`, in the type as well, and you can read it with `await result.response.text()` when you need it. A response without a body has `undefined` too, so a `null` body is a `null` that the server sent.
- **There's always an untyped branch.** For a status that the route doesn't declare, `body` is `unknown`: a 500, a response from a proxy on the way, a 404 from another version of the server. A type error names this branch by the statuses that the route declares: `ResultOtherThan<200 | 404>` is a result with any status other than 200 and 404. The client never throws a response, whatever its status. A request that gets no response rejects, as it does with `fetch`.
- **For an app with hundreds of routes**, name its route table first, because TypeScript checks a named interface faster: `interface Api extends RouteTable<typeof app> {}` and `createClient<Api>()`.

**To read anything other than JSON, give the client codecs and readers:**

```ts
import {
  createClient,
  jsonCodec,
  readText,
  type ClientOptions,
} from "bartokjs/client";
import { msgpack } from "./codecs.ts";

const options = {
  codecs: [msgpack, jsonCodec("application/problem+json")],
  readers: { "text/plain": readText, "text/csv": readText },
} satisfies ClientOptions;

const client = createClient<typeof app, typeof options>({
  ...options,
  baseUrl: "https://example.com",
});
```

- **A codec** reads the responses of its content type, and their `body` keeps the type that the route declares. `jsonCodec(type)` is a codec for JSON under another content type, which the client doesn't treat as JSON by itself. A codec that only writes doesn't read any response.
- **A reader** is a function that reads the responses of one content type, and their `body` has the reader's return type. `readText` and `readBytes` are two readers, and `eventStreamReader()` is described below.
- **Pass the type of the options as the second type argument.** The readers and codecs determine the type of every `body`, so the client doesn't accept them without that type argument. You get a type error that says what to write.
- **For a route that you call once**, you need neither a codec nor a reader. Its `body` is `undefined`, and you can read `result.response` yourself.

A reader that you write can turn a response into anything, for example a problem document into an error:

```ts
const options = {
  readers: {
    "application/problem+json": async (response: Response) =>
      new ProblemError(await response.json()),
  },
} satisfies ClientOptions;

const client = createClient<typeof app, typeof options>(options);

const result = await client.get("/notes/{id}", { params: { id: "7" } });
if (result.status === 404) throw result.body; // a ProblemError
```

- **The key is the content type**, without its parameters and in lowercase. A reader takes precedence over a codec, and over the client's own handling of JSON.
- **A reader receives the unread response, and the request**: its URL, the options that were passed to `fetch` with it, and the client's `fetch`. So a reader of a stream can send the request again from where the stream broke off.

**To read a stream of server-sent events**, use `eventStreamReader()`. The `body` of the result is then the stream of events:

```ts
import {
  createClient,
  eventStreamReader,
  type ClientOptions,
  type EventStream,
} from "bartokjs/client";

const options = {
  readers: { "text/event-stream": eventStreamReader({ reconnect: true }) },
} satisfies ClientOptions;

const client = createClient<typeof app, typeof options>(options);

const { body } = await client.get("/clock");
for await (const event of body as EventStream) {
  console.log(event.event, event.data, event.lastEventId);
}
```

- **It parses the stream as a browser's `EventSource` does.** An event's type is `message` unless it has a name, lines of data are joined, comments are skipped, an event without data isn't delivered, and an ID stays in effect until the stream sends another one.
- **Leaving the loop closes the connection.** So does the `signal` of the call, which ends the loop with the abort's error.
- **`reconnect`** sends the same request again when a stream ends or breaks, with the last ID in `Last-Event-ID`. It waits for the delay that the stream set with `retry` first (3 seconds until the stream sets one, or the `retry` option). It keeps reconnecting until the server responds with a 204. Any other response that isn't an event stream is an error, with the response as its `cause`. Without `reconnect`, the events end where the response ends.
- **The events aren't typed yet.** A route that responds with a stream doesn't say so in its type, so `body` is `unknown`, and you have to cast it.
