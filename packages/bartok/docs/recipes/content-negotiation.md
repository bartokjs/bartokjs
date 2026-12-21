# One address, several formats or languages

Sometimes the same thing has more than one form. A link is JSON for a script and a page for a browser, and a greeting is "Hello" or "Bonjour". HTTP's way of choosing is content negotiation: The client says what it would like in `Accept` and `Accept-Language`, and the server picks from what it has. Express has `res.format()` and `req.acceptsLanguages()` for this. Bartok has `negotiate()`, and `accept()` and `acceptLanguage()` under it.

## Formats

`negotiate()` takes a function for each media type that you offer. It calls the one that the client would like best, and that function makes the response:

```ts
import { bartok, html, json, negotiate, text } from "bartokjs";
import { findLink } from "./links.ts";

const app = bartok().get("/links/{id}", async (ctx) => {
  const link = await findLink(ctx.params.id);
  if (!link) return json({ error: "link_not_found" }, { status: 404 });

  return negotiate(ctx, {
    "application/json": () => json(link),
    "text/html": () => html(`<a href="${link.url}">${link.slug}</a>`),
    "text/plain": () => text(link.url),
  });
});
```

A browser that opens the address gets the HTML, `curl -H "Accept: text/plain"` gets the URL alone, and plain `curl` gets JSON. Here's how the choice is made:

- **The client's preference comes first.** Each type gets the quality that the `Accept` header gives it, which is the `q`, or 1 without one. A browser sends something like `text/html,application/xml;q=0.9,*/*;q=0.8`, which gives HTML 1 and the other two 0.8.
- **Your order breaks ties.** Among the types with the highest quality, the one that you listed first wins. That's also what a client gets that sends no `Accept` at all, or `*/*`. So put first what a script should get.
- **A client that takes none of them gets a 406**, by the name `notAcceptable` in your [error map](../guide/errors.md#errors-by-name). If you'd rather answer anyway, add a function under `"*"`, which is called when nothing else fits.

Only the function that's chosen is called. So what's shared, like finding the link, goes before `negotiate()`, and what's expensive for one format alone goes into its function.

The response has `Vary: Accept`, whichever form it is. A cache needs that to keep the forms apart.

For the [typed client](../guide/the-typed-client.md), the route answers with all three, and `result.contentType` tells them apart. Once you've checked that it's `"application/json"`, `result.body` is the link.

## Languages

For languages, there's no response to build, only a choice to make. `acceptLanguage()` takes the header and what you offer for each language, and returns what you offered for the best one:

```ts
import { acceptLanguage, bartok, text, vary } from "bartokjs";

const greetings = {
  en: "Hello!",
  tr: "Merhaba!",
  "pt-BR": "Olá!",
};

const app = bartok().get("/hello", (ctx) => {
  const greeting = acceptLanguage(ctx.request.headers.get("accept-language"), {
    ...greetings,
    "*": greetings.en,
  });

  return vary(text(greeting), "Accept-Language");
});
```

What you offer can be anything: a string, as here, or a whole table of messages, or a function. The rules are those of the formats, with two more for how languages are written:

- **A general range matches a specific language.** A client that asks for `pt` gets `pt-BR`, and one that asks for `en-US` gets `en`, unless it asked for something better.
- **`"*"` is what's given when nothing fits.** Without it, the result may be `undefined`, and the type says so.

`vary()` adds the `Vary` header that `negotiate()` adds by itself. Here it's yours to add, because the choice was made before there was a response. It returns the response, so it wraps whatever the handler returns.

`accept()` is the same function for media types, for when you want the choice without the response.

## Think twice behind a cache

Negotiation looks elegant, and it makes caches work hard. Browsers send dozens of different `Accept` and `Accept-Language` headers, and a cache that honors `Vary` keeps a copy for each of them. Some CDNs don't look at `Vary` at all, and then everybody gets the form that was requested first.

Two addresses are often the better answer: `/links/42` and `/links/42.json`, or `/en/hello` and `/tr/hello`, with a redirect from the plain address that negotiates once. A link to a page in Turkish that's Turkish for everybody who follows it is worth more than the elegance.
