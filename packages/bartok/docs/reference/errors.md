# Errors

An expected error is a response, and a handler returns it instead of throwing it. An app's own errors are ordinary responses. Write a function for each error, so that the error's shape is defined in one place:

```ts
const noteNotFound = (id: string) =>
  json({ error: "note_not_found", id }, { status: 404 });

app.get("/notes/{id}", (ctx) => {
  const note = findNote(ctx.params.id);
  return note ? json(note) : noteNotFound(ctx.params.id);
});
```

Bartok's parsers and plugins, and the plugins that you install, can't call the app's response functions. They raise errors **by name** instead, with `fail(ctx, name, status, details?, headers?)`. An **error map** in the app defines the response for each name. Like a hook, the error map applies to the routes that come after it:

```ts
import { errorMap, json } from "bartokjs";

const invalid = (issues: readonly unknown[]) =>
  json({ error: "invalid", issues }, { status: 422 });

const apiErrors = errorMap({
  // Raised by Bartok's own parsers.
  invalidJson: () => json({ error: "invalid_json" }, { status: 400 }),
  schemaMismatch: ({ issues }) => invalid(issues),
  // Raised by a plugin.
  maintenance: ({ retryAfter }: { retryAfter: number }) =>
    json({ error: "maintenance", retryAfter }, { status: 503 }),
});

const app = bartok().use(apiErrors); // and then the routes
```

- **An entry receives the error's details and returns a response.** An entry can call the app's own response functions, as `schemaMismatch` calls `invalid` above. A handler's 422 and a parser's 422 then have the same shape.
- **The route's type includes the entry's response.** A route that can raise `schemaMismatch` has the entry's 422 among its responses, with its body. Without an entry, the error's response is empty and has the status that `fail()` was called with. With an entry, the response has the entry's status, and the status that `fail()` was called with isn't used.
- **The details are type-checked.** When the map has an entry for a name, `fail()` accepts only the details that the entry takes: `fail(ctx, "maintenance", 503, { until })` doesn't compile under the map above. For Bartok's own errors, the details are checked without an entry too. The name isn't checked. A name without an entry in any map is a new error, and its response is empty.
- **`fail()` is meant for plugins, parsers, and guards that several apps share.** [Writing a plugin](../extending/writing-a-plugin.md#failing-by-name) shows how a plugin raises an error by name. An app's own handler can call `fail()` too, but the error needs an entry in the map to have a body.
- **To describe the app's errors to tools**, declare an entry's response with `responses()`, and declare the errors that a plugin raises with `raises()`. [Declaring responses](declaring-responses.md) describes both functions.
- **A group, or an app that's used by another app, can add its own entries** to change the responses for some names. The other entries still apply.
- **The error map doesn't handle the router's responses to a request that matches no route**, because no hook runs for such a request. Use `onNoRoute` for those responses.

Anything that's **thrown** is treated as a bug in the program. Bartok calls the `onError` hooks that come before the place where the error was thrown, the nearest first, and sends the first response that one of them returns. If no hook returns a response, Bartok sends an empty 500 and passes the error to `onUnhandledError`. `onUnhandledError` is an option of `createHandler` and of `serve()`, and it prints the error by default. It also receives the other errors that can't become a response: an error while a body is being sent, a rejected `waitUntil` promise, and an error from a cleanup.

`onUnhandledError(error, ctx)` can be set in two places, and **setting one is enough**. The `onUnhandledError` of `createHandler` receives the errors that happen while the handler runs. The `onUnhandledError` of `serve()`, or of an adapter, receives the errors that happen while a response is being sent, and the errors that a request reports. If you set only one, it receives both kinds. If you set both, each receives its own kind. If you set neither, the error is printed with `console.error`.

`ctx` is the request's context. In the `onUnhandledError` of `serve()`, `ctx` is `undefined` for the few errors that don't belong to a request: an error that `onClosing` throws, a file that Bun can't open, and a web stream that fails on Deno. Those errors go only to the `onUnhandledError` of `serve()`.
