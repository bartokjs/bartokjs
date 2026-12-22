# Content negotiation

`negotiate()` does content negotiation: It responds with the representation that the client asks for in its `Accept` header.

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

- **You give it a function for each media type**, and each function creates a response. Only the function of the chosen type is called. The route's type has the responses of all of them.
- **The response has `Vary: Accept`**, whichever function created it, so that a cache doesn't give one client the representation that another client asked for. If the response already has a `Vary` header, like the one that `cors()` sets, `Accept` is added to it.
- **A client that accepts none of the types** gets the response of the function under `"*"`. Without that function, the result is the error `notAcceptable` (406), which is an empty response until an error map defines another one. Its details are the types that were `offered`.
- **Behind a CDN**, think twice. Browsers send many different `Accept` headers, so a cache that respects `Vary: Accept` stores many copies, and some caches ignore the header. Two URLs are often the better choice.

## Choosing without responding

`negotiate()` is built on `accept()`, which only chooses. `acceptLanguage()` does the same for languages, with the `Accept-Language` header. Each one takes the header and an object of offers, whose keys are media types or languages. It returns the value under the key that the client prefers, and the values can be anything.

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

- **The order of the offers is the server's preference.** The offer with the highest quality value wins (`q`, which is 1 when it's left out). When two offers have the same quality, the one that comes first wins. A request without the header gets the first offer.
- **The most specific range sets the quality.** For a browser's `text/html,application/xml;q=0.9,*/*;q=0.8`, `application/json` has 0.8 and `text/html` has 1, whatever their order in the header. A range with `q=0` excludes what it matches: `text/*, text/html;q=0` accepts any text type except HTML.
- **`"*"` isn't a type or a language.** It's the offer that's returned when the client accepts none of the others. Without it, the result is `undefined` in that case, and the return type includes `undefined`.
- **A language range matches the tags that start with it**: `en` matches `en-US`. An offer also matches a range that's more specific than the offer, when nothing that the client asked for matches better: `pt` is returned for `pt-BR`. Excluding a variant (`en-GB;q=0`) only excludes that variant.
- **`vary(response, ...names)`** declares that a response depends on those request headers. The caller has to do this here, because the chosen value may be used long before there's a response. `vary()` adds to a `Vary` header that's already there, doesn't add a name twice, and returns the response.

Both use `parseHeaderList(header)`, which splits a header that's a list into its items, each with its parameters. `parseHeaderValue(header)` does the same for a header with a single value, such as `Content-Type`.
