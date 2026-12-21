# Responses

`text()`, `html()`, `json()` and `empty()` make **typed responses**: the status, the content type and the type of the body are part of the type of the route, which is what the client reads.

```ts
app.get("/notes/{id}", (ctx) => {
  const note = findNote(ctx.params.id);
  return note
    ? json(note, { headers: { "cache-control": "private, max-age=60" } })
    : json({ error: "no such note" }, { status: 404 });
});
```

The second argument has `status`, `headers` and, for `text()` and `json()`, a `contentType` of the same family (`text/csv`, `application/problem+json`). `response.headers` can be changed until the response is sent.

A **serialized response** is one that is ready to be sent: a status, headers, and a body that is nothing, a string, bytes, or an async iterable of bytes. `new BartokResponse(body, options)` makes one, and a Fetch `Response` is one too. A route can return it wherever it could return a typed one, and the type of the route then says nothing about that answer. `file()`, `serveStatic()` and the responses of server-sent events are serialized responses, and so is anything that streams.

**A response is for one request.** Make it where it is returned, and not once for all requests: a hook writes into the response that it is given, a cookie of one client for one, and the next client would be sent it too. A response of Bartok that is given to an adapter a second time is answered with a bare 500 and reported as an unhandled error. A Fetch `Response` is as the platform has it: one with a body fails the second time in the same way, and one without a body can be sent again, with whatever the hooks wrote into it before.

A typed response is serialized after the `afterHandler` hooks, and then the `afterSerialization` hooks run. So:

- **`afterHandler` sees typed responses only.** A file, a stream, the response of an event source, a `Response` that a library made, a redirect that was written by hand: none of them reaches an `afterHandler`, whether the handler returned it or a hook did. Do not put there what has to happen for every response. A header for all of them, a log, the commit of a transaction belong in `afterSerialization`, which sees every response by its `status` and its `headers`.
- **`onError` sees what was thrown before a response was serialized**: on the way in, in the handler, in an `afterHandler`. What goes wrong later (in an `afterSerialization`, or while a body is being sent) is reported as an unhandled error, and no `onError` sees it.
