# The typed client

`createClient` makes a client from the type of an app. It imports nothing of the server, only the type:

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

- **A route is called by its method and its pattern**, the same string that the server has, so a route is found by searching for it on either side.
- **Every method has a function**: `get`, `post`, `put`, `patch`, `delete`, `head` and `options`. For any other one, and where the method is a value of the program, **`request`** takes it first, written as the route has it: `client.request("PURGE", "/cache/{key}", { params: { key } })`.
- **`head` asks what answers a `HEAD` on the server**: the route for `HEAD` of the path, or else its `GET` route, with the options of that route. The `body` of the result is `undefined` whatever the content type says, and nothing reads the response; its headers are in `response`.
- **`params`** are needed when the pattern has any, and are encoded. **`body`** is what the route's parser takes, the input type of its schema, and is sent as JSON; a route without a parser takes none.
- **A body that is not JSON is sent as what it is**, for a route whose parser takes it: a `FormData` as `multipart/form-data` and a `URLSearchParams` as `application/x-www-form-urlencoded` (`parseFormData()`), and bytes as `application/octet-stream` (`parseBytes()`: an `ArrayBuffer`, a view of one, or a `Blob`, which may say its own type). Everything else is JSON, a string too.
- **`contentType` in a call says otherwise**, and the types ask for it where the body would not be sent right without it: `{ body: "Hello", contentType: "text/plain" }` for `parseText()` (which takes a `Blob` or bytes as well), `{ body: bytes, contentType: "image/png" }` for a parser that takes `image/*`, and the content type of a [codec](bodies-and-schemas.md#another-notation), which the client has to be given (below). A client that has the codec reads the responses of that type with it too. A route that reads JSON as a text, to check a signature over it (`parseText({ contentTypes: ["application/json"] })`), takes bytes alone, with the type said: `{ body: new TextEncoder().encode(raw), contentType: "application/json" }`, or a `Blob`. A string is not taken there, since the client writes a string that is named `application/json` as JSON, in quotes. JSON by another name (`application/merge-patch+json`) is such a type: its codec is `jsonCodec(type)`, and without it the client refuses to send a value as that, before anything is sent.
- **A route that takes more than one kind of body** (`parseBody()`) is called with any of them, each checked against what the route takes as that.
- **`query` is typed by the route's schema for it**, from the schema's input type: its keys, and which of them can be left out. A value is typed as it is written in a URL. A string stays what the schema says, with its literals (`sort?: "asc" | "desc"`), and so does an array of strings, which is written as a key that comes once for each value. Everything else is a string or an array of strings: the `limit` of `z.coerce.number()` is given as `"5"`, since that is what is sent. A key without a value is left out. A route without a schema for its query takes anything that `URLSearchParams` takes, or such an object.
- **For a server that reads the query with a parser of its own**, the client is given what writes it: `createClient<typeof app>({ querySerializer: stringify })`, with the `stringify` of `qs` for a server that has `queryParser(parse)`. It is given a query that is an object, and gives the query string without its `?`. An object in a query keeps its keys in the type, and without a serializer the client refuses to send one: there is no one way to write it.
- **The result is one of the route's responses, told apart by `status`**, with its `body` and its `contentType`, and `response` is the `Response` itself. A body is parsed when it is `application/json`. Anything else is left unread: `body` is `undefined`, in the type as well, and `await result.response.text()` reads it where it is wanted. A response without a body has `undefined` too, so a `null` is one that the server sent.
- **There is always a branch without a type.** A status that the route does not declare has a `body` of `unknown`: a 500, the answer of a proxy on the way, a 404 from another version of the server. A response is never thrown, whatever its status; a request that gets no response rejects, as `fetch` does.
- **For an app with hundreds of routes**, name its table first, which TypeScript checks faster: `interface Api extends RouteTable<typeof app> {}` and `createClient<Api>()`.

**What the client reads beside JSON is given to it**, as codecs and readers:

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

- **A codec** reads the responses of its content type, and their `body` keeps the type that the route says. `jsonCodec(type)` is one for JSON by another name, which the client does not take for JSON by itself. A codec that only writes reads nothing.
- **A reader** is a function that reads the responses of a content type, and their `body` has the type of what it returns. `readText` and `readBytes` are two, and `eventStreamReader()` is below.
- **The type of the options is given second.** What the client reads is in the type of every `body`, so readers and codecs are not taken without it: that is a type error, which says what to write.
- **A route that is called once** needs neither: its `body` is `undefined`, and `result.response` is there to read.

A reader of the program's own turns a response into anything: an error for a problem document, say.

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

- **The key is the content type** without its parameters and in lower case. A reader comes before a codec, and before the client's own way for JSON.
- **It is given the response unread, and the request**: its URL, what was given to `fetch` with it, and the `fetch` of the client. So a reader of a stream can ask again where the stream broke off.

**A stream of server-sent events** is read with `eventStreamReader()`, which makes its body the events:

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

- **It reads as a browser's `EventSource` does**: an event is a `message` unless it has a name, lines of data are joined, comments are passed over, an event without data is not given, and an ID stays until another is said.
- **Leaving the loop lets go of the connection**, and so does the `signal` of the call, which ends the loop with the error of the abort.
- **`reconnect`** asks again when a stream ends or breaks, with the same request and the last ID in `Last-Event-ID`, after the time that the stream said with `retry` (3 seconds until it does, or the option `retry`). It goes on until the server answers with a 204; another answer that is no event stream is an error, with the response as its `cause`. Without it the events end where the response ends.
- **The type is not there yet**: a route that answers with a stream does not say so in its type, so the `body` is `unknown` and the program says what it is.
