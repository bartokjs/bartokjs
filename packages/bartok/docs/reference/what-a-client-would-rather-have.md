# What a client would rather have

`negotiate()` answers with the form of something that the client asks for in its `Accept` header.

```ts
import { html, json, negotiate } from "bartokjs";

app.get("/notes/{id}", (ctx) => {
  const note = find(ctx.params.id);
  return negotiate(ctx, {
    "text/html": () => html(page(note)),
    "application/json": () => json(note),
  });
});
```

- **What is offered is a function for each media type**, which makes the response. The one that is chosen is called, and no other. The route's type has the responses of all of them.
- **The response says `Vary: Accept`**, whichever it is, so that a cache does not give one client the form that another asked for. It is added to a `Vary` that is there, as the one of `cors()`.
- **A client that takes none of the types** is answered by the function under `"*"`. Without one the answer is the error `notAcceptable` (406), an empty response until an error map says otherwise; its details are the types that were `offered`.
- **Behind a CDN**, think twice: browsers send many different `Accept` headers, so a cache that keeps to `Vary: Accept` keeps many copies, and some caches do not look at it. Two URLs are often the better answer.

## Choosing without answering

Under it is `accept()`, which chooses and does nothing else, and `acceptLanguage()`, the same for languages by `Accept-Language`. Each takes the header and what is offered, and gives what is offered for the one that the client wants most. What is offered can be anything.

```ts
import { acceptLanguage, text, vary } from "bartokjs";

app.get("/hello", (ctx) => {
  const greeting = acceptLanguage(ctx.request.headers.get("accept-language"), {
    en: "Hello!",
    fr: "Bonjour !",
    "pt-BR": "Olá!",
    "*": "Hello!",
  });
  return vary(text(greeting), "Accept-Language");
});
```

- **The order of what is offered is the server's preference.** The highest quality wins (`q`, 1 when it is left out), and among equals the one that was offered first. So does a client that says nothing: without the header, the first is given.
- **The most exact range says the quality.** For a browser's `text/html,application/xml;q=0.9,*/*;q=0.8`, `application/json` has 0.8 and `text/html` has 1, wherever they stand. A range with `q=0` refuses what it matches: `text/*, text/html;q=0` takes any text but HTML.
- **`"*"` is not a type or a language**: it is what is given when the client takes none of what is offered. Without it that is `undefined`, and the type says so.
- **A language range matches what it begins**: `en` matches `en-US`. A language is also given for a range that is more exact than it, when the client asked for nothing better: `pt` for `pt-BR`. A variety that is refused (`en-GB;q=0`) is refused alone.
- **`vary(response, ...names)`** says that a response depends on those headers of the request, which is the caller's to say here: what was chosen may be used long before there is a response. It adds to a `Vary` that is there, adds no name twice, and gives the response back.

Under them is `parseHeaderList(header)`, which takes a header that is a list apart, each item with its parameters, and `parseHeaderValue(header)` for one that is a single value, such as `Content-Type`.
