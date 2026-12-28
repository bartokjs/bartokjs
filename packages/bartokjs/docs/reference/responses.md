# Responses

`text()`, `html()`, `json()`, and `empty()` create **typed responses**: The status, the content type, and the type of the body are part of the route's type, and the typed client reads them from there.

```ts
app.get("/notes/{id}", (ctx) => {
  const note = findNote(ctx.params.id);
  return note
    ? json(note, { headers: { "cache-control": "private, max-age=60" } })
    : json({ error: "no such note" }, { status: 404 });
});
```

The second argument takes `status`, `headers`, and, for `text()` and `json()`, a `contentType` of the same family (`text/csv`, `application/problem+json`). You can change `response.headers` until the response is sent.

A **serialized response** is ready to be sent. It has a status, headers, and a body, which is empty, a string, bytes, or an async iterable of bytes. `new BartokResponse(body, options)` creates one, and a Fetch `Response` is one too. A route can return a serialized response wherever it can return a typed one, but the route's type then has no information about that response. `file()`, `serveStatic()`, and the responses of server-sent events are serialized responses, and so is every response that streams.

**A response belongs to one request.** Create it where you return it, and not once for all requests. A hook writes into the response that it's given, so a cookie that a hook set for one client would be sent to the next client too. When an adapter is given the same `BartokResponse` a second time, it responds with a bare 500 and reports an unhandled error. A Fetch `Response` behaves as the platform defines it: One with a body fails the second time in the same way, and one without a body can be sent again, with whatever the hooks wrote into it before.

A typed response is serialized after the `afterHandler` hooks, and then the `afterSerialization` hooks run. This has two consequences:

- **`afterHandler` only sees typed responses.** A file, a stream, an event stream, a `Response` that a library created, and a `Response.redirect()` never reach an `afterHandler`, whether the handler returned them or a hook did. Don't use `afterHandler` for something that has to happen for every response. A header on every response, a log line, and a transaction's commit belong in `afterSerialization`, which sees the `status` and the `headers` of every response.
- **`onError` sees the errors that are thrown before a response is serialized**: in the hooks before the handler, in the handler, and in an `afterHandler`. An error that's thrown later (in an `afterSerialization`, or while a body is being sent) is reported as an unhandled error, and no `onError` sees it.

## Redirects

`redirect(url)` creates a redirect: an empty typed response with a `location` header.

```ts
import { bartok, redirect } from "bartokjs";

const app = bartok()
  .get("/old", () => redirect("/new", { status: 308 }))
  .post("/links", () => redirect("/links/2", { status: 303 }));
```

- **By default, the status is 302.** The `status` option takes 301, 302, 303, 307, or 308. Any other status is a type error. The `headers` option adds other headers, as for any typed response.
- **The URL can be relative.** `redirect()` sends it as you wrote it, and the client resolves it against the request's URL.
- **Characters that a header can't carry are percent-encoded**, as UTF-8: a space, a line break, and every character outside ASCII. `redirect("/çay?q=yeşil çay")` sends `/%C3%A7ay?q=ye%C5%9Fil%20%C3%A7ay`. Everything else stays as it is, a `%` included, so a URL that's already encoded isn't encoded twice.
- **`redirect()` doesn't check where the URL leads.** If the URL comes from the request, such as a `next` parameter that a login page redirects to, check it first. A URL that starts with a scheme, with `//`, or with `/\` leads to another host, and redirecting to it is an open redirect.
- **A redirect is a typed response**, so the route's type has its status, and `afterHandler` hooks see it. An `empty()` with one of the five statuses and a `location` header is the same response, without the encoding.
