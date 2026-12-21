# Errors

An error that an app expects is a response, and you return it instead of throwing it. `fail(ctx, name, status, details?)` creates one by name:

```ts
app.get("/notes/{id}", (ctx) => {
  const note = findNote(ctx.params.id);
  return note
    ? json(note)
    : fail(ctx, "noteNotFound", 404, { id: ctx.params.id });
});
```

An **error map** defines in one place what the response for each name is. It applies to what comes after it, as a hook does:

```ts
import { errorMap, json } from "bartokjs";

const apiErrors = errorMap({
  // Raised by Bartok's own parsers.
  invalidJson: () => json({ error: "invalid_json" }, { status: 400 }),
  schemaMismatch: ({ input, issues }) =>
    json({ error: "invalid", in: input, issues }, { status: 422 }),
  // The app's own.
  noteNotFound: ({ id }: { id: string }) =>
    json({ error: "note_not_found", id }, { status: 404 }),
});

const app = bartok().use(apiErrors); // and then the routes
```

- **The types follow.** A route that can fail with `noteNotFound` has the 404 of the map's entry among its responses, with its body. Without an entry, the response for the name is empty and has the status that `fail` was given. With an entry, the status is the status of the entry's response, and the status that `fail` was given isn't used.
- **The details are checked.** When the map has an entry for a name, `fail` accepts the details that the entry takes, and nothing else: `fail(ctx, "noteNotFound", 404, { slug })` doesn't compile under the map above. For Bartok's own names, that's true without an entry too. The name isn't checked: A name that no map has an entry for is a new error of its own, and its response is empty. If you want to write a name and its status only once, wrap them in a function: `const noteNotFound = (ctx: object, id: string) => fail(ctx, "noteNotFound", 404, { id })`.
- **For tools that describe an app**, a route says which errors it raises with `raises()`, and an entry declares its response with `responses()`. [Declaring responses](declaring-responses.md) describes both.
- **An app that's used by another app, or a group, can add its own entries** for the names that it wants different responses for. The other entries stay.
- **The router's responses to a request that matches no route aren't in the map**, because no hook has run for such a request. `onNoRoute` handles those.

Anything that's **thrown** is a bug in the program. The `onError` hooks before the place where it was thrown are called, the nearest first, and the first response that one of them returns is sent. If none of them returns one, the response is an empty 500, and the error goes to `onUnhandledError`, an option of `createHandler` and of `serve()`, which prints it by default. So does everything else that nothing turned into a response: an error while a body is being sent, a rejected `waitUntil` promise, an error from a cleanup.

`onUnhandledError(error, ctx)` can be given in two places, and **one is enough**. The one of `createHandler` belongs to the handler: It's for errors during a run. The one of `serve()`, or of an adapter, belongs to the server: It's for errors while a response is being sent, and for errors that a request reports. If you give one of them, it receives both kinds. If you give both, each receives its own kind. If you give neither, the error is printed with `console.error`.

`ctx` is the context of the request. For the `onUnhandledError` of `serve()`, it's `undefined` for the few errors that can't be attributed to a request (an error that `onClosing` throws, a file that Bun can't open, a web stream that fails on Deno), and those errors only go to the one of `serve()`.
