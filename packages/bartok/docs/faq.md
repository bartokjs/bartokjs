# Frequently asked questions

## Didn't you misspell Bartók?

No, Béla Bartók is a great composer of folk-influenced modern classical music. Bartok is a great composer of type-safe servers.

## Where does it run?

On Node 22 and later, Bun, and Deno, with the same `serve()` and the same file. Without a server of your own, on Cloudflare Workers, AWS Lambda, Fastly Compute, and on platforms that take a Fetch API handler, like Netlify and Vercel. [Going live](guide/going-live.md#without-a-server-of-your-own) links to a page for each.

## Is it built on the Fetch API, like Hono?

You can return a Fetch `Response` from a handler and get a Fetch `Request` with `ctx.request.toWebRequest()` but Bartok provides its own request and response objects that are thin abstractions of what each platform provides. See [Why it's not a Fetch `Request`](guide/reading-the-request.md#why-its-not-a-fetch-request) for the reasons.

## Why `/links/{id}` and not `/links/:id`?

Because TypeScript can tell where a name ends when it's in braces, and it can't with a colon, and because it's the syntax of URI Templates and of OpenAPI. [Why braces instead of a colon?](guide/routes.md#why-braces-instead-of-a-colon) has the long answer. A pattern with a colon isn't an error, by the way. It's a route for a path that has a colon in it.

## Where's `req.body`? Where's `req.query`?

They exist once you've said what they should be. `ctx.body` is there on a route with a parser, like `parseJson()`, and `ctx.query` on a route with a schema for the query. Until then there's nothing, and TypeScript says so. [Reading the request](guide/reading-the-request.md) explains both, and why they work this way.

## Which validation library do I need?

Any that follows [Standard Schema](https://standardschema.dev): Zod, Valibot, ArkType, and others. The guide uses Zod. You can also use none, and tell Bartok the types yourself.

## Do I need TypeScript? A build step?

Neither. Node 22.18 and later, Bun, and Deno run TypeScript files as they are, so `node app.ts` is all it takes. Bartok works from plain JavaScript too, but its types are most of the reason to use it.

## Does it have middleware?

It has hooks, which cover what most middleware is written for and know more about types. And it has [middleware with a `next()`](guide/hooks.md#middleware), for the cases where the rest of the request has to run inside a function. On Node, [Express middleware works around a Bartok app](recipes/moving-from-express.md#stage-two-express-behind-bartok) too.

## Why doesn't my hook run for a 404?

Because a hook applies to the routes that come after it, and a request that matches no route has no hooks. That's on purpose: Otherwise an app would read the bodies and look up the sessions of requests that it has no route for. For what should happen anyway, like a log line or a 404 page of your own, there's [`onNoRoute`](guide/hooks.md#when-no-route-matches).

## Can I move an Express app over gradually?

Yes, a route at a time, with both running in one server. [Moving from Express](recipes/moving-from-express.md) shows how.

## Is there a typed client, like tRPC's?

Yes. `createClient<typeof app>()` knows your routes, what they take, and what they return for each status, and it imports nothing of the server but a type. See [The typed client](guide/the-typed-client.md).

## Does it generate an OpenAPI document?

Yes, with [`@bartokjs/openapi`](https://github.com/bartokjs/bartok/tree/main/packages/openapi). It makes the document when the app starts, from the routes' patterns, their schemas, and the responses that they declare. [Declaring responses](reference/declaring-responses.md) describes how a route says what it answers with.

## Does it compress responses?

No. Your proxy or your CDN most likely does it already, and does it better. Files that were compressed by your build [can be sent as they are](recipes/serving-a-single-page-app.md#files-that-the-build-compressed), and on Node the `compression` middleware works around the app.

## WebSockets?

In a package of their own, `@bartokjs/ws`, on Node, Bun, Deno, and Cloudflare Workers. Server-sent events are in the core. [Realtime](guide/realtime.md) covers both, and how to choose.

## What's it called in Bartok?

There's [a page for that](whats-it-called-in-bartok.md).

## How is it different from Hono, Elysia, or Fastify?

<!-- TODO(fatih): A draft, plain on purpose. The pitch is yours. There's no "Why Bartok?" page to link to yet. -->

Bartok takes something from each: Fastify's hooks and its care with request bodies, Hono's range of runtimes and platforms, and Elysia's inferred types.

Fastify runs on Node, and you declare the types of its decorators yourself. A Bartok app also runs on Bun, Deno, and serverless platforms, and [a handler's context only has what the hooks before it added](guide/context-and-types.md).

Hono builds on the Fetch API's `Request` and `Response`, and a handler reads the body itself, whatever its size and content type. Bartok's request is a thin layer over the platform's own request, so Node doesn't create a Fetch `Request` unless you ask for one, and [a body parser checks the size and the content type](guide/reading-the-request.md) before it reads the body.

Elysia infers an app's types like Bartok does, and it's built for Bun first. Bartok has the same `serve()` for Node, Bun, and Deno, and its defaults for cookies, bodies, and error responses are the secure ones. [Security](guide/security.md#what-you-already-have) lists them.

[What's it called in Bartok?](whats-it-called-in-bartok.md) maps the names you know from each framework to Bartok's.

## Is it ready for production?

<!-- TODO(fatih): A draft. Yours to confirm: breaking changes in any release before 1.0, release notes that list them, and what 1.0 promises. -->

That depends on how much change you can take. Bartok's version starts with a zero. Until 1.0, a release can have breaking changes, and the release notes list them, so pinning an exact version is the safe choice. From 1.0 on, the API only breaks in a major version.

Bartok Pages and its renderers are preliminary versions, and their APIs will change more than the core's.

## What happened to Hattip and Rakkas?

<!-- TODO(fatih): A draft. Yours to confirm: the last sentence, on what Hattip and Rakkas still get. -->

Bartok is Hattip's successor, and [Bartok Pages](https://github.com/bartokjs/bartok/tree/main/packages/pages) is Rakkas's. They're by the same author.

Hattip ran the same app on different JavaScript runtimes and platforms, and so does Bartok. Bartok adds types for the routes, the context, and the responses. Hattip gave every platform a Fetch `Request`, and Bartok doesn't: [Why it's not a Fetch `Request`](guide/reading-the-request.md#why-its-not-a-fetch-request) explains the change.

Rakkas was a React framework on Vite. Bartok Pages has Rakkas's file-system routes, layouts, and server-side queries and mutations, and it works with Preact as well as React.

Hattip and Rakkas won't get new features.
