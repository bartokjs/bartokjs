# Localized routes

A site in several languages has a URL for each language's version of a page: `/about` and `/tr/hakkinda`, or `example.com/about` and `example.fr/a-propos`. A path parameter gets you `/en/about` and `/tr/about`, but not translated paths, a default language without a prefix, or a domain for each language. `localizedRoutes()` does. You write each route once, with the language as a path parameter, and the route responds at an address for each language:

```ts
import { bartok, html } from "bartokjs";
import {
  addresses,
  byLanguage,
  localizedRoutes,
} from "bartokjs/localized-routes";

export const site = addresses(
  byLanguage({
    languages: {
      en: { prefix: "/" },
      tr: { words: { about: "hakkinda", products: "urunler" } },
    },
  }),
);

const app = bartok()
  .use(localizedRoutes(site))
  .get("/{lang}/about", (ctx) => {
    const { lang } = ctx.params;
    const products = site.href("/{lang}/products/{id}", { lang, id: "5" });
    return html(`<html lang="${lang}"><a href="${products}">…</a></html>`);
  })
  .get("/{lang}/products/{id}", (ctx) => html(`…`));
```

| Request             | Response                                         |
| ------------------- | ------------------------------------------------ |
| `GET /about`        | The first route, with `ctx.params.lang` as `en`  |
| `GET /tr/hakkinda`  | The first route, with `ctx.params.lang` as `tr`  |
| `GET /tr/urunler/5` | The second route, with `lang` as `tr`, `id` as 5 |
| `GET /tr/about`     | A 308 redirect to `/tr/hakkinda`                 |
| `GET /en/about?x=1` | A 308 redirect to `/about?x=1`                   |
| `GET /de/about`     | 404                                              |

There are three parts. `addresses()` holds the addresses of every route, and has no server code, so the browser can import it for its links. `byLanguage()` creates the addresses from a list of languages. `localizedRoutes()` is the plugin that makes the routes respond at them.

## Addresses

`addresses(fn)` takes a function that receives a route's pattern and returns the route's addresses. `byLanguage()` returns such a function, and you can write your own for any other scheme:

```ts
import { addresses, byLanguage } from "bartokjs/localized-routes";

const languages = byLanguage({
  languages: { en: { prefix: "/" }, tr: { words: { about: "hakkinda" } } },
});

export const site = addresses((pattern) =>
  pattern === "/{lang}/legal/terms"
    ? [
        { pattern: "/terms", params: { lang: "en" } },
        { pattern: "/tr/kullanim-kosullari", params: { lang: "tr" } },
      ]
    : languages(pattern),
);
```

An address has three properties:

- **`pattern`** is the pattern of the address's path. Its parameters are parameters of the route.
- **`params`** has the parameter values that the address stands for, such as `{ lang: "tr" }`. A request for the address has them in `ctx.params`, and `href()` returns the address for them.
- **`host`** is the host that the address is on, for a domain for each language. A host without a port matches every port. An address without a host is on every host.

The function is called once for each pattern. When it returns `undefined` or an empty array, the route is left as it is. Two addresses of a route can't have the same pattern on the same host.

## Addresses from a list of languages

`byLanguage()` creates an address in each language for every route whose pattern starts with the language parameter, such as `/{lang}/products/{id}`.

- **`languages`** has the languages, by the value that the parameter has for each: `en`, `tr`, or `pt-BR`. Each language can have these options:
  - **`prefix`** is what the language's paths start with. By default, it's a slash and the language's tag: `/tr`. Use `"/"` for a language without a prefix.
  - **`words`** has the language's words for path segments: `{ products: "urunler" }` turns `/{lang}/products/{id}` into `/tr/urunler/{id}`. Only whole segments are translated. A segment without an entry and a segment with a parameter stay as they are.
  - **`host`** is the host of the language's pages. With `{ prefix: "/", host: "example.fr" }`, the French pages are at `example.fr/…`.
- **`param`** is the name of the language parameter. By default, it's `lang`.

A route whose pattern doesn't start with the parameter has no addresses, and stays as it is: `/health`, or `/api/{lang}/prices`.

## Links

`site.href(pattern, params)` returns the address of a route for the given parameters:

```ts
site.href("/{lang}/products/{id}", { lang: "tr", id: "5" }); // "/tr/urunler/5"
site.href("/{lang}/products/{id}", { lang: "en", id: "5" }); // "/products/5"
```

- **The parameters are typed** by the pattern. `addresses<Patterns>()` limits the patterns that `href()` accepts to a union of your own.
- **An address with a host** starts with `//` and the host: `//example.fr/produits/5`. A browser resolves such a URL with the scheme of the page that it's on.
- **A route without addresses** has its own pattern as its address.
- **It throws** when no address has the given parameters, such as a language that isn't in the list.

`site.alternates(pattern, params)` returns every address of a route, for a language switcher or for `<link rel="alternate" hreflang>`:

```ts
site.alternates("/{lang}/products/{id}", { id: "5" });
// [
//   { params: { lang: "en" }, href: "/products/5" },
//   { params: { lang: "tr" }, href: "/tr/urunler/5" },
// ]
```

## How requests are handled

- **Each address is an [alias](route-hooks.md#aliases) of its route.** A request for it runs the route's hooks and its handler once, with the route's meta. `ctx.route.pattern` is the address's pattern, and `ctx.route.aliasOf` is the route's.
- **The route's own path is redirected.** A `GET` or a `HEAD` request for `/tr/about` gets a 308 to `/tr/hakkinda`, with its query string. So a page has one URL in each language.
- **A request for a language that has no address is declined** with [`NO_MATCH`](declining-a-request.md), and so is a request for the route's own path with another method. The next route that matches the path handles it, such as a catch-all route for a 404 page. Without one, the response is a 404.
- **A route can respond at its own path** for some parameters: Give it an address with the route's own pattern, such as `{ pattern: "/{lang}/about", params: { lang: "en" } }`.
- **A [rewritten](rewrites.md) request is handled at the route's own path**, without a redirect: `rewrite("/tr/about")` responds with the Turkish page.
- **An address with a host only matches requests for that host**, which is `ctx.request.rawHost`. Behind a proxy, configure the server with its [trusted proxies](../behind-a-proxy.md), so that the host is the one that the client requested. When two addresses have the same pattern, the one with a host is tried first.
- **Only the routes after `localizedRoutes()` are affected.** Put it after `cors()`, so that the redirects have the CORS headers.
- **The typed client and `@bartokjs/openapi` know each route by its own pattern**, and not by its addresses.
- **In Bartok Pages**, the server renders a page at each of its addresses, and `site.href()` works in a page's code on both sides. The browser's routes don't know the addresses yet, so a link to one loads a new document.

<!-- snippets
import { addresses, byLanguage } from "bartokjs/localized-routes";

const site = addresses(
  byLanguage({ languages: { en: { prefix: "/" }, tr: {} } }),
);
-->
