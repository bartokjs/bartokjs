# Localized routes

A site in several languages has a URL for each language's version of a page: `/en/about` and `/es/acerca-de`, or `example.com/about` and `example.es/acerca-de`. A path parameter gets you `/en/about` and `/es/about`, but not translated paths, a default language without a prefix, or a domain for each language. `localizedRoutes()` does. You write each route once, with the language as a path parameter, and the route responds at an address for each language:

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
      en: {},
      es: {
        paths: {
          "/about": "/acerca-de",
          "/products/{id}": "/productos/{id}",
        },
      },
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

| Request               | Response                                         |
| --------------------- | ------------------------------------------------ |
| `GET /en/about`       | The first route, with `ctx.params.lang` as `en`  |
| `GET /es/acerca-de`   | The first route, with `ctx.params.lang` as `es`  |
| `GET /es/productos/5` | The second route, with `lang` as `es`, `id` as 5 |
| `GET /es/about`       | 404                                              |
| `GET /about`          | 404                                              |
| `GET /de/about`       | 404                                              |

There are three parts. `addresses()` holds the addresses of every route, and has no server code, so the browser can import it for its links. `byLanguage()` creates the addresses from each language's translated paths. `localizedRoutes()` is the plugin that makes the routes respond at them.

Every language has a prefix here, which is the language's tag by default. See [A language without a prefix](#a-language-without-a-prefix) for a site with `/about` and `/es/acerca-de`.

## Addresses

`addresses(fn)` takes a function that receives a route's pattern and returns the route's addresses. `byLanguage()` returns such a function, and you can write your own for any other scheme:

```ts
import { addresses, byLanguage } from "bartokjs/localized-routes";

const languages = byLanguage({
  languages: {
    en: {},
    es: { paths: { "/about": "/acerca-de" } },
  },
});

// The press page is in English only: /es/press is a 404.
export const site = addresses((pattern) =>
  pattern === "/{lang}/press"
    ? [{ pattern: "/en/press", params: { lang: "en" } }]
    : languages(pattern),
);
```

An address has these properties:

