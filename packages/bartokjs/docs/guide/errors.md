# Errors

In Express, you throw or call `next(err)`, and an error-handling middleware turns whatever arrives into a response. Fastify has `setErrorHandler` for that, and Hono has `app.onError` and `throw new HTTPException(404)`. In all three, a link that doesn't exist takes the same road as a bug in your code, and neither shows up in a type. Bartok keeps the two apart: **What you expect is returned, and what you don't expect is thrown.** Elysia's `status()` is the same idea.

```ts
import { bartok, json } from "bartokjs";
import { findLink } from "./links.ts";

const app = bartok().get("/links/{id}", async (ctx) => {
  const link = await findLink(ctx.params.id);

  return link ? json(link) : json({ error: "link_not_found" }, { status: 404 });
});
```

A missing link isn't an accident. It's one of the two responses that this route returns, and its type has both: a 200 with a link and a 404 with an error. [The typed client](the-typed-client.md) makes you tell them apart before you touch the body.

That's all you need for a small app. The rest of this chapter is about two things that come up when it grows: making all your errors look the same, and dealing with what's thrown anyway.

## One function for each error

When ten routes return a 404 for a missing link, you'll want to define it in one place. Write a function that returns it:

```ts
import { bartok, json } from "bartokjs";
import { findLink } from "./links.ts";

function linkNotFound(id: string) {
  return json({ error: "link_not_found", id }, { status: 404 });
}

const app = bartok().get("/links/{id}", async (ctx) => {
  const link = await findLink(ctx.params.id);

  return link ? json(link) : linkNotFound(ctx.params.id);
});
```

The route's type is the same as before: a 200 with a link, and a 404 with an `error` and an `id`. If you keep these functions in one file, that file lists your API's errors.

## Errors by name

Bartok returns errors of its own, and its parsers can't call your functions. When [a parser](reading-the-request.md) rejects a body, it fails with an error **by name** instead, under one of these names:

| Name                   | Status | When                                                        |
| ---------------------- | ------ | ----------------------------------------------------------- |
| `invalidJson`          | 400    | The body isn't valid JSON                                   |
| `payloadTooLarge`      | 413    | The body is over the limit                                  |
| `unsupportedMediaType` | 415    | The content type isn't what the route takes                 |
| `schemaMismatch`       | 422    | The body, the query, or the parameters don't fit the schema |

Each error is an empty response with that status, until an **error map** defines a response for its name:

```ts
import { bartok, errorMap, json, parseJson } from "bartokjs";
import { createLink } from "./links.ts";
import { NewLink } from "./schemas.ts";

function invalidInput(issues: string[]) {
  return json({ error: "invalid_input", issues }, { status: 422 });
}

const apiErrors = errorMap({
  invalidJson: () => json({ error: "invalid_json" }, { status: 400 }),
  schemaMismatch: ({ issues }) =>
    invalidInput(issues.map((issue) => issue.message)),
});

const app = bartok()
  .use(apiErrors)
  .post("/links", parseJson(NewLink), async (ctx) => {
    if (ctx.body.slug === "admin") {
      return invalidInput(["That slug is reserved"]);
    }

    return json(await createLink(ctx.body), { status: 201 });
  });
```

Now a `POST` with `{"url":"x"}` gets `{"error":"invalid_input","issues":["Invalid URL"]}`. An entry receives the error's details and returns a response. For `schemaMismatch`, the details are `issues`, which your schema library reported, and `input`, which names the part of the request that didn't fit: the body, the query, or the parameters.

The entry calls `invalidInput`, and so does the handler. An error map's entries pass Bartok's errors to the functions that create your own errors, so a 422 has the same shape whether a parser or your handler returns it. Some things to know:

- **An error map applies to the routes after it**, like a hook does.
- **The client gets the entry's response**, with the entry's status and not the status in the table.
- **The types follow**, as they do for a response that you return yourself. The route above has a 422 with an `error` and its `issues` in its type.
- **Plugins fail with errors by name too**, because a plugin can't call your functions either. Bartok's own plugins use names like `timeout`, and each plugin's documentation lists its names. [Writing a plugin](../extending/writing-a-plugin.md#failing-by-name) shows how to fail with an error by name in a plugin of your own.

One kind of error isn't in the map: the 404 and the 405 for a request that no route matched. No hook runs for those, and an error map is a hook. [`onNoRoute`](hooks.md#when-no-route-matches) is where you give them a body.

### One response for every other name

An entry for each name gets repetitive when most of your errors have the same body and only the status differs. Pass a function as the second argument of `errorMap()`, and it creates the response for every error that has no entry. That function is the map's **fallback**:

```ts
const apiErrors = errorMap(
  {
    schemaMismatch: ({ issues }) =>
      json({ error: "invalid_input", issues }, { status: 422 }),
  },
  ({ name, status, headers }) => json({ error: name }, { status, headers }),
);
```

A `POST` with a truncated body now gets a 400 with `{"error":"invalidJson"}`, and a plugin's error gets the same shape without an entry of its own. The fallback receives an object with four properties:

- **`name`** is the error's name.
- **`status`** is the status that the error's empty response would have.
- **`details`** are the error's details. Their type is `unknown`, because they depend on the name.
- **`headers`** are the headers that the empty response would have. Pass them on. That's how the 429 of `rateLimit()` keeps its `Retry-After` header.

