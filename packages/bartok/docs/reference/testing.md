# Testing

You test an app without a server. `createFetchHandler` turns it into a function that takes a `Request` and returns a `Response`, and nothing listens on a port:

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

[The typed client](the-typed-client.md) can call the same function. The test then knows what each route accepts and returns, and a test that uses something that the route no longer has doesn't compile:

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

**In a test, a fake replaces the real dependency in the context.** An app that declares what it requires ([Chains, plugins, and apps](chains-plugins-and-apps.md)) is used in its test by an app that provides a fake for it, in the same way as the program's entry file provides the real one:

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

You provide a value that a hook would have added in the same way: `decorate("user", someone)` in place of the session, for routes that require a `user`. To test a plugin or a chain, use it in an app that has a route which returns what the plugin or the chain added.

- **An error that's thrown** is a 500 for a test, as it is for a client, and the error is printed with `console.error`. `app.createHandler({ onUnhandledError: (error) => thrown.push(error) })` gives the error to the test instead, and the test can then assert that there was none.
- **Work that the response doesn't wait for**, which is the work given to `request.waitUntil()`, is passed to the function's `waitUntil` option, so that the test can wait for it: `createFetchHandler(handler, { waitUntil: (promise) => pending.push(promise) })`, and `await Promise.all(pending)` before checking what the work did.
- **The [cleanups](cleanup.md) have run** by the time the function returns the response. The test reads a streamed body after that.
- **The test has to pass cookies on itself.** Nothing keeps them from one request to the next. The cookies that a response sets are in `response.headers.getSetCookie()`, and the next request sends them in its `cookie` header. `UnsafeMemorySessionStore` is a store for the [sessions](sessions.md) of a test.
- **Uploads go to an in-memory storage**, `memoryStorage()`, which you pass in place of the real one. After a request, `uploads.kept` has the files that the handler kept, and `uploads.temporary` is empty again ([The storage interface](forms.md#the-storage-interface)).
- **The test runner controls the time.** `timeout()` uses the runtime's timers, so with a test runner's fake timers, a request times out without anyone waiting.
- **The request** is what [a Fetch handler](adapters.md#a-fetch-api-handler) creates from a `Request`: Its host is the host of the URL, and it has no client address.
- **Start a server** to test what only a server has: the client's address, a runtime's limits, HTTP/2, a client that disconnects. `port: 0` makes the system choose a free port, and `await using` closes the server at the end of the test:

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

Each of the other pages of [the reference](README.md) covers a single feature.
