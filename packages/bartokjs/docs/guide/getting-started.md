# Getting started

## Install

```sh
npm install bartokjs
```

Bartok runs on Node 22 and later, on Bun, and on Deno. It's ESM only, so your `package.json` needs `"type": "module"`.

You can also copy the starter. It's this chapter's app as a project, with a test, a type check, and a script that restarts the server when a file changes:

```sh
npx giget@latest gh:bartokjs/bartokjs/examples/starter#latest my-app
```

## Your first app

Put this in `app.ts`:

```ts
import { bartok, json, text } from "bartokjs";
import { serve } from "bartokjs/serve";

const app = bartok()
  .get("/", () => text("Hello, world!"))
  .get("/hello/{name}", (ctx) => json({ hello: ctx.params.name }));

serve(app);
```

And run it with the runtime you have:

```sh
node app.ts
bun app.ts
deno run -A app.ts
```

It's the same file for all three. `serve` picks the server of the runtime that it finds itself on. Node runs TypeScript files as they are from version 22.18 on, so there's nothing to build yet.

```
Listening on http://localhost:3000
```

Now you can send requests:

```sh
curl http://localhost:3000/
# Hello, world!

curl http://localhost:3000/hello/bartok
# {"hello":"bartok"}
```

## What you just wrote

`bartok()` creates an app. Each `get` adds a route: a pattern, and a handler that returns a response. `text` and `json` create responses, and `{name}` in a pattern is a parameter that you'll find in `ctx.params`, with its type. If you misspell it as `ctx.params.nmae`, your editor will tell you.

Each call returns the app, so you chain them. That isn't only for looks. The types of your app are built up along the chain, which is why there's so little to annotate. Keep the chain together, and you'll get the most out of it.

`serve(app)` listens on the port in the `PORT` environment variable, or on 3000. It also shuts down properly when you press Ctrl+C or when your hosting platform asks it to stop. See [the server documentation](the-server.md) for the details.

## What it answers when you didn't write a route

Try two requests that the app has no answer for:

```sh
curl -i http://localhost:3000/nope
# HTTP/1.1 404 Not Found

curl -i -X POST http://localhost:3000/
# HTTP/1.1 405 Method Not Allowed
```

The first is a 404, because no route has that path. The second is a 405, because the path is there but not for `POST`. Both are empty responses. [Routes](routes.md#when-no-route-matches) says more about them, and [Hooks](hooks.md#when-no-route-matches) shows how to give them a body.

## Working with a coding agent

A coding agent that hasn't read Bartok's docs writes what it knows from other frameworks: `/links/:id` for a route parameter, or a handler that returns a plain object. In Bartok, the first is a route for the literal path `/links/:id`, and the second is a type error. The docs are installed with the package, along with an index for agents, `llms.txt`. Add this to your project's `AGENTS.md`, or to the instructions file that your agent reads:

```md
This project uses Bartok, the `bartokjs` package. Read `node_modules/bartokjs/llms.txt` before you write or change a route. It lists how Bartok differs from other frameworks, and every page of the docs. The pages are in `node_modules/bartokjs/docs`.
```

Your agent then reads the docs for the version that you installed. Each of [the examples](https://github.com/bartokjs/bartokjs/tree/latest/examples) has an `AGENTS.md` like this.

A new project has nothing installed for the agent to read. See [Starting a project with a coding agent](../starting-with-a-coding-agent.md) for a prompt that has your agent start one from an example.

## Where to go from here

The chapters build on each other, but each one can be read alone:

- [Routes](routes.md), [Responses](responses.md), and [Reading the request](reading-the-request.md) explain common tasks that every app needs.
- [Hooks](hooks.md) and [Context and types](context-and-types.md) show how to do something for many routes at once, like checking who's making the request.
- [Errors](errors.md) and [Splitting up your app](splitting-up-your-app.md) demonstrate how to handle errors and organize your app as it grows.
- [The typed client](the-typed-client.md) shows how to call your API from a frontend, or from a [test](testing.md).

If you're coming from another framework, [What's it called in Bartok?](../whats-it-called-in-bartok.md) is a list of what you're used to and where to find it here.
