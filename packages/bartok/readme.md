# Bartok

> A great composer (of type-safe servers).

Bartok is an HTTP framework for Node, Bun and Deno. An app is a chain of hooks and routes, and the type of the chain carries what the chain knows: what each hook has put in the context, the parameters of each pattern, and every response that a route can answer with, down to its status. So a handler sees the context that the hooks before it made and nothing else, and a client that is made from the type of the app sees the responses that each route has. Nothing is written down a second time, and no global type is changed.

```ts
import { bartok, json, parseJson, text } from "bartokjs";
import { serve } from "bartokjs/serve";
import { z } from "zod";

const NewNote = z.object({ title: z.string().min(1) });

const app = bartok()
  .get("/", () => text("Hello"))
  .get("/notes/{id}", (ctx) => json({ id: ctx.params.id }))
  .post("/notes", parseJson(NewNote), (ctx) =>
    json({ title: ctx.body.title }, { status: 201 }),
  );

serve(app);
```

What it is after:

- **Types that are true.** `ctx.params.id` is there because the pattern has `{id}`, and `ctx.body.title` is a string because the schema says so. A route that answers with a 201 and a 422 has those two in its type, with their bodies, and the client has them too.
- **Care with what strangers send.** A JSON body has a size limit and has to say that it is JSON before it is parsed, and keys that could change a prototype are left out. A form has limits while it is read. Cookies are `Secure`, `HttpOnly` and `SameSite=Lax` unless told otherwise. A path is brought to one form before a route is looked for.
- **A request pays for what its route uses.** The hooks of every route are put together once, when the handler is made. On Node the request is Node's own, and no Fetch `Request` is made of it unless something asks for one.

## Install

```sh
npm install bartokjs
```

It runs on Node 22, 24 and 26, on Bun from 1.5 on, and on Deno. It is ESM only.

The package has several entries, so that a program has only what it uses: the framework is `bartokjs`, and beside it are `/serve` (a server), `/client` (the typed client), `/static` (files), `/multipart` (forms), `/sse` (server-sent events), `/compiler` (a faster way to match routes, made when the program starts or written when it is built), and `/node`, `/bun` and `/deno` (the adapters).

## Routes

A route is a method, a pattern and a handler. The handler is given the context and returns a response, or a promise of one.

```ts
import { bartok, text } from "bartokjs";

const app = bartok()
  .get("/users/me", () => text("You"))
  .get("/users/{id}", (ctx) => text(`User ${ctx.params.id}`))
  .get("/pages/{name}.txt", (ctx) => text(`Page ${ctx.params.name}`))
  .get("/files{+rest}", (ctx) => text(`The file at ${ctx.params.rest}`))
  .all("/echo", (ctx) => text(ctx.request.method))
  .route("PROPFIND", "/dav{+rest}", () => text("Not yet", { status: 501 }));
```

- **Methods.** `get`, `post`, `put`, `patch` and `delete`; `all` for a route that is for every method; `route(method, pattern, handler)` for any other method, written in capitals as a request has it. A `HEAD` is answered by the `GET` route of its path, without the body.
- **`{name}`** is a parameter inside one part of the path: it never crosses a slash. A part can have text around a parameter and more than one of them, with text between two (`/pages/{name}.txt`, `/map/{from}-to-{to}`). Its value is decoded.
- **`{+name}`** is the rest of the path. Its value is empty or starts with a slash, and is as it came, still encoded. Nothing but text can follow it in a pattern, and the path then has to end with that text: `/files{+path}.json`, `/docs{+page}/edit`.
- **`ctx.params`** has the parameters of the pattern, and its type has their names.
- **The most exact pattern answers**, not the first one written: `/users/me` before `/users/{id}` before `{+rest}`. Of two that take the rest, the one with more of the path before it, and then the one with more text after it. Slashes at the end of a path are not looked at.
- **Chains for one route** go between the pattern and the handler, any number of them: `post("/notes", parseJson(NewNote), loggedIn, handler)`. They are hooks for that route alone.
- **When no route answers**, the response is an empty 404, an empty 405 with an `allow` header where the path has routes for other methods, or an empty 400 for a parameter that cannot be decoded. `onNoRoute` says what to answer in their place; see below.

A pattern that cannot be read is an error where the route is written, not when a request comes.

### A faster matcher

A route is found by walking a tree of the patterns, which works everywhere. `bartokjs/compiler` makes code of the routes that finds the same route about twice as fast: some 40 to 70 billionths of a second less for a request, so it is for an app that counts those.

```ts
import { compileRouteMatcher } from "bartokjs/compiler";

const handler = app.createHandler({ compileMatcher: compileRouteMatcher });
```

That makes the code from a string when the program starts, which a Cloudflare Worker may not do (and a page with a strict Content-Security-Policy neither), and which is slow in a program that was compiled ahead of time, where such code is interpreted. There the same code is written into a file when the program is built:

```ts
// scripts/write-matcher.ts, run when the app is built
import { writeFileSync } from "node:fs";
import { writeRouteMatcher } from "bartokjs/compiler";
import { app } from "../src/app.ts";

writeFileSync("src/matcher.gen.ts", writeRouteMatcher(app));
```

```ts
// The program
import matcher from "./matcher.gen.ts";

const handler = app.createHandler({ compileMatcher: matcher });
```

- **The file has the code and nothing of the app**: no handler and no data, which are the app's own when the handler is made. It is JavaScript, and TypeScript that is not checked, so it can be a `.js` or a `.ts`.
- **It is written again whenever a route changes**, and when Bartok is updated. A file that was written for other routes is not used: making the handler throws, when the program starts and not at a request. It is told by a mark of the code that would be written now, so the code is generated once more then (a millisecond for some hundreds of routes) and compared.
- **In development** the file would have to be written at every change of a route. Leave it out there (`compileMatcher: production ? matcher : undefined`): what is imported and not given to the handler checks nothing.

## Hooks

A hook is a function that runs for the requests of the routes that come after it in the chain. This is where everything that is not a route goes: who is asking, a connection to a database, a check, a header for every response, a log.

```ts
import { bartok, json, text } from "bartokjs";

const app = bartok()
  .decorate("db", createDb())
  .derive("user", (ctx) => ctx.db.users.byRequest(ctx.request))
  .beforeHandler((ctx) => {
    if (ctx.user?.banned) return text("No", { status: 403 });
  })
  .afterSerialization((response) => {
    response.headers.set("x-frame-options", "DENY");
  })
  .get("/me", (ctx) => json({ name: ctx.user?.name ?? null }));
```

On the way to the handler, in the order they were added:

| Hook                          | What it does                                                     |
| ----------------------------- | ---------------------------------------------------------------- |
| `decorate(key, value)`        | Puts a value in the context that is the same for every request.  |
| `derive(key, (ctx) => value)` | Puts a value in the context that is worked out for each request. |
| `refine(key, (ctx) => value)` | Gives a key that is there a narrower type.                       |
| `beforeHandler((ctx) => …)`   | Looks at the request, for a check.                               |

On the way back, the last one added first:

| Hook                                       | What it does                                                                 |
| ------------------------------------------ | ---------------------------------------------------------------------------- |
| `afterHandler((response, ctx) => …)`       | Sees the typed response of the handler, and may change it or return another. |
| `onError((error, ctx) => …)`               | Sees what was thrown after it, and may return a response for it.             |
| `afterSerialization((response, ctx) => …)` | Sees the response as it will be sent, whatever made it.                      |
| `onCleanup((ctx) => …)`                    | Runs always, last, to give back what a hook took. See "Cleanup".             |

`wrap`, `wrapDerive` and `wrapRefine` are for a hook with both halves: the function runs on the way in, and returns the hooks of the way back, which share its variables.

```ts
import { chain } from "bartokjs";

const requestLog = chain().wrap((ctx) => {
  const started = performance.now();
  return {
    afterSerialization(response) {
      const ms = (performance.now() - started).toFixed(1);
      console.log(
        `${ctx.request.method} ${ctx.request.path} ${response.status} ${ms} ms`,
      );
    },
  };
});
```

- **Forward only.** A hook applies to the routes that are added after it, and not to the ones before.
- **The context is typed by the chain.** After `derive("user", …)`, every later hook and handler has `ctx.user`, with the type of what the function returns (or of what its promise resolves to). A key that is defined again has its new type from there on.
- **A hook on the way in can answer.** When it returns a response, the handler does not run, and the response goes the way back like a handler's. Its type is added to the responses of the routes behind it. It can also decline or rewrite; see "Routes that decline" and "Rewrites".
- **`afterHandler` is for typed responses, `afterSerialization` for all of them.** See "Responses" for which is which, and for what never reaches `afterHandler`.

### A request that no route takes

**Hooks run for a request that a route takes, and for no other.** The route is found first, and then its hooks run. So a path that nothing has, or a method that its path does not have, is answered with the empty 404 or 405 and runs nothing: it is not logged by a hook, gets no header from one, passes no rate limit, and has no CORS headers. Much of what a server on the open internet is sent is of this kind.

`onNoRoute` is what takes such a request. It behaves like a route for everything that nothing else answers, and like a route it runs inside the hooks that were added before it, so its place decides what such a request gets:

```ts
const app = bartok()
  .use(requestLog)
  .use(securityHeaders)
  // After the log and the headers: what no route takes has both.
  .onNoRoute((miss, ctx) => {
    if (miss.status === 404) {
      return json(
        { error: "not_found", path: ctx.request.path },
        { status: 404 },
      );
    }
    // Nothing returned: the plain answer, a 405 or a 400, still inside the hooks above.
  })
  .use(authentication)
  .get("/notes", listNotes);
```

`miss` is `{ status: 404 }`, `{ status: 405, allow }` with the methods that the path has, or `{ status: 400 }`. Without a handler, `onNoRoute()` is for the hooks alone: every such request gets the plain answer, inside the hooks before it. An app that is used under a prefix can have one of its own, for the paths under that prefix.

### Guards

A hook that only refuses leaves nothing in the types:

```ts
const membersOnly = chain<{ user: User | null }>().beforeHandler((ctx) => {
  if (!ctx.user) return fail(ctx, "unauthorized", 401);
});
```

Whether a route is behind it depends on where the route is written, and on whether what was used in between was an app or a plugin, which may be decided in another file. Nothing stops compiling when that changes, and a route is open.

So have a guard prove something, and have the routes use what it proves:

```ts
import { chain, fail } from "bartokjs";

/** Lets only a user through. After it, `ctx.user` is a user. */
const loggedIn = chain<{ user: User | null }>().refine(
  "user",
  (ctx) => ctx.user ?? fail(ctx, "unauthorized", 401),
);

const app = bartok()
  .derive("user", (ctx): User | null => findUser(ctx.request))
  .use(loggedIn)
  .delete("/notes/{id}", (ctx) => {
    removeNote(ctx.params.id, ctx.user.id);
    return empty();
  });
```

Without `loggedIn` before it, `ctx.user.id` does not compile: the user may be `null` there. A guard for something that is not in the context yet does the same with `derive`: it puts what it has checked in the context (the session, the role, the tenant), and the routes read it from there and from nowhere else.

### Middleware

A middleware is a function around everything that comes after it: `use` with a function. It is for what has to happen inside a function that somebody else calls, which no hook can do: a store of `AsyncLocalStorage`, a span, a transaction of a library that takes a function.

```ts
import { AsyncLocalStorage } from "node:async_hooks";
import { bartok, json, type BaseContext } from "bartokjs";

const store = new AsyncLocalStorage<() => BaseContext>();

/** The context of the request that is being answered, from anywhere. */
export const requestContext = () => store.getStore()?.();

const app = bartok()
  .use((ctx, next, current) => store.run(current, next))
  .get("/", () => json({ path: requestContext()?.request.path }));
```

It is given the context, `next`, which runs what follows, and `current`, which gives the context as it is where the request has got to, with what later hooks added.

A middleware that has something for the context is given to `useDerive`, with the key. It is `use` and `derive` in one: a `derive` returns its value, and here the value exists only inside the function of somebody else, so the middleware gives it to `next`, and what follows has it under the key.

```ts
import {
  chain,
  type Next,
  type SerializedResponse,
} from "bartokjs";

const ROLL_BACK = new Error("Roll back");

const transaction = chain().useDerive(
  "tx",
  async (ctx, next: Next<Tx>) => {
    let response: SerializedResponse | undefined;
    try {
      return await db.transaction(async (tx) => {
        response = await next(tx);
        // The library rolls back for what is thrown, and an answer is not.
        if (response.status >= 400) throw ROLL_BACK;
        return response;
      });
    } catch (error) {
      if (error === ROLL_BACK) return response!;
      throw error;
    }
  },
);

const orders = bartok()
  .use(transaction)
  .post("/orders", async (ctx) => json(await ctx.tx.insert(…)));
```