The types follow here too: A route that can fail with `invalidJson` has a 400 with an `error` in its type, and one that can fail with `payloadTooLarge` has a 413 with the same body. Each response has its error's status and its error's name as literal types: For the typed client, the body of that 400 is `{ error: "invalidJson" }`. A string that the fallback creates from the name, such as its snake-case form, is a `string` for the client. When the client needs such a code as a literal type, give the error its own entry, and write the code with `as const`: `json({ error: "invalid_json" as const }, { status: 400 })`. Without `as const`, TypeScript infers `string` for a string in an object literal, in an entry as in any handler.

## When something throws

Things will be thrown anyway. Sometimes it's a bug, and sometimes it's a library that reports its errors that way. Our `createLink` throws a `SlugTaken` when the slug is in use, and an `onError` hook can turn that into a response:

```ts
import { bartok, json, parseJson } from "bartokjs";
import { createLink, SlugTaken } from "./links.ts";
import { NewLink } from "./schemas.ts";

const app = bartok()
  .onError((error) => {
    if (error instanceof SlugTaken) {
      return json({ error: "slug_taken" }, { status: 409 });
    }
  })
  .post("/links", parseJson(NewLink), async (ctx) =>
    json(await createLink(ctx.body), { status: 201 }),
  );
```

An `onError` hook gets what was thrown and the context. If it returns a response, that's what the client gets. If it returns nothing, the next `onError` hook is called, and [Hooks](hooks.md#when-something-throws) explains the order.

There's a catch, and it's the reason for the first rule of this chapter: **The 409 isn't in the type of the route.** TypeScript can't know what a function throws, so the typed client doesn't know about the 409 either. When the error is one that the client should handle, catching it in the handler and returning a response is better:

```ts
const app = bartok().post("/links", parseJson(NewLink), async (ctx) => {
  try {
    return json(await createLink(ctx.body), { status: 201 });
  } catch (error) {
    if (error instanceof SlugTaken) {
      return json({ error: "slug_taken" }, { status: 409 });
    }
    throw error;
  }
});
```

### What the client sees of a bug

When nothing handles an error, the client gets an empty 500. Fastify and Elysia put the error's message in the response, and Express sends the whole stack trace unless `NODE_ENV` is `production`. A message like "connection to db-3.internal refused" is useful to you and to nobody else you'd want to have it, so Bartok never sends one. If your API has a shape for its errors, give the 500 a body in an `onError` hook at the top of your app:

```ts
const app = bartok()
  .onError(() => json({ error: "internal" }, { status: 500 }))
  .get("/", () => {
    throw new Error("Oops");
  });
```

### When the client disconnects

A client can disconnect before it has its response: Someone closes a tab, a phone loses its connection, a proxy stops waiting. Two things throw when that happens. Reading the request body throws a `RequestAbortedError`, in a body parser like `parseJson()` and anywhere else. And the work that you gave `ctx.request.abortSignal` to, like a `fetch` or a query, throws the signal's reason, which is an `AbortError`.

Neither one is a bug, and Bartok doesn't report it as one. The `onError` hooks and the cleanups run as they do for any error, so a transaction is still rolled back. But the error isn't given to `onUnhandledError`, and the response is an empty 499 instead of an empty 500. Nobody receives that response. Its status is for the code that looks at statuses: The request log writes an `info` line for it, as for a request that succeeded, a trace isn't marked as failed, and an alert on 5xx responses doesn't go off. 499 is the status that nginx logs for a request whose client closed the connection.

Three more things to know:

- **Bartok doesn't stop a handler because the client disconnected.** A handler that doesn't use the signal runs to its end, and its response is discarded. Pass the signal to work that nobody needs once the client is gone, like a slow report. Don't pass it to work that has to finish, like a write that's half done.
- **Any other error is still a 500, and it's still reported**, even when the client has disconnected in the meantime.
- **An `onError` hook can tell these errors apart**, with `error instanceof RequestAbortedError` for a body that didn't arrive, and with `ctx.request.aborted` for the work that was given the signal. `RequestAbortedError` is exported from `bartokjs`.

## Reporting

An error that no hook handled is given to `onUnhandledError`. By default it's printed with `console.error`. To send it to your error tracker instead, pass a function of your own when you start the server:

```ts
import { bartok } from "bartokjs";
import { serve } from "bartokjs/serve";
import { report } from "./monitoring.ts";

const app = bartok().get("/", () => {
  throw new Error("Oops");
});

serve(app, {
  onUnhandledError(error, ctx) {
    report(error, { path: ctx?.request.path });
  },
});
```

It's also called for the errors that happen where no hook can catch them, like one that's thrown while a response is being sent. For a few of those there's no request to speak of, which is why `ctx` can be `undefined`.

An error that an `onError` hook turned into a response is handled, so it doesn't get here. If you want to hear about those too, report them in the hook.

## Summary

1. Return what you expect, as a response. Throw what you don't.
2. Write a function for an error that many routes return.
3. Bartok and its plugins fail with errors by name, like `schemaMismatch`. An `errorMap` defines the response for each name, and its fallback defines the response for every name without an entry.
4. `onError` turns what was thrown into a response, but the types don't know about it.
5. An unhandled error is an empty 500 for the client and a call to `onUnhandledError` for you.
6. A client that disconnects is an empty 499 that nobody receives, and no call to `onUnhandledError`.

<!-- snippets
import { bartok, errorMap, json, parseJson } from "bartokjs";
import { createLink, SlugTaken } from "./links.ts";
import { NewLink } from "./schemas.ts";
-->
