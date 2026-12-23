# Routes

A route is a method, a pattern, and a handler. The handler receives the context and returns a response, or a promise of one.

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

- **Methods.** `get`, `post`, `put`, `patch`, `delete`, `head`, and `options` add a route for their method. `all` adds a route for every method. `route(method, pattern, handler)` adds a route for any other method, written in capitals as it is in a request. A `HEAD` request is answered by the `head` route of its path if there is one, and otherwise by the `get` route, without the body.
- **`{name}`** is a parameter within one segment of the path, and it never crosses a slash. A segment can have literal text around a parameter, and it can have more than one parameter if there's literal text between them (`/pages/{name}.txt`, `/map/{from}-to-{to}`). The parameter's value is decoded.
- **`{+name}`** matches the rest of the path. Its value is empty or starts with a slash, and it's left as it arrived, still encoded. Only literal text can follow it in a pattern, and the path then has to end with that text: `/files{+path}.json`, `/docs{+page}/edit`.
- **`ctx.params`** has the pattern's parameters, and its type has their names.
- **The most specific pattern wins**, not the first one that was added: `/users/me` before `/users/{id}` before `{+rest}`. Of two patterns that match the rest of the path, the one with more of the path before `{+name}` wins, and then the one with more literal text after it. Trailing slashes are ignored. See [Trailing slash](trailing-slash.md) for redirecting them.
- **Chains for a single route** go between the pattern and the handler, and there can be any number of them: `post("/notes", parseJson(NewNote), loggedIn, handler)`. They're hooks for that route only.
- **When no route matches**, the response is an empty 404, an empty 405 with an `allow` header if the path has routes for other methods, or an empty 400 for a parameter that can't be decoded. `onNoRoute` lets you send a different response, as [Requests that no route matches](hooks.md#requests-that-no-route-matches) explains.

A pattern that can't be parsed is an error where the route is added, not when a request arrives.

## A faster matcher

By default, a route is found by walking a tree of the patterns, which works on every platform. `bartokjs/compiler` generates code from the routes that finds the same route about twice as fast. It saves some 40 to 70 nanoseconds per request, so it's for an app where that matters.

```ts
import { compileRouteMatcher } from "bartokjs/compiler";

const handler = app.createHandler({ compileMatcher: compileRouteMatcher });
```

`compileRouteMatcher` creates the code from a string when the program starts. A Cloudflare worker isn't allowed to do that, and neither is a page with a strict Content-Security-Policy. It's also slow in a program that was compiled ahead of time, where such code is interpreted. For those cases, write the same code to a file when the program is built:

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

- **The file has the code and nothing from the app**: no handlers and no data. Those come from the app when the handler is created. The file is JavaScript, and as TypeScript it isn't type-checked, so it can be a `.js` or a `.ts` file.
- **Write it again whenever a route changes**, and when you update Bartok. A file that was written for other routes isn't used: Creating the handler throws, when the program starts and not at a request. Bartok detects such a file by a hash of the code that would be written now, so it generates the code once more (a millisecond for a few hundred routes) and compares the two.
- **In development**, the file would have to be written at every change of a route. Leave it out there (`compileMatcher: production ? matcher : undefined`). A matcher that's imported but not passed to the handler isn't checked.
