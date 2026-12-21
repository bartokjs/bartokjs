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

## Errors by name

When ten routes return a 404 for a missing link, you'll want it written in one place. `fail` returns an error by its name, and leaves the shape of the response for later:

```ts
import { bartok, fail, json } from "bartokjs";
import { findLink } from "./links.ts";

const app = bartok().get("/links/{id}", async (ctx) => {
  const link = await findLink(ctx.params.id);

  return link
    ? json(link)
    : fail(ctx, "linkNotFound", 404, { id: ctx.params.id });
});
```

It takes the context, a name of your choice, a status, and optionally some details. As it stands, the client gets an empty 404. An **error map** gives it a body:

```ts
import { bartok, errorMap, fail, json } from "bartokjs";
import { findLink } from "./links.ts";

const apiErrors = errorMap({
  linkNotFound: ({ id }: { id: string }) =>
    json({ error: "link_not_found", id }, { status: 404 }),
});

const app = bartok()
  .use(apiErrors)
  .get("/links/{id}", async (ctx) => {
    const link = await findLink(ctx.params.id);

    return link
      ? json(link)
      : fail(ctx, "linkNotFound", 404, { id: ctx.params.id });
  });
```

Now `GET /links/nope` gets `{"error":"link_not_found","id":"nope"}`, and so does every other route that fails with that name. Some things to know:

- **An error map applies to the routes after it**, like a hook does.
- **The entry's response is what the client gets.** That goes for its status as well, so the one you gave to `fail` only counts when there's no entry.
- **The details are checked.** Once the map says that `linkNotFound` takes an `id`, `fail(ctx, "linkNotFound", 404, { slug })` doesn't compile.
- **The name isn't checked.** A name that's in no map is a new error, with an empty response. If you'd rather not type the name and the status every time, put them in a function of your own.
- **The types follow**, as they do for a response that you return yourself. The route above has a 404 with an `error` and an `id` in its type.

## Bartok's own errors

Bartok fails by name too. When [a parser](reading-the-request.md) refuses a body, it's one of these:

| Name                   | Status | When                                                        |
| ---------------------- | ------ | ----------------------------------------------------------- |
| `invalidJson`          | 400    | The body isn't valid JSON                                   |
| `payloadTooLarge`      | 413    | The body is over the limit                                  |
| `unsupportedMediaType` | 415    | The content type isn't what the route takes                 |
| `schemaMismatch`       | 422    | The body, the query, or the parameters don't fit the schema |

They're empty responses until your error map has an entry for them, so the same map decides what your errors and Bartok's look like:

```ts
const apiErrors = errorMap({
  invalidJson: () => json({ error: "invalid_json" }, { status: 400 }),
  schemaMismatch: ({ input, issues }) =>
    json(
      {
        error: "invalid_input",
        in: input,
        issues: issues.map((issue) => issue.message),
      },
      { status: 422 },
    ),
  linkNotFound: ({ id }: { id: string }) =>
    json({ error: "link_not_found", id }, { status: 404 }),
});
```

With that, posting `{"url":"x"}` to a route that wants a URL gets `{"error":"invalid_input","in":"body","issues":["Invalid URL"]}`. `input` says which part of the request didn't fit, and `issues` is what your schema library reported.

The plugins that come with Bartok have names of their own, like `timeout`. Each one is listed in the documentation of its plugin.

One kind of error isn't in the map: the 404 and the 405 for a request that no route matched. No hook runs for those, and an error map is a hook. [`onNoRoute`](hooks.md#when-no-route-matches) is where you give them a body.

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
    if (error instanceof SlugTaken) return fail(ctx, "slugTaken", 409);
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
2. `fail(ctx, name, status, details)` returns an error by name, and an `errorMap` says what each name looks like.
3. Bartok's own errors, like `schemaMismatch`, go through the same map.
4. `onError` turns what was thrown into a response, but the types don't know about it.
5. An unhandled error is an empty 500 for the client and a call to `onUnhandledError` for you.

<!-- snippets
import { bartok, errorMap, fail, json, parseJson } from "bartokjs";
import { createLink, SlugTaken } from "./links.ts";
import { NewLink } from "./schemas.ts";
-->
