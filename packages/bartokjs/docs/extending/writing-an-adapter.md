# Writing an adapter

An adapter stands between a platform and your app. It makes a request out of whatever the platform hands over, calls the app's handler, and turns what comes back into what the platform wants. A Hono app is a function from a Fetch `Request` to a `Response`, so on a platform that speaks Fetch there's nothing to adapt, and everywhere else an adapter converts to and from those two. A Bartok app [doesn't take a Fetch `Request`](../guide/reading-the-request.md#why-its-not-a-fetch-request). Its adapters each have a request class of their own, which reads from what the platform gave and makes nothing that nobody asks for.

Bartok comes with adapters for Node, Bun, Deno, Cloudflare Workers, Fastly Compute, AWS Lambda, and Azure Functions, and with one for anything that speaks the Fetch API. So you'll rarely write one from nothing. This page starts with the two cases that look like they need a new adapter and don't.

## A platform that speaks Fetch

If the platform calls a function with a `Request` and expects a `Response`, `createFetchHandler` is the adapter. What platforms differ in is the second argument, and the options are for that:

```ts
import { bartok, text } from "bartokjs";
import { createFetchHandler } from "bartokjs/fetch";

interface PlatformContext {
  ip: string;
  waitUntil(promise: Promise<unknown>): void;
}

const app = bartok().get("/", (ctx) =>
  text(`Hello, ${ctx.request.remoteAddress}`),
);

export default createFetchHandler(app, {
  remoteAddress: (_request, context: PlatformContext) => context.ip,
});
```

A `Request` doesn't say who sent it, so `remoteAddress` is `null` unless you say where the platform keeps it. When the second argument has a `waitUntil`, as it does on most platforms of this kind, `ctx.request.waitUntil()` goes there without being told. The whole argument is in the handler's reach as `ctx.request.adapter.platform`.

Some platforms run your function in front of something else, like a site of static files, and take "no response" for "carry on". There, give it an `onNoRoute` that returns nothing: `createFetchHandler(handler, { onNoRoute: () => undefined })`. A request that no route of the app takes is then the platform's again.

## A server that takes Node's `(req, res)`

If what you have is a server or a tool that takes Express or Connect middleware, `createNodeMiddleware` is the adapter. Vite's development server is one of those, and so is a plain `node:http` server with a few lines around it:

```ts
import { createServer } from "node:http";
import { bartok, text } from "bartokjs";
import { createNodeMiddleware } from "bartokjs/node";

const app = bartok().get("/", () => text("Hello"));
const middleware = createNodeMiddleware(app);

const server = createServer((req, res) => {
  middleware(req, res, (error?: unknown) => {
    res.statusCode = error ? 500 : 404;
    res.end("Not one of the app's");
  });
});

server.listen(3000);
```

A request that no route takes goes to `next()` with nothing written, and an error that nothing handled goes to `next(error)`.

## An adapter from nothing

What's left is a platform that speaks neither. Say the app runs inside a desktop program, and the requests don't come over HTTP at all. They're messages from a window:

<!-- snippet: skip -->

```ts
export interface IncomingMessage {
  method: string;
  /** The path and the query string, like `/links?page=2` */
  target: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface OutgoingMessage {
  status: number;
  headers: [name: string, value: string][];
  body: string;
}
```

An adapter for that has three parts: a request, a call of the handler, and a writer for the response.

### The request

The request is a class that implements `BartokRequest`. It's the longest part, and most of it is short answers to simple questions:

```ts
import type {
  BartokRequest,
  BaseContext,
  Handler,
  SerializedResponse,
} from "bartokjs";
import {
  HANDLER,
  isValidHost,
  parseRewriteTarget,
  printError,
} from "bartokjs/adapter";
import type { IncomingMessage } from "./messages.ts";

export type AnyHandler = Handler<BaseContext, SerializedResponse, any>;

declare module "bartokjs" {
  interface Adapters {
    message: { name: "message"; message: IncomingMessage };
  }
}

export class MessageRequest implements BartokRequest {
  readonly #message: IncomingMessage;
  readonly #handler: AnyHandler;
  readonly #pending: Promise<unknown>[];
  #path: string;
  #bodyUsed = false;

  readonly headers: Headers;
  readonly originalPath: string;
  readonly queryString: string;
  readonly scheme = "https";
  readonly remoteAddress = null;
  readonly aborted = false;
  readonly abortSignal = undefined;
  readonly closingSignal = undefined;

  constructor(
    message: IncomingMessage,
    handler: AnyHandler,
    pending: Promise<unknown>[],
    path: string,
    queryString: string,
  ) {
    this.#message = message;
    this.#handler = handler;
    this.#pending = pending;
    this.#path = this.originalPath = path;
    this.queryString = queryString;
    this.headers = new Headers(message.headers);
  }

  get [HANDLER]() {
    return this.#handler;
  }

  get adapter() {
    return { name: "message" as const, message: this.#message };
  }

  get method() {
    return this.#message.method;
  }

  get path() {
    return this.#path;
  }

  rewrite(path: string) {
    this.#path = parseRewriteTarget(path);
  }

  get rawHost() {
    return this.headers.get("host") ?? "localhost";
  }

  toURL() {
    return isValidHost(this.rawHost)
      ? new URL(
          `${this.scheme}://${this.rawHost}${this.#path}${this.queryString}`,
        )
      : null;
  }

  get bodyUsed() {
    return this.#bodyUsed;
  }

  bytes(maxSize: number) {
    if (this.#bodyUsed) throw new TypeError("Body already used");
    this.#bodyUsed = true;

    const bytes = new TextEncoder().encode(this.#message.body ?? "");
    if (maxSize && bytes.length > maxSize) {
      throw new RangeError("Max size exceeded");
    }
    return bytes;
  }

  text(maxSize: number) {
    return new TextDecoder().decode(this.bytes(maxSize));
  }

  get stream() {
    const bytes = this.bytes(0);
    return (async function* () {
      yield bytes;
    })();
  }

  toWebRequest(path = this.#path) {
    const hasBody = this.method !== "GET" && this.method !== "HEAD";
    return new Request(
      `${this.scheme}://${this.rawHost}${path}${this.queryString}`,
      {
        method: this.method,
        headers: this.headers,
        body: hasBody ? this.bytes(0) : undefined,
      },
    );
  }

  waitUntil(promise: Promise<unknown>) {
    this.#pending.push(promise.catch((error) => this.reportError(error)));
  }

  reportError(error: unknown) {
    (this.#handler.onUnhandledError ?? printError)(error, { request: this });
  }
}
```

A few of these are worth a word.

**`path` and `queryString` come from outside the class**, already parsed. The path that the router sees has to be in one canonical form, and `parseRequestTarget()`, which we'll call in a moment, is what makes it so. `rewrite()` is given a path that isn't canonical yet, which is what `parseRewriteTarget()` is for. It's behind the [`rewrite()`](../guide/hooks.md#letting-another-route-respond) that a handler returns, and `originalPath` stays what it was.

**The body follows the rules that [parsers](writing-a-parser.md#reading-the-body-yourself) count on.** It can be read once, and the second read is a `TypeError`. A body over `maxSize` is a `RangeError`, and `0` is no limit. Our body is a string that's already in memory, so `bytes` and `text` return without a promise, which they're allowed to. On a platform where the client can disconnect while the body is being read, a read that fails for that reason throws a `RequestAbortedError`, so that Bartok doesn't report it as a bug.

**`adapter` is how a handler reaches the platform.** Every adapter puts its name there, and what it got from the platform beside it. The `declare module` block gives yours a type, so that `ctx.request.adapter.message` is known when the name is `"message"`.

**`[HANDLER]` says which app the request belongs to.** `selfFetch()` and `dispatch()` find the app through it, and they refuse a request that doesn't have one.

**`waitUntil` and `reportError` are the server's side of a request.** Here the promises are collected so that the adapter can wait for them, and an error goes where the app's handler wants its unhandled errors, or to `printError`, which is the `console.error` that every adapter falls back to.

The rest says what this platform doesn't have: no address of a client, and no client that can disconnect in the middle.

### Calling the handler and writing the response

The other two parts are short:

```ts
export function createMessageHandler(handler: AnyHandler) {
  return async (message: IncomingMessage): Promise<OutgoingMessage> => {
    const target = parseRequestTarget(message.target);
    if (!target) return { status: 400, headers: [], body: "" };

    const pending: Promise<unknown>[] = [];
    const request = new MessageRequest(
      message,
      handler,
      pending,
      target.path,
      target.queryString,
    );

    const response = await handler({ request });
    const result = await write(response);

    await Promise.all(pending);
    return result;
  };
}

async function write(response: SerializedResponse): Promise<OutgoingMessage> {
  const content = response.body;
  let body = "";

  if (typeof content === "string") {
    body = content;
  } else if (content instanceof Uint8Array) {
    body = new TextDecoder().decode(content);
  } else if (content) {
    const decoder = new TextDecoder();
    for await (const chunk of content) {
      body += decoder.decode(chunk, { stream: true });
    }
    body += decoder.decode();
  }

  return { status: response.status, headers: [...response.headers], body };
}
```

`parseRequestTarget()` takes what would be in the first line of an HTTP request. It returns the path and the query string, or nothing when the target is one that deserves a 400.

The handler is a function of a context, and the only key that an adapter has to put there is `request`. It doesn't throw. Whatever goes wrong inside the app comes back as a response, a 500 if nothing else, and the error has been reported by then.

What comes back is a `SerializedResponse`: a status, headers, and a body that's a string, bytes, an async iterable of bytes, or `null`. A Fetch `Response` that a handler returned fits the same description, so the writer doesn't have to tell them apart. Iterating the headers gives each `Set-Cookie` by itself, which is why they're pairs here and not an object.

And that's an adapter:

```ts
import { bartok, json, parseJson } from "bartokjs";
import { createMessageHandler } from "./message-adapter.ts";

const app = bartok().post("/links", parseJson(), (ctx) =>
  json(ctx.body, { status: 201 }),
);

const handle = createMessageHandler(app.createHandler());

const result = await handle({
  method: "POST",
  target: "/links",
  headers: { "content-type": "application/json" },
  body: '{"slug":"docs"}',
});

console.log(result);
// {
//   status: 201,
//   headers: [["content-type", "application/json"]],
//   body: '{"slug":"docs"}'
// }
```

## What the adapters in the box do on top of that

Ours is correct and slow, and it has an easy platform. A real one has more to think about, and `bartokjs/adapter` has what Bartok's own adapters use for it:

- **An app in place of a handler.** `handlerOf()` takes an app or a handler and returns the handler, so that an adapter accepts both, as `createFetchHandler(app)` does.
- **The fast way in.** Calling the handler copies the context. An adapter that calls `handler.prepare(["request"])` once can then make a context with `handler.createContext()`, set `ctx.request`, and call `handler.run(ctx)`, which copies nothing and returns the response without a promise when nothing in the app was asynchronous.
- **Headers that aren't made.** `response.headers` of a Bartok response makes a headers object if there wasn't one. `response.peekHeaders()` returns it only if it's there, with `flat`, an array of names and values in turn. When there's none, `response.contentType` is the only header.
- **A response is for one request.** A `BartokResponse` has `used`, which an adapter checks and sets, so that a response that's kept in a variable and returned twice is an error and not a half-sent body.
- **`HEAD`** gets the headers of a `GET` and no body. A body that's a stream isn't read for it.
- **Bodies with a mark.** A body that has `FILE` is a file, which a platform may have a better way to send than reading it. A body that has `UPGRADE` isn't written at all: Its function takes the connection over, which is how [WebSockets](../guide/realtime.md) work. `@bartokjs/ws` answers with a 501 behind an adapter that it doesn't know.
- **Handing a request on.** The plain 404, 405, or 400 that an app answers by itself has `noRoute` set, and the plain 500 for an error that nothing handled has `unhandled`, with the error as `thrown`. That's what `onNoRoute` of the Fetch adapter and `next()` of the Node middleware are made of.
- **Behind a proxy.** `createForwarding()` and `behindProxy()` give an adapter the `origin` and `proxy` options that [the others have](../guide/going-live.md#behind-a-proxy). `clientAddress()` takes the `::ffff:` off an IPv4 address that came through an IPv6 socket.
- **A request that's a whole URL.** `stripAbsoluteForm()` makes the target of a request to a proxy into one that `parseRequestTarget()` takes.

The adapters in `packages/bartokjs/src/` are the examples to read, and the one for AWS Lambda is the closest to ours: An event comes in, and a result goes out.

## A `serve()` of your own

An adapter makes a function. [`serve()`](../guide/the-server.md) is what's around it: listening, the lines in the log, graceful shutdown, `waitUntil()`, the signals. If you're bringing Bartok to an HTTP server that's none of the three runtimes' own, you'll want that too, and `bartokjs/server-base` has all of it except the server. `AbstractServer` is a class that you extend. You start your server, tell it when the server is listening, has failed, or has closed, and say how to close it. `@bartokjs/uwebsockets` is built that way, and it's the example to read.

<!-- snippets
import type { SerializedResponse } from "bartokjs";
import { parseRequestTarget } from "bartokjs/adapter";
import { MessageRequest, type AnyHandler } from "./message-request.ts";
import type { IncomingMessage, OutgoingMessage } from "./messages.ts";
-->