- **A hook where a hook will do.** A middleware costs more than a hook does: functions that are made for each request, and a promise where it waits. A library that gives `begin` and `commit` needs none; see "Cleanup". An app without a middleware pays nothing for there being such a thing.
- **`next()` runs what follows**: the later hooks on the way in, the handler, every `afterHandler` and `onError` of the chain, serialization, and the `afterSerialization` hooks that were added after the middleware. It gives the response as it will be sent. What was thrown and not answered is a 500 by then, so `next()` does not reject for it: look at the status. It gives a promise only where something in there gave one. It can be called once, and not after the middleware has ended.
- **What it returns** goes on to the `afterSerialization` hooks that were added before it: what `next()` gave, or another response. Without a call to `next()`, what it returns is the answer, as from `beforeHandler`. The types of its own responses are added to the responses of the routes behind it.
- **The type of the value has to be said**, on `next` (`Next<Tx>`) or as type arguments (`useDerive<"tx", Tx>(…)`): TypeScript does not find it from the call inside the function. Without it, `next(tx)` does not compile. The `next` of `use` takes nothing.
- **The key is defined as by `derive`.** One that is there is defined again, with its new type from there on, and the hooks before the middleware keep what they had. There is no such form for `refine`.
- **It runs where a hook in its place would.** So for the requests of the routes that come after it, and for a request that no route takes only where an `onNoRoute` comes after it. This is not the middleware of Express or Hono, which sees every request.
- **A route that declines.** `next()` rejects with `DECLINED` (an export), so that a transaction is rolled back. The request goes on to another route when the middleware has ended, whatever it returns or throws, and the middleware runs again for that route, as every hook of the chain does.
- **Wait for `next()`.** Return what it gave, or wait for it and return another response. A middleware that returns nothing is a type error; one that answers while what `next()` started is still running compiles, and leaves it running, since nothing can stop a function that runs. The hooks that were added before the middleware see what it answered and are done. The handler and the hooks after the middleware go on for a response that nobody is sent: an `afterSerialization` there that commits a transaction commits it. The cleanups of the run wait until that has ended, so that nothing is given back while it is in use, and for a handler that never ends they never run. Few things have a reason to do this. [A timeout](#a-timeout) is one, and owes the handler a signal to stop by. [A cache](#a-cache) is another: within `swr` it answers with what it kept, and keeps what the handler makes behind that.

## Chains, plugins and apps

Hooks are added to a chain, to a plugin or to an app. The three have the same hooks, and differ in whether they have routes and in what `use` makes of them.

|            | What it has       | What `use` does with it                                                                         |
| ---------- | ----------------- | ----------------------------------------------------------------------------------------------- |
| `chain()`  | Hooks.            | Its hooks go on applying in the chain that uses it.                                             |
| `plugin()` | Hooks and routes. | As if its calls were written in that place: its routes are added, and its hooks go on applying. |
| `bartok()` | Hooks and routes. | Its routes are added. Its hooks stay with its own routes.                                       |

```ts
import { bartok, chain, json, type BaseContext } from "bartokjs";

// Hooks for whoever uses it.
const session = chain<BaseContext & { db: Db }>().derive("user", (ctx) =>
  ctx.db.users.byRequest(ctx.request),
);

// An app of its own: it says what it needs of the context, and can be tested alone.
const notes = bartok<BaseContext & { db: Db }>()
  .use(session)
  .get("/", (ctx) => json(ctx.db.notes.list()))
  .get("/{id}", (ctx) => json(ctx.db.notes.get(ctx.params.id)));

const app = bartok()
  .decorate("db", createDb())
  .use("/notes", notes) // GET /notes and GET /notes/{id}
  .get("/health", (ctx) => {
    // No ctx.user here: the session is a hook of the notes.
    return json({ ok: true });
  });
```

- **What a chain needs is in its type**, as the type argument of the function that starts it, and `use` checks it: using `notes` in an app without a `db` in its context is a type error at the `use`. Without the argument a chain needs the request and nothing else (`BaseContext`).
- **A prefix.** `use("/notes", other)` puts the routes of an app or a plugin under a path.
- **A function** given to `use` is a middleware; see "Middleware".
- **"Plugin" is also the loose word,** here and probably wherever these are talked about: what is made to be used by an app is called a plugin, whether it has routes or not. `cors()` gives a chain, and is a plugin in that sense. Where the difference matters, the text says which one it is. An app that another app uses is a subapp.
- **A chain uses chains alone.** An app or a plugin in it is a type error, and throws: its routes would have nowhere to go. Start with `plugin()` for a chain that uses one.
- **A group.** `useGroup((group) => group.use(loggedIn).get(…))`, also with a prefix, is for routes with hooks of their own that are written in place: the hooks that the group adds stay in the group.
- **What is used is taken as it is then.** A chain that is changed after it was used is not changed where it was used. `fork()` gives a copy to go on from.
- **A handler.** `app.createHandler(options?)` makes the function that an adapter or `serve()` runs; `serve(app)` calls it for you. A chain is finished with `createHandler((ctx) => response)`, for where the routes are somewhere else, such as in the names of files.

## The request

`ctx.request` is not a Fetch `Request`. It is what the platform has, behind one interface, so that nothing is made that a route does not ask for:

- `method`, `path` (in its canonical form, without the query), `queryString` (with its `?`, or empty), `headers` (`get`, `has` and the iterators of a `Headers`), `scheme`, `rawHost`, `remoteAddress`. The last three are those of the connection, and headers that are forwarded are not believed, until the server is told that it stands [behind a proxy](#behind-a-proxy).
- **The body can be read once**, with a limit that has to be said: `text(maxSize)`, `bytes(maxSize)`, or `stream`, an async iterable of the bytes. A limit of `0` is none. Most routes leave this to a parser: `parseJson()`, `parseFormData()`.
- `aborted` and `abortSignal` say whether the client has gone away. `waitUntil(promise)` keeps the server from closing before a piece of work is done that the response does not wait for.
- `toURL()` gives a `URL`, and `toWebRequest()` a Fetch `Request`, for a library that wants one. A whole handler that wants one is [mounted](#mounting-a-fetch-handler).
- `adapter` has what only the platform has. See "Adapters".

## Responses

`text()`, `html()`, `json()` and `empty()` make **typed responses**: the status, the content type and the type of the body are part of the type of the route, which is what the client reads.

```ts
app.get("/notes/{id}", (ctx) => {
  const note = findNote(ctx.params.id);
  return note
    ? json(note, { headers: { "cache-control": "private, max-age=60" } })
    : json({ error: "no such note" }, { status: 404 });
});
```

The second argument has `status`, `headers` and, for `text()` and `json()`, a `contentType` of the same family (`text/csv`, `application/problem+json`). `response.headers` can be changed until the response is sent.

A **serialized response** is one that is ready to be sent: a status, headers, and a body that is nothing, a string, bytes, or an async iterable of bytes. `new BartokResponse(body, options)` makes one, and a Fetch `Response` is one too. A route can return it wherever it could return a typed one, and the type of the route then says nothing about that answer. `file()`, `serveStatic()` and the responses of server-sent events are serialized responses, and so is anything that streams.

**A response is for one request.** Make it where it is returned, and not once for all requests: a hook writes into the response that it is given, a cookie of one client for one, and the next client would be sent it too. A response of Bartok that is given to an adapter a second time is answered with a bare 500 and reported as an unhandled error. A Fetch `Response` is as the platform has it: one with a body fails the second time in the same way, and one without a body can be sent again, with whatever the hooks wrote into it before.

A typed response is serialized after the `afterHandler` hooks, and then the `afterSerialization` hooks run. So:

- **`afterHandler` sees typed responses only.** A file, a stream, the response of an event source, a `Response` that a library made, a redirect that was written by hand: none of them reaches an `afterHandler`, whether the handler returned it or a hook did. Do not put there what has to happen for every response. A header for all of them, a log, the commit of a transaction belong in `afterSerialization`, which sees every response by its `status` and its `headers`.
- **`onError` sees what was thrown before a response was serialized**: on the way in, in the handler, in an `afterHandler`. What goes wrong later (in an `afterSerialization`, or while a body is being sent) is reported as an unhandled error, and no `onError` sees it.

## Bodies and schemas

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

**A parser that goes by the schema** is a plugin. The schemas of a route are in its meta (`routeSchemas`), so a [route hook](#route-hooks) can make a parser for each route of what its schema says, once, when the handler is made:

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

A route's type says what it takes, **by content type**, for the [typed client](#the-typed-client): the input type of the parser's schema as `application/json` here, and for the other parsers what the sections below say.

### A body that is not JSON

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
- **Checking the type of a text keeps no other site out**: a form on any page can post `text/plain`. For JSON it does, since a form cannot send `application/json`. What keeps them out whatever is sent is [`csrf()`](#csrf).
- **A body that is too large for memory** is read from `request.stream` without a parser, or sent as a form with a [storage](#a-storage).

### More than one kind of body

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
- **A route that takes a form is open to a form of another site.** A parser for JSON alone keeps one out, since a form cannot send `application/json`. Beside a parser for forms it does not: such a route is as open as a route that takes a form. [`csrf()`](#csrf) closes both.
- **`schema({ body })` after it** checks what any of them gave, which is for an app that has one parser for all its routes.

### Another notation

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

## Errors

An error that an app expects is a response, and it is returned, not thrown. `fail(ctx, name, status, details?)` makes one by name:

```ts
app.get("/notes/{id}", (ctx) => {
  const note = findNote(ctx.params.id);
  return note
    ? json(note)
    : fail(ctx, "noteNotFound", 404, { id: ctx.params.id });
});
```

An **error map** says in one place what each name is answered with. It applies to what comes after it, like a hook:

```ts
import { errorMap, json } from "bartokjs";

const apiErrors = errorMap({
  // Raised by Bartok's own parsers.
  invalidJson: () => json({ error: "invalid_json" }, { status: 400 }),
  schemaMismatch: ({ input, issues }) =>
    json({ error: "invalid", in: input, issues }, { status: 422 }),
  // The app's own.
  noteNotFound: ({ id }: { id: string }) =>
    json({ error: "note_not_found", id }, { status: 404 }),
});

const app = bartok().use(apiErrors); // and then the routes
```

- **The types follow.** A route that can fail with `noteNotFound` has the 404 of the map's entry among its responses, with its body. Without an entry the name is answered with an empty response of the status that `fail` was given. With one, the status is that of the entry's response, and the one given to `fail` is not used.
- **The details are checked.** Where the map has an entry for a name, `fail` takes the details that the entry takes, and nothing else: `fail(ctx, "noteNotFound", 404, { slug })` does not compile under the map above. For one of Bartok's own names that holds without an entry too. The name is not checked: one that no map has an entry for is an error of its own, and is answered with an empty response. An app that wants a name and its status written once makes a function of it: `const noteNotFound = (ctx: object, id: string) => fail(ctx, "noteNotFound", 404, { id })`.
- **An app that is used, or a group, can give entries of its own** for the names that it wants answered differently. The others stay.
- **What the router answers when no route does is not in the map**: no hook has run for such a request. That is `onNoRoute`.

What is **thrown** is a mistake of the program. The `onError` hooks before the place where it was thrown are asked, the nearest first, and the first response that one returns is the answer. When none returns one, the answer is an empty 500, and the error is given to `onUnhandledError`, an option of `createHandler` and of `serve()`, which prints it unless told otherwise. So is everything else that nothing turned into a response: an error while a body is sent, a promise of `waitUntil` that rejects, an error from a cleanup.

`onUnhandledError(error, ctx)` can be given in two places, and **one is enough**. That of `createHandler` is the handler's: it is for what goes wrong in a run. That of `serve()`, or of an adapter, is the server's: it is for what goes wrong while a response is sent, and for what a request reports. Given one of them, it hears of both kinds; given both, each hears of its own; given neither, the error is printed with `console.error`. `ctx` is the context of the request. For the one of `serve()` it is `undefined` for the few errors that no request can be named for (what `onClosing` throws, a file that Bun cannot open, a web stream that fails on Deno), and those go to `serve()`'s alone.

## The typed client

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
- **`contentType` in a call says otherwise**, and the types ask for it where the body would not be sent right without it: `{ body: "Hello", contentType: "text/plain" }` for `parseText()`, `{ body: bytes, contentType: "image/png" }` for a parser that takes `image/*`, and the content type of a [codec](#another-notation), which the client has to be given (below). A client that has the codec reads the responses of that type with it too. JSON by another name (`application/merge-patch+json`) is such a type: its codec is `jsonCodec(type)`, and without it the client refuses to send a value as that, before anything is sent.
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

## Testing

An app is tested without a server. `createFetchHandler` makes of it a function that takes a `Request` and answers with a `Response`, and nothing listens anywhere:

```ts
import { createFetchHandler } from "bartokjs/fetch";
import { expect, test } from "vitest";
import { app } from "./app.ts";

const handle = createFetchHandler(app.createHandler());

test("a note is found", async () => {
  const response = await handle(new Request("http://localhost/notes/7"));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ id: "7", text: "Milk" });
});
```

[The typed client](#the-typed-client) asks the same function. Then the test knows what a route takes and answers, and one that asks for what the route no longer has does not compile:

```ts
import { createClient } from "bartokjs/client";

const client = createClient<typeof app>({
  baseUrl: "http://localhost",
  fetch: (url, init) => Promise.resolve(handle(new Request(url, init))),
});

test("a note is found", async () => {
  const result = await client.get("/notes/{id}", { params: { id: "7" } });
  if (result.status !== 200) throw new Error(`Got a ${result.status}`);
  expect(result.body.text).toBe("Milk");
});
```

**A fake takes the place of the real thing in the context.** An app that says what it needs ([Chains, plugins and apps](#chains-plugins-and-apps)) is used in its test by an app that gives it that, as the program's entry does with the real one:

```ts
// notes.ts
export const notes = bartok<BaseContext & { db: Db }>().get(
  "/{id}",
  async (ctx) => {
    const note = await ctx.db.notes.get(ctx.params.id);
    return note ? json(note) : fail(ctx, "noSuchNote", 404);
  },
);

// notes.test.ts
const app = bartok().decorate("db", fakeDb()).use("/notes", notes);
const handle = createFetchHandler(app.createHandler());
```

What a hook would have found is given in the same way: `decorate("user", someone)` in place of the session, for routes that need a `user`. A plugin and a chain are tested by an app that uses them, with a route that answers with what they made.

- **What was thrown** is a 500 for a test as for a client, and the error is printed with `console.error`. `app.createHandler({ onUnhandledError: (error) => thrown.push(error) })` gives it to the test in its place, which can then say that there was none.
- **What a response does not wait for**, the work of `request.waitUntil()`, is given to the `waitUntil` option of the function, for the test to wait for: `createFetchHandler(handler, { waitUntil: (promise) => pending.push(promise) })`, and `await Promise.all(pending)` before looking at what the work did.
- **The [cleanups](#cleanup) have run** when the function gives the response. A body that is streamed is read after that, by the test.
- **Cookies are the test's to hand on**: nothing keeps them from one request to the next. What a response sets is in `response.headers.getSetCookie()`, and the next request says it in its `cookie` header. `UnsafeMemorySessionStore` is a store for the [sessions](#sessions) of a test.
- **Uploads go to a storage in memory**, `memoryStorage()`, given in the place of the real one: after a request, `uploads.kept` has what the handler kept, and `uploads.temporary` is empty again ([A storage](#a-storage)).
- **Time is the test runner's to move.** `timeout()` uses the timers of the runtime, so with the fake timers of a test runner a request is late without anybody waiting.
- **The request** is what [a function of the Fetch API](#a-function-of-the-fetch-api) makes of a `Request`: its host is that of the URL, and it has no address of a client.
- **A server** is for what only a server shows: the address of the client, the limits of a runtime, HTTP/2, a client that goes away. `port: 0` has the system choose a free port, and `await using` closes the server at the end of the test:

  ```ts
  import { serve } from "bartokjs/serve";

  test("the address of the client", async () => {
    await using server = serve(app, {
      port: 0,
      hostname: "127.0.0.1",
      silent: true,
      gracefulShutdown: false,
    });
    await server.ready;

    const origin = `http://127.0.0.1:${server.address!.port}`;
    const response = await fetch(origin + "/whoami");
    expect(await response.text()).toBe("127.0.0.1");
  });
  ```

The sections that follow are about single features, each by itself.

## What a hook may return

A hook or a handler returns a value or a promise of one. **What has a `then` is waited for**, as `await` does: a `Promise`, a promise of another realm (such as one that the platform made and that a function returns as it is inside the sandbox of a test runner), and an object that is no promise and can be waited for, such as the builder of a query:

```ts
app.derive("users", () => db.select().from(users)); // ctx.users is the rows
```

So an object with a `then` cannot be a value of the context as it is. A `derive` that is to give the builder itself, for a handler to add to, gives it inside another object: `derive("query", () => ({ builder }))`.

The types ask for a `Promise` where a hook answers with a response or with nothing, and the value of a `derive` has the type of what it resolves to.

## Routes that decline

A hook or a handler can return `NO_MATCH` where it could return a response. The request then goes to the next route that matches it, as if this one were not there.

```ts
import { bartok, NO_MATCH, text } from "bartokjs";

const app = bartok()
  .derive("user", (ctx) => findUser(ctx.request))
  .get("/", (ctx) => (ctx.user?.admin ? text("The dashboard") : NO_MATCH))
  .get("/", (ctx) => (ctx.user ? text(`Hello, ${ctx.user.name}`) : NO_MATCH))
  .get("/", () => text("The landing page"));
```

So an app can have several routes with the same method and pattern, and which one answers is decided when the request comes.

- **Who can decline.** Whatever runs on the way to the handler and can return a response: `beforeHandler`, `derive`, `refine`, `wrap`, `wrapDerive`, `wrapRefine`, and the handler. It can be a promise. A hook of the whole chain that declines does so for every route after it.
- **Where the request goes.** First to the other routes with the same method and pattern, in the order they were added. Then to routes with a less exact pattern (`/users/me` before `/users/{id}` before `{+rest}`), and for each pattern to its routes for every method. When no route is left, `onNoRoute` answers, with a 404 or with a 405 that lists the methods of the routes that did not decline. Without `onNoRoute` it is the empty response with that status.
- **What the route that declined leaves behind.** None of its `afterHandler`, `onError` and `afterSerialization` hooks run, also not the ones of hooks that had already run. Only `onCleanup` does (see below). What the hooks did stays done: a body that was read is read. So decline as early as you can.
- **The next route starts over.** It gets a context of its own and its own parameters. A hook that both routes have runs once for each. If what it does is expensive, keep the result for the request, for example in a `WeakMap` with the request as the key.
- **The typed client** gives the responses of every route of the pattern, told apart by `status` and `contentType`. It does not know of a decline that goes on to another pattern.

Since a second route with the same method and pattern is not a mistake, it is not reported as one: it just never answers when the first one cannot decline. An app without routes that decline can ask for the check when it makes its handler:

```ts
const handler = app.createHandler({ rejectDuplicateRoutes: true });
```

## Rewrites

A hook or a handler can return `rewrite(path)` to have the route of another path answer. The client is not told, which is what makes it different from a redirect.

```ts
import { bartok, rewrite, text } from "bartokjs";

const app = bartok()
  .get("/", () => rewrite("/index.html"))
  .get("/index.html", () => text("The home page"))
  // Every path that no route has is the app's.
  .onNoRoute((miss) =>
    miss.status === 404 ? rewrite("/index.html") : undefined,
  );
```

- **What changes.** The path, and nothing else: the method, the query string, the headers and the body stay. `ctx.request.path` is the new path from then on, and `ctx.request.originalPath` is the one that came. The new path is given without a query string, and is brought to canonical form like the path of a request.
- **Who can rewrite.** Whatever can decline, and `onNoRoute`.
- **What happens then.** The same as after a decline: nothing more of the route that rewrote runs except `onCleanup`, and the route of the new path starts over with a context of its own. A hook of the chain sees the request again, so one that rewrites must tell the requests it has rewritten apart, for example by comparing `path` and `originalPath`.
- **The path is the app's.** In an app that is used under a prefix, the target is still a path of the whole app.
- **What is refused.** A target with a query string, a target that is not a path, and an eleventh rewrite of one request. These are reported as unhandled errors and answered with a 500.
- **The types** do not follow a rewrite: the typed client does not know what the target answers.

A hook of the chain runs for a request that a route takes, or `onNoRoute`. So it cannot rewrite a path that nothing takes, such as `/en/about` when only `/about` is a route.

`ctx.request.rewrite(path)` changes the path of the request in place and does nothing else. It does not route the request again, so it is not what a route is after: return `rewrite(path)` there.

## Asking the app from inside it

A handler can ask its own app, as a client would, without the network. `selfFetch(ctx)` gives a `fetch` that does so on behalf of the reader whose request is being handled:

```ts
import { bartok, html, json } from "bartokjs";
import { selfFetch } from "bartokjs/fetch";

const app = bartok()
  .get("/api/me", (ctx) => json(userOf(ctx)))
  .get("/dashboard", async (ctx) => {
    const fetch = selfFetch(ctx);
    const me = await fetch("/api/me").then((response) => response.json());
    return html(dashboard(me));
  });
```

- **What is asked in the app.** An address without an origin, as in a browser on one of the app's pages, and one with the origin of the request that is being handled. Any other address goes to the real `fetch` as it was given.
- **What the reader's request lends.** Its `Cookie` and its `Authorization`, unless the request has its own or says `credentials: "omit"`, and its `Accept-Language`. That is what a browser would send from a page of the app, and nothing of it goes to another origin.
- **It is a request.** It has a context of its own and every hook of the app runs for it, so a guard holds, a log has a line for it and a rate limit counts it, against the reader's address. `parentOf(ctx.request)` gives the request that it was sent from, and `undefined` for one that a client sent, for a hook that is to leave such requests alone.
- **What it has of the platform** is what the reader's request has: its `adapter` (so the bindings of a worker), the address of the client, `waitUntil()`, `reportError()`. It is aborted when the reader's request is.
- **A redirect is followed** as `fetch` follows one, in the app or over the network by where it leads. `redirect: "manual"` gives it as it is.
- **What no route takes** is answered with the app's own 404 or 405. For an app whose platform serves files that the app knows nothing of, `selfFetch(ctx, { onNoRoute: (request) => fetch(request) })` asks elsewhere.
- **What differs from a `fetch` over the network.** The response has no `url` and is never `redirected`; a `Set-Cookie` in it can be read; a body is written and read again as it would be on the way, so nothing is saved there. A route that takes a connection over (a WebSocket) answers such a request with a 501.
- **The typed client takes it**: `createClient<typeof api>({ fetch: selfFetch(ctx) })`, for an app that was made before the one that asks. An app cannot name its own type inside its own routes.

Underneath is `dispatch(ctx, request)`, which sends a `Request` into the app and gives its `Response`. It lends nothing and follows nothing: the request is what the `Request` says, with the host of its URL. It is for what is no `fetch` on a reader's behalf, such as one request that carries several.

```ts
import { dispatch } from "bartokjs/fetch";

app.post("/batch", parseJson(), async (ctx) => {
  const origin = ctx.request.toURL()!.origin;
  const responses = await Promise.all(
    (ctx.body as string[]).map((path) =>
      dispatch(ctx, new Request(origin + path)),
    ),
  );
  return json(await Promise.all(responses.map((response) => response.json())));
});
```

A request that sends a request that sends a request is refused at ten deep, so that a route which asks itself ends: `dispatch` throws there, and the request that it was called in is answered with a 500 unless its handler catches that.

## Cleanup

A hook that takes something on the way in (a transaction, a lock, a connection) has to give it back however the request ends. `afterSerialization` is not the place: it does not run for a route that declines or rewrites. `onCleanup` always runs.

```ts
import { bartok } from "bartokjs";

const app = bartok().wrapDerive("tx", async () => {
  const tx = await db.begin();
  return {
    value: tx,
    afterSerialization: (response) =>
      response.status < 400 ? tx.commit() : tx.rollback(),
    onCleanup: () => tx.release(),
  };
});
```

The transaction is committed in `afterSerialization` and not in `afterHandler`, which a response that is not typed never reaches: a route that answers with a file or a stream would be neither committed nor rolled back there. What was thrown and not answered is a 500 by then, and is rolled back; so is a 404 from `fail`, and which statuses count as failed is the app's to say. A route that declines or rewrites gets neither, so `release` has to cope with a transaction that is still open.

It is one of the hooks that `wrap`, `wrapDerive` and `wrapRefine` can return, and a hook of the chain, which is given the context:

```ts
const app = bartok()
  .derive("span", (ctx) => tracer.start(ctx.request.path))
  .onCleanup((ctx) => ctx.span.end());
```

- **When.** After every `afterSerialization` hook, the last one added first. It runs after a response, after an error, and after `NO_MATCH` or a rewrite.
- **Once for each run of the chain.** A request that goes on to another route runs the hooks of the chain again, and that route starts when the cleanups of the first run are done. So `onCleanup` is about one run, not about the request: do not give back there what you keep for the whole request.
- **Only for what the run got to.** A cleanup that was added after the hook that stopped the run does not run. In the second example the span is not ended when `derive` threw before there was one.
- **It is not told how the run ended**, and it cannot change the response. It may return a promise, which is waited for.
- **It runs before a body that is streamed is sent.** The run is over when there is a response, and a body that is a stream is read after that, while it is sent. So such a body must not read from what a cleanup gives back: the rows of a query would be read from a connection that was released. For the same reason a span that is ended in a cleanup has the time until the response was made, not until its body was sent. There is no hook for the moment when a response has been sent: where a server is given a `Response`, it is not told what became of it. On Node [a middleware can wait for it](#when-a-response-has-been-sent).
- **An error from it** is reported as an unhandled error. The other cleanups still run, and the response stays what it was.

A stream takes what it needs itself, and gives it back in its `finally`, which runs when the body has been sent and also when the client goes away before that:

```ts
app.get("/export", () => {
  async function* rows() {
    const connection = await pool.connect();
    try {
      yield* connection.query("select …");
    } finally {
      connection.release();
    }
  }

  return new BartokResponse(rows(), {
    headers: { "content-type": "text/csv" },
  });
});
```

## Meta

Meta is what a route says about itself when the app is put together. A hook reads it when a request comes, also a hook that was added before the route. So a plugin can be used once, with what holds for most routes, and single routes say what is different for them.

An entry is defined once, with the type of its value and, if it has one, a default:

```ts
import { bartok, defineMeta, meta, text } from "bartokjs";

const bodyLimit = defineMeta("bodyLimit", 1_000_000);

const app = bartok()
  .beforeHandler((ctx) => check(ctx.request, bodyLimit.get(ctx)))
  .post("/notes", () => text("saved"))
  .post("/files", meta(bodyLimit, 50_000_000), () => text("stored"));
```

The hook is given 1,000,000 for `/notes` and 50,000,000 for `/files`.

- **Setting.** `meta(entry, value)` is a chain that sets an entry and does nothing else, to give to one route or to `use`. `.meta(entry, value)` is the same as a call on an app, a plugin or a chain. Either way it applies to the routes that come after it, as hooks do: a group keeps it to itself, a plugin passes it on.
- **Reading.** `entry.get(ctx)`, anywhere there is a context. It gives the value for the route of that context, or the default where nothing has set one. Without a default it gives `undefined` there, and the type says so.
- **The last one counts.** A function in place of a value is given what the entry is at that point and returns what it is to be, which is how a route changes one field of an object. An entry whose value is itself a function is therefore set with a function that returns it.
- **The entry is the object, not its name.** Two entries with the same name are two entries, and the name is only for messages and tools. Whoever defines an entry decides who can read and set it, by exporting it or not.
- **A default that is an object is frozen**, since every route without a value of its own gets the same one.
- **It is fixed when the handler is made.** A request for a route without meta pays nothing for the feature, and the types of a chain do not change when meta is set.

`schema()` writes what it checks with into the entry `routeSchemas`, with the slots `body`, `query` and `params`. A body parser writes `bodyTypes` there: the content types that it takes, as its `contentTypes` has them, each with the schema that it checks a body of that type with, or `undefined`. For `parseBody()` those are the content types of all its parsers. It is there for tools that describe an app. Nothing reads it to decide what to check, so setting it by hand checks nothing.

A plugin with a helper for single routes looks like this:

```ts
const cacheOptions = defineMeta<CacheOptions>("cache");

export const cache = (defaults: CacheOptions) =>
  chain()
    .meta(cacheOptions, defaults)
    // Not `afterHandler`: a file or a stream never reaches one.
    .afterSerialization((response, ctx) => {
      const options = cacheOptions.get(ctx);
      if (options) {
        response.headers.set("cache-control", `max-age=${options.maxAge}`);
      }
    });

export const cached = (overrides: Partial<CacheOptions>) =>
  meta(cacheOptions, (current) => ({
    maxAge: 0,
    ...current,
    ...overrides,
  }));

const app = bartok()
  .use(cache({ maxAge: 60 }))
  .get("/a", () => text("a"))
  .get("/b", cached({ maxAge: 3600 }), () => text("b"));
```

## Route hooks

`onRoutesResolved` runs once, when the handler of an app is made, and is given the routes. It is for what can be settled before the first request: a check that every route says what it has to say, a description of the app, routes that follow from other routes.

```ts
import { bartok, defineMeta, text } from "bartokjs";

const access = defineMeta<"public" | "members">("access");

const app = bartok()
  .onRoutesResolved(({ routes, add }) => {
    for (const route of routes) {
      if (!access.get(route)) {
        throw new Error(
          `${route.method} ${route.pattern} does not say who may call it`,
        );
      }
    }

    // One answer to OPTIONS for each path, with the methods it has.
    const methods = new Map<string, string[]>();
    for (const route of routes) {
      methods.set(route.pattern, [
        ...(methods.get(route.pattern) ?? []),
        route.method,
      ]);
    }
    for (const [pattern, list] of methods) {
      const allow = list.join(", ");
      add("OPTIONS", pattern, () =>
        text("", { status: 204, headers: { allow } }),
      );
    }
  })
  .meta(access, "members")
  .get("/notes", () => text("notes"))
  .post("/notes", () => text("saved"));

const handler = app.createHandler(); // The hook runs here.
```

The hook is given one object with `routes`, `add`, `use`, `find` and `prefix`.

- **Which routes.** The ones that a `beforeHandler` in the same place would run for. In an app, the routes added after the hook. In a group, or in an app that is used in another, only routes of that group or app. From a plugin, the routes after the place where the plugin is used. In a chain that is given to one route, that route. A plugin that is used in two places runs once for each, with the routes of that place.
- **What a route shows.** Its `method` (empty for a route that is for every method), its `pattern` as the handler matches it, so with every prefix it was put under, and whether a route hook added it (`generated`). An entry of the meta reads its value for the route: `entry.get(route)`.
- **Adding routes.** `add(method, pattern, handler)`, while the hook runs. As with a route that is written out, chains for that route can come before the handler, and a pattern that is written as a literal gives the handler its parameters. The route is as if it had been added where the hook was: the hooks before that place apply to it, and the ones after it do not. The pattern is taken as it is; `prefix` is the prefix that the place is under, for a route that does not follow from another. An added route comes after every route that was written out, so a route of the app for the same requests is tried first, and it is not one too many for `rejectDuplicateRoutes`. It is not in the type of the app, so the typed client does not know it.
- **Using a chain for one route.** `use(route, chain)`, while the hook runs, for a route that the hook was given. It is as if the chain had been used where the hook was, for that route only: its hooks run after the ones before that place and before the ones after it. Only that route pays for it, and the type of the route does not change. This is how a request is given what the hook has worked out for its route; see below.
- **Asking where a request goes.** `find(method, path)` gives the route that a request with that method and path goes to first, or `undefined`. It is for what the hook leaves behind, a handler that it adds or a chain that it uses, to ask while a request is answered; while the hook runs it throws, since the routes are not all there yet. It looks at every route of the handler, not only the ones that the hook was given, and a `HEAD` finds the `GET` route of a path without a route for `HEAD`. `cors()` asks it for the route that a preflight is about.
- **Order.** The hook that was added last runs first, and each runs once. A hook is not shown the routes that it adds; the hooks that were added before it are.
- **When.** Each time `createHandler` is called, and the app stays as it was. The hook cannot wait for anything, and an error from it is thrown by `createHandler`. A hook with no routes after it runs as well, and is given none: it may add some, and a plugin that was used after the routes that it is for can say so. Only in a chain that is made a handler by itself, without an app, a route hook does not run.

### Something worked out for a route

`use(route, chain)` is how a hook hands a request what it has worked out for its route when the handler was made, so that it is not worked out for every request. Meta is the usual way:

```ts
const spanName = defineMeta<string>("spanName");

const tracing = chain()
  .onRoutesResolved(({ routes, use }) => {
    for (const route of routes) {
      use(route, meta(spanName, `${route.method} ${route.pattern}`));
    }
  })
  .wrap((ctx) => {
    const span = startSpan(spanName.get(ctx) ?? "no route");
    return { onCleanup: () => span.end() };
  });
```

## The route of a request

`ctx.route` is the route that a request is for:

```ts
const app = bartok().use(
  "/blog",
  bartok().get("/posts/{id}", (ctx) => {
    ctx.route.method; // "GET"
    ctx.route.pattern; // "/blog/posts/{id}"
    ctx.route.prefix; // "/blog"
    return text("post");
  }),
);
```

- **`method`** is empty for a route that is for every method.
- **`pattern`** is the pattern as the handler matches it, with every prefix that the route was put under. It is what to name a span or a metric with, in place of the path, which is different for every request.
- **It is also what to tell routes apart by**, not `request.path`: a check in a hook, the key of a cache or of a rate limit. The router does not look at slashes at the end of a path, and `request.path` keeps them, so `/admin`, `/admin/` and `/admin//` are three paths for one route. A hook that asks `ctx.request.path === "/admin"` lets the other two through to the same handler.
- **Dots are resolved before a route is looked for.** `/x/../admin`, `/%2e%2e/admin` and `/public/.%2E/admin` are `/admin` for the router, as they are for a browser, and `ctx.request.path` is `/admin` for them. (An encoded slash is not a slash: `/public/..%2Fadmin` stays as it is.) Express and Fastify look for a route with the path as it came, and have none for these. So what stands in front and lets requests through by the start of their path, a proxy or a firewall, has to resolve the dots as well: one that does not takes `/public/../admin` for something under `/public`, and the app answers it as `/admin`.
- **`prefix`** is what the route was put under: the part of the pattern that was not written where the route was, from the prefixes of the groups and the apps that it is in, and `/` where there are none. An app that can be used anywhere finds its own paths with it.
- **`generated`** says whether an `onRoutesResolved` hook added the route.
- **It is one object for each route**, made when the handler is made, and it cannot be changed. It is the same kind of object that `onRoutesResolved` shows, so an entry of the meta reads it too.
- **Every hook of the route has it**, also one that was added to the app before the route. A handler has it in its type. A hook of the app does not: it also runs for `onNoRoute`, where there is no route. A chain that wants it says so, as it does for anything else it needs:

```ts
import { chain, type BaseContext, type ResolvedRoute } from "bartokjs";

const metrics = chain<BaseContext & { route?: ResolvedRoute }>().wrap((ctx) => {
  const timer = startTimer(ctx.route?.pattern ?? "no route");
  return { onCleanup: () => timer.stop() };
});
```

`route` is a key of the context like `params`: a hook that defines a key of that name replaces it.

## Cookies

`cookie()` gives the routes after it `ctx.cookie`, a jar for the request. What is set or deleted on it is sent as `Set-Cookie` headers of the response.

```ts
import { bartok, cookie, text } from "bartokjs";

const app = bartok()
  .use(cookie())
  .get("/", (ctx) => {
    const visits = Number(ctx.cookie.get("visits") ?? 0) + 1;
    ctx.cookie.set("visits", String(visits), { maxAge: 86400 });
    return text(`Visit ${visits}`);
  });
```

- **Reading.** `get(name)` gives the value or `null`, and `getAll()` gives every cookie as an object. The `Cookie` header is parsed the first time one of them is called: its cookies are parted by `;`, with a blank after it or without, and a name or a value that is not percent-encoded well is given as it came. Both see what was set or deleted on the jar since, and a cookie that was set with a `maxAge` of zero or less, or with an `expires` that is past, is a deleted one for them.
- **Writing.** `set(name, value, attributes?)` and `delete(name, attributes?)`. A cookie that was set with a `domain` or a `path` is deleted with the same ones. Both are written as they are, so one with a `;` or a control character in it is refused with a `TypeError`: it would carry another attribute. So is a `maxAge` that is not a whole number and an `expires` that is not a date, which a browser would take for no attribute at all.
- **The defaults are the safe ones:** `path: "/"`, `sameSite: "lax"`, `secure: true`, `httpOnly: true`. `cookie(defaults)` changes them for every cookie of the jar, and `set` for one. An attribute that is given as `undefined` keeps its default.
- **What is refused,** with a `TypeError`: `sameSite: "none"` with `secure: false`, and `expires` together with `maxAge`.
- **Name prefixes are enforced.** A cookie named `__Secure-…`, `__Host-…`, `__Http-…` or `__Host-Http-…` gets the attributes that its prefix demands, whatever the case of the prefix's letters (a browser holds `__host-x` to what `__Host-x` is). Where you gave one that contradicts the prefix, `set` throws.
- **The jar is for one run of the hooks.** When a route returns `NO_MATCH` or a rewrite, what it had set is dropped, and the route that the request goes on to gets a jar of its own.

## Sessions

`session()` gives the routes after it `ctx.session`: data that is kept between the requests of one client, in a store, and found again by a cookie. It needs `cookie()` before it.

```ts
import { bartok, cookie, text } from "bartokjs";
import { session, SignedCookieStore } from "bartokjs/session";

const keys = await SignedCookieStore.generateKeysFromSecrets([
  process.env.SESSION_SECRET!,
]);

const app = bartok()
  .use(cookie())
  .use(
    session({
      store: new SignedCookieStore(keys),
      defaultData: { visits: 0 },
      maxAge: 86400,
    }),
  )
  .get("/", (ctx) => text(`Visit ${++ctx.session.data.visits}`));
```

- **`ctx.session.data`** is what the session keeps. It can be changed in place or replaced. It is saved after the handler when it is no longer what it was before it, which is seen by comparing what `JSON.stringify` makes of it (`hash` names another way). A session that nothing was put in is not saved and sets no cookie, so a visitor who only reads gets none.
- **Its type** is that of `defaultData`, or the type parameter of `session<Data>()`. It is a claim: what a store gives back is not checked against it, so the data of a store that a client can write (`SimpleCookieStore`) has to be checked by its `parse`.
- **`defaultData`** is what a session starts with: a value, of which each session gets a copy one level deep, or a function of the context that gives it, which may be asynchronous. What a function gave is saved though nothing changed it.
- **`maxAge`** is for how many seconds a session is kept after it was last saved, in the store and by the browser. It is 300 unless you say. Reading a session does not make it last longer.
- **`ctx.session.regenerate()`** has the session saved under a new id, and what the old id kept forgotten. Call it when what the session may do changes, as when a user logs in, so that an id that somebody else knew before is worth nothing after.
- **`ctx.session.destroy()`** has the session forgotten and its cookie deleted.
- **`isFresh`** says that the session was made for this request: the client sent no cookie, or one that the store did not know, or one whose time was over.
- **The cookie** is named `session` (`cookieName`) and has the attributes of the jar, which are the safe ones. `cookieAttributes` changes them for this one.

The stores:

| Store                      | Where the data is                                                    |                                                                                                                                                 |
| -------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `SignedCookieStore`        | In the cookie, signed.                                               | The client can read it and cannot change it.                                                                                                    |
| `EncryptedCookieStore`     | In the cookie, encrypted.                                            | The client can neither read nor change it.                                                                                                      |
| `SimpleCookieStore`        | In the cookie, as it is.                                             | The client can read and change it: for a language or a colour scheme, never for who the user is.                                                |
| `RedisSessionStore`        | In Redis or Valkey, under an id that is in the cookie.               | `getClient(ctx)` gives the client: ioredis, iovalkey, or node-redis from version 4.                                                             |
| `KvSessionStore`           | In Cloudflare Workers KV, or what has its `get`, `put` and `delete`. | `getStore(ctx)` gives the namespace, which on Workers is a binding of the `env`. KV keeps nothing for less than a minute.                       |
| `UnsafeMemorySessionStore` | In the memory of the process.                                        | For development and tests: it is lost with the process, not shared between processes, and keeps what a client that never comes back left in it. |

A session in a cookie cannot be taken back: a cookie that somebody copied is good until its time is over, whatever `destroy()` did to the browser's own. So such sessions are for a short `maxAge`, and a cookie holds about 4 KB with its name and attributes. The two stores with keys take several: the first signs or encrypts, and all of them are tried when a cookie is read, so a key is changed by putting the new one first and leaving the old one for as long as its cookies are good. `generateKey()` makes a random key and `exportKey()` writes it as text for `generateKeysFromBase64()`.

A store of your own is an object with `load(id, ctx)`, `save(id, data, maxAge, ctx)` and `destroy(id, ctx)`: `save` is given `null` for a session that has no id yet, and gives back the id that the data is under.

## Tokens

A client that is no browser says who it is with a token in a header. There is no helper for it: a [guard](#guards) checks the token and puts the client in the context.

```ts
import { bartok, chain, fail, json } from "bartokjs";

/** After it, `ctx.client` is the client of the token. */
const withToken = chain().derive("client", async (ctx) => {
  const said = ctx.request.headers.get("authorization") ?? "";
  const token = /^Bearer +([^ ]+)$/i.exec(said)?.[1];
  const client = token && (await db.clientByTokenHash(await sha256(token)));

  return (
    client ||
    fail(ctx, "unauthorized", 401, undefined, {
      "www-authenticate": "Bearer",
    })
  );
});

const api = bartok()
  .use(withToken)
  .get("/notes", (ctx) => json(db.notesOf(ctx.client.id)));
```

- **Keep the hash, not the token.** The database has `sha256(token)` and the token is looked up by it. A copy of the table then gives nobody a token, and nothing is compared byte by byte, so there is nothing to time. A fast hash is right for a token that is long and random (32 bytes of `crypto.getRandomValues()`), unlike for a password.

  ```ts
  async function sha256(text: string): Promise<string> {
    const bytes = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return btoa(String.fromCharCode(...new Uint8Array(digest)));
  }
  ```

- **The 401 says how to ask**, with `WWW-Authenticate: Bearer`. If your [error map](#errors) has an entry for `unauthorized`, that entry's response is the answer and sets the header itself.
- **An API key in its own header** is the same guard reading `x-api-key`, with no scheme to parse.
- **What a token may do** is a second guard after this one, answering 403: `fail(ctx, "forbidden", 403)` when `ctx.client.scopes` lacks what the routes need.
- **Put it before the cache and the rate limiter.** Then [a limit](#a-rate-limit) can count by client: `rateLimit<BaseContext & { client: Client }>({ …, key: (ctx) => ctx.client.id })`.
- **A JWT is verified, not looked up.** With [jose](https://github.com/panva/jose):

  ```ts
  import { createRemoteJWKSet, jwtVerify } from "jose";

  const keys = createRemoteJWKSet(
    new URL("https://issuer.example/.well-known/jwks.json"),
  );

  const withJwt = chain().derive("claims", async (ctx) => {
    const said = ctx.request.headers.get("authorization") ?? "";
    const token = /^Bearer +([^ ]+)$/i.exec(said)?.[1];
    if (token) {
      try {
        const { payload } = await jwtVerify(token, keys, {
          issuer: "https://issuer.example",
          audience: "notes",
        });
        return payload;
      } catch {
        // Not ours, or no longer good.
      }
    }

    return fail(ctx, "unauthorized", 401, undefined, {
      "www-authenticate": "Bearer",
    });
  });
  ```

- **Always name the issuer and the audience**, or a token made for another service passes.
- **[The typed client](#the-typed-client) sends it** with its `headers` option, and [a test](#testing) gives a fake client with `decorate("client", …)`.
- **Issuing tokens and signing users in is a library's work**: Better Auth is mounted as [Mounting a Fetch handler](#mounting-a-fetch-handler) shows.

## What a client would rather have

`negotiate()` answers with the form of something that the client asks for in its `Accept` header.

```ts
import { html, json, negotiate } from "bartokjs";

app.get("/notes/{id}", (ctx) => {
  const note = find(ctx.params.id);
  return negotiate(ctx, {
    "text/html": () => html(page(note)),
    "application/json": () => json(note),
  });
});
```

- **What is offered is a function for each media type**, which makes the response. The one that is chosen is called, and no other. The route's type has the responses of all of them.
- **The response says `Vary: Accept`**, whichever it is, so that a cache does not give one client the form that another asked for. It is added to a `Vary` that is there, as the one of `cors()`.
- **A client that takes none of the types** is answered by the function under `"*"`. Without one the answer is the error `notAcceptable` (406), an empty response until an error map says otherwise; its details are the types that were `offered`.
- **Behind a CDN**, think twice: browsers send many different `Accept` headers, so a cache that keeps to `Vary: Accept` keeps many copies, and some caches do not look at it. Two URLs are often the better answer.

### Choosing without answering

Under it is `accept()`, which chooses and does nothing else, and `acceptLanguage()`, the same for languages by `Accept-Language`. Each takes the header and what is offered, and gives what is offered for the one that the client wants most. What is offered can be anything.

```ts
import { acceptLanguage, text, vary } from "bartokjs";

app.get("/hello", (ctx) => {
  const greeting = acceptLanguage(ctx.request.headers.get("accept-language"), {
    en: "Hello!",
    fr: "Bonjour !",
    "pt-BR": "Olá!",
    "*": "Hello!",
  });
  return vary(text(greeting), "Accept-Language");
});
```

- **The order of what is offered is the server's preference.** The highest quality wins (`q`, 1 when it is left out), and among equals the one that was offered first. So does a client that says nothing: without the header, the first is given.
- **The most exact range says the quality.** For a browser's `text/html,application/xml;q=0.9,*/*;q=0.8`, `application/json` has 0.8 and `text/html` has 1, wherever they stand. A range with `q=0` refuses what it matches: `text/*, text/html;q=0` takes any text but HTML.
- **`"*"` is not a type or a language**: it is what is given when the client takes none of what is offered. Without it that is `undefined`, and the type says so.
- **A language range matches what it begins**: `en` matches `en-US`. A language is also given for a range that is more exact than it, when the client asked for nothing better: `pt` for `pt-BR`. A variety that is refused (`en-GB;q=0`) is refused alone.
- **`vary(response, ...names)`** says that a response depends on those headers of the request, which is the caller's to say here: what was chosen may be used long before there is a response. It adds to a `Vary` that is there, adds no name twice, and gives the response back.

Under them is `parseHeaderList(header)`, which takes a header that is a list apart, each item with its parameters, and `parseHeaderValue(header)` for one that is a single value, such as `Content-Type`.

## CORS

`cors()` lets scripts of other origins use the routes that come after it. What it says for all routes, `corsOptions()` changes for one.

```ts
import { bartok, cors, corsOptions, text } from "bartokjs";

const app = bartok()
  .use(cors({ origin: "https://app.example.com", credentials: true }))
  .use(authentication)
  .get("/notes", listNotes)
  .post("/notes", corsOptions({ maxAge: 600 }), addNote)
  .get("/feed", corsOptions({ origin: "*", credentials: false }), feed)
  .get("/internal", corsOptions(false), internal)
  .onNoRoute();
```

- **Preflights are answered for each path, with what its routes allow.** When the handler is made, a route for `OPTIONS` is added for every path that has routes after `cors()`. It answers a preflight with the options of the route that the request which it asks about would go to, and names that method and the others of that route's path whose options are the same: a browser keeps the answer for every method that it names, so a method that is shared with other origins, or with other headers, is not among them. So a preflight for `POST /notes` above allows `POST` and may be kept for 600 seconds, and one for `GET` allows `GET, HEAD`. A preflight for a path without routes gets a 404, and one for a method that the path does not have is not allowed. Where two patterns have the same path (`POST /files/upload` and `GET /files{+rest}`), a preflight for `GET /files/upload` is answered by the options of the second, as the request is.
- **A preflight does not run the hooks that come after `cors()`.** The browser sends it without credentials, so it must not reach `authentication` above. Use `cors()` before what a preflight should not run.
- **A path that answers `OPTIONS` itself still does, for what is not a preflight.** Where a path has a route for `OPTIONS`, preflights are answered in front of it, and every other `OPTIONS` request goes to the route. The same holds for a path with a route for every method (`all`): for such a route a preflight for any method is allowed, or, when the route says its methods (`corsOptions({ methods: ["GET", "POST"] })`), for those. `methods` is for such a route alone: a route for one method has that method, and the handler is not made (a `TypeError`) when one is given `methods`, by itself, by `cors()` or by a group. With `corsOptions(false)` on such a route, preflights are left to it as well. So are they to a route for `OPTIONS` that is written before `cors()`: it is no route of `cors()`, and it takes the preflights of the routes that come after `cors()` with the same path. Write it after.
- **Options.** `origin`: `"*"` (the default), one origin, a list, or a function that is given the origin and the context and says whether it may; it can return a promise. `credentials`, which needs the origins to be named: with `"*"` it is an error when the app is written or the handler is made. `allowHeaders`: without it a preflight is allowed the headers it asks for, and with an empty list none. `exposeHeaders`, `maxAge` in whole seconds (anything else is an error, as a browser would not read it), `privateNetworkAccess`. A response that has `Vary: Origin` already is not given it twice.
- **`corsOptions()`** changes what it is given and leaves the rest. It is a chain like any other: given to one route, or used in a group or an app for the routes after it. `corsOptions(false)` turns sharing off for a route: its responses get no headers, preflights are not allowed its method, and a path that has only such routes gets no route for `OPTIONS`.
- **Errors get the headers.** So does what no route answers, when `onNoRoute` is given after `cors()`: it runs inside the hooks before it. Without it a 404 has no headers, and the browser reports it as a failed request and not as a 404.
- **`Vary: Origin`** is added whenever the answer depends on the origin, which is always unless `origin` is `"*"`. With `"*"` every response has `Access-Control-Allow-Origin: *`, also to a request without an `Origin`, so a cache can give its copy to anyone.

## CSRF

`csrf()` refuses a request that a page of another site made a browser send: a form there that posts here, or a script that fetches, with what the visitor's browser keeps for this site.

```ts
import { bartok, csrf } from "bartokjs";
import { parseFormData } from "bartokjs/multipart";

const app = bartok()
  .use(csrf())
  .get("/transfer", transferForm)
  .post("/transfer", parseFormData(), transfer);
```

- **No token, and nothing is kept.** It goes by what the browser says of a request, which a page cannot change: `Sec-Fetch-Site`, and `Origin` where that is missing. So a form needs no hidden field, and a script no header.
- **A `GET`, a `HEAD` and an `OPTIONS` pass.** They are what a link, an image and a preflight send, so a route for them should change nothing, with `csrf()` or without.
- **With `Sec-Fetch-Site`**, `same-origin` passes, and so does `none`, which is what the visitor did themselves (an address that was typed, a bookmark). Everything else is refused: `cross-site`, and `same-site` too, which is a page of a subdomain beside this one, or of another port. Every current browser sends the header over HTTPS and to `localhost` (Chrome since 76, Firefox since 90, Safari since 16.4).
- **Without it, the `Origin` has to be the one that the request was made to**: scheme, host and port, as `request.toURL()` has them. That is the case over plain HTTP to anything but `localhost`, and in a browser from before those. A server behind a proxy that ends TLS takes itself to be at `http://`, and refuses such a request from its own pages, unless it is told where it is: see [Behind a proxy](#behind-a-proxy).
- **With neither header a request passes.** It is not from a browser, so nothing was kept for it to ride on: a script, another server, a webhook. Or it is from a browser so old that it says nothing, which this does not protect.
- **`origins`** names other origins whose requests are taken as the site's own: one origin, a list, or a function that is given the origin and the context and says whether it is one; it can return a promise. An origin is written as a browser sends it (`https://app.example.com`), and one that is not is an error when the chain is made. The function is asked only for a request that would be refused, and never for the origin `null`. An origin that `cors()` lets in with `credentials` is to be named here as well, or what it sends is refused.
- **What is refused** is answered with the error `crossSiteRequest` (403), an empty response until an error map says otherwise. Its details say what was looked at: `site`, `origin`, and `own`, the origin that `origin` was compared with.
- **Use it before what reads the body**, and before the routes that it is for: a request that is refused runs nothing after it.
- **Beside `SameSite`.** The cookies that Bartok sets are `SameSite=Lax` unless said otherwise, which a browser does not send with a form of another site. `csrf()` is for what that leaves: a page of a subdomain beside this one, a cookie that was made `SameSite=None`, what is not a cookie (HTTP authentication, an address that is trusted), and a form that needs no cookie to do harm, as one that logs the visitor in as somebody else.

## Security headers

There is no plugin for the headers that tell a browser what a page may not do: they are constants, and which of them fit is the app's to say. A chain with one hook sets them:

```ts
import { bartok, chain } from "bartokjs";

const securityHeaders = chain().afterSerialization((response) => {
  const headers = response.headers;
  // The type that is said is the type: nothing is guessed from the content.
  headers.set("x-content-type-options", "nosniff");
  // Another site is told where a visitor came from, and not which page.
  headers.set("referrer-policy", "strict-origin-when-cross-origin");
  // Not in a frame of another site, nor a resource or a window of one.
  headers.set("x-frame-options", "SAMEORIGIN");
  headers.set("cross-origin-resource-policy", "same-origin");
  headers.set("cross-origin-opener-policy", "same-origin");
  // Over HTTPS alone for two years, once a browser has seen this.
  headers.set(
    "strict-transport-security",
    "max-age=63072000; includeSubDomains",
  );
});

const app = bartok().use(securityHeaders).get("/", home).onNoRoute();
```

- **`afterSerialization` sees every response of the routes after it**: a typed one, a `Response`, a redirect, and the 500 for what a handler threw.
- **What no route answers has them only with `onNoRoute`**, given after the chain, as with `cors()`: without it no hook runs for a 404 or a 405. `Strict-Transport-Security` is the one that should be on everything.
- **Take out what does not fit.** `Strict-Transport-Security` is not for a site that some still reach over HTTP, and `includeSubDomains` not for a domain with such a site under it. `Cross-Origin-Resource-Policy: same-origin` is not for images or scripts that other sites are to use.
- **A page that needs to be isolated** from other origins (for `SharedArrayBuffer`, or exact timers) also says `cross-origin-embedder-policy: require-corp`. This pair is what `secureContext` of Hattip's CORS plugin set.
- **A `Content-Security-Policy`** is written for the app that it is for, so it is not here. One with a nonce needs a value for each request, from a `derive` before the page is made.

## A request ID

`requestId()` gives every request an ID, as `ctx.requestId`: one that the request came with, from a proxy or a platform, or one that is made up. It is for telling the lines of one request apart in a log, and for handing on to what the request asks in turn.

```ts
import { bartok, text } from "bartokjs";
import { requestId } from "bartokjs/request-id";

const app = bartok()
  .use(requestId({ from: "cf-ray" }))
  .get("/", (ctx) => text(ctx.requestId));
```

- **Made up**, where nothing else is said: `crypto.randomUUID()`, or what `generate` returns, which is given the context.
- **Used again**, with `from`: the name of a header (`cf-ray` behind Cloudflare, `x-request-id` behind many proxies), or a list of names, of which the first that the request has counts. A request that has none gets one that is made up.
- **A header is the client's text**, unless a proxy that every request comes through writes it. So it is cut at 128 characters, and one with anything in it but the visible characters of ASCII is not taken. And the ID is no secret and proves nothing.
- **From anywhere**, with a function, for what is in no header. What it returns is taken as it is:

  ```ts
  // On AWS Lambda
  requestId({
    from: (ctx) => {
      const adapter = ctx.request.adapter;
      return adapter.name === "aws-lambda"
        ? adapter.context.awsRequestId
        : undefined;
    },
  });
  ```

- **The response says it only when asked**: `header: true` for `x-request-id`, or the name of another header. Then every response of the routes after it has it, a 500 too; what no route takes has it only with `onNoRoute`, as with every hook.
- **Put it first**, before [a timeout](#a-timeout) and [the log](#a-log), so that what they answer and write has the ID.

## A log

`requestLog()` writes a line for every request, and gives the handlers a logger, `ctx.log`.

```ts
import { bartok, json } from "bartokjs";
import { requestLog } from "bartokjs/log";
import { requestId } from "bartokjs/request-id";

const app = bartok()
  .use(requestId())
  .use(requestLog())
  .get("/notes/{id}", async (ctx) => {
    const note = await db.note(ctx.params.id);
    ctx.log.info({ note: ctx.params.id, found: !!note }, "read a note");
    return json(note ?? null);
  });
```

```
{"level":"info","time":1797431557180,"requestId":"0190…","note":"7","found":true,"msg":"read a note"}
{"level":"info","time":1797431557181,"requestId":"0190…","method":"GET","path":"/notes/7","route":"/notes/{id}","status":200,"ms":0.6,"msg":"request"}
```

- **The line of a request** has the method, the path, the pattern of the route, the status and the time in milliseconds. Its level is by the status: `error` from 500, `warn` from 400, `info` below. Nothing is written unasked that could be private: no header and no query.
- **`ctx.log`** has `debug`, `info`, `warn` and `error`, each given a message, or fields and a message, and `child(fields)` for a logger that writes those fields with every line. Something that was thrown is given as the field `err`: `ctx.log.error({ err: error }, "The mail was not sent")`.
- **With [a request ID](#a-request-id) before it**, the line and everything that is written through `ctx.log` have the ID.
- **Where it is written**, unless another logger is given: to the console, through the method of the level (`console.info`, `console.warn`…), which is what a platform tells the levels by. A line is JSON, except in a terminal, where it is one to read:

  ```
  14:32:37.184 INFO  request requestId=0190… method=GET path=/notes/7 route=/notes/{id} status=200 ms=1.2
  ```

  `format: "json"` or `"text"` says which, whatever the output is; a runtime that cannot tell what its output is (Cloudflare Workers) writes JSON. `level` is the lowest level that is written, `"info"` unless said. `consoleLogger()` is that logger by itself, with the same two options, for what is written outside a request.

- **Another logger** is given as `logger`: anything with those five methods, which a logger of pino is as it is.

  ```ts
  import { logUnhandledError, requestLog } from "bartokjs/log";
  import { pino } from "pino";

  const logger = pino();
  const app = bartok().use(requestId()).use(requestLog({ logger }));
  serve(app, { onUnhandledError: logUnhandledError(logger) });
  ```

- **What was thrown** and nobody answered is printed with `console.error`, as without a log, and the line of its request says 500. `logUnhandledError(logger)` is a function for `onUnhandledError` that writes it as an `error` instead: through the logger of its request, so with the ID, and through the one that it is given where no request has one.
- **A route says what its line is**, in its [meta](#meta): `logOptions(false)` for none, for what a load balancer asks every few seconds, or a level for the line of a request that went well. One that failed is written at its own level still, and `ctx.log` is there either way.

  ```ts
  app.get("/health", logOptions(false), () => text("ok"));
  ```

- **More fields** for the line with `fields`: who asked, which tenant. The function is called when the response is there, with the context as it is then, so with what the hooks after the log defined, whose keys the type cannot know.

  ```ts
  requestLog({
    fields: (ctx) => ({ user: (ctx.user as User | undefined)?.id }),
  });
  ```

- **When it is written**: when the response is there, not when it has been sent. For a body that is streamed, the time is the time until its headers, and what goes wrong while it is sent is not in the line.
- **Where to put it**: after the request ID, and before [a timeout](#a-timeout) and whatever else may answer in the place of a handler, so that the line has the answer that the client gets. What no route takes has a line only with `onNoRoute`, as with every hook.

## Tracing

`tracing()` makes a span of [OpenTelemetry](https://opentelemetry.io/) for every request. It is the active one while the request is handled, so what a handler starts meanwhile (a query, a `fetch`, anything that a library with instrumentation does) is under it.

```ts
import * as api from "@opentelemetry/api";
import { bartok, json } from "bartokjs";
import { tracing } from "bartokjs/tracing";

const app = bartok()
  .use(tracing(api))
  .get("/notes/{id}", async (ctx) => json(await db.note(ctx.params.id)));
```

It is given the API of OpenTelemetry and imports nothing: Bartok does not depend on it, and the API that it traces with is the app's own copy, which is the one that the rest of the app's instrumentation uses. **Setting OpenTelemetry up is the app's**, before the first request: where the spans go, what makes a span the active one, and what reads the trace of a caller from a request. By hand that is this, and `NodeSDK` of `@opentelemetry/sdk-node` does the same:

```ts
import { context, propagation, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import {
  BasicTracerProvider,
  BatchSpanProcessor,
  ConsoleSpanExporter,
} from "@opentelemetry/sdk-trace-base";

trace.setGlobalTracerProvider(
  new BasicTracerProvider({
    spanProcessors: [new BatchSpanProcessor(new ConsoleSpanExporter())],
  }),
);
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
propagation.setGlobalPropagator(new W3CTraceContextPropagator());
```

- **The span is named after the route**, `GET /notes/{id}`, and not after the path, which is another for every note. It says what the conventions for HTTP ask of a server: `http.request.method`, `url.path`, `url.scheme`, `http.route`, `http.response.status_code`, and the client's `user_agent.original`. The query string is left out, since that is where secrets end up.
- **It is on the trace of the caller**, by the `traceparent` of the request, where a propagator is set up.
- **A status from 500 is an error**: the span's status says so, and `error.type` is the status. What was thrown and nobody answered is recorded as the span's exception, and `error.type` is its name. A 404 or a 401 is the client's doing and no error of the server.
- **More attributes** with `attributes`, which is given the context when the request arrives. A handler adds its own to the active span.

  ```ts
  tracing(api, {
    attributes: (ctx) => ({ "url.query": ctx.request.queryString.slice(1) }),
  });

  api.trace.getActiveSpan()?.setAttribute("note.id", ctx.params.id);
  ```

- **Where a request has a span already, that one is used** and no other is made. Deno makes one for every request when its own tracing is on (`OTEL_DENO=true`), and so does the instrumentation of `node:http`: such a span knows everything of the request but its route. `tracing()` names it after the route and sets its `http.route`, adds what `attributes` says and what was thrown, and leaves the rest to who made it. `span: "new"` makes one under it all the same.
- **The lines of [the log](#a-log) have the IDs of the trace** with `fields`, where the log is after the tracing:

  ```ts
  bartok()
    .use(tracing(api))
    .use(
      requestLog({
        fields: () => {
          const span = api.trace.getActiveSpan()?.spanContext();
          return span ? { trace_id: span.traceId, span_id: span.spanId } : {};
        },
      }),
    );
  ```

- **It ends when the response is there**, not when it has been sent. The time that a body which is streamed takes is not in it, and what such a body starts while it is sent is not under it.
- **Where to put it**: first. A route before it has no span, and the time of a hook before it is not in the span. A route that [declines](#routes-that-decline) ends its span with no status, and the route that takes the request then has a span of its own.
- **A span is the active one through the context manager**, which is made of `AsyncLocalStorage`. Without one, a request still has its span, and nothing is under it.
- **What it costs** is mostly OpenTelemetry's: with the setup above, about 1.5 µs a request on Node and 0.7 on Bun, where starting a span, making it the active one and ending it by hand takes 1.0 and 0.6. With nothing set up it is about 0.25 µs.

It was run with the API 1.10, `sdk-trace-base` and `core` 2.12 and `context-async-hooks` 3.1 on Node, Bun and Deno, and with Deno's own tracing in the place of those. It was not run with `NodeSDK`, nor with the instrumentation of `node:http`. There is nothing here for metrics.

## A timeout

`timeout(ms)` answers a request that takes too long: when the time is up, the client gets a 503, and the handler is told.

```ts
import { bartok, cors, json, meta } from "bartokjs";
import { timeLimit, timeout } from "bartokjs/timeout";

const app = bartok()
  .use(cors())
  .use(timeout(5_000))
  .get("/report", async (ctx) =>
    json(await db.report({ signal: ctx.timeout.signal })),
  )
  // An upload has longer, and a route may have no limit at all.
  .post("/files", meta(timeLimit, 60_000), upload)
  .get("/export", meta(timeLimit, Infinity), exportAll);
```

- **What is timed** is what comes after it: the hooks on the way in, the handler and the way back, until there is a response. A body that is streamed is not timed, so a stream, server-sent events and a WebSocket are not cut. A body that a parser reads is, so a route for uploads says a longer time.
- **Nothing stops a handler that is running.** It is a [middleware](#middleware) that does not wait: the client is answered, and the handler and the hooks after the timeout run on, for a response that nobody is sent and whose body is closed. The cleanups of the request wait until that has ended.
- **`ctx.timeout` tells the handler.** `signal` is a signal that aborts when the time is up, with a `TimeoutError` as that of `AbortSignal.timeout()`: give it to what can be stopped, a `fetch()` or a query. It is made when it is first read, so a request that does not read it pays nothing for it. `expired` says the same without a signal, for a loop that looks between its steps, and `ms` is the time that the request has.
- **Where to put it**: after what every response needs (the headers of CORS, the security headers, the log), which is before it in the chain and so sees the 503; and before everything that can be slow, which only then is timed.
- **A transaction** goes after the timeout, with the signal given to its queries. Then waiting for a connection counts, and a handler that is late throws where it next asks the database, so the transaction is rolled back. Without the signal the handler ends as if nothing had happened, and what it did is committed after the client was told otherwise.
- **The answer** is the failure `timeout`: an entry of that name in the [error map](#errors) says what it looks like, and is given `{ ms }`. Without one it is an empty 503. It is among the responses of the routes in the types, so the typed client knows of it.
- **The time of one route** is in its meta: `meta(timeLimit, ms)`, with `Infinity` for none. `timeout(Infinity)` is for where only such routes are to have one.
- **The time counts from where what follows first waits** for something: what runs before that could not be interrupted anyway, and a request that never waits gets no timer. A request that goes on to another route (`NO_MATCH`, a rewrite) has the time again for that route.

## A rate limit

`rateLimit()` lets a client ask the routes after it only so often, and answers what is over with a 429. `rateLimiter()` is the same count for what is not one request, to ask in a handler.

```ts
import { bartok } from "bartokjs";
import {
  memoryRateLimitStore,
  rateLimit,
  rateLimitOptions,
} from "bartokjs/rate-limit";

const storage = memoryRateLimitStore();

const app = bartok()
  .use(rateLimit({ storage, limit: 100, window: 60 }))
  .get("/articles", listArticles)
  .get("/health", rateLimitOptions(false), health)
  .post("/export", rateLimitOptions({ cost: 10 }), exportAll)
  .post(
    "/login",
    rateLimitOptions({ name: "login", limit: 5, window: 900 }),
    login,
  );
```

- **`limit` requests in `window` seconds**, in a window that slides: what a window counted is forgotten evenly in the course of the next. So no more than the limit ever passes at once, where a count that starts again every minute lets twice the limit through around the full minute.
- **Who is counted** is the address of the client, `request.remoteAddress`. An IPv6 address is counted with its network, the first 64 bits, since a subscriber has at least that many addresses to come from. A request without an address is not counted. Behind a proxy the address is the proxy's, and everybody is one client, until the server is told that it stands [behind a proxy](#behind-a-proxy).
- **`key`** says who is asking in place of the address, for a limiter after what knows the user. `null` is not counted. `byAddress` is the key that is used without one, to fall back on, and `limit` may be a function of the context as well:

  ```ts
  rateLimit<BaseContext & { user: User | null }>({
    storage,
    limit: (ctx) => (ctx.user?.plan === "paid" ? 1000 : 100),
    window: 60,
    key: (ctx) => ctx.user?.id ?? byAddress(ctx),
  });
  ```

- **What is over** is answered with the failure `tooManyRequests`: an empty 429 with `Retry-After`, the seconds after which a request would pass. An entry of that name in the [error map](#errors) gives it a body, is given `{ name, limit, retryAfter }`, and its answer has the `Retry-After` too unless it says its own. The 429 is among the responses of the routes in the types. What is refused is not counted, so a client that goes on asking is let in again when one that waited would be.
- **`ctx.rateLimit`** tells the handlers what the limiter knows: `limit`, `remaining`, `reset` (in how many seconds nothing is counted any more) and the `name` of the limit. It is `undefined` for a request that was not counted.
- **The only header is `Retry-After`.** The `RateLimit` headers are a draft whose form has changed from version to version, and the `X-RateLimit-*` ones are nobody's standard. `onResponse(response, state, ctx)` sees every response of a request that was counted or refused, for the headers that your clients read:

  ```ts
  rateLimit({
    storage,
    limit: 100,
    window: 60,
    onResponse(response, state) {
      response.headers.set("x-ratelimit-limit", String(state.limit));
      response.headers.set("x-ratelimit-remaining", String(state.remaining));
    },
  });
  ```

- **A route says otherwise** in its [meta](#meta), with `rateLimitOptions()`: `false` for no limit; `{ cost }` for a request that counts as more than one; or a limit of its own, `{ name, limit, window }`, which is counted apart under its name, and together with the other routes that say the same name.
- **Two limits at once**, as ten in a second and a hundred in a minute, are two limiters, each with a `name` when they share a store. A request that the second refuses was counted by the first.
- **A store that fails does not fail a request**: the request passes, and the error is reported as an unhandled error.
- **What no route takes is not counted**, as with every hook, unless [`onNoRoute`](#a-request-that-no-route-takes) comes after the limiter. Much of what a scanner sends is of that kind.
- **Where to put it**: after `cors()` and [the log](#a-log), so that a 429 has their headers and its line. Before authentication when it counts by address, so that guessing passwords is counted; after it when the key is the user. Before [a cache](#a-cache) it counts every request, and after it only those that the cache did not answer.
- **`storage`** may be a function of the context that gives the store, for one that comes with the request.

The stores:

| Store                         | Where it counts               |                                                                                                                                                                                                                                                                        |
| ----------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `memoryRateLimitStore()`      | In the memory of the process. | No more than `maxKeys` clients (100,000): beyond that the oldest are forgotten, and can start again. It answers without a promise, so a request that does not wait stays so.                                                                                           |
| `redisRateLimitStore(client)` | In Redis or Valkey.           | Every server that asks the same database counts together. The client is ioredis, iovalkey, or node-redis from version 4. It is asked once for each request, with a script, and the windows are by the clock of the database. Keys have `rate:` before them (`prefix`). |

- **A store in memory is the limit of one process.** Behind a balancer every server lets the whole limit through, and so does every isolate of a worker. A limit that is to hold for all of them needs a store that they share.
- **The store in Redis was run against Redis 7.4** by its tests, with a client of their own. The libraries were not there: how each of them is asked to run a script is by their documentation.
- **A store of your own** is an object with `hit(key, { limit, window, cost })`, which counts and answers in one step: `{ allowed, remaining, retryAfter, reset }`, the last two in seconds. It may have `reset(key)`. A cost of `0` counts nothing and says whether one more would pass. How it counts is its own business; `slidingWindow()` is the arithmetic of the store in memory, for one that keeps the counts of two windows somewhere else. What it has to be able to do is to add to a count in one step for everybody who asks: a store that is the same everywhere only after a while lets more through than the limit, without a word.

### By hand

```ts
import { rateLimiter } from "bartokjs/rate-limit";

const failedLogins = rateLimiter({
  storage,
  limit: 5,
  window: 900,
  name: "failed-login",
});

app.post("/login", parseJson(Login), async (ctx) => {
  const { email, password } = ctx.body;

  const state = await failedLogins.check(email);
  if (!state.allowed) return fail(ctx, "tooManyAttempts", 429);

  const user = await logIn(email, password);
  if (!user) {
    await failedLogins.hit(email);
    return fail(ctx, "wrongPassword", 401);
  }

  await failedLogins.reset(email);
  // …
});
```

- **`hit(key, cost?)`** counts, 1 unless said, and says whether there was room. **`check(key)`** counts nothing and says whether one more would pass. **`reset(key)`** forgets what was counted, where the store can.
- **The key is anything**: an account, an address to send mail to, a user whose requests cost what they turn out to cost. The `name` is before every key in the store.
- **What the store throws is thrown**: here the handler decides what a store that fails means.

## A cache

`cache()` keeps the responses of the routes after it and answers with what it kept. `computeCached()` does the same for a value that a route works out.

```ts
import { bartok, empty, json } from "bartokjs";
import { cache, memoryCacheStore } from "bartokjs/cache";

const storage = memoryCacheStore();

const app = bartok()
  .use(authentication)
  .use(cache({ storage, ttl: 60, swr: 600 }))
  .get("/books/{id}", (ctx) => json(db.book(ctx.params.id)))
  .delete("/books/{id}", async (ctx) => {
    await db.remove(ctx.params.id);
    storage.removeItem(`/books/${ctx.params.id}`);
    return empty();
  });
```

- **What is before it in the chain runs for every request, and what is after it does not run for a request that is answered from the cache.** So a guard belongs before it, as `authentication` above, and so does `cors()`. What makes a response differ from one client to the next has to be in the key, or the response must not be kept at all.
- **What is kept** is the answer to a `GET` with the status 200. A `HEAD` is answered from what a `GET` left and leaves nothing itself; every other method goes through untouched. `shouldCache(response, ctx)` says which responses are kept in place of those with a 200.
- **What is never kept**, whatever `shouldCache` says: a response that sets a cookie; one whose `Cache-Control` says `no-store` or `private`; one whose `Vary` names a header that the cache was not told of; a part of something (206) and a 304; a file; a body that is larger than `maxSize` (1 MiB unless you say).
- **`ttl`** is for how many seconds a response is fresh. **`swr`** is for how many more seconds it is still given when it is no longer fresh: the first request that finds it so has a new one made, and nobody waits for that. **`xfetchBeta`** has a response made again a little before it stops being fresh, by a draw at each request whose odds rise as the end comes near and with the time that the response took to make; `1` is the usual setting. So a response that many ask for does not run out for all of them at once.
- **A response is made again behind an answer.** The request that has it made, by `swr` or by the lot of `xfetchBeta`, is answered with the response that is kept, as everybody else is, and the new one is made behind that answer: by the same request, with its context, as the handler would have made it anyway.
  - The hooks before the cache see the response that was given, so [a log](#a-log) has that one and its time. The handler and the hooks after the cache run for a response that nobody is sent: its body is read to be kept, and `onResponse` does not see it.
  - What a hook before the cache gives back in a [cleanup](#cleanup) is given back when the run behind the answer has ended.
  - The work is given to `request.waitUntil()`: a server that closes waits for it, and a worker goes on for it. Where `waitUntil()` holds a response back, as in a function of AWS Lambda that answers with a whole response, the client waits all the same.
  - A route that answers without waiting for anything has made the new response before the old one could be given: then the new one is the answer.
  - **On Deno the handler is told that its client left**, as after every response there: the signal of a request is aborted when a response has been sent, unless Deno runs with `--unstable-no-legacy-abort`. A handler that stops by `abortSignal` makes nothing behind an answer.
- **`background: false` has that one request wait** for the new response, and answers it with that; everybody who comes meanwhile gets the old one. Nothing runs behind an answer then.
- **The cache is a hook, or a [middleware](#middleware) where it has to be.** Only a middleware can answer and let the rest run on, and it costs a request that goes through it some 25 to 50 ns more than a hook. So the cache is one only where a response can be made again behind an answer: with `swr` or `xfetchBeta`, and without `background: false`.
- **The key** is the path and the query string, or what `key(ctx)` returns. The path is as it came, so `/books/1` and `/books/1/` are kept apart. A query string is the client's to write: where it does not matter, leave it out of the key, so that a client cannot fill the store.
- **`vary`** names the headers of a request that a response depends on, such as `["accept-language"]`. Their values become part of the key, as they came, and a response whose `Vary` names one of them can be kept. `cors()` after the cache adds `Vary: Origin` to what the cache sees: put it before, or name `origin`.
- **A body that is a stream is kept while it is sent.** The client reads it, and what it reads is put aside, up to `maxSize`. Nothing is read for the sake of the cache, and nothing is kept when the client leaves before the end. The next answer has the body whole.
- **Requests at the same time for what is not kept** wait for the one that is making it and are answered with what it made, or make it themselves when that one had nothing to keep. This is within one process. `coalesce: false` turns it off.
- **A request that has what is kept already gets a 304**, which has no body. A response with the status 200 is kept with an `ETag` made of its body, unless its route set one, and a request that names the tag (`If-None-Match`) is answered with a 304 in the place of the response: with the headers that the response had, but for those that are about a body. Where a response has a `Last-Modified`, a request without a tag is asked by its `If-Modified-Since`.
  - The tag is made once, when the response is kept, and is on the response that is made as well: about 3 µs for a body of 10 kB. It is a weak one, of a hash that is no cryptographic one ([`weakTag()`](#an-entity-tag)); `etag: (body) => …` makes it of another.
  - It is made of the body alone. So a response that is made again and comes out the same has the tag that it had, and a client that has it goes on getting a 304.
  - The first response of a body that is a stream has no tag: its headers have gone before its end is known. What is kept has one.
  - `onResponse` sees the 304.
  - It costs an answer from the cache one read of a header of the request, which is nothing to speak of on Node and on Deno. **On Bun the first read of any header of a request costs 0.7 to 1.9 µs**, the more the more headers there are, since Bun makes them then: under load a cached route answered 9% fewer requests where nothing else had read a header, and no fewer where something had (the cookie of a session, `cors()`, the cache's own `vary`).
  - **`etag: false`** turns all of it off: nothing has a tag made, and no request is asked what it has, also not for a tag that a route set.
- **An answer from the cache** has the headers that the response had, and an `Age` in seconds. `onResponse(response, { hit, stale }, ctx)` sees every response that went through the cache, for a header that says which it was, or a count; what it does to a response is for that request and is not kept.
- **`storage.removeItem(key)`** takes a response out before its time, as the route for `DELETE` does above.
- **Measure before you cache.** An answer from the store in memory costs about 350 ns on Node, and a route that returns a small JSON of what it has at hand about 110: a cache in front of that one makes it slower. A store that is somewhere else costs every request a trip there. A cache pays where making the response costs more than asking the store for it.
- **A store that fails does not fail a request.** One that cannot be read is taken to have nothing, a write that fails leaves the store without the response, and both are reported as unhandled errors.
- **`storage`** may be a function of the context that gives the store, for one that comes with the request, as a binding of a worker does. What the function needs of the context is said as the type parameter: `cache<BaseContext & { env: Env }>({ storage: (ctx) => kvCacheStore(ctx.env.CACHE), ttl: 60 })`, after `bindings<Env>()`.

The stores:

| Store                     | Where the responses are                                              |                                                                                                                                                                        |
| ------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `memoryCacheStore()`      | In the memory of the process.                                        | No more than `maxEntries` (1,000) and about `maxSize` bytes (64 MiB): what was asked for longest ago goes first. Each process has its own.                             |
| `redisCacheStore(client)` | In Redis or Valkey, as strings.                                      | The client of the session store: ioredis, iovalkey, or node-redis from version 4. Keys have `cache:` before them (`prefix`).                                           |
| `kvCacheStore(namespace)` | In Cloudflare Workers KV, or what has its `get`, `put` and `delete`. | Made for each request, of the binding. KV keeps nothing for less than a minute, and a change is seen everywhere only after a while. Keys have `cache:` before them.    |
| `webCacheStore()`         | In the cache of the platform (`caches`), as responses.               | Cloudflare Workers (`caches.default`, or one by `name`), the functions of Netlify, Deno. For `cache()` alone. A body is given on as a stream and not read into memory. |

- **The cache of a platform is that of one place.** On Cloudflare and on Netlify it is the cache of a data center or a region, and so is what `removeItem` takes away. On Netlify a deployment empties it. Deno outside Deno Deploy keeps it on a disk and drops nothing by itself: the store drops what is too old when it is asked for, and what nobody asks for again stays.
- **One client, several caches.** The prefix belongs to the store: two stores on one client with two prefixes are two caches. Give the responses and the values of `computeCached` different ones when they share a client, since a path can be a key of both.
- **A store of your own** is an object with `getItem(key)`, `setItem(key, value, ttl)` and, where it can, `removeItem(key)`, by the names of the Web Storage API and of [unstorage](https://unstorage.unjs.io). It is told for how many milliseconds to keep a value, and may forget it sooner or later: what is kept says itself until when it is good. One that keeps strings writes a value with `stringifyCached()` and reads it with `parseCached()`, which are JSON that keeps bytes, as the body of a response that was a stream is.

### A value

```ts
import { computeCached } from "bartokjs/cache";

app.get("/stats", async (ctx) => {
  const stats = await computeCached({
    ctx,
    storage,
    key: "stats",
    compute: () => db.computeStats(),
    ttl: 60,
    swr: 300,
  });

  return json(stats);
});
```

- **`ttl`, `swr` and `xfetchBeta`** are those of `cache()`, and nobody waits here either: a value that is no longer fresh, or that draws the lot, is given as it is, and the new one is made behind it (`request.waitUntil()`). There is no `background: false` for a value.
- **`ctx`** has to be said: the context of the request, or `null` outside one. With `null` the work behind a value is nobody's to wait for, and what goes wrong is printed.
- **`inflightMap`** is a `Map` that is kept between the calls, at the top of a module, by which calls for the same key at the same time share one `compute`.
- **The type** of the value is that of `compute`. It is a claim about what the store gives back, which is not checked.
- **A store in memory gives the value itself**, not a copy: who changes it changes what the next one gets.

## An entity tag

`etag()` gives the responses of the routes after it an `ETag`, and answers a request that has what it asks for already with a 304, which has no body. `cache()` does this by itself for what it keeps: this is for the routes that have no cache.

```ts
import { bartok, json } from "bartokjs";
import { etag } from "bartokjs/etag";

const app = bartok()
  .use(etag())
  .get("/books/{id}", (ctx) => json(db.book(ctx.params.id)));
```

- **A response with the status 200 to a `GET` or a `HEAD`** is given a tag made of its body, unless it has one. Then the tag is looked for in the `If-None-Match` of the request, weak or not, and where the request has no tag, the `Last-Modified` of the response is held against its `If-Modified-Since`. Nothing else is touched.
- **The 304** has the headers of the response but for those that are about a body (`content-type`, `content-length`, `content-encoding`, `content-language`, `content-range`, `transfer-encoding`): its tag, its `cache-control`, its cookies.
- **It saves what is sent, not what is done.** The handler has run and the body is made by the time there is something to compare. A handler that knows a version of what it gives before it makes it saves the work too, by asking itself:

  ```ts
  app.get("/books/{id}", async (ctx) => {
    const tag = `"${await db.versionOf(ctx.params.id)}"`;
    if (ctx.request.headers.get("if-none-match") === tag) {
      return empty({ status: 304, headers: { etag: tag } });
    }

    return json(await db.book(ctx.params.id), { headers: { etag: tag } });
  });
  ```

  With `etag()` before it, the tag of such a route is left as it is and compared for the requests that name it in another way: as a weak one, or among others.

- **A tag costs a hash of the body, for every response**: about half a microsecond for 1 kB and 3 µs for 10 kB. With the headers that the response then has, a route that returns 1 kB of text takes about 800 ns in place of 110, on Node.
- **`weakTag(body)`** makes the tag, of a string or of bytes: `W/"5-2b2444a0db91def7"` for `"hello"`, which is the length of the body and 64 bits of MurmurHash3. It is weak because a body may be sent in more than one way, compressed or not, and only a weak tag may stay the same for those. It is no cryptographic hash and need not be one: a tag tells two versions of what one URL gives apart, and two of them have the same one by chance once in 2^64 times. Someone who writes both versions can make them collide, and gains that a client keeps the older of the two. Where that matters, make the tag of a hash that holds against it, here and for `cache()`:

  ```ts
  import { createHash } from "node:crypto";

  etag({
    tag: (body) => `"${createHash("sha256").update(body).digest("base64url")}"`,
  });
  ```

- **`tag: false`** makes no tags, and compares those that the routes set.
- **A body that is a stream is left alone**: it would have to be held back whole before its first byte could go. `collect: 65536` does that for the streams of up to so many bytes, and one that turns out larger is sent on from where it was, without a tag. Never a stream of events, a file (`file()` and `serveStatic()` answer for theirs), or a connection that is taken over. A tag that a route set for a stream is compared all the same.
- **With a cache**, `etag()` belongs before it, for the routes that the cache does not keep. After the cache it would make a 304 where the cache looks for a response to keep, and a 304 is never kept.

## Files

`file()` makes the response that sends one file. It is in an entry of its own, since it needs a file system:

```ts
import { bartok } from "bartokjs";
import { file } from "bartokjs/static";

const app = bartok().get("/robots.txt", (ctx) =>
  file(ctx.request, "public/robots.txt"),
);
```

- **The body is a stream that says that it is a file.** A hook that reads the body of a response reads it as any stream: it is an async iterable of the file's bytes, opened when it is first read and not before, so a response that is not sent opens nothing. An adapter sees that it is a file and sends it the way that is best where it runs: on Bun as a file of Bun's (`Bun.file`), which Bun sends without reading it into the program, on Deno as a file that Deno has open (for a whole file), on Node with a stream of the file system.
- **It answers as a file server does.** The response has `content-type`, `content-length`, `etag`, `last-modified` and `accept-ranges`. A request that has a copy which is still good (`If-None-Match`, or `If-Modified-Since` where there is no tag) gets a 304. The date has to be one as `Last-Modified` is sent, or it is ignored: `2030` is no date here. A request for a part (`Range` with one range, and `If-Range`) gets a 206 with that part, or a 416 when the file has no such part; for more than one range it gets the whole file. A `HEAD` gets the headers, and the file is not opened.
- **The content type** follows from the end of the name, for the usual types of what a web server sends, and is `application/octet-stream` for the rest. The option `contentType` says another, and `headers` adds headers such as `cache-control`: to the file, a part of it and a 304, and not to a 416.
- **What is known about the file can be given**: `size`, `lastModified`, `etag`. With `size` the file system is not asked about the file, and `file()` returns the response and not a promise.
- **The path is taken as it is.** What a request says must not become part of it unchecked. A file that is not there is an error, so a 500: for a file that may not be there, look first and return `NO_MATCH`.

The kinds of body a response can have stay what they were: nothing, a string, bytes, or an async iterable of bytes. A body that is a file is the last of these, with the mark `FILE` that gives its path, the first and the last byte to send, and whether that is the whole file.

### A directory

`serveStatic()` is an app that sends the files of a directory. Use it where the files are to be found:

```ts
import { bartok, text } from "bartokjs";
import { serveStatic } from "bartokjs/static";

const app = bartok()
  .use(
    "/assets",
    serveStatic("public/assets", {
      headers: { "cache-control": "public, max-age=31536000, immutable" },
    }),
  )
  .get("/api/hello", () => text("Hello"))
  .use(serveStatic("public"));
```

- **It is one route, whatever the number of files**: a `GET` (so a `HEAD` too) for everything under the place where it is used. The directory is a path, read against the directory that the program runs in, or a `file:` URL (`new URL("./public", import.meta.url)`).
- **The file system is asked for every request**, so a file that is added, changed or removed while the server runs is seen. Each file is sent as `file()` sends one: with a 304 for a copy that is still good, with parts, with a tag of its size and time.
- **`prescan: true` reads the directory once instead**, when `serveStatic()` is called, and a request is answered from what was found then, without asking the file system. It is for a directory that does not change while the server runs, such as what a build has made: a file that is added is not found, and one that is changed is sent with the size it had: no further than that when it has grown, and with the connection closed where it ends when it has shrunk, since the response has said how long it is. A directory that is not there is then an error at the start.
- **Where there is no file, the request goes on.** The route returns `NO_MATCH`, so a route that is added later for the same path gets the request, and `onNoRoute` after the last. A static app at the root can stand before the routes of the app or after them; it takes only what it has a file for.
- **A directory sends its `index.html`.** Asked for without a slash at its end, it is answered with a redirect (301) to the path with one, so that the links in the page are read against the right path. A file asked for with a slash at its end is not found. For a request that was rewritten, the redirect is to the path that came, not to the one where the files are, and it is that path's slash that counts. The option `index` names another file, or is `false` for none. One whose name starts with a dot is sent with `dotfiles` only.
- **A path cannot leave the directory.** Dots in a path are resolved before a route is looked for, encoded or not, so `/assets/../secret` never reaches this route. What is left is decoded name by name, and a name that is empty, or has a slash, a backslash or a NUL in it once decoded, is not found. A link in the directory is followed, wherever it leads: do not let those who upload make links.
- **Names that start with a dot are not sent**, neither files nor what is under such a directory, unless `dotfiles` is `true`.
- **`contentType` and `headers`** can be functions that are given the file (its path, size and time of last change): for a type that the table lacks, or for headers that differ by file. They are called for every request, and with `prescan` or a manifest once for a file, at the start.

### A manifest

`scanStatic()` reads a directory and says what it has, as an object that can be written down as JSON. A script that builds the app writes it once:

```ts
import { writeFileSync } from "node:fs";
import { scanStatic } from "bartokjs/static";

writeFileSync("dist/static.json", JSON.stringify(scanStatic("dist/client")));
```

And the app is given it when it runs:

```ts
import manifest from "./static.json" with { type: "json" };

const app = bartok().use(serveStatic("dist/client", { manifest }));
```

- **The directory is not read at the start**, and no file is asked about: a request is answered from the manifest, and the file is opened when it is sent. What the manifest lacks is not sent, whatever the directory has.
- **A tag of what is in the file.** `scanStatic()` reads each file and gives it an `etag` made of its content, so the tag is the same after the app is built again with the file unchanged, on another machine too, where the time of a file means little. Such a file has no `last-modified`. With `hash: false` the files are not read, and the manifest has the time in place of the tag.
- **`dotfiles` is an option of `scanStatic()`** then, since it decides what the manifest has. `index`, `contentType` and `headers` stay options of `serveStatic()`.
- **The manifest is plain**: `{ version: 1, files: { "/css/site.css": { size, etag } } }`, each file by its path under the directory. It can be made by other means, such as from what a bundler says it wrote.

`prescan: true` is the same without the file: `scanStatic()` at the start, with `hash: false`.

### Files that were compressed before

A build that writes `app.js.br` and `app.js.gz` beside `app.js` has done the work of compressing once, and better than a server does it for each request. `precompressed` sends those:

```ts
const app = bartok().use(
  serveStatic("dist/client", { manifest, precompressed: true }),
);
```

- **A client that takes it is sent the compressed file as the file that it is of**: with the content type of `app.js`, `Content-Encoding: br` and `Vary: Accept-Encoding`. One that does not is sent `app.js`, also with the `Vary`, since which of them is sent hangs on the request. A file with nothing beside it is as ever.
- **`true` is `["br", "gzip"]`**, for files that end in `.br` and `.gz`. A list names the encodings, the one that is rather sent first; `"zstd"` is `.zst`. Among those that the client takes, with a weight that is not 0, the order of the list decides and not the client's.
- **It needs `prescan` or a manifest**, and is an error without one: which files have such a file beside them is found when the directory is read, so a request costs no question to the file system, and a file with nothing beside it costs nothing more than before.
- **Each form is a file of its own to a cache**: its own tag, its own size, and its own parts, since a `Range` is a part of what is sent.
- **Nothing is compressed here, and nothing checks that the two are the same file.** A compressed file that is asked for by its own name is sent as the file that it is.

## Forms

`parseFormData()` reads the form that a request has as its body, and puts it in the context as `body`: a `FormData`, which is what a library that validates forms takes. It reads `multipart/form-data`, with or without files, and `application/x-www-form-urlencoded`.

```ts
import { parseFormData } from "bartokjs/multipart";

app.post("/articles", parseFormData(), ({ body }) => {
  const title = body.get("title"); // a string
  const cover = body.get("cover"); // a File
  // Or all of it to a library: parseWithZod(body, { schema })
});
```

A multipart body is read as it comes, and the limits hold while it is, so a form that is too large is refused where it passes a limit: `maxFileSize` (4 MiB), `maxFiles` (16), `maxFieldSize` (64 KiB), `maxFieldsSize` (1 MiB for all the fields together: their values, and the names of the fields and the files, which are kept as well), `maxParts` (1024) and `maxSize`, for the whole body with what is skipped (none by default: the others say how much is kept). A limit of `0` is none.

A form that is `application/x-www-form-urlencoded` has no parts to tell apart while it comes, and is read whole, so **`maxSize` and `maxParts` are the limits that hold for it**: 1 MiB by default, and 1024 pairs of a name and a value. The limits of a field and of a file have nothing to hold there.

A form over a limit is answered with the error `payloadTooLarge` (413), whose details say which `limit`; a body that is not a whole form with `invalidFormData` (400); another content type with `unsupportedMediaType` (415). An error map says what these look like.

**With a schema**, as the only argument or as the option `schema`, the form is checked, and `ctx.body` is what the schema gives: `parseFormData(NewArticleForm)`. The schema is given the `FormData` itself, so it is one that takes a form, of a library that validates forms or of your own. Making an object of a form (which fields are numbers, which come more than once, what an empty one means) is left to it. A form that does not fit is answered with `schemaMismatch` (422), and the files that were stored for it are removed.

For the typed client a route with this parser takes a `FormData` or a `URLSearchParams`, whatever the schema: the names of the fields are not in the type.

A file has the `type` that its part said, in lower case, or `text/plain` when the part said none. So a list of the types that a route takes can be checked against it as it is. The type and the name are what the client says, and say nothing of what is in the file.

### Files that are not to be in memory

Without more, a file is read into memory. `storage` says where the files go instead, each as it comes, and `files` says which fields may have one.

```ts
import { parseFormData, StoredFile } from "bartokjs/multipart";
import { diskStorage } from "bartokjs/disk-storage";

const uploads = diskStorage({ directory: "./uploads" });

const articleForm = parseFormData({
  files: ["cover", "attachments"],
  storage: uploads,
  maxFileSize: 100 * 1024 * 1024,
});

app.post("/articles", articleForm, async ({ body }) => {
  const cover = StoredFile.from(body.get("cover"));
  await cover.keep();
  await db.articles.insert({ title: body.get("title"), cover: cover.key });
  // ...
});

app.get("/covers/{key}", async ({ params }) => {
  const cover = await uploads.get(params.key);
  if (!cover) return empty({ status: 404 });
  return new BartokResponse(cover.stream(), {
    headers: { "content-type": cover.type },
  });
});
```

**A file in a field that is not listed is skipped, unread.** It is not in the form, it is not stored, and it does not count as a file. **A `storage` is not taken without `files`**, and `parseFormData` throws a `TypeError` when it is made: a client could otherwise have a file stored for every request by sending it in a field that nobody looks at, and it would be removed afterwards, but written first. A form whose fields with files are not known beforehand has [an upload handler](#an-upload-handler).

**A stored file is temporary until it is kept.** When the request is done, however it ends, every `StoredFile` of the form is removed unless `keep()` was called on it. So nothing is left behind when a schema refuses the form, when the handler throws, or when a file came in a field that nobody looks at, which a schema drops without a word. A file that is not kept cannot be read after the handler has returned, not by a response that streams it either. The response does not wait for the removals: they are given to `request.waitUntil()`.

- **A `StoredFile` is a `File`** whose content is where it was stored. It has the `name`, the `type` and the `size` that it is given, so a schema's checks of those read nothing. `stream()`, `bytes()`, `arrayBuffer()` and `text()` ask `open(start, end)` for the bytes, and `slice()` gives a blob that asks for its own range when it is read. A stream that is made and never read opens nothing, and a read fails when the storage gives another number of bytes than the size says. `keep()` says that it stays, and has the storage do what that takes (`keep` of what it is made of, such as moving it out of a temporary place); `remove()` takes it away from where it is, and a file that was removed cannot be kept: `keep()` fails then.
- **`StoredFile.from(file)` is the file as a stored one**, where the types say `File`: the same object, or a `TypeError` for what is not one. A schema that the browser uses too has to say `z.file()`, since a browser has plain files, and what it gives is a `File`; a schema for the server alone can say `z.file().pipe(z.instanceof(StoredFile))` and give the type itself.
- **A stored file has a `key`**, which its storage made and knows it by. It is what a program keeps, in a database, to ask the storage for the file again, and it stays the same when the file is kept. It is not made of the name that the client gave: that one is the file's `name`, as it came, and names nothing in the storage.
- **`maxFileSize` holds while a file is stored.** One that passes it is refused there, and what was stored of it is removed.
- **When the form fails while it is read**, by a limit or because the body ends early, the files that were stored by then are removed. The answer does not wait for that: the removals are given to `request.waitUntil()`.
- **A removal that fails** is reported, as an unhandled error is, and changes no response.
- **A stored file is not copied.** What makes a new blob of a file (`new Blob([file])`, `structuredClone`, `formData.append(name, file, anotherName)`) reads the memory behind it, where a stored file has nothing. Read it, or `slice()` it.

#### A storage

A storage is an object with four functions, and `parseFormData` uses the first alone. It can be used without a form.

- **`store(content, { name, type })`** stores what an `AsyncIterable` of bytes gives, as a temporary file, and gives the `StoredFile`. When the content fails halfway, what was stored of it is removed, and what the content threw is thrown.
- **`get(key)`** gives a file that was kept, with the name and the type that it was stored with, or nothing. A key that the storage did not make names nothing, so a key can come from a URL as it is. A temporary file is not given.
- **`remove(key)`** removes a file that was kept. `file.remove()` does the same for a file at hand, kept or not.
- **`sweep(olderThan)`** removes the temporary files that are older than so many milliseconds, an hour unless told, and gives their number. These are what a program left when it died between storing a file and the end of the request. **Nothing calls it for you**, and nothing here keeps a schedule. A program that stays has a timer of its own (below). Where none stays, the platform has a schedule, which calls a function (`scheduled()` of a worker) or asks a route, behind [a token](#tokens):

  ```ts
  app.post("/tasks/sweep", withToken, async () =>
    json({ removed: await uploads.sweep() }),
  );
  ```

  A sweep that was cut short has removed what it got to, and the next one goes on from there.

**`diskStorage({ directory })`**, from `bartokjs/disk-storage`, stores files in a directory, on Node, Bun and Deno.

- A file is written to `.tmp` in the directory (`temporaryDirectory` says another place, on the same file system), under its key, a UUID. `keep()` moves it into the directory, where it is a file with the key as its name and the content as it came. Its name and its type are in `<key>.json` beside it, which is written when the file is kept: a file that is not kept costs one file, and no more.
- The directories are made when the first file is stored. They are the storage's own, and several programs can share them.
- Call `sweep()` when the program starts, and from time to time: `setInterval(() => void uploads.sweep(), 60 * 60 * 1000).unref()`. A file that is still written to is as young as its last chunk, so an upload that takes longer than the age is not taken away while it comes.
- Nothing is synced to the disk before `keep()` returns, as nothing is by most programs that take uploads. After a power cut a key may name a file that is not whole.

**`s3Storage({ bucket, region, credentials })`**, from `bartokjs/s3-storage`, stores files in a bucket of S3, or of a service that speaks its protocol, such as Cloudflare R2 or MinIO. It has no SDK behind it: it signs its requests itself, with the Web Crypto API, and sends them with `fetch`, so it runs wherever those are.

```ts
import { s3Storage } from "bartokjs/s3-storage";

const uploads = s3Storage({
  bucket: "my-app",
  region: "eu-central-1",
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
  },
  prefix: "uploads/",
});

// Cloudflare R2
s3Storage({
  endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
  region: "auto",
  bucket: "my-app",
  credentials,
});
```

- **A file is stored under a temporary prefix**, `tmp/` after `prefix` unless `temporaryPrefix` says another, with its key, a UUID. **`keep()` copies it** to `prefix` and removes the temporary one, since S3 cannot rename: two requests, and a copy that the service makes, which takes longer the larger the file is. A file over 5 GB cannot be kept: that is the most that S3 copies in one request.
- **A small file is one request.** One that is larger than `partSize` (8 MiB, and no less than 5 MiB) is sent in parts of that size, one after the other, so one part of a file is in memory while it is stored. A file can have 10,000 parts.
- **The name and the type of a file are in the metadata of its object**, `x-amz-meta-name` and `x-amz-meta-type`, encoded as a part of a URL is. The type is also the `Content-Type` of the object. The metadata has room for about a kilobyte of name, which no name of a file on a disk is over: a longer one is cut, and the file has the name that was stored.
- **What a program left behind** is removed by `sweep()`, which lists what is under the temporary prefix, and also aborts the uploads in parts that were begun and never completed, for which the service bills until then. Or the bucket does it: give it a lifecycle rule that expires what is under the temporary prefix after a day, and one that aborts incomplete multipart uploads. The bucket counts in days, so it takes a day or two.
- **`credentials` can be a function**, which is asked for each request: for those of a role, which change. A `sessionToken` is sent when there is one.
- **A request that the service answers with a status from 500 up, or that does not reach it, is made again**, twice unless `retries` says otherwise. What it refuses is thrown as an `S3Error`, with the `status` and the `code` that the service gave, such as `NoSuchKey`.
- **The bucket is in the path of the URL**, and not in the name of the host: `https://s3.eu-central-1.amazonaws.com/my-app/…`. `endpoint` says another service than AWS.

**`memoryStorage()`**, from `bartokjs/multipart`, holds the files in memory, whole: it is for [the tests](#testing) of what takes uploads, and what it holds is there to look at, as the maps `temporary` and `kept`, by key.

#### An upload handler

`upload` is for what a storage does not say. It is given in place of `storage`: a function that is given each file while it comes, with the form so far, and returns what the form is to have for it.

```ts
const articleForm = parseFormData({
  files: ["cover"],
  upload: async (file, form) => {
    // The fields before the file input are in the form already.
    if (!(await mayUpload(form.get("project")))) return;
    return uploads.store(file.stream, {
      name: file.filename,
      type: file.contentType,
    });
  },
});
```

- **What it returns** is a `File`, which is temporary until it is kept when it is a `StoredFile`; or a string, such as a key: nothing is known of what that names, and nothing removes it; or nothing, for a file that is not wanted: that one is skipped, unread.
- **A `StoredFile` can be made by hand**, of a name, a size and a function that opens a range of the content: `new StoredFile({ key, name, type, size, open: (start, end) => …, keep: () => …, remove: () => … })`. That is what a storage of your own gives.
- **`maxFileSize` holds while the handler reads**: `file.stream` fails with a `FormDataLimitError` when it passes the limit. A storage takes away what it had stored by then; a handler that stores by itself does that itself.

#### The name of a file

The name that a client gives a file is whatever the client says: a path, a name that a file system refuses, one that is shown as another. The storages do not use it. **`safeFileName(name)`** is for a program that does, for a download or for a file of its own: it gives the last part of a path, without characters that are not seen or that a file system refuses, not hidden, not the name of a device on Windows, and at most 255 bytes long with its extension kept. `safeFileName("../../etc/passwd")` is `"passwd"`, and a name of which nothing is left is `"file"`, or what the second argument says. It does not say what a file is: `evil.php` stays `evil.php`. Two names can give the same one, so it is no key.

`collectFormData(request, options)` is the same as a function: it gives `{ form, cleanup }`, and throws a `FormDataLimitError` or a `MultipartError`. Use the plugin unless you know why not: with the function, calling `cleanup()` on every way out is yours, and a file is left behind for each time that it is not called.

### A form as it comes

`readFormData(request)` reads a `multipart/form-data` body as it comes: it gives the fields and the files of a form one by one, in the order that the client sent them, and keeps nothing of them in memory.

```ts
import { readFormData } from "bartokjs/multipart";
import { writeFile } from "node:fs/promises";

app.post("/projects/upload", async ({ request }) => {
  const fields: Record<string, string> = {};

  for await (const part of readFormData(request)) {
    if (part.filename === undefined) {
      fields[part.name] = await part.text(64 * 1024);
    } else {
      // The fields that came before the file are at hand here.
      await writeFile(pathFor(fields.project, part.name), part.stream);
    }
  }

  return empty();
});
```

A part has `name`, `filename` (`undefined` for a field) and `contentType`, its raw `headers`, and its body in the three forms that a request has its own: `stream`, `bytes(maxSize)` and `text(maxSize)`.

- **A part is read before the next one is asked for.** What is left of its body then is skipped, and the part cannot be read any more. A read that is still going then, because nothing waited for it, fails with a `TypeError`: it does not end as if the body were whole. The same holds for a file once its upload handler has returned.
- **The order is the client's.** A browser sends the controls of a form in the order of the document, so a field that a file depends on (a token, the id of what it belongs to) goes before the file input, and is there when the file comes.
- **The limits are the caller's**, which sees every part: how many there are, how large a field or a file may be, which types are taken. A `maxSize` given to `bytes` or `text` throws a `RangeError` for a larger body, and the parts after it can still be read. The reader's own options are `maxHeaderSize` (8 KiB), for the headers of one part, and `maxSize`, for the whole body with what is skipped (no limit by default). The headers are kept, so they always have a limit: a `maxHeaderSize` of `0` is an error, not no limit.
- **A file name is what the client sent**, with nothing made safe: do not use it as a path. `safeFileName()` makes of it one that can be.
- **A file name is read in the ways that clients write it.** Browsers, curl and Node write a quote as `%22` and a backslash as it is, which is the standard. Go, Ruby and some clients of Python write `\"` and `\\`: a backslash before a quote is read so where the header cannot be read the standard's way, and two backslashes are one where every backslash of the name is one of two. .NET writes a second name for every file, `filename*=utf-8''…`, which is the name when both are there. So a name with two backslashes in a row from a browser comes as one, and `%22` that was in a name comes as a quote; nothing can tell those apart. The name of a field is read the standard's way alone.
- **An empty file input** is a part with the file name `""` and no content. A part with that name and content is a file that a script sent (`new File([…], "")`).
- **What is refused** is thrown as a `MultipartError` with a `code`: `contentType` for a request that is not such a form (thrown by the call, before anything is read), and `malformed` or `truncated` while reading. A body that ends before its closing delimiter is `truncated`, which is what an upload that was cut off looks like. A part whose `Content-Disposition` could be read in more than one way is `malformed`: a `name` or a `filename` that comes twice, the header itself twice, text behind a closing quote, a quote that is not closed, a backslash before a quote anywhere but in a file name, and a `filename*` without a `filename` or one that is not UTF-8. Another reader of the same bytes, a proxy or a scanner, could take such a part for another field, or for a file where this sees none. What the file is called is the one thing that another reader may see differently.

Under it is `readMultipart(stream, boundary)`, which reads any multipart body and knows nothing of forms: a part there has `headers` and a body. `multipartBoundary(contentType, subtype?)` gets the boundary from a header. A part's `stream` can be given to another `readMultipart`, for a body with multipart parts in it.

## Server-sent events

A source sends events to any number of clients. Its `handler` is the handler of a route:

```ts
import { ServerSentEventsSource } from "bartokjs/sse";

const events = new ServerSentEventsSource({
  open(peer) {
    peer.sendMessage("welcome");
  },
});

app.get("/events", events.handler);

// From anywhere:
events.broadcast({ event: "tick", data: String(Date.now()) });
```

An event has `data`, and may have a name (`event`), an `id` and a `retry` time. A peer is one client: `peer.send(event)`, `peer.sendMessage(data)`, `peer.close()`. `source.peers` is the set of the open ones, and `broadcast(event, filter?)` sends to all of them, or to those that the filter lets through.

**`upgrade(ctx)`** runs for each request before there is a stream. What it returns is the peer's `data`, unless it is a response, which is then the answer in place of the stream:

```ts
const events = new ServerSentEventsSource<User, BaseContext & { user?: User }>({
  upgrade: (ctx) => ctx.user ?? text("Who are you?", { status: 401 }),
  open: (peer) => peer.sendMessage(`hello ${peer.data.name}`),
});

events.broadcast({ data: "for the admins" }, (peer) => peer.data.admin);
```

The second type parameter is what `upgrade` needs of the context: a route whose context does not have it is a type error. `upgrade` is also where a client that connects again is seen: it says the last `id` that it got in the `Last-Event-ID` header, and what it missed is the program's to send.

The other parts of a source:

- **`close(peer)`** is called when a stream is over, whichever side ended it. A client that goes away is noticed by its stream being given up, on every runtime.
- **`shutdown(peer)`** is called for each open peer when the server starts to close, for a last event; the peer is closed after it. Without it the peers are just closed. Either way a server that closes does not wait for the clients to leave. A stream that starts when the server has begun to close (its `upgrade` was still waited for) is opened, gets the same last word, and is closed.
- **`pingInterval`** sends a comment to each peer that often (in milliseconds), for a [proxy](#events-behind-a-proxy) that closes a silent connection. Bun's own limit for that (`idleTimeout`) is turned off for the request of a stream.
- **`maxBufferBytesPerClient`** (64 KiB) is how much may wait for a client that does not read. One that would be further behind is closed, and what waited for it is dropped; it connects again if it wants. An event that is larger than the limit is still sent to a client that keeps up: it is taken when nothing waits before it.
- **`headers`** are added to the response's own, and come before them: `content-type: text/event-stream`, `cache-control: no-cache, no-transform`, and `x-accel-buffering: no` for an [nginx](#events-behind-a-proxy) in front.

A stream starts when the response is being sent, not when it is made: `open` is called then, and if it sends nothing a comment is sent, so that the client has the response and knows that it is connected. A response that never gets that far (a HEAD, a hook that answers something else) opens no peer.

For a stream that belongs to one request there is `serverSentEvents(request, { onOpen, onClose, onShutdown, ... })`, which returns the response:

```ts
import { serverSentEvents } from "bartokjs/sse";

app.get("/clock", ({ request }) => {
  let timer: ReturnType<typeof setInterval>;
  return serverSentEvents(request, {
    onOpen(peer) {
      timer = setInterval(() => peer.sendMessage(String(Date.now())), 1000);
    },
    onClose() {
      clearInterval(timer);
    },
  });
});
```

Or it takes the events of an **async generator**, in place of those options:

```ts
import { setTimeout as sleep } from "node:timers/promises";

app.get("/clock", ({ request }) =>
  serverSentEvents(request, async function* (signal) {
    while (!signal.aborted) {
      yield { data: String(Date.now()) };
      await sleep(1000, undefined, { signal });
    }
  }),
);
```

- **The generator is asked for an event when the client can take one.** Nothing waits in between, so a client that is slow slows its generator down, and nothing is dropped. What is given can also be an async iterable as it is, without a function.
- **The signal is aborted when the stream is over.** When the client goes away or the server starts to close, the response ends at once and the generator is told with `return()`, which runs its `finally` blocks: at once when it waits at a `yield`, and when it next yields otherwise. The signal is what cuts short what it waits for meanwhile, and an `AbortError` that it throws then is not reported.
- **When the generator ends, so does the response**, and a client that is an `EventSource` connects again: what stops it is an answer that is not a 200, such as a 204. What the generator throws breaks the connection and is reported.
- **The options** are `headers` and `pingInterval`, in the third place. There is no last word for a server that closes: for that there is `onShutdown` above.
- **Nothing runs for a response that is not sent**: the function is called when the stream starts, and the first that is sent is a comment, as above.

An event without `data` is sent like any other, and a browser's `EventSource` gives it to nobody: what a page is to see has data.

To read such a stream with the typed client, see [its reader of events](#the-typed-client).

### Events behind a proxy

A stream asks two things of a proxy: that it passes on what comes when it comes, and that it leaves a connection open on which nothing is said. Tried with the `EventSource` of a browser behind nginx, Caddy, HAProxy, Apache and Traefik, each set up to pass requests on and nothing else:

- **nginx holds a response back where it speaks HTTP/1.0 to the server**, which it did by default before 1.29.7 (March 2026): the client would get nothing until the stream ends, and an `EventSource` would not be open until then. So a stream says `x-accel-buffering: no`, which turns that off for the response, with nginx as it is; it means nothing to anything else. The other four pass events on as they come, and so does nginx from 1.29.7.
- **A stream on which nothing is said is cut** after 60 seconds by nginx (`proxy_read_timeout`) and by Apache (`ProxyTimeout`), and by HAProxy after its `timeout server`. The client connects again, and has missed what was sent in between unless the program sends it after (`Last-Event-ID`). A `pingInterval` under that time keeps the stream. Caddy and Traefik leave it open.
- **What compresses on the way keeps events** until it has enough of them to send, or until the stream ends. So a stream says `no-transform`, which is HTTP's word for leaving a response as it is. The `compression` middleware of Node goes by it (tried in front of Bartok: without it the first event came with the last); what each proxy and CDN makes of it was not tried.
- **Apache does not say that a client left** until it has passed something on to it a few times: `close` is called some pings later, and without pings when Apache cuts the stream. The others end the server's side at once.

## WebSockets

WebSockets are in a package of their own, [`@bartokjs/ws`](https://github.com/bartokjs/bartok/tree/main/packages/ws), shaped as the server-sent events are: `webSocket(request, { onOpen, onMessage, onClose })` as the answer of a route, and a `WebSocketHub` for many clients. It runs on Node (with the `ws` library), Bun, Deno, Cloudflare Workers and uWebSockets.js.

```ts
import { webSocket } from "@bartokjs/ws";

app.get("/echo", ({ request }) =>
  webSocket(request, { onMessage: (peer, data) => peer.send(data) }),
);
```

`serve()` needs nothing for it. A program that starts its own server gives it what the platform wants: on Node a listener for the server's `upgrade` event (`createNodeUpgradeListener(handler)` of `bartokjs/node`), on Bun the functions for its WebSockets (`websocket: bunWebSocket` of `bartokjs/bun`). The readme of the package has both. On Bun the limits of WebSockets are the server's, and `serve()` takes them as its option `webSocket`.

What the core has of this is one thing. A response whose body is marked with `UPGRADE` is not sent: the adapter calls the function of the mark in the place where it would send, with the request and the response as every hook left it, and the function does with the connection what it will. A request that asks for an upgrade is a request like any other until then, so the hooks, the guards and the routes are what they are for everything else.

## Mounting a Fetch handler

Much of what a server needs comes as a function that takes a `Request` and answers with a `Response`: an authentication library, tRPC, GraphQL Yoga, an app that was written with another framework. `mount()` makes an app of such a function, to use where its requests are to go.

```ts
import { bartok, json, mount } from "bartokjs";
import { auth } from "./auth.ts"; // Better Auth

const app = bartok()
  .use("/api/auth", mount(auth.handler, { stripPrefix: false }))
  .derive("session", (ctx) =>
    auth.api.getSession({ headers: [...ctx.request.headers] }),
  )
  .get("/me", (ctx) =>
    ctx.session
      ? json({ email: ctx.session.user.email })
      : json({ message: "Sign in first" }, { status: 401 }),
  );
```

- **It is an app with one route,** for every method and every path under the place where it is used. So the hooks before the `use` run for it (CORS, a guard, an `afterSerialization` that adds a header), and a route of the using app with a more exact pattern is asked first. Used without a prefix, it is given what no other route takes. The `afterHandler` hooks do not run: what the handler answers is a `Response`.
- **The handler is given its paths without the prefix,** which is what most of them expect: used under `/api`, it sees `/users` for `/api/users`, and `/` for `/api`. `stripPrefix: false` gives it the whole path. That is for a handler that is told where it is served, and makes its links from that: Better Auth with its `basePath` (`/api/auth` unless told), a Hono app with `basePath()`.
- **The request is what Bartok's request says of itself:** its scheme and host, the path that it was routed by (so `/api/x/../users` arrives as `/users`), the query string as it came, the headers, the signal, and the body. A request whose `Host` header is no host has no URL, and is answered with a 400 without the handler being asked.
- **A hook can set a header of whatever it answers,** also of a response whose headers the platform does not let change: on Node and Deno those are what `Response.redirect()` and `fetch()` give, so a redirect, and what a proxy passes on. Such a response is made again, with the same body, before the first hook is given it. The same holds for a route that returns one.
- **The body is the handler's to read.** A mount comes before any body parser: a body that was read already cannot be given again, and such a request is an error that says so.
- **The context of the route is the handler's second argument,** for what it needs of it: `mount<Ctx>((request, ctx) => …)`. A Hono app takes its `Bindings` there, so `mount(hono.fetch)` gives it the context as `c.env`.
- **The headers of a request for a library.** `ctx.request.headers` has what a library reads of the Fetch API's `Headers`, but it is not one, and it does not pass for one in a type. `[...ctx.request.headers]` is a list of pairs, which is what a `Headers` is made of, and what `auth.api.getSession` above takes.
- **What it costs** depends on the runtime. On Bun and Deno the handler is given the platform's own request, or one that is made of it when the path changes, and the crossing is a small part of a request. On Node a `Request` has to be made and the `Response` read back, which costs more than everything else that is done for a small request. Next to what such a handler usually does (a query, a hash of a password) it is little. A route that is asked very often is better written as a route.

### Saying the routes of what is mounted

An app cannot know the routes of such a handler: to the route hooks, to CORS and to the typed client a mount is one route that takes everything. Where the routes are known, they can be said. What `mount()` returns has the handler for a route of an ordinary app:

```ts
import { bartok, mount, takes, type JsonResponse } from "bartokjs";

const users = mount(honoApp.fetch);

const api = bartok()
  .get(
    "/users/{id}",
    users.answers<JsonResponse<User> | JsonResponse<Problem, 404>>(),
  )
  .post("/users", takes<NewUser>(), users.answers<JsonResponse<User, 201>>())
  .delete("/users/{id}", loggedIn, users.handler);

const app = bartok().use("/api", api);
```

- **`handler`** is a handler like any other, so its route can have what any route has: a chain of its own, meta, the options of CORS. A path that was not said is the app's 404, and a method that was not is its 405 with an `Allow` header: the mounted handler is not asked. The prefix that is left out is everything that the route was put under, here `/api`.
- **`answers<Responses>()`** is the same handler with a claim of what the route answers, and the chain **`takes<Body>()`** says what a client has to send. The typed client believes both: `client.post("/api/users", { body })` wants a `NewUser` and gives a `User` for a 201. Nothing checks them, as nothing checks any type that Bartok is told. The body is sent as JSON unless a content type is named second: `takes<SentBytes, "image/*">()`.

### GraphQL

There is no GraphQL plugin, and none is needed: the server of [GraphQL Yoga](https://the-guild.dev/graphql/yoga-server) is a function of the Fetch API.

```ts
import { bartok, mount, type BaseContext } from "bartokjs";
import { createYoga } from "graphql-yoga";

const yoga = createYoga<{ user: User | null }>({
  schema,
  graphqlEndpoint: "/graphql",
});

const app = bartok()
  .derive("user", (ctx) => userOf(ctx.request))
  .use(
    "/graphql",
    mount<BaseContext & { user: User | null }>(yoga.fetch, {
      stripPrefix: false,
    }),
  );
```

- **What the hooks of the app make is the context of a resolver**: Yoga takes what it is given as a second argument into its context, and the mount gives it the context of the route. The type parameter of `mount` says what the handler is given, and it is checked: without the `derive` above, this does not compile.
- **`request` in a resolver is Yoga's**, the `Request` that the mount made, and not Bartok's: Yoga puts its own under that name. So say in Yoga's type parameter what the resolvers use, and not the whole context of the route.
- **Yoga is told where it is served** (`graphqlEndpoint`), and the mount leaves the path as it is, so that the page of GraphiQL asks the right place. With `graphqlEndpoint: "/"` the mount can strip the prefix instead.
- **A subscription is sent as server-sent events**, each as it is made.

The same in a whole program: [examples/graphql](https://github.com/bartokjs/bartok/tree/main/examples/graphql).

### A request of another making

On Node, most of what a mount costs is the `Request`. For a library that does real work for each request, such as Better Auth, that is a few percent, and nothing to act on. For a small app that is mounted as it is and asked very often it can be a third more requests a second. `toRequest` is for that case: it makes the `Request` that the handler is given, in place of `request.toWebRequest(path)`.

```ts
import { bartok, mount } from "bartokjs";
import type {} from "bartokjs/node";
import { NodeRequest } from "srvx/node";

const app = bartok().use(
  "/hono",
  mount(hono.fetch, {
    stripPrefix: false,
    toRequest: (request, path) =>
      request.adapter.name === "node-http"
        ? new NodeRequest(request.adapter)
        : request.toWebRequest(path),
  }),
);
```

This one is the request of [srvx](https://srvx.h3.dev) for Node: an object that passes for a `Request` and reads Node's request when something asks. Bartok has none of its own.

- **`path` is the path that the handler is to see,** without the prefix unless `stripPrefix` is `false`. A request that takes its URL from Node's, as this one does, cannot be given another path: what is mounted is told where it is served (`basePath("/hono")`), and the prefix is not stripped.
- **What such an object cannot do is between it and the handler.** This one is no `Request` to Node itself: `new Request(request)` fails for it, and with that a handler that copies its request that way.
- **The rest is as without the option:** a request whose `Host` is no host is a 400, and a body that was read already is an error.

## A proxy

`proxy()` gives an app that hands its requests to another server and answers with what that server answers: for a service that the app stands in front of, and for an old server whose routes are moved over one at a time.

```ts
import { bartok, text } from "bartokjs";
import { proxy } from "bartokjs/proxy";

const app = bartok()
  .get("/", () => text("Hello"))
  // `/api/users?page=2` is asked of the other as `/v2/users?page=2`.
  .use("/api", proxy("http://127.0.0.1:4000/v2"));
```

- **It is shaped as a [mount](#mounting-a-fetch-handler) is**: an app with one route, for every method and every path under the place where it is used. The hooks before the `use` run for it, a more exact route of the using app is asked first, and without a prefix it is given what no other route takes. `stripPrefix: false` asks the other server for the whole path, and `handler` of what it returns is the handler for a route of an ordinary app.
- **What the client sent is passed on**: the method, the path that the request was routed by, the query string, the body as it comes, and the headers, the cookies and the `authorization` among them. So it is for a server of your own. `headers` in the options are added, and come over those of the request.
- **Not passed on** is what is said to the next server alone (`connection` and what it names, `transfer-encoding`, `upgrade` and the like), in either direction, and `host`, which is the other server's own.
- **The other server is told who asked**, in `x-forwarded-for`, `x-forwarded-host` and `x-forwarded-proto`. They are what the request says of itself (`remoteAddress`, `rawHost`, `scheme`), so behind a proxy that the server [was told of](#behind-a-proxy) they name the client. What the client sent under those names is not passed on. With `forwarded: false` nothing is set, and the client's are passed as any other header.
- **What comes back** is the status, the headers and the body as it comes, every `Set-Cookie` by itself. A redirect goes to the client and is not followed. Nothing is rewritten: a `Location` and the domain of a cookie are the other server's. A hook after it can set a header of the answer, as of any other.
- **A body that the other server compressed goes to the client as it is** on Node, which is asked through `node:http` and not through `fetch`, and on Bun. On Deno and in a worker `fetch` decodes it: the answer then no longer says `Content-Encoding` and the length of what was encoded, and the other server is asked for what the runtime can decode, whatever the client takes. What stands in front of a worker compresses it again for a client that takes that (seen in workerd behind Miniflare, which does there what Cloudflare's edge does).
- **A server that cannot be reached**, or that breaks before it answers, is an empty 502. With `timeout` (in milliseconds) one that does not begin its answer in time is an empty 504; a body that has begun may take as long as it likes. Both are reported, unless `onError` in the options answers in their place. One that breaks in the middle of its body breaks the client's, which Bun prints by itself.
- **Which way it asks is chosen by the conditions of the package**, as for `bartokjs/serve`, and by nothing at run time: `bun` has Bun's, `node` has Node's, and everything else the proxy of `fetch`, with nothing in it that names a module of Node, so what is bundled for a worker or compiled for Fastly Compute has nothing to look for. `deno`, `workerd`, `fastly` and `edge-light` are named before `node`, for what says both. A tool that resolves as Node does and runs on another runtime (Vite on Bun, with what it leaves outside the bundle, unless it is told `bun`) is given Node's file, and asks through the `node:http` of that runtime.
- **`fetch` in the options** asks the other server in place of the means of the runtime: the `fetch` of a binding to another worker, one that names a backend of Fastly Compute, or one of a test.
- **WebSockets are not passed on**: such a request reaches the other server without its `Upgrade`. On Node, `http-proxy-middleware` is a [middleware](#middleware-of-node-around-the-app) that does.

Run by the tests on Node, Bun and Deno, in workerd, and in Viceroy for Fastly Compute; against a server with TLS by hand, on Node.

## A server

`serve()` starts a server for an app, on the runtime that the program runs on: Node, Bun or Deno.

```ts
import { serve } from "bartokjs/serve";

const server = serve(app, { port: 3000 });
await server.ready;
console.log(server.address); // { hostname: "::", port: 3000 }
```

It takes an app, or a handler (`app.createHandler(options)`) when the handler has options of its own. Without a `port` it listens on the `PORT` of the environment, and on 3000 without that; `port: 0` asks the system for a free one. A `PORT` that is no port (`abc`, `99999`) is an error that `serve()` throws: it does not listen on 3000 in its place. `tls: { key, cert }` makes it an HTTPS server. `http2: true` is for Node and for Bun (which calls its own experimental); Deno takes HTTP/2 by itself.

The server is returned at once and listens when `ready` resolves, which rejects when it cannot (the port is taken). A program that never reads `ready` is told in another way: the error is printed and the process ends with code 1, so `serve(app)` by itself does not fail without a word. `state` is `"starting"`, `"listening"`, `"closing"` or `"closed"`.

**Closing.** `await server.close()` stops taking connections, waits for the requests that are being answered and for the promises that were given to `request.waitUntil()`, and resolves when the server is closed. `close({ force: true })` closes the open connections at once and waits for nothing. `await using server = serve(app)` closes at the end of the block.

**Signals.** On SIGINT and SIGTERM the server closes in the same way, gives the requests 10 seconds, and ends the process. A second Ctrl+C does not wait. `gracefulShutdown: 30_000` gives another time, and `gracefulShutdown: false` leaves the signals alone, which is what a test that starts a server in its own process wants: the default is the same everywhere, in CI too.

**A handler that answers for a long time** listens to `request.closingSignal`, which is aborted when the server starts to close, and ends by itself instead of being cut off when the time is up. (It is the server's `closingSignal`, and `undefined` where no server tells.) Server-sent events do this by themselves.

It logs where it listens, a countdown while it closes, and that it closed. `onListening`, `onClosing` and `onClosed` take the place of each line, and `silent: true` of all three. What `onClosing` throws is reported as an unhandled error, and the server closes.

**What one runtime alone has.** `serve` of `bartokjs/serve` takes the options that mean the same on Node, Bun and Deno, and chooses the server by the conditions `node`, `bun` and `deno` of the package. `serve` of `bartokjs/node`, `/bun` and `/deno` is the same function for one runtime, and takes a third argument: what that runtime alone has. So a program that tunes a runtime says in its import which one it is for.

```ts
import { serve } from "bartokjs/node";

const server = serve(
  app,
  { port: 3000 },
  { keepAliveTimeout: 65_000, maxHeaderSize: 32 * 1024 },
);
```

- **It is what the runtime's own server takes, and a few of Bartok's.** On Node the options of `createServer()` of `node:http`, with `tls` those of `node:https`, `backlog` and `exclusive` of `listen()`, and Bartok's `middleware`, `lazyAbort` and `dropPreRequestSockets`. On Bun the options of `Bun.serve`: `idleTimeout`, `maxRequestBodySize` (which the body parsers are told as well), `development`, and the limits of `websocket`. On Deno those of `Deno.serve`, and Bartok's `lazyAbort`.
- **It is typed by the runtime's own types.** Node's always. Bun's and Deno's where the program has them (`@types/bun`, or Deno's own checker), and where it has not, the argument takes anything: Bartok names the types of neither, so a program on Node is given none of them.
- **What `serve()` says itself cannot be given there**: where it listens (`port`, `hostname`, `reusePort`), what handles a request and an error, the signal that ends the server, the `routes` of Bun. They are not in the type, and `serve()` throws for one and says where it goes.
- **The keys of TLS can be given there, in the forms that one runtime takes**: `pfx` on Node, a `tls` with `serverName` on Bun, `keyFormat` on Deno. They make an HTTPS server as `tls` does. A key is given in one of the two places: `serve()` throws for one that is in both.
- **The server of the runtime** is `server.node`, `server.bun` or `server.deno`, for what only it has.

On Deno a server that already waits for its requests cannot close their connections: a `close({ force: true })` after a `close()`, and the end of the time after a signal, close the server and leave them to end by themselves, or with the process.

### Behind a proxy

A server behind nginx, a load balancer or the router of a hosting platform is connected to by the proxy and not by the client: `request.scheme` is `http`, `rawHost` may be a name that only the proxy knows, and `remoteAddress` is the proxy's. A proxy says what it saw in headers, and a header is something that a client can write as well, so none is believed until the server is told where it stands:

```ts
// The app has one public address. No header is believed for it.
serve(app, { origin: "https://example.com" });

// One proxy in front, believed for the client's address and for the scheme.
serve(app, { proxy: 1 });

// Proxies by their addresses, believed for the host as well.
serve(app, {
  proxy: { trust: ["10.0.0.0/8", "127.0.0.1"], host: "x-forwarded-host" },
});
```

With either option `scheme`, `rawHost` and `remoteAddress` of a request say what the public sees, and so do `toURL()` and `toWebRequest()`: a [mounted](#mounting-a-fetch-handler) handler that makes links of the URL it is given, or decides by it whether a cookie is secure, gets the right one. What the connection itself says is still to be had through `request.adapter`.

- **`origin` is the scheme and the host as a constant**, for an app that the public reaches by one address. It needs no trust in anybody, and comes before what a proxy says of the two.
- **`proxy` says who is believed.** A number is that many proxies, counted from the server: `1` for one nginx, or for the router of a platform. A list has their addresses and ranges, of IPv4 and IPv6. A function `(address, hop) => boolean` is for anything else; `hop` is `0` for what connected. **There is no `true`.** Each proxy adds the address that it saw to the right of `X-Forwarded-For`, so the left end is what the client wrote, and "believe the header" means believing the client.
- **The address of the client** is found by going through the header from the right, passing over what is believed: the first address that is no proxy, or the last one that there is. A port or brackets on an entry are left out. An entry that is no address ends the walk.
- **The scheme is believed with the address, and the host is not**, unless it is asked for with `host`. A proxy that is set up the usual way adds the client's address, and lets an `X-Forwarded-Host` through that the client wrote itself. Name the header when you know that your proxy sets it, or say the `origin`.
- **Which headers.** `address` is `"x-forwarded-for"` and `scheme` is `"x-forwarded-proto"` unless they are named, and `false` believes none for that. `"forwarded"` is the header of RFC 7239, for any of the three. A proxy with a header of its own for the address is named the same way: `address: "cf-connecting-ip"`, `"x-real-ip"`. Of a header that each proxy adds to, the entry of the proxy nearest to the client counts.
- **The environment.** Without `origin`, `serve()` takes the `ORIGIN` of the environment, and without `proxy`, `TRUST_PROXY`: a number of proxies (`1`), or addresses and ranges with commas between them. One that is not what it is to be is an error that `serve()` throws, as with `PORT`. `proxy: 0` believes nobody, whatever the environment says.
- **The adapters take the same two options**, for a program that starts its server itself: `createNodeListener`, `createNodeMiddleware`, `createBunHandler`, `createDenoHandler`, `createFetchHandler`, and that of `@bartokjs/uwebsockets`. They do not read the environment. A server that is given neither has the requests that it always had, and pays nothing.
- **A list needs to know who connected.** A server on a Unix socket has no address for that, and a function of the Fetch API has one only when its `remoteAddress` option gives it: say a number there.
- **On Cloudflare Workers and Fastly Compute** the platform is the proxy, and their adapters give the client's address by themselves.
- **Not read:** `X-Forwarded-Port` and `X-Forwarded-Prefix`. A port that the public sees is part of the `origin`, or of the host that the proxy says.

## Adapters

How to deploy on each platform (the entry, the configuration, the commands, and what to set behind a proxy) has a page each in [`docs/`](https://github.com/bartokjs/bartok/tree/main/packages/bartok/docs), which is in the package as well.

An app's handler knows nothing of the platform. An adapter, each in an entry of its own, makes of it what a platform's server wants, for a program that starts the server itself:

```ts
// Node
import { createServer } from "node:http";
import { createNodeListener } from "bartokjs/node";
createServer(createNodeListener(app.createHandler())).listen(3000);

// Bun
import { createBunHandler } from "bartokjs/bun";
Bun.serve({ port: 3000, fetch: createBunHandler(app.createHandler()) });

// Deno
import { createDenoHandler } from "bartokjs/deno";
Deno.serve({ port: 3000 }, createDenoHandler(app.createHandler()));
```

`ctx.request.adapter` has what only the platform has, told apart by its `name`: `"node-http"` (`req`, `res`), `"bun"` (`server`, `request`), `"deno"` (`info`, `request`), `"cloudflare"` (`env`, `ctx`, `request`), `"fastly"` (`event`, `request`), `"aws-lambda"` (`event`, `context`, `responseStream`), `"fetch"` (`request`, `platform`).

An adapter by itself keeps no track of the promises of `request.waitUntil()`: its `waitUntil` option is given each one, for who runs the server to wait for.

**uWebSockets.js** has its adapter in a package of its own, [`@bartokjs/uwebsockets`](https://github.com/bartokjs/bartok/tree/main/packages/uwebsockets), since it needs the library installed. It has a `serve()` of its own there as well.

**A body that fails while it is sent.** A server sends the headers of a response with the first of its body, so an adapter asks a body that is an async iterable for its first chunk before anything is sent. One that fails before it has given anything is answered with a bare 500, and so is a file that cannot be opened when it is to be sent. One that fails later has had its status sent: the connection is broken, so that the client does not take what it got for the whole. Either way the error goes to the adapter's `onUnhandledError`.

Two things are the platform's, on Bun and Deno:

- **A web stream that a handler made** (a `ReadableStream` as the body) is given to the platform as it is, which is the fastest way for it. When it fails, Bun breaks the connection and Deno sends what it has and breaks it, also before the first chunk. Deno tells the `onError` of its server, which `serve()` gives to `onUnhandledError`. Bun prints the error and tells nobody.
- **Bun opens a file when it sends it.** For one that it cannot open it asks the `error` function of `Bun.serve`, and without one it answers with a page of its own, which says where the file is unless Bun is told that it runs in production. `serve()` gives that function: a bare 500, and the error to `onUnhandledError`. A program that calls `Bun.serve` itself is better off with one.

On Deno:

- **The path does not come from the `Host` header.** Deno makes the URL of a request by putting the header before the target as it came, so a header of `evil/admin?` would move the path of a program that reads the URL. The adapter cuts the header off by its length. A header with a byte above ASCII cannot be cut off, since Deno reads it in one way for the URL and in another as a header, and is answered with a 400: no host has such a byte.
- **The scheme has to be told**: `createDenoHandler(handler, { scheme: "https" })` for a server with a certificate, and `"http"` without the option. Deno says nothing about it to a handler, and the URL of a request is no witness: a client that sends a whole URL as its target chooses what it says. `serve()` gives the option itself.
- **There is no limit for a body but that of a body parser**: Deno has none of its own.
- **The signal of a request is Deno's.** Unless Deno runs with `--unstable-no-legacy-abort`, it is aborted not only when the client goes away but also when a response has been sent, and Deno prints a notice when the signal is first read.
- **The adapter does not read the signal unless told to.** Deno makes the signal when it is first read, and one that is made after the client went away says so a moment later, not at once: the first look at `request.aborted` is `false` for a client that left before anything looked. A look after the next `await` is right, and a listener on `abortSignal` is called. A handler that decides by one look reads `abortSignal` or `aborted` when it starts. `lazyAbort: false`, an option of `createDenoHandler` and one of Deno's options of `serve()` (its third argument), has the adapter read the signal for every request, so that `aborted` is right whenever it is asked. That costs a third of a small request, and the notice comes with the first one.

### Express and Connect

`createNodeMiddleware` makes of a handler a middleware for Express, Connect and what takes theirs, such as the development server of Vite:

```ts
import express from "express";
import { createNodeMiddleware } from "bartokjs/node";

const server = express();
server.use(createNodeMiddleware(app.createHandler()));
server.use(express.static("public"));
server.listen(3000);
```

- **A request that no route takes goes to `next()`,** with nothing written and its body unread: one whose path no route has, one whose method its path does not have, and one that every route declined. So what comes after the middleware answers it, and Express's own 404 when nothing does.
- **What a route answers is sent, whatever its status.** A 404 that a route returns for a note that is not there is that route's answer, and so is what `onNoRoute` returns. Only the plain answer that the app would give by itself is handed on, also when `onNoRoute` returned nothing. To have the app answer such requests itself, give it an `onNoRoute` that answers.
- **An error that nothing handled goes to `next(error)`,** with nothing written: what was thrown and answered by no `onError` hook, where the app by itself would answer with the empty 500. So the error handlers of Express hear of it, and the development server of Vite shows it. To have the app answer its errors itself, give it an `onError` that answers. What a route returns is no such error, whatever its status, and neither is an error of the error map.
- **Bartok does not print an error that it hands on**, since who gets it does. An `onUnhandledError` that was given, to the middleware or to `createHandler`, is still told. What leaves nothing to hand on is reported as with the listener: a response that cannot be written, a body that fails while it is sent, an error from a cleanup.
- **Put it before the body parsers.** A body that `express.json()` has read cannot be read again: a route with a body parser of Bartok after it fails with an error that says so.
- **Under a path** (`server.use("/api", middleware)`) the app sees the path as Express leaves it, without the `/api`, as a router of Express does. The whole is Express's `originalUrl`, on `ctx.request.adapter.req`.
- **The request is Node's as it came:** the scheme and the address are the connection's, not what Express makes of them with `trust proxy`.

The options are those of `createNodeListener`, but for `middleware`.

### Middleware of Node around the app

The other way round: a server of Bartok's own takes the middleware that was written for Express and Connect, for what Node has already and an app would have to do again. Compression, above all.

```ts
import compression from "compression";
import express from "express";
import { serve } from "bartokjs/node";

// An app of Express that is moved over, a route at a time.
const old = express();
old.get("/reports", (req, res) => {
  res.send("still from Express");
});

serve(
  app,
  { port: 3000 },
  {
    middleware: {
      before: [compression()],
      after: [old],
    },
  },
);
```

A list by itself is the one before the app: `middleware: [compression()]`. It is one of [Node's options](#a-server) of `serve()` of `bartokjs/node`, its third argument, and an option of `createNodeListener`. It is of Node alone: the app stays what runs anywhere, and the server says what stands around it.

- **Before the app**, each is called in turn with Node's request and response and a `next`. One that answers ends the request there, and the app is not asked. One that wraps the response sees everything that the app writes.
- **After the app** come the requests that no route takes, where the app would answer with its plain 404, 405 or 400. That answer is sent when they all pass the request on too, which an app of Express does with what it has no route for. What a route answers is sent, whatever its status, as with `createNodeMiddleware`.
- **An error of a middleware** (what it throws, what a promise of it rejects with, what it gives to `next`) goes to the next middleware for errors, in either list, and the app is passed by. Such a one has four parameters, as in Express, and is put in a list through `errorMiddleware()`, which is for the types alone. Without one that takes it, the error goes to `onUnhandledError` and is answered with a bare 500.
- **What goes wrong in the app is the app's**, as without middleware: `onError`, the empty 500, `onUnhandledError`. No middleware for errors hears of it. For that, the app is the middleware of an Express app, above.
- **What a middleware leaves on the request** (`req.user`) is on `ctx.request.adapter.req`, without a type.
- **One that reads the body takes it from the app.** The place is for what answers early and what wraps the response.
- **A request for a WebSocket does not pass through them.**
- **On a server of HTTP/2** they are given what Node has there in place of a request and a response of HTTP/1.1. `compression`, `helmet` and `morgan` were run so, and did what they do.

A server without the option is the one that knows nothing of it, and pays nothing.

**Tried with `compression`** (1.8), by the tests of the repository. A large body is compressed and the same when decoded, a small one passes, a `HEAD` has its headers, a file gets its 304, what the app encoded itself is left alone, a body that fails is cut off for the client, and a client that leaves is seen to. Three things to know:

- **A body that comes in pieces is flushed after each.** What compresses holds what it is given until it has enough, so a piece would reach the client with the last one. It gives the response a `flush()` for this, which the listener calls after every piece. Server-sent events say `no-transform` besides, and are not compressed at all.
- **A part of a file is compressed as the part that it is**, under a `Content-Range` that speaks of the file: so it is behind Express too. A part under a kilobyte is sent as it is.
- **The length of a body that passes uncompressed is not said**: it is sent in chunks.

**Tried with these too**, each as it comes from its package:

- **`helmet`**: its headers are on everything that is sent, the app's plain 404 too.
- **`morgan`**: a line for each request. The length of the response is not in it (`-`): it asks the response for the header, and Bartok leaves the length of a whole body to Node.
- **`serve-static`**, after the app: a file for what no route takes, with its parts and its 304. A route comes before a file of the same name.
- **`http-proxy-middleware`**, after the app: what no route takes goes to another server, with its body, which nothing has read.

**What asks for Express itself goes inside an app of Express**, which is a middleware as any other. `express-rate-limit` is such a one: it reads `req.ip` and answers with `res.status()`, which Node's own do not have, so by itself it fails when the limit is reached.

```ts
const limits = express();
limits.disable("x-powered-by");
limits.use(rateLimit({ windowMs: 60_000, limit: 100 }));

serve(app, {}, { middleware: [limits] });
```

#### When a response has been sent

The app has no hook for it, and Node tells: its response closes when everything was sent, or when the client went away before that. A middleware before the app can wait for that, which is the place for a log of requests with the time that they really took.

```ts
serve(
  app,
  {},
  {
    middleware: [
      (req, res, next) => {
        const start = performance.now();

        res.on("close", () => {
          const ms = Math.round(performance.now() - start);
          // Not finished: the client went away before the end.
          const how = res.writableFinished ? "sent" : "cut off";
          console.log(
            `${req.method} ${req.url} ${res.statusCode}, ${how} after ${ms} ms`,
          );
        });

        next();
      },
    ],
  },
);
```

- **It closes once for every response**, also on a connection that is kept for the next request, and for whatever answers: a route, an error of the app, the plain 404, another middleware.
- **`writableFinished` says that all of it was given to the system**, not that the client has it. It is false for a body in pieces that the client did not wait for.
- **Put it first**, so that it also sees what a middleware after it answers.
- **Elsewhere nothing tells.** What runs anywhere is in [Cleanup](#cleanup): a stream gives back what it took in its own `finally`, and `waitUntil()` is for work that the response does not wait for.

### Cloudflare Workers

```ts
import { createCloudflareHandler } from "bartokjs/cloudflare";

export default {
  fetch: createCloudflareHandler(app.createHandler()),
};
```

- **`request.waitUntil()` is the `waitUntil` of the worker's context**, the one of the request that it is called for: the response is not held back, and the work goes on for as long as Cloudflare lets a worker.
- **`bindings<Env>()` puts the bindings into the context**, as `ctx.env`, for the routes after it: `bartok().use(bindings<Env>())`, from the same entry. The type is the program's to say, as the `Env` that `wrangler types` writes; nothing checks it.
- **The bindings and the context** are also on the request's adapter: `ctx.request.adapter.env` and `.ctx`, once `adapter.name === "cloudflare"` has been looked at. `adapter.request` is the worker's own request, with Cloudflare's `cf` on it.
- **The option `onNoRoute` hands on a request that no route takes**, to the static assets of the worker or to an origin behind it: `createCloudflareHandler(app.createHandler(), { onNoRoute: (request, env: Env) => env.ASSETS.fetch(request) })`. It is given what the worker was given and, last, the plain answer that it is asked in place of, and returns a `Response`, since a worker has to answer. What a route answers is sent, whatever its status. See [static assets](#static-assets) below.
- **The address of the client** is the header `cf-connecting-ip`, and `null` where there is none. The scheme is that of the URL, which Cloudflare makes.
- **A `HEAD`** has the `content-length` of the body that a `GET` would get, for a string or bytes. The runtime does not say it by itself.
- **Not there:** a file from a disk (`file()`, `serveStatic()`), since a worker has none and its static files are the platform's to serve, which is what [static assets](#static-assets) below is about; a `closingSignal`; and `compileRouteMatcher`, since a worker cannot make code of strings, which is why the default matcher does not. The same matcher written when the worker is built (`writeRouteMatcher()`, see [A faster matcher](#a-faster-matcher)) is a module like any other, and runs there.
- **Tested in workerd**, the runtime of Workers, through Miniflare. What stands in front of a worker that is deployed, Cloudflare's edge, was not there: what it does with a request line that is no URL, and whether a client that goes away is told to the worker, is not known from these tests.

#### Static assets

The static files of a worker are Cloudflare's to serve: a folder that the configuration of the worker names, which the worker reaches through a binding.

```jsonc
// wrangler.jsonc
{
  "main": "src/worker.ts",
  "assets": {
    "directory": "./public",
    "binding": "ASSETS",
    "run_worker_first": true,
  },
}
```

```ts
import { bartok, json } from "bartokjs";
import { bindings, createCloudflareHandler } from "bartokjs/cloudflare";

interface Env {
  ASSETS: Fetcher;
}

const app = bartok()
  .use(bindings<Env>())
  .get("/api/hello", () => json({ hello: "world" }))
  // A file behind a hook of the app.
  .useGroup("/members", (group) =>
    group
      .beforeHandler(membersOnly)
      .get("{+rest}", (ctx) =>
        ctx.env.ASSETS.fetch(ctx.request.toWebRequest()),
      ),
  )
  // One file for every address under a path.
  .get("/app{+rest}", (ctx) =>
    ctx.env.ASSETS.fetch(ctx.request.toWebRequest("/")),
  );

export default {
  fetch: createCloudflareHandler(app.createHandler(), {
    // And the files for what no route takes, or the app's 405 where its
    // path has routes for other methods and the files have nothing.
    onNoRoute: async (request, env: Env, _ctx, plain) => {
      const asset = await env.ASSETS.fetch(request);
      return plain.status === 405 && asset.status >= 400 ? plain : asset;
    },
  }),
};
```

- **Which of the two is asked first is in the configuration**, and it decides what the app can do with a file. Without `run_worker_first` the files are: a request for a file that is there never reaches the worker, so no hook of the app runs for it. **A guard in the app does not guard such a file**, no hook sets a header on it, and a route with the path of a file is never asked. With `run_worker_first: true` the routes are asked first, and `onNoRoute` hands on what none of them takes. In between is a list of the paths that the worker is asked first for, such as `["/api/*", "/members/*"]`.
- **A route gives a file by returning what the binding answers**, which is a `Response`: the hooks after the route run for it, so an `afterSerialization` sets its headers. Give the binding the request, as `ctx.request.toWebRequest()` does, and not an address alone: the files are served with an `etag`, and a visitor whose copy is still good is answered with a 304 only when the binding is told what the visitor has.
- **Another file than the one that was asked for** is named by the address that the assets serve it at: `toWebRequest("/")` and `toWebRequest("/about")`, not `/index.html` and `/about.html`, from which the assets redirect, and the redirect would go to the visitor.
- **What the assets do not have either** is theirs to answer: with an empty 404, or with what `not_found_handling` in the configuration says, a page of the folder (`"404-page"`) or its `index.html` for every address (`"single-page-application"`).
- **A method that a path's routes do not have is handed on as well**, as everything that no route takes, since a page of the folder and the route that takes its form may share a path. With `(request, env: Env) => env.ASSETS.fetch(request)` alone the answer is then the assets' and not the app's 405 with its `allow`. The last argument, `plain`, is what the app would have answered by itself: the option above sends it when it is a 405 and the assets have nothing.
- **A form that is sent to the address of its page** reaches its route only when the worker is asked first: otherwise the assets answer it themselves, with a 405, since the page is there.
- **Tested in workerd** through Miniflare, which serves a folder as Cloudflare does and gives the worker the binding. What Cloudflare's edge keeps of a file was not there.

### Fastly Compute

```ts
import { createFastlyListener } from "bartokjs/fastly";

addEventListener("fetch", createFastlyListener(app.createHandler()));
```

- **`request.waitUntil()` is the `waitUntil` of the event**, and the event is on the request's adapter: `ctx.request.adapter.event`, once `adapter.name === "fastly"` has been looked at.
- **The address of the client** is the one that the event says. **The scheme** is `https` for a client that came with TLS, as the event says too, and the option `scheme` says it where that is not to be gone by. It is never what the URL claims: the platform makes the URL of the `Host` header and the target as they came, and the adapter cuts the header off by its length, as on Deno.
- **A request has no `abortSignal`, and `aborted` stays `false`.** The platform has no signals, and tells a service nothing of a client that goes away.
- **There is no `AbortController`** (as of `@fastly/js-compute` 4.4), so what makes one fails. Of Bartok that is the signal of a request's time (`ctx.timeout.signal` of `timeout()`; the time itself is kept without it) and `serverSentEvents()` with a function, which is given a signal (an iterable needs none, and neither does a `ServerSentEventsSource`). `proxy()` keeps its time limit without one. A library that is written for anywhere may make one too. A polyfill that the service imports before anything else lets all of it run: `import "abortcontroller-polyfill/dist/abortcontroller-polyfill-only"`. It ends nothing of the platform's own, whose `fetch` takes no signal: it is there so that code which asks for one runs.
- **`proxy()` asks a backend.** The other server of a service is a backend that the service names, so the proxy is given a `fetch` that names it: `proxy("https://api.example.com", { fetch: (url, init) => fetch(url, { ...init, backend: "api" }) })`, where the host of the URL is what the other server is told as its host. Without one the platform makes a backend of the URL by itself, where the service is allowed to (dynamic backends). The answer is not waited for longer than `timeout`, and the platform has times of its own for a backend.
- **A service starts anew for every request**, from what its modules were when it was built. What an app keeps at the top of a module (a counter, a cache, a pool) is what it was then, each time. Nothing of Bartok waits for a first request.
- **Not there:** a file from a disk (`file()`, `serveStatic()`) and a `closingSignal`. The platform's Web Crypto API signs and does not encrypt (as of `@fastly/js-compute` 4.4), so a session is kept with `SignedCookieStore` there, or in a store: `EncryptedCookieStore` fails.
- **Tested in Viceroy**, the platform's local server, with a service that is compiled as one for the platform is. Fastly's edge was not there.

### AWS Lambda

For a function that is invoked by a function URL or by an HTTP API of API Gateway, which send events of payload format 2.0:

```ts
import { createLambdaHandler } from "bartokjs/aws-lambda";

export const handler = createLambdaHandler(app.createHandler());
```

And for a function whose response is streamed, behind a function URL with the invoke mode `RESPONSE_STREAM`:

```ts
import { createStreamingLambdaHandler } from "bartokjs/aws-lambda";

export const handler = createStreamingLambdaHandler(app.createHandler());
```

- **Which of the two.** `createLambdaHandler` answers with a response that is whole, which is what an HTTP API takes, and a function URL unless it is told otherwise. A body that comes over time is read to its end first, and Lambda takes 6 MB. `createStreamingLambdaHandler` sends a body as it comes, and is for a function URL that streams alone: an HTTP API cannot stream, and a function that is made for a stream answers nothing useful to an invocation that is not one.
- **`request.waitUntil()` holds the response back in the first, and not in the second.** A function is stopped when it returns, so the first does not return before that work is done, and the response waits with it. The second ends the response and then waits. This counts for whatever uses `waitUntil()`, as `cache()` does for what it keeps.
- **The request is the event,** which is in memory: no `Request` is made of it, and the text of a body is the string of the event. A limit for a body holds all the same, for what the app is given of it. `ctx.request.adapter` has the `event`, the `context` that came beside it, and the `responseStream` of a function that streams, once `adapter.name === "aws-lambda"` has been looked at.
- **The path** is as the client sent it from a function URL, and decoded from an HTTP API, in events of one shape. The adapter takes an event for that of a function URL by its domain name (`….lambda-url.….on.aws`), and encodes the path of every other again, so that nothing is decoded twice: a `%252F` of a client is one segment either way. What an HTTP API decoded is lost before the function is asked: a `%2F` arrives as a slash. The option `encodedPath` says which it is, for what the adapter cannot know.
- **A stage with a name** is before the path as API Gateway gives it (`/prod/books`), and the app is asked for that path: put the app under the name (`bartok().use("/prod", app)`), or use the stage `$default`.
- **The address of the client** is the one that the event says, the scheme is `https`, and the host is the `Host` header. Behind something else that the public comes by, as CloudFront in front of a function URL, the options `origin` and `proxy` are what they are for a server: see [Behind a proxy](#behind-a-proxy).
- **A response that is whole** has a text as it is, and bytes as a text where they are one in UTF-8 and in base64 otherwise. Each cookie is an entry of the result's `cookies`. Its length is left to the platform, but for a `HEAD`, which is told the length that a `GET` would get.
- **A response that is streamed** says its length where that is known: of a body that is whole, of a file, and what the response itself says. A body that fails after its first chunk fails the function, once the work of `waitUntil()` is done: that is how the client hears that what it has is not the whole, and Lambda counts it as an error of the function. The error is reported before.
- **A request has no `abortSignal`, and `aborted` stays `false`:** nothing tells a function of a client that goes away. There is no `closingSignal`.
- **An event of another shape** (payload format 1.0 of a REST API, a load balancer, anything that is no request) is not answered: the function fails, with an error that says what it takes.
- **The types** of the event, the context and the result are written out in the entry, so that nothing has to be installed for them. Those of `@types/aws-lambda` fit them.
- **Lambda also runs an app as a server**, for which `serve()` is enough and no adapter is needed. A function as above costs nothing while nobody comes, which is what it is good for: little traffic, and traffic in bursts.
- **Tested with events that were made by hand, and through a stand-in for a function URL** that was written after AWS's documentation and the source of Lambda's runtime. AWS itself was not there: what an HTTP API does to a path, and what a function URL makes of a length that a streamed response says, is not known from these tests.

### A function of the Fetch API

`createFetchHandler` makes of a handler a function that takes a `Request` and answers with a `Response`. It is for where such a function is what is asked for: a runtime that has no adapter of its own, a route of another framework that hands its requests on, and tests, which need no server this way ([Testing](#testing)).

```ts
import { createClient } from "bartokjs/client";
import { createFetchHandler } from "bartokjs/fetch";

const handle = createFetchHandler(app.createHandler());

// In a test
const response = await handle(new Request("http://localhost/notes/7"));

// The typed client, without a server
const client = createClient<typeof app>({
  baseUrl: "http://localhost",
  fetch: (url, init) => Promise.resolve(handle(new Request(url, init))),
});

// In a Hono app
hono.all("/api/*", (c) => handle(c.req.raw));
```

- **The request** has the path and the query string of the `Request`'s URL. Its host is the `Host` header, or the host of the URL for a request without one, as one that a test makes. Its `adapter` is `"fetch"`, with the `request` that the function was given.
- **A second argument** is what a platform gives beside the request: the context of a function on Netlify or Vercel, the `info` of Deno. The function takes it as it comes, so it can be exported as it is (`export default handle`). It is the adapter's `platform`, and the `remoteAddress` option is given it. When it has a `waitUntil`, that is where `request.waitUntil()` goes, for each request its own, and the `waitUntil` option is not asked.
- **Where the function runs behind something** that the public reaches in its place, the options `origin` and `proxy` are what they are for a server: see [Behind a proxy](#behind-a-proxy). With `proxy`, the `remoteAddress` option gives the address of what connected, and the request has the one that the proxies say.
- **The option `onNoRoute` hands on a request that no route takes**, in place of the plain 404, 405 or 400: it is given the `Request`, the second argument and that plain answer as a `Response`, and what it returns is what the function returns. The plain answer is for one that asks elsewhere and finds nothing there: `(request, _platform, plain) => …` can return it, and its status tells a path that the app does not have from a method that its path does not have. That can be nothing, where a platform takes nothing for "carry on", as Netlify and Vercel do for what runs in front of a site: `createFetchHandler(app.createHandler(), { onNoRoute: () => undefined })`. The type of the function says that it may return nothing only then. What a route answers is sent, whatever its status, and so is what the app's own `onNoRoute` answers. The request has its body unread, unless a hook of the app read it.
- **Options.** `scheme`: without it, the scheme of the URL; give it where the URL does not say how the client came, as behind a proxy that ends TLS. `remoteAddress`: a function that is given the `Request` and the second argument, and says the address of the client, for where one of them knows (`(_, context) => context.ip`); without it the address is `null`. (On every adapter, a client that came over IPv4 to a server that takes IPv6 as well has its address without the `::ffff:` that the system puts before it.) `waitUntil`, `onUnhandledError` and `closingSignal` are those of every adapter.
- **A `HEAD`** is answered with the body that a `GET` would get when that is a string or bytes: a server of the Fetch API says its length and leaves it out. A stream is not read for it.
- **On Bun, on Deno and in workerd the function is that runtime's**, by the conditions of the package (`bun`, `deno`, `workerd`), and by nothing that is asked when it runs: a file is sent as Bun and Deno send one, and the adapter of a request says the runtime (`adapter.runtime`, `undefined` elsewhere), by which `@bartokjs/ws` knows how a WebSocket is made there. A bundle for one of them names the condition: see [`docs/bundling.md`](https://github.com/bartokjs/bartok/tree/main/packages/bartok/docs/bundling.md).
- **To serve on Node, Bun or Deno, use their own adapters,** which know what this one cannot: the address of the client, the limits of the server, and on Deno that the signal of a request has to be read before the client can leave.

### An adapter of your own

An adapter is three things: a request (a class that implements `BartokRequest`), a call of the handler (`handler.createContext()`, the request put on it, `handler.run(ctx)`), and a writer of what comes back, which is a `BartokResponse` or a Fetch `Response`. The adapters of this package and `@bartokjs/uwebsockets` are the examples.

`bartokjs/adapter` has what they are written with, beside what the main entry exports:

- `parseRequestTarget(target)` gives the path of a request in canonical form and its query string, or `undefined` for a target that is to be answered with a 400. `stripAbsoluteForm(target, host)` makes a target that is a whole URL into one that it takes. `parseRewriteTarget(path)` is for the request's `rewrite()`.
- `isValidHost(rawHost)` says whether a `Host` header can be made into a URL, for `toURL()` and `toWebRequest()`.
- `clientAddress(address)` takes the `::ffff:` off an address of IPv4.
- `printError` is where an error goes when no `onUnhandledError` was given, and `RequestOwner` the type of what a request is given for its `waitUntil()` and `reportError()`.
- `HANDLER` is the name under which a request says the handler that it was given to (`get [HANDLER]() { return handler; }`). `dispatch()` and `selfFetch()` find the app by it, and refuse a request that has none.

A response of Bartok is written without making its headers: `response.peekHeaders()` gives them when the response has any, with `flat` as their names and values in turn, and `response.contentType` is the type of one that has none. A response is for one request: an adapter refuses one whose `used` is set, and sets it. An adapter that has somewhere else to send what no route takes looks at `noRoute`, which is set on the plain 404, 405 or 400 that an app answers by itself and on nothing else. One that has somebody else to give an error to looks at `unhandled`, which is set on the plain 500 for an error that nothing handled, with the error as `thrown`. A body that has `UPGRADE` is not written: its function is called with the request and the response, and takes the connection over (see [WebSockets](#websockets)). Who makes such a body makes it for the adapters that it knows: `@bartokjs/ws` answers with a 501 behind any other.

**A `serve()` of your own**, on a server that is none of the runtimes', is made of `bartokjs/server-base`: `AbstractServer` has everything that the `serve()` of this package does but the server itself, which are the states, the order of closing, `waitUntil()`, the lines that are logged and the signals. A class that extends it starts its server, tells what happens to it (`onNativeListening`, `onNativeError`, `onNativeClose`) and says how to close it (`closeNative`, `forceCloseConnections`). `portOf` and `forwardingOf` read `PORT`, `ORIGIN` and `TRUST_PROXY` as the others do. It uses `node:process`. `@bartokjs/uwebsockets` is the example.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartok/graphs/contributors).
