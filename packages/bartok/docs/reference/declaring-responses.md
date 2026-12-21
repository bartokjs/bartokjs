# Declaring responses

A declaration says which statuses a route answers with, and optionally gives a schema for each body. Tools that describe an app read the declarations, such as [`@bartokjs/openapi`](https://github.com/bartokjs/bartok/tree/main/packages/openapi), and the types can list the responses that nothing declared.

A route declares what its own handler returns with the `response` option of `schema()`:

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

The keys are statuses. A value is a schema for the body, or `true` for the status alone, which says nothing about a body. Any library that implements [Standard Schema](https://standardschema.dev) works.

- **The handler must return what's declared.** That's a type error otherwise: a status that the declaration doesn't have, or a body that the status's schema doesn't accept. The body's type is the schema's input type. The handler can also return an error by name (`fail()`), `NO_MATCH`, and a rewrite. It can't return a response without a type, such as a file. A route with such a handler declares with `responses()` instead.
- **Nothing is validated when the app runs.** A declaration is for the types and for tools.
- **The nearest one applies.** When a route has a `schema({ response })` of its own and the app has one before it, the route's own schema is what its handler must return.

## What a hook answers with

A route also answers with what the hooks before it return. `responses()` declares those. It's a chain, so a guard carries its declaration to every place that uses the guard:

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

With a function as its second argument, `responses()` returns that function, declared. The types then check what the function returns against the declaration, as they check a handler:

```ts
const membersOnly = chain().beforeHandler(
  responses({ 401: Problem }, (ctx) =>
    signedIn(ctx.request)
      ? undefined
      : json({ error: "not_signed_in" }, { status: 401 }),
  ),
);
```

Only the function's typed responses are checked. It can return a value for the context, `undefined`, an error by name, or a response without a type.

A declaration applies to the routes that come after it, as a hook does: A group keeps it to itself, and a plugin passes it on.

## Errors by name

A route also answers with the errors that it raises by name, with [`fail()`](errors.md). `raises()` says which errors those are, each with the status that `fail` is given:

```ts
import { fail, raises } from "bartokjs";

app.get(
  "/notes/{id}",
  raises({ noteNotFound: 404 }),
  schema({ response: { 200: Note } }),
  (ctx) => {
    const note = findNote(ctx.params.id);
    return note
      ? json(note)
      : fail(ctx, "noteNotFound", 404, { id: ctx.params.id });
  },
);
```

Like `responses()`, it's a chain, and with a function as its second argument it returns that function. The types then check the errors that the function returns, by name and by status:

```ts
const membersOnly = chain().beforeHandler(
  raises({ unauthenticated: 401 }, (ctx) =>
    signedIn(ctx.request) ? undefined : fail(ctx, "unauthenticated", 401),
  ),
);
```

- **Without an entry in the error map**, the error's response is empty and has the status that was said. That's all there is to declare about it.
- **Bartok's own parsers and plugins say what they raise.** `parseJson()` says `invalidJson`, `payloadTooLarge`, and `unsupportedMediaType`, a schema says `schemaMismatch`, and so on for `csrf()`, `timeout()`, and `rateLimit()`.
- **`negotiate()` can't say anything**, because it's a function that a handler calls. A route that calls it says `raises({ notAcceptable: 406 })`.

## What an error map answers with

An entry of an [error map](errors.md) declares its response with the function form of `responses()`:

```ts
import { errorMap, json, responses } from "bartokjs";

const apiErrors = errorMap({
  schemaMismatch: responses({ 422: Problem }, () =>
    json({ error: "invalid" }, { status: 422 }),
  ),
  noteNotFound: responses({ 404: Problem }, ({ id }: { id: string }) =>
    json({ error: `no note ${id}` }, { status: 404 }),
  ),
});
```

A route has the entry's declaration only if the route raises the error. So a route that never fails with `noteNotFound` doesn't declare a 404 because of the map.

If a later map replaces an entry that declares, the new entry must declare too.

## Finding what's not declared

`Undeclared<typeof app>` is a type that lists the routes that answer with a status that nothing declared, or raise an error that nothing said:

```ts
import { type Documented, type Undeclared } from "bartokjs";

const app = bartok()
  .use(apiErrors)
  .get("/notes/{id}", schema({ response: { 200: Note } }), (ctx) => {
    const note = findNote(ctx.params.id);
    return note
      ? json(note)
      : fail(ctx, "noteNotFound", 404, { id: ctx.params.id });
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
// { "GET /notes/{id}": "noteNotFound"; "DELETE /notes/{id}": 204 }
```

`Documented<typeof app>` is `true` when nothing is missing. Assign `true` to it beside the app, and the app doesn't compile until everything is declared. The error names what's missing:

```ts
const documented: Documented<typeof app> = true;
```

A route's type has every typed response that the route can give: what its handler returns, what the hooks before it return, and what the error map returns for the errors that the route raises. `Undeclared` compares those with what was declared.

- **It compares statuses, not bodies.** `schema({ response })` and the function form of `responses()` check the bodies where they're declared.
- **An error is listed by its name** when no error map has an entry for it, or when the entry declares its response. When the entry declares nothing, the statuses of the entry's response are listed, as for any other response.
- **Bartok's own errors aren't listed**, because their parsers and plugins say them. `notAcceptable` is the exception.
- **A response without a type isn't in a route's type**, so `Undeclared` doesn't list it. Neither are the router's own responses to a request that matches no route.
- **The typed client doesn't see declarations.** Its types come from what a route returns.
- **A declaration is a member of a route's response type**, without a status, a content type, or a body. `Extract<Responses, { status: 404 }>` includes it, and a property that you read from the result (`["typedBody"]`) has nothing from it.

## Reading the declarations

`schema({ response })` and `responses()` write what they declare into the route's [meta](meta.md). Three entries have it:

- **`routeResponses`** has a list for each status, with every schema (or `true`) that was declared for the status, in the order of the chain.
- **`routeErrors`** has the errors that the route raises, each with its status.
- **`errorResponses`** has what the entries of the error maps before the route declared, by the error's name. It has every such entry, whether or not the route raises the error.

A [route hook](route-hooks.md) reads them:

```ts
import { chain, errorResponses, routeErrors, routeResponses } from "bartokjs";

const describe = chain().onRoutesResolved(({ routes }) => {
  for (const route of routes) {
    const declared = routeResponses.get(route);
    // { 200: [Note] } for GET /notes/{id}
    const raised = routeErrors.get(route);
    // { noteNotFound: 404 }
    const byError = errorResponses.get(route);
    // { schemaMismatch: { 422: [Problem] }, noteNotFound: { 404: [Problem] } }
  }
});
```

A route answers with what it declared, and for each error that it raises, with what the error's entry declared, or with an empty response of the error's status when there's no such entry. [`@bartokjs/openapi`](https://github.com/bartokjs/bartok/tree/main/packages/openapi) makes an OpenAPI document that way.

A status that isn't a whole number from 100 to 599 throws a `TypeError` when the declaration is made.
