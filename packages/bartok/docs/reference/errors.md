# Errors

An error that an app expects is a response, and it is returned, not thrown. `fail(ctx, name, status, details?)` makes one by name:

```ts
app.get("/notes/{id}", (ctx) => {
  const note = findNote(ctx.params.id);
  return note
    ? json(note)
    : fail(ctx, "noteNotFound", 404, { id: ctx.params.id });
});
```

An **error map** says in one place what each name is answered with. It applies to what comes after it, like a hook:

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

- **The types follow.** A route that can fail with `noteNotFound` has the 404 of the map's entry among its responses, with its body. Without an entry the name is answered with an empty response of the status that `fail` was given. With one, the status is that of the entry's response, and the one given to `fail` is not used.
- **The details are checked.** Where the map has an entry for a name, `fail` takes the details that the entry takes, and nothing else: `fail(ctx, "noteNotFound", 404, { slug })` does not compile under the map above. For one of Bartok's own names that holds without an entry too. The name is not checked: one that no map has an entry for is an error of its own, and is answered with an empty response. An app that wants a name and its status written once makes a function of it: `const noteNotFound = (ctx: object, id: string) => fail(ctx, "noteNotFound", 404, { id })`.
- **An app that is used, or a group, can give entries of its own** for the names that it wants answered differently. The others stay.
- **What the router answers when no route does is not in the map**: no hook has run for such a request. That is `onNoRoute`.

What is **thrown** is a mistake of the program. The `onError` hooks before the place where it was thrown are asked, the nearest first, and the first response that one returns is the answer. When none returns one, the answer is an empty 500, and the error is given to `onUnhandledError`, an option of `createHandler` and of `serve()`, which prints it unless told otherwise. So is everything else that nothing turned into a response: an error while a body is sent, a promise of `waitUntil` that rejects, an error from a cleanup.

`onUnhandledError(error, ctx)` can be given in two places, and **one is enough**. That of `createHandler` is the handler's: it is for what goes wrong in a run. That of `serve()`, or of an adapter, is the server's: it is for what goes wrong while a response is sent, and for what a request reports. Given one of them, it hears of both kinds; given both, each hears of its own; given neither, the error is printed with `console.error`. `ctx` is the context of the request. For the one of `serve()` it is `undefined` for the few errors that no request can be named for (what `onClosing` throws, a file that Bun cannot open, a web stream that fails on Deno), and those go to `serve()`'s alone.
