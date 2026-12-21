# Testing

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

[The typed client](the-typed-client.md) asks the same function. Then the test knows what a route takes and answers, and one that asks for what the route no longer has does not compile:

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

**A fake takes the place of the real thing in the context.** An app that says what it needs ([Chains, plugins and apps](chains-plugins-and-apps.md)) is used in its test by an app that gives it that, as the program's entry does with the real one:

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
- **The [cleanups](cleanup.md) have run** when the function gives the response. A body that is streamed is read after that, by the test.
- **Cookies are the test's to hand on**: nothing keeps them from one request to the next. What a response sets is in `response.headers.getSetCookie()`, and the next request says it in its `cookie` header. `UnsafeMemorySessionStore` is a store for the [sessions](sessions.md) of a test.
- **Uploads go to a storage in memory**, `memoryStorage()`, given in the place of the real one: after a request, `uploads.kept` has what the handler kept, and `uploads.temporary` is empty again ([A storage](forms.md#a-storage)).
- **Time is the test runner's to move.** `timeout()` uses the timers of the runtime, so with the fake timers of a test runner a request is late without anybody waiting.
- **The request** is what [a function of the Fetch API](adapters.md#a-function-of-the-fetch-api) makes of a `Request`: its host is that of the URL, and it has no address of a client.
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
