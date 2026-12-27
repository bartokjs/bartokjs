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

Bartok's parsers and plugins, and the plugins that you install, can't call the app's response functions. They return an error **by name** instead: `fail(ctx, name, status, details?, headers?)`. An **error map** in the app defines the response for each name. Like a hook, the error map applies to the routes that come after it:

```ts
import { errorMap, json } from "bartokjs";

const invalid = (issues: readonly unknown[]) =>
  json({ error: "invalid", issues }, { status: 422 });

const apiErrors = errorMap({
  // From Bartok's own parsers.
  invalidJson: () => json({ error: "invalid_json" }, { status: 400 }),
  schemaMismatch: ({ issues }) => invalid(issues),
  // From a plugin.
  maintenance: ({ retryAfter }: { retryAfter: number }) =>
    json({ error: "maintenance", retryAfter }, { status: 503 }),
});

const app = bartok().use(apiErrors); // and then the routes
```

- **An entry receives the error's details and returns a response.** An entry can call the app's own response functions, as `schemaMismatch` calls `invalid` above. A handler's 422 and a parser's 422 then have the same shape.
- **The route's type includes the entry's response.** A route that can fail with `schemaMismatch` has the entry's 422 among its responses, with its body. Without an entry or a [fallback](#the-fallback), the error's response is empty and has the status that `fail()` was called with. With an entry, the response has the entry's status, and the status that `fail()` was called with isn't used.
- **The details are type-checked.** When the map has an entry for a name, `fail()` accepts only the details that the entry takes: `fail(ctx, "maintenance", 503, { until })` doesn't compile under the map above. For Bartok's own errors, the details are checked without an entry too. The name isn't checked. A name without an entry in any map is a new error, and its response is empty unless a map has a fallback.
- **`fail()` is meant for plugins, parsers, and guards that several apps share.** [Writing a plugin](../extending/writing-a-plugin.md#failing-by-name) shows how a plugin fails with an error by name. An app's own handler can call `fail()` too, but the error needs an entry in the map to have a body.
- **To describe the app's errors to tools**, declare an entry's response with `responses()`, and declare a plugin's errors with `failsWith()`. [Declaring responses](declaring-responses.md) describes both functions.
- **A group, or an app that's used by another app, can add its own entries** to change the responses for some names. The other entries still apply.
- **A function as the second argument is the map's fallback.** It defines the response for every error without an entry; see [The fallback](#the-fallback).
- **The error map doesn't handle the router's responses to a request that matches no route**, because no hook runs for such a request. Use `onNoRoute` for those responses.

## The fallback

`errorMap(entries, fallback)` takes a function as its second argument, which defines the response for every error that has no entry:

```ts
const apiErrors = errorMap(
  { schemaMismatch: ({ issues }) => invalid(issues) },
  ({ name, status, headers }) => json({ error: name }, { status, headers }),
);
```

- **The fallback receives the error and the context**: `(error, ctx)`. `error.name` is the error's name, and `error.details` are its details, which are `unknown`. `error.status` and `error.headers` are the status and the headers that `fail()` was called with, which the error's empty response would have. The `tooManyRequests` error of `rateLimit()` has its `Retry-After` header in `error.headers`.
- **An entry takes precedence over the fallback**, in any order: An entry in an earlier map handles its error before a later map's fallback does.
- **A later fallback replaces an earlier one**, for the routes that come after it. `errorMap({}, fallback)` sets a fallback alone.
- **The route's type includes the fallback's response, with the error's status.** A fallback that passes `error.status` on returns a response whose status is `number`. In a route's type, that response has the status of each error that the route can fail with. A fallback that returns a response with a status of its own, such as `{ status: 400 }`, has that status in the route's type.
- **The route's type has the error's name where the fallback put `error.name` in a JSON body.** `error.name` is a string, and its type is `ErrorName`. For the typed client, `json({ error: error.name })` has the body `{ error: "invalidJson" }` in a route that can fail with `invalidJson`. The name is replaced at any depth in the body. A string that's created from the name, such as `error.name.toUpperCase()`, is a `string`.
- **A fallback doesn't change the details that `fail()` accepts.** `fail()` checks an error's details against the error's entry, and the fallback takes any details.
- **To declare the fallback's response**, wrap it in `responses()`; see [Declaring responses](declaring-responses.md#declaring-the-fallbacks-response).

## Thrown errors

Anything that's **thrown** is treated as a bug in the program. Bartok calls the `onError` hooks that come before the place where the error was thrown, the nearest first, and sends the first response that one of them returns. If no hook returns a response, Bartok sends an empty 500 and passes the error to `onUnhandledError`. `onUnhandledError` is an option of `createHandler` and of `serve()`, and it prints the error by default. It also receives the other errors that can't become a response: an error while a body is being sent, a rejected `waitUntil` promise, and an error from a cleanup.

`onUnhandledError(error, ctx)` can be set in two places, and **setting one is enough**. The `onUnhandledError` of `createHandler` receives the errors that happen while the handler runs. The `onUnhandledError` of `serve()`, or of an adapter, receives the errors that happen while a response is being sent, and the errors that a request reports. If you set only one, it receives both kinds. If you set both, each receives its own kind. If you set neither, the error is printed with `console.error`.

`ctx` is the request's context. In the `onUnhandledError` of `serve()`, `ctx` is `undefined` for the few errors that don't belong to a request: an error that `onClosing` throws, a file that Bun can't open, and a web stream that fails on Deno. Those errors go only to the `onUnhandledError` of `serve()`.

## When the client disconnects

A client that disconnects before it has its response makes two things throw. Reading the request's body throws a `RequestAbortedError`, which `bartokjs` exports: `text()`, `bytes()`, `stream`, and every body parser throw it, on every platform, and the platform's own error is its `cause`. Work that was given `request.abortSignal` throws the signal's reason, which is an `AbortError`.

A run that fails with one of these errors isn't treated as a bug:

- **The `onError` hooks and the cleanups run**, as for any error. A response that a hook returns is used, although no client receives it.
- **The error isn't passed to `onUnhandledError`.**
- **The response is an empty 499** instead of the empty 500. 499 is the status that nginx logs for a request whose client closed the connection. The [request log](request-log.md) writes an `info` line for it, and [tracing](tracing.md) doesn't mark the span as an error.
- **Three kinds of error count**: a `RequestAbortedError`, the reason of the request's `abortSignal`, and an error whose `cause` is one of the two. `setTimeout()` of `node:timers/promises` throws an error of the third kind when its signal is aborted. Any other error is a 500 and is reported, even when the client has disconnected.
- **Bartok doesn't read the signal for this unless the app has read it.** An error can only be the signal's reason if something was given the signal. On Deno, where creating a request's signal is expensive, a failed request doesn't create one.
- **Bartok doesn't stop a handler because the client disconnected.** A handler that doesn't use the signal runs to its end, and its response is discarded.
