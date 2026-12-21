# Routes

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

## A faster matcher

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
