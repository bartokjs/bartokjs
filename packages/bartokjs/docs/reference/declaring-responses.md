# Declaring responses

A declaration lists the statuses that a route responds with, and optionally a schema for each body. Tools such as [`@bartokjs/openapi`](https://github.com/bartokjs/bartokjs/tree/main/packages/openapi) read the declarations to describe the app, and the `Undeclared` type lists the responses that aren't declared.

The `response` option of `schema()` declares the responses that a route's handler returns:

```ts
import { bartok, empty, json, schema } from "bartokjs";
import { z } from "zod";

const Note = z.object({ id: z.number(), title: z.string() });

const app = bartok().get(
  "/notes/{id}",
  schema({ response: { 200: Note, 404: true } }),
  (ctx) => {
    const note = findNote(ctx.params.id);
    return note ? json(note) : empty({ status: 404 });
  },
);
```

The keys are statuses. A value is a schema for a JSON body, `true` to declare the status without a schema, or an object that declares [content types, headers, and a description](#content-types-headers-and-descriptions). Any library that implements [Standard Schema](https://standardschema.dev) works.

- **The handler must return what's declared.** A status that isn't declared is a type error, and so is a body that the status's schema doesn't accept. A schema declares a JSON body, so a `text()` response with that status is a type error too. The body's type is the schema's input type. The handler can also return an error by name (`fail()`), `NO_MATCH`, or a rewrite. It can't return a response that isn't typed, such as a file. To declare the responses of a route with such a handler, use `responses()`.
- **Nothing is validated at run time**, unless the app uses [`checkResponses()`](#validating-responses-at-run-time). Without it, only the type checker and tools use a declaration.
- **The nearest declaration applies.** When both the app and a route have a `schema({ response })`, the handler must return what the route's own schema declares.

## Content types, headers, and descriptions

A schema alone declares a JSON body. To declare another content type, several content types, the response's headers, or a description, pass an object in place of the schema:

```ts
import { bartok, json, schema, text } from "bartokjs";

const app = bartok().get(
  "/notes",
  schema({
    response: {
      200: {
        description: "The notes, as JSON or as CSV",
        content: { "application/json": z.array(Note), "text/csv": z.string() },
        headers: { "x-total-count": z.string() },
      },
    },
  }),
  (ctx) => {
    const notes = listNotes();
    const headers = { "x-total-count": String(notes.length) };
    return ctx.request.headers.get("accept") === "text/csv"
      ? text(toCsv(notes), { contentType: "text/csv", headers })
      : json(notes, { headers });
  },
);
```

- **`content`** maps a media type to a schema, or to `true` for a body without a schema, such as a file. A media type is written without parameters. A range (`image/*`, `*/*`) declares every media type that it covers. The type checker checks a typed response's content type and body against `content`. It ignores the content type's parameters, so `text/csv;charset=UTF-8` matches `text/csv`.
- **`headers`** maps a header's name to a schema for its value, or to `true` for any string. Only tools read `headers`. A typed response's type doesn't include its headers, so the type checker can't check them.
- **`description`** is for tools. `@bartokjs/openapi` writes it as the response's description.
- **An object without `content`** declares the status as `true` does, with any body or none.

`responses()` and an error map entry's declaration accept the same object.

## Declaring a hook's responses

A route also responds with what the hooks before it return. `responses()` declares those responses. It returns a chain, so a guard that uses it carries the declaration wherever the guard is used:

```ts
import { chain, json, responses } from "bartokjs";

const Problem = z.object({ error: z.string() });

const membersOnly = chain()
  .use(responses({ 401: Problem }))
  .beforeHandler((ctx) =>
    signedIn(ctx.request)
      ? undefined
      : json({ error: "not_signed_in" }, { status: 401 }),
  );
```

When you pass a function as the second argument, `responses()` declares the responses on that function and returns it. The type checker then checks the function's return type against the declaration, as it does for a handler:

```ts
const membersOnly = chain().beforeHandler(
  responses({ 401: Problem }, (ctx) =>
    signedIn(ctx.request)
      ? undefined
      : json({ error: "not_signed_in" }, { status: 401 }),
  ),
);
```

Only the function's typed responses are checked. The function can also return a value for the context, `undefined`, an error by name, or a response that isn't typed.

A response whose status is `number`, such as `json(body, { status })` with a variable `status`, must match every declared status: Its body must be a body that each of them accepts.

**A function that's declared this way must be passed to a hook or to an error map**, because the hook or the error map registers the declaration:

- **A call to the function doesn't compile**, in a handler or in another hook's function. The function's type has a `this` that a plain call doesn't provide, so TypeScript reports the call's `this` context.
- **If the function is a route's handler**, the route throws a `TypeError` when it's defined.

Like a hook, a declaration applies to the routes that come after it. A group doesn't pass the declaration on to the routes after the group, and a plugin does.

## Errors by name

An app's own errors are ordinary responses, and a route declares them like its other responses. Plugins and parsers fail with errors by name instead, and the app's error map defines the response for each name. [Errors](errors.md) describes `fail()` and the error map.

You don't need to declare the errors of Bartok's own parsers and plugins, because they declare the errors that they fail with. `parseJson()` declares `invalidJson`, `payloadTooLarge`, and `unsupportedMediaType`. A schema declares `schemaMismatch`. `csrf()`, `timeout()`, and `rateLimit()` declare their errors too. `negotiate()` is the exception, because it's a function that a handler calls. A route that calls `negotiate()` must declare the 406.

To declare an error map entry's response, wrap the entry in the function form of `responses()`:

```ts
import { errorMap, json, responses } from "bartokjs";

const apiErrors = errorMap({
  invalidJson: responses({ 400: Problem }, () =>
    json({ error: "invalid_json" }, { status: 400 }),
  ),
  schemaMismatch: responses({ 422: Problem }, () =>
    json({ error: "invalid" }, { status: 422 }),
  ),
});
```

A route with `parseJson(NewNote)` now declares a 400 and a 422 with a `Problem` body, and the route itself doesn't have to declare them.

- **A route gets an entry's declaration only if something on the route fails with that error.** The map above doesn't add a 422 to a route without a parser or a schema.
- **If a later error map replaces an entry that declares its response, the new entry must declare its response too.**
- **If an entry doesn't declare its response**, tools see an empty response with the error's own status. The route's type has the entry's response in both cases.

### Declaring the fallback's response

An error map's [fallback](errors.md#the-fallback) declares its response in the same way. The fallback responds with the status that it receives, so a declared status describes the fallback's response to the errors with that status:

```ts
const apiErrors = errorMap(
  {},
  responses(
    { 400: Problem, 413: Problem, 415: Problem, 422: Problem },
    (error) => json({ error: error.name }, { status: error.status }),
  ),
);
```

- **A route gets the declaration for the status of each error that it fails with**, if no entry handles the error. A route with `parseJson(NewNote)` declares all four statuses above.
- **An error whose status the fallback doesn't declare** is like an error whose entry doesn't declare its response: Tools see an empty response with the error's own status.
- **The fallback's body must match every declared status**, because the fallback's status is `number`.

### Declaring the errors that your own code fails with

If your own code fails with an error by name, declare the error with `failsWith()`. Its first argument maps each error's name to the status that `fail()` is called with. When you pass a function as the second argument, `failsWith()` returns that function, and the type checker checks the names and the statuses of the errors that the function returns:

```ts
import { chain, fail, failsWith } from "bartokjs";

const maintenance = chain().beforeHandler(
  failsWith({ maintenance: 503 }, (ctx) =>
    isDown() ? fail(ctx, "maintenance", 503) : undefined,
  ),
);
```

Without a function, `failsWith()` returns a chain, like `responses()`: `chain().use(failsWith({ maintenance: 503 }))`.

The status that you give `failsWith()` is the status of the error's empty response, which a route returns when no error map has an entry for the error. When an entry declares its response, the route responds with what the entry declares.

A route whose handler fails with an error by name can declare the error in two ways: It can declare the status like any other status, or it can declare the error with `failsWith()`. A handler can return an error by name regardless of what its `schema({ response })` declares. The type checker doesn't compare the error map entry's response with the route's schema.

## Finding undeclared responses

`Undeclared<typeof app>` lists each route that returns an undeclared status, with those statuses:

```ts
import { type Documented, type Undeclared } from "bartokjs";

const noteNotFound = (id: string) =>
  json({ error: `no note ${id}` }, { status: 404 });

const app = bartok()
  .use(apiErrors)
  .get("/notes/{id}", responses({ 200: Note }), (ctx) => {
    const note = findNote(ctx.params.id);
    return note ? json(note) : noteNotFound(ctx.params.id);
  })
  .post(
    "/notes",
    membersOnly,
    parseJson(NewNote),
    schema({ response: { 201: Note } }),
    (ctx) => json(createNote(ctx.body), { status: 201 }),
  )
  .delete("/notes/{id}", membersOnly, () => empty({ status: 204 }));

type Missing = Undeclared<typeof app>;
// { "GET /notes/{id}": 404; "DELETE /notes/{id}": 204 }
```

`Documented<typeof app>` is `true` when every response is declared. Assign `true` to a constant of that type next to the app, and the app doesn't compile until every response is declared. The type error names the undeclared responses:

```ts
const documented: Documented<typeof app> = true;
```

A route's type includes every typed response that the route can return: the handler's responses, the responses of the hooks before it, and the error map's responses for the errors that the route fails with. `Undeclared` compares those responses with the declarations.

- **`Undeclared` compares statuses, not bodies.** `schema({ response })` and the function form of `responses()` check the bodies where they're declared.
- **An error by name with an error map entry** is listed under the status of the entry's response. It isn't listed if the route declares that status, or if the entry declares its response and the code that fails with the error declares the error with `failsWith()`.
- **An error by name that the error map's fallback handles** is listed under its own status. It isn't listed if the route declares that status, or if the fallback declares that status and the code that fails with the error declares the error with `failsWith()`.
- **An error by name without an error map entry or a fallback** is listed under its name. It isn't listed if the route declares the error's status, or if the code that fails with the error declares the error with `failsWith()`.
- **Bartok's own errors aren't listed**, because their parsers and plugins declare them. `notAcceptable` is the exception.
- **Responses that aren't typed aren't listed**, because a route's type doesn't include them. The router's responses to a request that matches no route aren't listed either.
- **The typed client ignores declarations.** Its types come from what a route returns.
- **A declaration is a member of a route's response type**, with no status, content type, or body. `Extract<Responses, { status: 404 }>` includes the declaration, but the declaration adds nothing to a property that you read from the result (`["typedBody"]`).

## Validating responses at run time

`checkResponses()` validates the typed responses of the routes that come after it. It validates a response's body with the schemas that the route declares for the response's status and content type:

```ts
import { bartok, checkResponses, json, schema } from "bartokjs";

const app = bartok()
  .use(checkResponses())
  .get("/notes/{id}", schema({ response: { 200: Note } }), (ctx) =>
    json(findNote(ctx.params.id)),
  );
```

- **A response that doesn't match throws a `ResponseMismatchError`.** A response doesn't match if every schema for its status and content type rejects its body, or if its content type isn't declared for its status. The error is an unhandled error, so the client gets a 500. The error's `mismatch` property has the route's `method` and `pattern`, the response's `status` and `contentType`, and the schemas' `issues`.
- **`onMismatch` replaces the error.** `checkResponses({ onMismatch: (mismatch, ctx) => … })` calls the function for a response that doesn't match, and sends the response unchanged.
- **`sendOutput: true` sends the value that the schema returns in place of a JSON response's body.** What that changes depends on the schema library. A Zod object and a Valibot `object()` accept an object with extra keys and return it without them, so with `sendOutput`, a field that the schema doesn't have isn't sent. An ArkType object returns the extra keys unless its definition has `"+": "delete"`. Without `sendOutput`, the extra field is sent, and only a strict schema (`z.strictObject()`) rejects it. If a schema transforms its input, `sendOutput` sends the transformed value, which the declaration doesn't describe.
- **Hooks' responses, error map entries' responses, and the fallback's responses are validated too**, with the schemas that the hook, the entry, or the fallback declares.
- **Some responses aren't validated:** a response whose status isn't declared, a response whose status is declared without a body (`true`, or an object without `content`), a response to an error by name whose error map entry doesn't declare its response, and a response that isn't typed.

## Reading the declarations

`schema({ response })`, `responses()`, and `failsWith()` store their declarations in the route's [meta](meta.md), in four entries:

- **`routeResponses`** maps each status to a list of the declarations for the status, in the chain's order. Each declaration is an object with the optional keys `description`, `content`, and `headers`. A schema alone is stored as `{ content: { "application/json": schema } }`, and `true` is stored as an empty object.
- **`routeErrors`** maps each error that the route fails with to its status.
- **`errorResponses`** maps each error's name to the responses that its error map entry declares, for the error maps before the route. It includes every such entry, whether or not the route fails with the error.
- **`errorFallbackResponses`** maps each status to the responses that the error map's fallback declares for it, for the last fallback before the route. It's `undefined` if there's no fallback, or if the fallback declares nothing.

A [route hook](route-hooks.md) can read them:

```ts
import { errorResponses, plugin, routeErrors, routeResponses } from "bartokjs";

const describe = plugin().onRoutesResolved(({ routes }) => {
  for (const route of routes) {
    const declared = routeResponses.get(route);
    // For POST /notes:
    // {
    //   201: [{ content: { "application/json": Note } }],
    //   401: [{ content: { "application/json": Problem } }],
    // }
    const failures = routeErrors.get(route);
    // { unsupportedMediaType: 415, invalidJson: 400, payloadTooLarge: 413, schemaMismatch: 422 }
    const byError = errorResponses.get(route);
    // {
    //   invalidJson: { 400: [{ content: { "application/json": Problem } }] },
    //   schemaMismatch: { 422: [{ content: { "application/json": Problem } }] },
    // }
  }
});
```

To list a route's responses, combine the four entries: the route's declared responses, and for each error that the route fails with, the responses that the error's entry declares. For an error without such an entry, use the responses that the fallback declares for the error's status. If neither declares a response for an error, the route's response to the error is unknown, and tools describe it as an empty response with the error's status. [`@bartokjs/openapi`](https://github.com/bartokjs/bartokjs/tree/main/packages/openapi) builds its OpenAPI document this way.

A declaration throws a `TypeError` if a status isn't an integer from 100 to 599, or if a key of `content` isn't a media type without parameters.
