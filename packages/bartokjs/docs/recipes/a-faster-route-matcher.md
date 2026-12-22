# A faster route matcher

Bartok finds the route for a request by walking a tree of the patterns. That's fast, and it works on every platform. `bartokjs/compiler` can turn the same routes into code, which finds the route about twice as fast.

Twice as fast sounds like more than it is: The difference is some 40 to 70 nanoseconds a request. One query to a database costs thousands of times that. So this is for an app that has measured, and found that routing is what's left. If that's you, it's one option.

## Compiling when the app starts

```ts
import { compileRouteMatcher } from "bartokjs/compiler";
import { serve } from "bartokjs/serve";
import { app } from "./app.ts";

serve(app.createHandler({ compileMatcher: compileRouteMatcher }));
```

The code is evaluated from a string when the handler is created, once. That's all there is to it on Node, Bun, and Deno.

## Writing the code when the app is built

Evaluating a string as code isn't allowed everywhere. A Cloudflare Worker can't do it, and in a program that was compiled ahead of time, code that's evaluated at run time is interpreted, which is slow. For those, the same code can be written into a file by a script that's part of your build:

<!-- snippet: skip -->

```ts
// scripts/write-matcher.ts
import { writeFileSync } from "node:fs";
import { writeRouteMatcher } from "bartokjs/compiler";
import { app } from "../src/app.ts";

writeFileSync("src/matcher.gen.ts", writeRouteMatcher(app));
```

The app imports the file and gives it to the handler:

```ts
import { createFetchHandler } from "bartokjs/fetch";
import { app } from "./app.ts";
import matcher from "./matcher.gen.ts";

export default createFetchHandler(
  app.createHandler({ compileMatcher: matcher }),
);
```

The file has the code that finds a route and nothing else of your app, so the handlers aren't in it twice.

**It has to be generated again whenever a route changes**, and when you update Bartok. Forgetting it can't go unnoticed: A matcher that was written for other routes makes `createHandler` throw when the program starts, with a message that says to generate it again. It never answers a request with the wrong route.

In development, where routes change all the time, leave it out. A matcher that's imported and not given to the handler checks nothing:

```ts
import { createFetchHandler } from "bartokjs/fetch";
import { app } from "./app.ts";
import matcher from "./matcher.gen.ts";

const production = process.env.NODE_ENV === "production";

export default createFetchHandler(
  app.createHandler({ compileMatcher: production ? matcher : undefined }),
);
```