- **`pattern`** is the pattern of the address's path. Its parameters are parameters of the route.
- **`params`** has the parameter values that the address stands for, such as `{ lang: "es" }`. A request for the address has them in `ctx.params`, and `href()` returns the address for them.
- **`host`** is the host that the address is on, for a domain for each language. A host without a port matches every port. An address without a host is on every host.
- **`language`** is the language tag of the address's pages, such as `es`. It's optional. [`hreflang()`](#hreflang-links) and the [redirect to the visitor's language](#redirecting-to-the-visitors-language) use it, and `byLanguage()` sets it.
- **`query`** has two optional functions for query strings that the address writes differently from the route. See [Translating query parameters](#translating-query-parameters).

The function is called once for each pattern. When it returns `undefined` or an empty array, the route is left as it is. Two addresses of a route can't have the same pattern on the same host.

## Addresses from translated paths

`byLanguage()` creates an address in each language for every route whose pattern starts with the language parameter, such as `/{lang}/products/{id}`. Each language has a table of translated paths.

- **`languages`** has the languages, by the value that the parameter has for each: `en`, `es`, or `pt-BR`. Each language can have these options:
  - **`prefix`** is what the language's paths start with. By default, it's a slash and the language's tag: `/es`. Use `"/"` for [a language without a prefix](#a-language-without-a-prefix).
  - **`paths`** has the language's translated paths. A key is the path that a route's pattern has after the language parameter, and its value is that path in the language: `{ "/products/{id}": "/productos/{id}" }` puts `/{lang}/products/{id}` at `/es/productos/{id}`. The key for `/{lang}` is `/`. A path without an entry stays as it is.
  - **`host`** is the host of the language's pages. With `{ prefix: "/", host: "example.es" }`, the Spanish pages are at `example.es/…`.
- **`param`** is the name of the language parameter. By default, it's `lang`.
- **`root`** and **`auto`** add the paths that [redirect to the visitor's language](#redirecting-to-the-visitors-language).

A route whose pattern doesn't start with the parameter has no addresses, and stays as it is: `/health`, or `/api/{lang}/prices`.

A catch-all route after the language has addresses too, such as the route of a 404 page. Its pattern has no slash after the parameter, because a rest parameter includes the slash before it: `/{lang}{+rest}`.

- **It's at each language's prefix**: `/es{+rest}` for Spanish, and `{+rest}` for a language without a prefix. So `ctx.params.lang` is always one of the languages there, and `site.alternates()` returns the path in each language.
- **A path under no language's prefix**, such as `/de/about` or `/favicon.ico`, reaches the route too. When a language has no prefix, `ctx.params.lang` is that language. When every language has a prefix or a host, it's the visitor's language, which `localizedRoutes()` chooses as it does for a [redirecting path](#redirecting-to-the-visitors-language): the `language` option, then the request's `Accept-Language` header, then the first language. The response has `vary: accept-language`.
- **Such a path isn't redirected**, because `/es/nothing` can be another page's path in Spanish. The route responds at the path that was requested, so a 404 page has the status 404 there. `auto` and `root` add no redirecting path for a catch-all route.
- **A catch-all route of your own at the root comes first.** A route with the pattern `{+rest}` handles the paths without a language, and the route after the language handles the paths under a language's prefix.
- **A language's `paths` don't apply to it.** Its path is the parameter alone.
- **It handles another route's own path** where that route has another address: `/es/about` reaches it when the Spanish page is at `/es/acerca-de`, with `ctx.params.lang` as `es`.
- **For a language whose prefix is its tag, the route responds at its own path**, `/es/…` for `es`: The address has the route's own pattern. So every other route that matches a path comes first there. [`use`](#hooks-and-meta-for-one-address) isn't called for such an address.

### A language without a prefix

A language's `prefix` can be `"/"`, for a site whose main language has the shorter URLs: `/about` and `/es/acerca-de`.

```ts
import { addresses, byLanguage } from "bartokjs/localized-routes";

export const site = addresses(
  byLanguage({
    languages: {
      en: { prefix: "/" },
      es: { paths: { "/about": "/acerca-de" } },
    },
  }),
);
```

| Request             | Response                                                  |
| ------------------- | --------------------------------------------------------- |
| `GET /about`        | The route `/{lang}/about`, with `ctx.params.lang` as `en` |
| `GET /es/acerca-de` | The same route, with `ctx.params.lang` as `es`            |
| `GET /en/about`     | 404                                                       |

- **The language's home page is at `/`.** So [`root`](#redirecting-to-the-visitors-language) can't be set: `byLanguage()` throws a `TypeError` for it.
- **Every path under no other language's prefix belongs to that language.** A catch-all route after the language responds to `/de/about` with `ctx.params.lang` as `en`, whatever the visitor's language is. With a prefix for every language, the route responds there in the visitor's language.
- **Only one language can have the prefix `/`**, unless each has its own `host`.

### A file for each language

`paths` is a plain object of strings, so a language's paths can be in a JSON file that a translator fills in:

```json
{
  "/about": "/acerca-de",
  "/articles": "/articulos",
  "/articles/new": "/articulos/nuevo",
  "/articles/{id}": "/articulos/{id}",
  "/categories/new": "/categorias/nueva"
}
```

A translated path must start with a slash and have the same parameters as its key, in any order: `"/{b}/con/{a}"` is a translation of `"/{a}/with/{b}"`. A parameter that was renamed or left out is a `TypeError` when the app starts, with the language and the path in its message.

### A function for a language's paths

`paths` can also be a function. It's called once for each path, and returns the translated path, or `undefined` for a path that stays as it is. A missing entry in a table isn't an error, so a function is also the place to report one:

```ts
import { addresses, byLanguage } from "bartokjs/localized-routes";

const es: Record<string, string> = {
  "/": "/",
  "/about": "/acerca-de",
};

export const site = addresses(
  byLanguage({
    languages: {
      en: {},
      es: {
        paths(path) {
          if (!Object.hasOwn(es, path)) {
            console.warn(`No Spanish path for ${path}`);
          }
          return es[path];
        },
      },
    },
  }),
);
```

`bySegment()` creates such a function from a language's words for whole segments:

```ts
import { addresses, byLanguage, bySegment } from "bartokjs/localized-routes";

export const site = addresses(
  byLanguage({
    languages: {
      en: {},
      es: { paths: bySegment({ about: "acerca-de", products: "productos" }) },
    },
  }),
);
// /{lang}/products/{id} is at /es/productos/{id}.
```

It's less to write for a small site, but a word then has one translation in every path. A table of whole paths is the better choice when a translator does the work. The same word often needs another translation in another path: `new` is `nuevo` in `/articulos/nuevo`, and `nueva` in `/categorias/nueva`. A segment with a parameter stays as it is, and so does a segment without an entry.

## Links

`site.href(pattern, params)` returns the address of a route for the given parameters:

```ts
site.href("/{lang}/products/{id}", { lang: "es", id: "5" }); // "/es/productos/5"
site.href("/{lang}/products/{id}", { lang: "en", id: "5" }); // "/en/products/5"
```

- **The parameters are typed** by the pattern. `addresses<Patterns>()` limits the patterns that `href()` accepts to a union of your own.
- **An address with a host** starts with `//` and the host: `//example.es/productos/5`. A browser resolves such a URL with the scheme of the page that it's on. See [Links between hosts](#links-between-hosts) for a link that depends on the page's host and port.
- **A route without addresses** has its own pattern as its address.
- **It throws** when no address has the given parameters, such as a language that isn't in the list.

`site.alternates(pattern, params)` returns the address of a route in every language, for a language switcher:

```ts
site.alternates("/{lang}/products/{id}", { id: "5" });
// [
//   { params: { lang: "en" }, href: "/en/products/5", language: "en" },
//   { params: { lang: "es" }, href: "/es/productos/5", language: "es" },
// ]
```

See [`hreflang` links](#hreflang-links) for the `<link rel="alternate">` elements between the languages.

### Links between hosts

When languages have their own hosts, a link depends on the page that it's on. `site.at(url)` returns the same addresses for the links of the page at that URL:

```ts
import { addresses, byLanguage } from "bartokjs/localized-routes";

const site = addresses(
  byLanguage({
    languages: {
      en: { prefix: "/", host: "localhost" },
      es: { prefix: "/", host: "es.localhost" },
    },
  }),
);

const here = site.at("http://localhost:5173/about");
here.href("/{lang}/about", { lang: "en" }); // "/about"
here.href("/{lang}/about", { lang: "es" }); // "//es.localhost:5173/about"
```

- **An address on the page's own host is a path.**
- **An address on another host gets the page's port**, unless its `host` has a port. So a development server on a port works with hosts such as `es.localhost`, which Chrome resolves to the local machine. In production, the page has no port, and neither do its links.
- **`url` is the page's URL**: `ctx.request.toURL()` on the server, and `location.href` in a browser.
- **`alternates()` follows the same rule** on the object that `at()` returns. `hreflang()` applies the port of its `base`.
- **A [path that redirects to the visitor's language](#redirecting-to-the-visitors-language) follows it too**, with the request's host: On `localhost:5173`, a Spanish visitor is redirected to `//es.localhost:5173/about`.
- **Give every language a host** when one has its own. A language without a `host` is on every host, where another language's paths can take precedence over its own.

## Redirecting to the visitor's language

A path without a language can redirect to the page in the visitor's language, by the request's `Accept-Language` header. `byLanguage()` has two options for it. `root` redirects `/`, for a site where every language has a prefix. `auto` adds a redirecting path for every route, for a link that goes to readers of every language, such as a link in an email or in a social media post:

```ts
import { addresses, byLanguage } from "bartokjs/localized-routes";

export const site = addresses(
  byLanguage({
    languages: {
      en: {},
      es: { paths: { "/about": "/acerca-de" } },
    },
    root: true,
    auto: "/auto",
  }),
);
```

| Request                | `Accept-Language`  | Response                      |
| ---------------------- | ------------------ | ----------------------------- |
| `GET /`                | `es-MX, en;q=0.5`  | A 302 redirect to `/es`       |
| `GET /auto/about?ad=1` | `es`               | A 302 to `/es/acerca-de?ad=1` |
| `GET /auto/about`      | `de`, or no header | A 302 redirect to `/en/about` |
| `GET /auto`            | `es`               | A 302 redirect to `/es`       |
| `GET /es/acerca-de`    | `en`               | The Spanish page, as always   |

- **`root`** redirects `/` to the home page, which is the route `/{lang}`. Every language must have a prefix or a host, because a language with the prefix `/` has its home page at `/`.
- **`auto`** is the prefix of the redirecting paths. The rest of such a path is the route's own, without a translation: `/auto/about`, `/auto/products/5`. With `auto: "/"`, every route's path without a language redirects, such as `/about`. A catch-all route has no redirecting path.
- **The language is chosen as [`acceptLanguage()`](content-negotiation.md) chooses it**, among the languages in `languages`. A client that accepts none of them gets the first one. Search engine crawlers usually send no `Accept-Language` header.
- **A key with a region matches that region and the language without a region.** With the key `pt-PT`, a client that sends `pt-PT` or `pt` gets Portuguese. A client that sends `pt-BR` alone doesn't: It gets the next language that it accepts, or the first one. A browser usually sends the language without a region too (`pt-BR, pt;q=0.9, en;q=0.8`), and gets `pt-PT` for it. With the key `pt`, every Portuguese client gets Portuguese, whatever its region.
- **The response is a 302** with the request's query string and `vary: accept-language`, for `GET` and `HEAD` requests.
- **A route of your own at a redirecting path comes first.** With `.get("/", …)` beside `root`, that route responds, and the redirect only handles a request that the route [declines](declining-a-request.md). `negotiated()` and `hreflang()` still return the path.
- **A page in a language is never redirected to another language.** Only these paths redirect. Google [recommends against](https://developers.google.com/search/docs/specialty/international/managing-multi-regional-sites) redirecting a visitor from one language's page to another's, and recommends links between the versions instead.

`site.negotiated()` returns a route's redirecting path, for a link that goes to readers of every language:

```ts
site.negotiated("/{lang}/products/{id}", { id: "5" }); // "/auto/products/5"
site.negotiated("/{lang}"); // "/"
```

It takes the route's parameters without the language, and returns `undefined` for a route without a redirecting path. `href()` and `alternates()` never return these paths. With `site.at()`, a redirecting path on another host is written [as the page links to it](#links-between-hosts).

### A language that the visitor chose earlier

To send a returning visitor to the language that they chose, give `localizedRoutes()` a `language` function. It's called for a request for a redirecting path, before the `Accept-Language` header is read:

```ts
import { bartok, html, type BaseContext } from "bartokjs";
import { cookie, type Cookie } from "bartokjs/cookie";
import {
  addresses,
  byLanguage,
  localizedRoutes,
} from "bartokjs/localized-routes";

const site = addresses(
  byLanguage({ languages: { en: {}, es: {} }, root: true }),
);

const app = bartok()
  .use(cookie())
  .use(
    localizedRoutes(site, {
      language: (ctx: BaseContext & { cookie: Cookie }) =>
        ctx.cookie.get("lang"),
    }),
  )
  .get("/{lang}", (ctx) => html(`<html lang="${ctx.params.lang}">…</html>`));
```

| Request | Cookie    | `Accept-Language` | Response                |
| ------- | --------- | ----------------- | ----------------------- |
| `GET /` | `lang=es` | `en`              | A 302 redirect to `/es` |
| `GET /` | `lang=de` | `es`              | A 302 redirect to `/es` |
| `GET /` | None      | `en`              | A 302 redirect to `/en` |

- **`language` receives the request context and the route's languages**, and returns a language or a promise of one.
- **The header decides when the result isn't one of the route's languages**: `undefined`, `null`, or a language that the route has no address for.
- **Bartok doesn't store the choice.** The cookie here is the app's, set where the visitor picks a language. The function can read a user's profile or a CDN's country header in the same way.
- **The response has `vary: accept-language`, and no more.** With this function, the response depends on the cookie too. Behind a shared cache, add `Cookie` to the header with [`vary()`](content-negotiation.md), or send `cache-control: private`. Otherwise the cache can send one visitor's language to another visitor.
- **`localizedRoutes()` requires what the function's `ctx` requires**, so `cookie()` must come before it here.

In a function of your own for `addresses()`, such a path is an address with `negotiated: true` and no `params`. `localizedRoutes()` redirects it to one of the route's addresses that have a `language`, and the first of those is the default.

### Responding in the visitor's language without a redirect

An address with `negotiated: "in-place"` doesn't redirect. The route responds at the address itself, with the `params` of its address in the visitor's language:

```ts
import { bartok, text } from "bartokjs";
import { addresses, localizedRoutes } from "bartokjs/localized-routes";

const site = addresses((pattern) =>
  pattern === "/{lang}/terms"
    ? [
        { pattern: "/en/terms", params: { lang: "en" }, language: "en" },
        { pattern: "/es/condiciones", params: { lang: "es" }, language: "es" },
        { pattern: "/terms", negotiated: "in-place" },
      ]
    : undefined,
);

const app = bartok()
  .use(localizedRoutes(site))
  .get("/{lang}/terms", (ctx) => text(ctx.params.lang));
// GET /terms with `Accept-Language: es` responds with "es".
```

- **The language is chosen as for a redirecting path**: the `language` option, then the `Accept-Language` header, then the first address with a `language`.
- **The response has `vary: accept-language`**, so that a cache keeps a response for each language. With a `language` option that reads a cookie, the response depends on the cookie too; see [A language that the visitor chose earlier](#a-language-that-the-visitor-chose-earlier).
- **`use` isn't called for the address**, and `href()` and `alternates()` leave it out. `negotiated()` returns it, and `hreflang()` has it as `x-default`.
- **A client that sends no `Accept-Language` header receives the first language**, as search engine crawlers usually do. So a page that's indexed still needs an address for each language, as here. A page that isn't indexed needs no other address, such as a 404 page: `byLanguage()` creates such an address [for a catch-all route](#addresses-from-translated-paths), when every language has a prefix or a host.

## Translating query parameters

A site with translated paths often wants translated query parameters too: `/es/productos?pagina=2` for a route that reads `page`. Bartok doesn't translate them, because query strings vary too much for one rule: names, values, repeated keys, and nested keys. An address has a hook for it. `query` has two functions that you write, and `localizedRoutes()` calls them where it handles a query string:

```ts
import { addresses, byLanguage } from "bartokjs/localized-routes";

// One way to do it: a table of names.
const es = { page: "pagina", sort: "orden" };
const fromEs = Object.fromEntries(Object.entries(es).map(([a, b]) => [b, a]));

function rename(queryString: string, names: Record<string, string>) {
  const result = new URLSearchParams();
  for (const [name, value] of new URLSearchParams(queryString)) {
    result.append(names[name] ?? name, value);
  }
  return result.toString();
}

export const site = addresses(
  byLanguage({
    languages: {
      en: {},
      es: {
        paths: { "/products": "/productos" },
        query: {
          toRoute: (queryString) => rename(queryString, fromEs),
          fromRoute: (queryString) => rename(queryString, es),
        },
      },
    },
    auto: "/auto",
  }),
);
```

| Request                                                | Result                                        |
| ------------------------------------------------------ | --------------------------------------------- |
| `GET /es/productos?pagina=2`                           | `schema({ query })` validates `{ page: "2" }` |
| `GET /en/products?page=2`                              | `schema({ query })` validates `{ page: "2" }` |
| `GET /auto/products?page=2` with `Accept-Language: es` | A 302 redirect to `/es/productos?pagina=2`    |

- **Both functions receive a query string without its `?`** and return one. The string is empty for a request without a query string.
- **`toRoute()`** is called for a request for the address, and its result goes to the route's [query parser](bodies-and-schemas.md). So `schema({ query })` validates the query in the route's form. `ctx.request.queryString` stays as the client sent it: Code that reads the query without `schema()` calls your function itself.
- **`fromRoute()`** is called for a request for a path that [redirects to the visitor's language](#redirecting-to-the-visitors-language). Such a request has its query string in the route's form, and the redirect to the address has the function's result.
- **Either function can be left out.** Without `toRoute()`, the route's parser gets the query string as it is. Without `fromRoute()`, a redirect keeps the query string.
- **`href()` doesn't write a query string.** Append your own to its result.
- **`query` in `byLanguage()`** gives the functions to every address of the language. In a function of your own for `addresses()`, `query` is a property of an address. The functions aren't called for an address with the route's own pattern.

## `hreflang` links

Search engines find the other languages of a page through `<link rel="alternate" hreflang>` elements. `site.hreflang(pattern, base, params)` returns what those elements need:

```ts
const links = site.hreflang("/{lang}/products/{id}", "https://example.com", {
  id: "5",
});
// [
//   { hreflang: "en", href: "https://example.com/en/products/5" },
//   { hreflang: "es", href: "https://example.com/es/productos/5" },
//   { hreflang: "x-default", href: "https://example.com/auto/products/5" },
// ]

const elements = links
  .map(
    (l) => `<link rel="alternate" hreflang="${l.hreflang}" href="${l.href}">`,
  )
  .join("");
```

- **The URLs are absolute**, as `hreflang` requires. `base` is a URL of the site: its origin as a string, or the request's URL (`ctx.request.toURL()`). An address with a `host` gets the scheme of `base`.
- **Every language's page gets the same list**, with its own URL in it.
- **`x-default`** is the route's redirecting path, when it has one: the `auto` path, or `/` for the home page with `root`. Without one, the list has no `x-default`.
- **A language's tag is its key in `languages`**, so use tags that `hreflang` accepts, such as `es` or `pt-BR`.

## Hooks and meta for one address

A route's hooks run for every address of the route, and every address has the route's meta. The `use` option of `localizedRoutes()` gives an address a [chain](../guide/splitting-up-your-app.md) of its own. `use` is a function that receives an address and its route, and returns the chain for that address, or `undefined` for an address without one:

```ts
import { bartok, chain, html, NO_MATCH } from "bartokjs";
import { localizedRoutes } from "bartokjs/localized-routes";
import { site } from "./site.ts";

// The Spanish pages aren't launched yet.
const preview = chain().beforeHandler((ctx) =>
  ctx.request.headers.has("x-preview") ? undefined : NO_MATCH,
);

const app = bartok()
  .use(
    localizedRoutes(site, {
      use: (address) => (address.language === "es" ? preview : undefined),
    }),
  )
  .get("/{lang}/about", (ctx) => html(`…`));
```

| Request                              | Response             |
| ------------------------------------ | -------------------- |
| `GET /es/acerca-de`                  | 404                  |
| `GET /es/acerca-de` with `x-preview` | The route            |
| `GET /en/about`                      | The route, as before |

- **`use` is called once for each address of each route**, when the app's handler is created. `route` is the route as a [route hook](route-hooks.md) receives it, with its `method`, its `pattern`, and its meta.
- **The chain's hooks run for requests for that address only.** They run at the position of `localizedRoutes()`: after the hooks that come before it, and before the hooks that come after it.
- **Meta that the chain sets replaces the route's meta** for that address. A plugin that reads meta when the handler is created, such as `openapi()`, gets the address's value.
- **The chain comes after the address's `host` check and its [`toRoute()`](#translating-query-parameters).** A request for another host doesn't run the chain. A `queryParser()` in the chain replaces `toRoute()`.
- **`use` isn't called for an address with the route's own pattern**, or for a path that [redirects to the visitor's language](#redirecting-to-the-visitors-language).
- **A chain can require something of the context**, as in `chain<BaseContext & { user: User }>()`. `localizedRoutes()` then requires it too, so the app must provide `user` before it uses the plugin. `params` and `route` are the exceptions, because every route has them.

### An OpenAPI document with the addresses only

When `openapi()` comes before `localizedRoutes()`, the document of [`@bartokjs/openapi`](https://github.com/bartokjs/bartokjs/blob/main/packages/openapi/readme.md) has each address as a path beside the route's own pattern. To list the addresses without the routes' patterns, hide the routes, and show each address in `use`. `use` can also describe an address in its own language:

```ts
import { bartok, json } from "bartokjs";
import { localizedRoutes } from "bartokjs/localized-routes";
import { describe, openapi } from "@bartokjs/openapi";
import { site } from "./site.ts";

const app = bartok()
  .use(openapi({ info: { title: "Shop", version: "1.0.0" } }))
  // Hides every route after this line.
  .use(describe({ hidden: true }))
  .use(
    localizedRoutes(site, {
      use: (address) =>
        describe({
          hidden: false,
          summary: address.language === "es" ? "Un producto" : "A product",
        }),
    }),
  )
  .get("/{lang}/products/{id}", describe({ tags: ["products"] }), (ctx) =>
    json({ id: ctx.params.id }),
  );
// The document's paths: /en/products/{id} and /es/productos/{id}.
```

`describe()` in `use` changes the words that it names. The address keeps the route's other words, such as `tags` here.

## How requests are handled

- **Each address is an [alias](route-hooks.md#aliases) of its route.** A request for it runs the route's hooks and its handler once, with the route's meta. `ctx.route.pattern` is the address's pattern, and `ctx.route.aliasOf` is the route's.
- **A route doesn't respond at its own path.** A request for `/es/about` is declined with [`NO_MATCH`](declining-a-request.md) when the Spanish address is `/es/acerca-de`, and so is a request for a language that has no address. The next route that matches the path handles it, such as a catch-all route for a 404 page. Without one, the response is a 404. So a page has one URL in each language.
- **The route's own path isn't redirected to the address.** For a path that was public before it had a translation, add a redirect of your own: `.get("/es/about", () => redirect("/es/acerca-de", { status: 308 }))`.
- **A route can respond at its own path** for some parameters: Give it an address with the route's own pattern, such as `{ pattern: "/{lang}/about", params: { lang: "en" } }`.
- **A [rewritten](rewrites.md) request is handled at the route's own path**: `rewrite("/es/about")` responds with the Spanish page.
- **An address with a host only matches requests for that host**, which is `ctx.request.rawHost`. Behind a proxy, configure the server with its [trusted proxies](../behind-a-proxy.md), so that the host is the one that the client requested. When two addresses have the same pattern, the one with a host is tried first.
- **Only the routes after `localizedRoutes()` are affected.** Put it after `cors()`, so that the redirects have the CORS headers.
- **The typed client knows each route by its own pattern**, and not by its addresses.
- **`@bartokjs/openapi` lists the addresses** when `openapi()` comes before `localizedRoutes()`, each as a path of its own beside the route's pattern. When it comes after, the document has the routes' own patterns only. See [An OpenAPI document with the addresses only](#an-openapi-document-with-the-addresses-only) for a document without the routes' patterns.
- **In Bartok Pages**, give the addresses to the `pages()` plugin in place of using `localizedRoutes()` yourself. The server then renders each page at its addresses, and the browser navigates between them without loading a document. The plugin's `localized` option names a module with the options of `localizedRoutes()`, and its `clientLanguage` option names the function that chooses the visitor's language in the browser. See [Localized routes](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/localized-routes.md) in the Bartok Pages readme for the setup.

## Matching a path in the browser

A client-side router decides which page a link leads to before it sends a request. `addressMatcher()` gives it the server's answer: It matches with Bartok's route matcher, the same addresses, and the rules of `localizedRoutes()`.

```ts
import {
  addresses,
  addressMatcher,
  byLanguage,
} from "bartokjs/localized-routes";

const site = addresses(
  byLanguage({
    languages: {
      en: {},
      es: {
        paths: {
          "/about": "/acerca-de",
          "/products/{id}": "/productos/{id}",
        },
      },
    },
  }),
);

const matcher = addressMatcher(
  site,
  ["/{lang}/about", "/{lang}/products/{id}"],
  "example.com", // In a browser: location.host
);

matcher.match("/es/productos/5"); // { route: 1, params: { lang: "es", id: "5" } }
matcher.match("/es/about"); // undefined
matcher.match("/de/about"); // undefined
```

- **The second argument** has the routes' own patterns. A match names a route by its index in that array.
- **The third argument** is the host that the requests would have, which decides between addresses with a `host`. In a browser, it's `location.host`. An address on another host doesn't match.
- **`match(path)`** takes a path without a query string, and returns what a `GET` request for it gets: the route with its parameters, or `undefined` when none of the routes responds there. A route's own path is `undefined` too, unless it's one of the route's addresses or another route matches it.
- **`match(path, declined)`** skips the routes in `declined`, a set of indexes, and returns the next route that responds at the path. It's what the server does after a route returned `NO_MATCH`: A router passes the routes whose own code declined the path in the browser.
- **A path that redirects to the visitor's language** matches as `{ negotiated: true }`. Only the server can choose the language, so a router should load that URL as a document. A route of the app's own at such a path matches as that route.
- **The fourth argument** has the visitor's languages, the preferred one first: `navigator.languages` in a browser. An address with `negotiated: "in-place"` matches as its route, with the `params` of the first of those languages that the route has an address for. The server chooses the same way from a request's `Accept-Language` header. Without the argument, the `params` are those of the route's first language.
- **The fifth argument** is a function that chooses the language before the fourth argument's languages, as the [`language` option](#a-language-that-the-visitor-chose-earlier) does on the server: `() => chosen`, such as the language in a cookie. `match()` calls it for a path whose address is negotiated in place, with the route's languages. When it returns none of them, the fourth argument's languages decide.

Bartok Pages uses it for its navigation, so an app with pages doesn't call it.

<!-- snippets
import { addresses, byLanguage } from "bartokjs/localized-routes";

const site = addresses(
  byLanguage({ languages: { en: {}, es: {} } }),
);
-->
