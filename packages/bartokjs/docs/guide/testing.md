# Testing

`supertest` for Express, `inject()` in Fastify, `app.request()` in Hono, `app.handle()` in Elysia: They all exist because you shouldn't need a port to test a handler. Bartok's way is `createFetchHandler`. It turns your app into a function that takes a `Request` and returns a `Response`, and nothing listens anywhere.

```ts
import { createFetchHandler } from "bartokjs/fetch";
import { expect, test } from "vitest";
import { app } from "./server.ts";

const handle = createFetchHandler(app);

test("health", async () => {
  const response = await handle(new Request("http://localhost/health"));

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});
```

The examples here use Vitest, but nothing depends on it. Any test runner will do.

`createFetchHandler` isn't made for tests. It's what runs your app wherever the platform speaks the Fetch API, like Deno, Bun, and Cloudflare Workers. So a test goes through everything a real request goes through, from finding the route to the last hook. That's also why there's no `app.request()`: An app doesn't know about `Request` and `Response` until something like `createFetchHandler` introduces them.

## Tests that know your routes

A `Request` and a `Response` don't know anything about your app. If you rename a field, the test above finds out when it runs. With [the typed client](the-typed-client.md), it finds out when it compiles. Give the client your function in place of `fetch`:

```ts
import { createClient } from "bartokjs/client";
import { createFetchHandler } from "bartokjs/fetch";
import { expect, test } from "vitest";
import { app } from "./server.ts";

const handle = createFetchHandler(app);

const client = createClient<typeof app>({
  baseUrl: "http://localhost",
  headers: { authorization: "fatih" },
  fetch: async (url, init) => handle(new Request(url, init)),
});

test("a link is created", async () => {
  const result = await client.post("/links", {
    body: { url: "https://bartok.dev", slug: "docs" },
  });

  if (result.status !== 201) throw new Error(`Got a ${result.status}`);
  expect(result.body.slug).toBe("docs");
});
```

The `if` isn't there for show. `result.body` has no `slug` until TypeScript knows that the status is 201, so the test has to say what it expects first.

## A fake database

A test shouldn't talk to your real database, and it often shouldn't talk to one at all. If the part of your app that you're testing [says what it needs](splitting-up-your-app.md#saying-what-a-part-needs), the test can give it something else:

```ts
import { bartok, json, type BaseContext } from "bartokjs";
import { createFetchHandler } from "bartokjs/fetch";
import { expect, test } from "vitest";
import type { Db } from "./db.ts";
import type { User } from "./users.ts";

// This would be in links.ts
const links = bartok<BaseContext & { db: Db; user: User }>().get(
  "/",
  async (ctx) => json(await ctx.db.links.list(ctx.user.name)),
);

// And this in links.test.ts
const fakeDb: Db = {
  links: {
    list: async (owner) => [
      {
        id: "1",
        slug: "docs",
        url: "https://bartok.dev",
        createdAt: new Date(0),
        owner,
      },
    ],
    remove: async () => true,
  },
};

const app = bartok()
  .decorate("db", fakeDb)
  .decorate("user", { name: "fatih", role: "member" } satisfies User)
  .use("/links", links);

const handle = createFetchHandler(app);

test("the links of a user", async () => {
  const response = await handle(new Request("http://localhost/links"));

  expect(await response.json()).toMatchObject([
    { slug: "docs", owner: "fatih" },
  ]);
});
```

The test does what the entry of your program does: It makes an app that has what the part needs, and uses the part in it. The database is a fake, and so is the user. The real app would find the user in a session, with a hook. Here it's a `decorate`, and the part can't tell the difference.

Chains and plugins are tested the same way, by an app that uses them, with a route that returns what they put in the context.

## When something throws

A handler that throws gives your test a 500, like it would give a client, and the error is printed to the console. To look at the error itself, collect it:

```ts
import { bartok } from "bartokjs";
import { createFetchHandler } from "bartokjs/fetch";
import { expect, test } from "vitest";

const app = bartok().get("/", () => {
  throw new Error("Oops");
});

test("an error is reported", async () => {
  const thrown: unknown[] = [];

  const handle = createFetchHandler(
    app.createHandler({ onUnhandledError: (error) => thrown.push(error) }),
  );

  const response = await handle(new Request("http://localhost/"));

  expect(response.status).toBe(500);
  expect(thrown).toHaveLength(1);
});
```

More often you'll use it the other way around, to assert that nothing was thrown.

## Cookies

Nothing keeps cookies from one request to the next, since there's no browser. What a response sets is in `response.headers.getSetCookie()`, and you put it in the `cookie` header of the next request yourself. [Cookies, sessions, and signing in](cookies-and-sessions.md) has a store for the sessions of a test.

## When you need a real server

Some things only show up on a real connection: the address of the client, HTTP/2, a client that disconnects in the middle of a response. For those, start a server on a port that the system picks:

```ts
import { bartok, text } from "bartokjs";
import { serve } from "bartokjs/serve";
import { expect, test } from "vitest";

const app = bartok().get("/whoami", (ctx) =>
  text(String(ctx.request.remoteAddress)),
);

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

`await using` closes the server when the test ends, whether it passed or not.

`silent: true` turns off the lines that `serve()` writes when the server starts and closes. It doesn't affect the request log. If your app uses `requestLog()`, give it `level: "silent"` in a test run, and it writes nothing. See [Logs and tracing](logs-and-tracing.md) for the request log's options.

## The same trick inside a handler

Calling your app without the network isn't only for tests. A handler can call its own app, like a page that needs what one of your API routes returns. `selfFetch(ctx)` gives you a `fetch` for that:

```ts
import { bartok, html, json } from "bartokjs";
import { selfFetch } from "bartokjs/fetch";

const app = bartok()
  .get("/api/stats", () => json({ links: 42 }))
  .get("/dashboard", async (ctx) => {
    const fetch = selfFetch(ctx);
    const response = await fetch("/api/stats");
    const stats = (await response.json()) as { links: number };

    return html(`<p>You have ${stats.links} links</p>`);
  });
```

It's a request like any other, so the hooks run for it, and it carries the cookies and the `authorization` header of the request that's being handled. A guard that would stop the user stops this request too.

## Summary

1. `createFetchHandler(app)` gives you a function from `Request` to `Response`. No server, no port.
2. The typed client can use that function as its `fetch`, and then your tests are checked against your routes.
3. A part that says what it needs can be given a fake in a test, with `decorate`.
4. `onUnhandledError` gives the test what was thrown.
5. `serve(app, { port: 0 })` starts a real server, for what only a real connection shows.
6. `selfFetch(ctx)` calls your app from inside a handler.
