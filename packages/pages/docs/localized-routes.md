# Localized routes

A site in several languages can have a URL for each language's version of a page, such as `/en/about` and `/es/acerca-de`. Write each page once, in a folder for the language parameter (`src/routes/[lang]/about.page.tsx`). Define the addresses with [`bartokjs/localized-routes`](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md) in a separate module, and pass the module's path to `pages()`:

```ts
// src/addresses.ts
import { addresses, byLanguage } from "bartokjs/localized-routes";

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
    // Redirects `/` to the home page in the visitor's language.
    root: true,
  }),
);

// vite.config.ts
pages({ addresses: { module: "src/addresses.ts", export: "site" } });
```

```tsx
// src/routes/[lang]/layout.tsx
import type { ReactNode } from "react";
import { Link, useParams } from "@bartokjs/react";
import { site } from "../../addresses.ts";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["[lang]/layout"];

export const head: Level["head"] = (_props, { params }) => ({
  htmlAttributes: { lang: params.lang },
});

export default function Layout(props: { children: ReactNode }) {
  const { lang } = useParams<Level>();
  return (
    <>
      <nav>
        <Link href={site.href("/{lang}", { lang })}>Home</Link>
        <Link href={site.href("/{lang}/about", { lang })}>About</Link>
      </nav>
      {props.children}
    </>
  );
}
```

- **The server renders each page at its addresses.** `about.page.tsx` responds at `/en/about` with the `lang` parameter as `en`, and at `/es/acerca-de` with `es`. The page doesn't respond at its own path, `/es/about`, because the Spanish page has another address. See [Localized routes](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md) in Bartok's reference for the ways to define addresses, such as a domain for each language.
- **Every language has a prefix**, which is the language's tag by default: `/en` and `/es`. No page is at `/`, so `root` redirects a request for `/` to the home page in the visitor's language. See [Redirecting to the visitor's language](#redirecting-to-the-visitors-language) for the redirect, and [A default language without a prefix](#a-default-language-without-a-prefix) for a site with `/about` and `/es/acerca-de`.
- **The 404 page goes in the language folder**, as `[lang]/[...notFound].page.tsx`. It then has the folder's layout and an address in each language. See [The 404 page](#the-404-page) for the page, and for the paths without a language.
- **A language's key is its tag**: the value of `lang`, the default prefix, and the tag that a browser's `Accept-Language` is matched against. Use a tag without a region, `pt`, unless the site has two regions of one language. A browser that asks for `pt-BR` alone gets `pt`, and doesn't get `pt-PT`. The document's `lang` attribute can be more exact than the key: A site with the key `pt` and European Portuguese texts can set `lang="pt-PT"` from a table of its own.
- **A key of `paths` is a page's path without the language**, with its parameters in braces: `/about` for `[lang]/about.page.tsx`, and `/products/{id}` for `[lang]/products/[id].page.tsx`. A page without an entry keeps its path: `[lang]/contact.page.tsx` is at `/es/contact`.
- **The browser finds a page at the same addresses.** A link to `/es/acerca-de` navigates without loading a document. A link to the page's own path, `/es/about`, shows [the 404 page](#the-404-page), as a request for that path does.
- **The language is a path parameter, so no load function returns it.** A `head` function receives the parameters, a component reads them with `useParams()`, and a load function has them in its argument's `params`. A layout with a `serverLoad` that only returned the language would make the browser request data for every page under it.
- **Create links with `site.href()`**, in a component or in a load function. `site.alternates()` returns a page's address in every language. See [A language switcher](#a-language-switcher) for a component that uses it.
- **`addresses<Pattern>(…)` limits the patterns to the pages' own.** `Pattern` is a type from the generated routes, the union of the pages' patterns: `import type { Pattern } from "./routes.gen.ts"` in the addresses' module. A pattern that no page has is then a type error in `site.href()` and `site.alternates()`.
- **A component that takes a pattern as a prop needs a narrower type**, when it calls `site.href(pattern, { lang })`: `Pattern` also has the pages with another parameter, and a catch-all page. This type has the patterns whose only parameter is the language, with `PathParams` from `bartokjs`: `type LangOnly = { [P in Pattern]: keyof PathParams<P> extends "lang" ? P : never }[Pattern]`.
- **A page's data is under the page's address**: `/_app/data/es/acerca-de/data.json`. `pagePathOf(ctx.request)` returns `/es/acerca-de` for that request.
- **Write the addresses in [`prerender`](prerendering-pages.md)**, and not the pages' own paths: `prerender: ["/en/about", "/es/acerca-de"]`. See [On a static site](#on-a-static-site) for a function that returns every page's addresses.
- **A server form is submitted to the page's address.** A mutation or a query in a module under `[lang]` runs with the language of the page that calls it in `ctx.params.lang`. The URLs under `/_app/fn` aren't localized.
- **A page's `params.lang` is always one of the languages**, because a page only responds at its addresses. Its type is `string`. A mutation or a query receives its parameters from the browser, so a forged call can have any `lang`. See [Checking and typing the language](#checking-and-typing-the-language) for a hook that checks it, and for a typed `lang`.
- **An address on another host is another site for the browser.** A link to it loads a document there. The browser compares an address's `host` with `location.host`. When languages have their own hosts, create the links with `site.at(url)`, where `url` is `useLocation().current` in a component and `ctx.request.toURL()` in a load function. A link then has the page's port, so the hosts work on a development server. See [Links between hosts](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#links-between-hosts) for the rules.
- **An address can have its own form of a query string**, such as translated names of query parameters, with the two functions of its `query`. The server calls `fromRoute()` for the query string of a [redirecting path](#redirecting-to-the-visitors-language). A page reads its query string as the client sent it, so the page calls your function itself to translate the names. See [Translating query parameters](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#translating-query-parameters).
- **The browser imports the addresses' module**, so that module must not import server code. With `addresses`, the browser's entry has Bartok's route matcher in it, which adds about 6 kB (gzipped).
- **The generated `pages` uses `localizedRoutes()` itself**, for the pages and their data. The app doesn't add it for them. An app with other localized routes uses `localizedRoutes(site)` before those routes, and it can come before `pages` too.
- `addresses` can also be a string, which names a module whose default export has the addresses.

A page's `<link rel="alternate" hreflang>` elements come from `site.hreflang()`, which returns absolute URLs. Create them in the page's `serverLoad`, and return them from its `head`:

```tsx
// src/routes/[lang]/products/[id].page.tsx
import { site } from "../../../addresses.ts";
import type { Levels } from "../../../routes.gen.ts";

type Level = Levels["[lang]/products/[id].page"];

export function serverLoad({ params }: Level["serverLoad"]) {
  const { id } = params;
  return {
    id,
    links: site.hreflang("/{lang}/products/{id}", "https://example.com", {
      id,
    }),
  };
}

export const head: Level["head"] = ({ links }) => ({
  elements: links.map((link) => ({
    tagName: "link",
    rel: "alternate",
    ...link,
  })),
});
```

## A language switcher

A language switcher links to the page that's shown, in each language. In a layout, the same component is rendered for every page, so it needs to know which page that is. `usePattern()` returns the pattern of the page's route, and `site.alternates()` returns the page's address in every language:

```tsx
// src/components/languages.tsx
import { Link, useParams, usePattern } from "@bartokjs/react";
import { site } from "../addresses.ts";
import type { Pattern } from "../routes.gen.ts";

export function Languages() {
  const alternates = site.alternates(usePattern<Pattern>(), useParams());
  return (
    <ul>
      {alternates.map(({ language, href }) => (
        <li key={href}>
          <Link href={href} hrefLang={language}>
            {language}
          </Link>
        </li>
      ))}
    </ul>
  );
}
```

- **`usePattern()` returns the page's pattern in Bartok's notation**: `/{lang}/products/{id}` on `[lang]/products/[id].page.tsx`, in every language. Its type parameter is the type of the result.
- **`useParams()` has the page's other parameters**, such as `id`. Each address has its own language, so the `lang` among them isn't used.
- **`Link` sets `aria-current="page"`** on the link to the address that's shown.
- **To remember the visitor's choice, set a cookie in the link's `onClick`**: `` document.cookie = `lang=${language}; path=/; max-age=31536000` ``. On a server, the [`language` option](#the-options-of-localizedroutes) reads the cookie for a [redirecting path](#redirecting-to-the-visitors-language). In the browser, the [`clientLanguage` option](#the-visitors-choice-in-the-browser) reads it. On a static site, the [page at `/`](#redirecting-to-the-visitors-language-on-a-static-site) reads it too.
- **This cookie remembers a click on the switcher**, and not the language of the last page that the visitor opened. A visitor who follows a link to a Spanish page and never uses the switcher still gets the browser's language at `/`.
- **Safari deletes a cookie that a script created** when the visitor hasn't used the site for seven days, whatever its `max-age` is. See [Tracking prevention in WebKit](https://webkit.org/tracking-prevention/) for the rule. Safari keeps a cookie from a response's `Set-Cookie` header. An app with a server can set the cookie in a response instead, in a `serverLoad` or a hook that already runs for the page. Leave `HttpOnly` out of that cookie when a script reads or sets it too: A script can't read an `HttpOnly` cookie, and the browser ignores a script's write to one.
- **A catch-all page in the `[lang]` folder has alternates**, with the path that was asked for: on `/es/no-such-page`, the English link goes to `/en/no-such-page`.
- **A page without addresses has no alternates**, so the list is empty on a catch-all page outside the `[lang]` folder.
- **With a host for each language**, call `site.at(useLocation().current).alternates(…)`, as for any link between hosts.

## The 404 page

A catch-all page in the language folder is the app's 404 page in every language:

```tsx
// src/routes/[lang]/[...notFound].page.tsx
import { loaded } from "@bartokjs/pages";
import { useParams } from "@bartokjs/react";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["[lang]/[...notFound].page"];

const MESSAGES: Record<string, string> = {
  en: "This page doesn't exist.",
  es: "Esta página no existe.",
};

export function serverLoad() {
  return loaded({}, { status: 404 });
}

export default function NotFound() {
  const { lang } = useParams<Level>();
  return <p>{MESSAGES[lang]}</p>;
}
```

- **The page sets the status.** A catch-all page is a page like any other, so its status is 200 unless its `serverLoad` returns `loaded({}, { status: 404 })`.
- **Under a language's prefix, the page is in that language.** `/es/no-such-page` receives it with `lang` as `es`, inside the folder's layout.
- **A page's own path receives the page too**, when the page has another address in that language: `/es/about` is the Spanish 404 page when the Spanish page is at `/es/acerca-de`. See [How requests are handled](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#how-requests-are-handled) for a redirect from a path that was public before it had a translation.
- **A path under no language's prefix receives the page too**, such as `/de/about` or `/about`. The page is in the visitor's language there. The server chooses that language as it does for a [redirecting path](#redirecting-to-the-visitors-language): the `language` option first, then the request's `Accept-Language` header, and the first language for a visitor who accepts none. When a language has the prefix `/`, such a path belongs to that language, and the page is in it.
- **The server doesn't redirect such a path to a language.** `/es/pricing` can be another page's address, so a redirect from `/pricing` could end at a page that the visitor didn't ask for. The server renders the page at the path that was requested, with the status 404 and `Vary: Accept-Language`.
- **The browser finds the page at the same paths.** A link to a path without a page shows the 404 page without loading a document. For a path without a language, the browser chooses the first of `navigator.languages` that the site has, after the app's [`clientLanguage` function](#the-visitors-choice-in-the-browser). When the page has a `serverLoad`, as here, the response with the page's data has the server's choice, and the page is rendered in that language.
- **A catch-all page outside the folder comes first at every path under no language's prefix.** With `src/routes/[...notFound].page.tsx` in the app, the page in the folder only responds under a prefix, such as `/es/no-such-page`.
- **The page has alternates**, so a [language switcher](#a-language-switcher) links to the same path in the other languages.

See [A 404 page on a static site](#a-404-page-on-a-static-site) for a site without a server, where one file is the 404 page of every language.

## Redirecting to the visitor's language

`byLanguage()` can also add paths that redirect to the visitor's language: `/` with its `root` option, and paths such as `/auto/about` with `auto`. See [Redirecting to the visitor's language](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#redirecting-to-the-visitors-language) for the options.

- **The server responds to such a path**, with a redirect to the page's address in the language of the request's `Accept-Language` header. A link to the path loads a document.
- **A page of the app's own at such a path responds in place of the redirect**, such as `src/routes/(home).page.tsx` beside `root`. `/` is still the home page's address for every language: `site.negotiated("/{lang}")` returns it, and `site.hreflang()` has it as `x-default`.
- **A path that no page has isn't redirected**, even with `auto: "/"`. [The 404 page](#the-404-page) responds there, in the visitor's language.
- **Such a path can't be prerendered**, because its response is a redirect. A [static site](static-sites.md) has no server to choose the language. See [Redirecting to the visitor's language on a static site](#redirecting-to-the-visitors-language-on-a-static-site) for a page that redirects in the browser.

## A default language without a prefix

A language's `prefix` can be `/`, for a site whose main language has the shorter URLs: `/about` and `/es/acerca-de`.

```ts
// src/addresses.ts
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

- **The English home page is at `/`**, and `about.page.tsx` responds at `/about`. `/en/about` shows the 404 page.
- **`root` can't be set**, because `/` is a page. `byLanguage()` throws a `TypeError` for it.
- **Every path under no other language's prefix is English.** The 404 page at `/de/about` is in English, whatever the visitor's language is. With a prefix for every language, the page is in the visitor's language there.
- **On a [static site](#on-a-static-site), `index.html` is the English home page**, and `404.html` has the 404 page in English.
- **The scheme has two costs.** `/` is the English home page for every visitor, so it never redirects to the visitor's language. And making another language the default later changes every URL of both languages. With a prefix for every language, a URL never depends on which language is the default.
- **A language can also have its own domain**, with the `host` option. See [Links between hosts](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#links-between-hosts) for the links between the domains.

## The options of `localizedRoutes()`

`localizedRoutes()` has two options, and `localized` passes them to the generated `pages`. `language` chooses the language of a redirecting path before the `Accept-Language` header does, and `use` returns a chain for one address. Both are server code, so they go in a separate module:

```ts
// src/localized.server.ts
import type { BaseContext } from "bartokjs";
import type { Cookie } from "bartokjs/cookie";

export const localized = {
  // The language that a returning visitor chose.
  language: (ctx: BaseContext & { cookie: Cookie }) => ctx.cookie.get("lang"),
};

// src/shared.ts
export const shared = chain<BaseContext>().use(cookie());

// vite.config.ts
pages({
  addresses: { module: "src/addresses.ts", export: "site" },
  localized: { module: "src/localized.server.ts", export: "localized" },
  context: { module: "src/shared.ts", export: "shared" },
});
```

- **`language`** receives the request context and the page's languages. When it returns one of them, a redirecting path goes to the page in that language, and the 404 page at a path without a language is in that language. See [A language that the visitor chose earlier](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#a-language-that-the-visitor-chose-earlier).
- **Those two responses have `Vary: Accept-Language`, and no more.** When `language` reads a cookie, the response depends on the cookie too. Behind a shared cache, add `Cookie` to their `Vary` header, or send `Cache-Control: private`. Otherwise the cache can send one visitor's language to another visitor.
- **`use`** receives an address and its route, and returns a chain whose hooks run for requests for that address only. It's called with the page's address for the page and for its data, so a guard in the chain protects both. See [Hooks and meta for one address](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#hooks-and-meta-for-one-address).
- **A chain that `use` returns doesn't run for a prerendered page**, which is a file, or for a mutation or a query, whose paths aren't localized. A layout's `serverHooks` run for mutations and queries.
- **The options can require what the app's [`context`](app-context.md) adds**, as `ctx.cookie` here. When the context doesn't provide it, the generated routes don't compile.
- **Only the server imports the module.** It must not import the generated routes. `localized` requires `addresses`, and `spa` doesn't support it.
- `localized` can also be a string, which names a module whose default export has the options.

## The visitor's choice in the browser

The browser chooses the language itself when it shows the 404 page at a path without a language and doesn't request data from the server. That happens after a link to a path without a page, when the 404 page has no server code, and on a client-rendered 404 page. By default, it takes the first of `navigator.languages` that the page has. `clientLanguage` names a function that chooses before that, as `language` does on the server:

```ts
// src/language.ts
/** The language that the visitor chose in the language switcher. */
export function chosenLanguage() {
  return /(?:^|; )lang=([^;]*)/.exec(document.cookie)?.[1];
}

// vite.config.ts
pages({
  addresses: { module: "src/addresses.ts", export: "site" },
  clientLanguage: { module: "src/language.ts", export: "chosenLanguage" },
});
```

- **The function receives the page's languages**, and returns one of them. When it returns `undefined`, or a value that isn't one of them, `navigator.languages` decide.
- **The browser calls it each time it finds such a page.** A choice that the visitor made on the current page applies to the next link.
- **A path under a language's prefix isn't affected.** `/es/no-such-page` is the Spanish page for every visitor.
- **The server's choice comes first when the page has a `serverLoad`.** The response with the page's data has the language that the server chose. Read the same cookie in both functions, so that the server and the browser choose alike.
- **The browser imports the module**, so the module must not import server code. A component can import the function too, such as the 404 page of a [static site](#a-404-page-on-a-static-site).
- **`clientLanguage` requires `addresses`.** It works with `spa` too, where the browser renders every page.
- `clientLanguage` can also be a string, which names a module whose default export is the function.

## Checking and typing the language

A page under `[lang]` only responds at its addresses, so its `params.lang` is always one of the languages. A server form is submitted to the page's address, so the same goes for a form. A mutation or a query is different: The browser sends the path parameters with the call, and a forged call can have any `lang`. A hook in the language folder's layout checks it for every server function in the folder, and adds the language to the context with its type:

```tsx
// src/routes/[lang]/layout.tsx
import { refusal } from "@bartokjs/pages";
import { chain } from "bartokjs";
import type { Levels } from "../../routes.gen.ts";

const LANGUAGES = ["en", "es"] as const;
type Language = (typeof LANGUAGES)[number];

function isLanguage(tag: string): tag is Language {
  return (LANGUAGES as readonly string[]).includes(tag);
}

type Level = Levels["[lang]/layout"];

export const serverHooks = chain<Level["outside"]>().derive("lang", (ctx) =>
  isLanguage(ctx.params.lang) ? ctx.params.lang : refusal(404),
);
```

- **`ctx.lang` has the type `Language`** in every `serverLoad` and server function under the folder. `ctx.params.lang` is still a `string`.
- **The hook never refuses a page.** It refuses a call with a `lang` that isn't a language, with the status 404.
- **In a chain with other hooks, the language comes first**: `chain<Level["outside"]>().derive("lang", …).derive("user", …)`. A forged call is then refused before the next hook reads the session.
- **A hook makes every page under the layout request its data** when the browser navigates to it, and a static site gets a data file for each page. An app without server functions under `[lang]` doesn't need the hook.
- **A `head` function and a component have `params.lang` as a `string`**, because no hook runs there. Narrow it with the same function: `const lang = isLanguage(params.lang) ? params.lang : "en"`. An app whose layout has a `serverLoad` anyway can return `ctx.lang` from it, and read the typed value from the props.

See [A guard in a layout's hooks](pages-and-layouts.md#a-guard-in-a-layouts-hooks) for the chain's type.

## On a static site

A [static site](static-sites.md) has a file for each address of each page. `site.alternates()` returns a page's addresses, so the list for `prerender` can come from the pages:

```ts
// vite.config.ts
import { site } from "./src/addresses.ts";
import type { Pattern } from "./src/routes.gen.ts";

pages({
  addresses: { module: "src/addresses.ts", export: "site" },
  prerender: {
    paths: (routes) =>
      routes
        .map((route) => route.pattern as Pattern)
        // Every page under `[lang]` that has no other path parameter.
        .filter((pattern) => /^\/\{lang\}[^{]*$/.test(pattern))
        .flatMap((pattern) => site.alternates(pattern).map(({ href }) => href)),
    notFound: true,
  },
});
```

- **Vite's config imports the addresses' module**, so in development Vite restarts when that module changes.
- **The function in [Static sites](static-sites.md) returns nothing here.** It returns the patterns without a parameter, and every page under `[lang]` has one.
- **A page with another parameter** is in the list once for each value and each language: `site.alternates("/{lang}/products/{id}", { id })` for each `id`.
- **Leave `auto` out.** Its paths redirect on a server, and a static site has none.
- **The site has no file for `/`**, because every language has a prefix, and `root` redirects on a server. Add a page at `/` that redirects in the browser, or give one language the prefix `/`. See [Redirecting to the visitor's language on a static site](#redirecting-to-the-visitors-language-on-a-static-site) and [A default language without a prefix](#a-default-language-without-a-prefix).
- **A page whose levels have no server code has no data file**, and the browser navigates to it without a request for data. The layout above reads the language from the path, so it adds no data file to any page.

### Redirecting to the visitor's language on a static site

With a prefix for every language, a static site has no file for `/`, and no server to redirect a request from there. A page at `/`, outside the language folder, can redirect in the browser. Its `head` has an inline script that chooses a language, and its body has a link to each language's home page for a browser that runs no scripts:

```tsx
// src/routes/(home).page.tsx
import { site } from "../addresses.ts";
import type { Levels } from "../routes.gen.ts";

const HOMES = {
  en: { name: "English", href: site.href("/{lang}", { lang: "en" }) },
  es: { name: "Español", href: site.href("/{lang}", { lang: "es" }) },
};

const REDIRECT = `(function () {
  var homes = ${JSON.stringify(HOMES)};
  // The language that the visitor chose on an earlier visit.
  var chosen = /(?:^|; )lang=([^;]*)/.exec(document.cookie);
  var wanted = (chosen ? [chosen[1]] : []).concat(navigator.languages || []);
  for (var i = 0; i < wanted.length; i++) {
    // "es-MX" matches "es".
    var home = homes[wanted[i]] || homes[wanted[i].split("-")[0]];
    if (home) return location.replace(home.href);
  }
  location.replace(homes.en.href);
})();`;

export const head: Levels["(home).page"]["head"] = {
  title: "Example",
  htmlAttributes: { lang: "en" },
  elements: [{ tagName: "script", key: "language", textContent: REDIRECT }],
};

export default function Home() {
  return (
    <noscript>
      <ul>
        {Object.entries(HOMES).map(([lang, { name, href }]) => (
          <li key={lang}>
            <a href={href} lang={lang} hrefLang={lang}>
              {name}
            </a>
          </li>
        ))}
      </ul>
    </noscript>
  );
}
```

- **The page is outside the language folder, so it has no addresses.** It responds at its own path, `/`. No layout sets the document's `lang` there, so the page's `head` sets it, and each link has its own.
- **`root` stays in the addresses.** The page responds in place of `root`'s redirect, in development too. `/` is still the home page's address for every language, so `site.hreflang("/{lang}", origin)` returns it as the `x-default` link.
- **Add the home page's `hreflang` links to this page too**, beside its script. Google [requires](https://developers.google.com/search/docs/specialty/international/localized-versions) each version of a page to list every version, itself included. See [`hreflang` links](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#hreflang-links) for the elements.
- **Add `"/"` to the list that `prerender`'s `paths` function returns**, so that the build writes `index.html`. The function in [On a static site](#on-a-static-site) only returns the pages under `[lang]`.
- **The script runs before the first paint.** The browser runs a script in the document's head while it parses the document, before it loads the app's code. See [Running a script before the first paint](running-a-script-before-the-first-paint.md) for a script in a `head`, and for a `Content-Security-Policy` that allows it.
- **`location.replace()` keeps `/` out of the browser's history.** The Back button returns to the page that the visitor came from.
- **The visitor's own choice comes before the browser's languages.** The script reads it from the `lang` cookie, which the [language switcher](#a-language-switcher) sets. On a server, the [`language` option](#the-options-of-localizedroutes) reads the same cookie.
- **A visitor who prefers none of the site's languages** is redirected to the English home page, by the script's last line.
- **A browser that runs no scripts shows the links.** A browser that runs them shows an empty page until the redirect.
- **A link to `/` inside the site redirects too.** The browser adds the script to the head when it navigates to the page, and the script runs. Link to `site.href("/{lang}", { lang })` for a home page that the browser shows without loading a document.
- **A host that redirects by the request's `Accept-Language` header needs no such page.** Netlify's `_redirects` file has a condition for the language; see [Redirect by country or language](https://docs.netlify.com/manage/routing/redirects/redirect-options/#redirect-by-country-or-language). Vercel's [`redirects`](https://vercel.com/docs/project-configuration/vercel-json#redirects) can have a condition on a request header. Cloudflare's `_redirects` file [doesn't support](https://developers.cloudflare.com/workers/static-assets/redirects/) a redirect by language.

### A 404 page on a static site

`notFound: true` writes one file, `404.html`, and the host sends it for every path without a file, under every language's prefix. The build requests `/404` for it, which is a path without a language. A static host sends the file with the status 404 itself, so the page works without its `serverLoad`. See [With or without the `serverLoad`](#with-or-without-the-serverload) for what each choice changes. There are four ways to write the page for one file, and the simplest comes first. A host that sends the nearest `404.html` can have [a file for each language](#a-404html-for-each-language) instead.

**The default language.** Write the page in the language folder, as in [The 404 page](#the-404-page). `404.html` then has the page in the first language, or in the language whose prefix is `/`. A visitor at `/es/no-such-page` reads the English page. The layout's links and the document's `lang` are English there too, because the browser hydrates what the build rendered. A link inside the site to a path without a page is different: The browser renders the page itself, in the language of the path.

**Every language on one page.** A catch-all page at the root, outside the language folder, has no layout in one language around it. It shows the message in each language:

```tsx
// src/routes/[...notFound].page.tsx
import { Link } from "@bartokjs/react";
import { site } from "../addresses.ts";

const MESSAGES = {
  en: { text: "This page doesn't exist.", home: "Home" },
  es: { text: "Esta página no existe.", home: "Inicio" },
};
type Language = keyof typeof MESSAGES;
const LANGUAGES = Object.keys(MESSAGES) as Language[];

function Messages(props: { languages: Language[] }) {
  return props.languages.map((lang) => (
    <p key={lang} lang={lang}>
      {MESSAGES[lang].text}{" "}
      <Link href={site.href("/{lang}", { lang })}>{MESSAGES[lang].home}</Link>
    </p>
  ));
}

export default function NotFound() {
  return (
    <main>
      <Messages languages={LANGUAGES} />
    </main>
  );
}
```

**The visitor's language, rendered in the browser.** `ClientOnly` renders its children after the browser has hydrated the page, so they can differ from the HTML in `404.html`. The same module, with another `NotFound`:

```tsx
import { ClientOnly, Link, useLocation } from "@bartokjs/react";
import { chosenLanguage } from "../language.ts";

export default function NotFound() {
  return (
    <main>
      <ClientOnly
        fallback={
          <noscript>
            <Messages languages={LANGUAGES} />
          </noscript>
        }
      >
        <VisitorsMessage />
      </ClientOnly>
    </main>
  );
}

function isLanguage(tag: string | undefined): tag is Language {
  return LANGUAGES.includes(tag as Language);
}

function VisitorsMessage() {
  const { pathname } = useLocation().current;
  // The language of the path. A path without one has the language that the
  // visitor chose, and then the first of the browser's languages that the
  // site has, where "es-MX" matches "es".
  const inPath = pathname.split("/")[1];
  const language = isLanguage(inPath)
    ? inPath
    : ([chosenLanguage(), ...navigator.languages]
        .map((tag) => tag?.split("-")[0])
        .find(isLanguage) ?? "en");
  return <Messages languages={[language]} />;
}
```

- **`404.html` has every language's message in a `<noscript>`**, for a browser that runs no scripts. A browser that runs them shows one message: in the language of its URL, or in the visitor's language at a path without one.
- **`useLocation().current` is the URL that the browser is at**, on a page from `404.html` too. `useParams()`, `useLocation().rendered`, and the page's `head` have what the build rendered for `/404`, so the language comes from `current` here, inside the `ClientOnly`.
- **A path under no language's prefix has no language**, so the component reads the visitor's choice and `navigator.languages` there. `chosenLanguage()` is the function of [The visitor's choice in the browser](#the-visitors-choice-in-the-browser), which reads the language switcher's cookie. `ClientOnly` renders the component in the browser only, where `document` and `navigator` exist. When a language has the prefix `/`, every path under no other language's prefix belongs to that language, and the component needs neither.
- **The document's `lang` and its `<title>` are what the build rendered**, as with the default language: `lang="en"` at `/es/no-such-page`. Only the message is in the visitor's language.
- **With Preact, render the `<noscript>`'s content on the server only**: `<noscript>{typeof document === "undefined" && <Messages languages={LANGUAGES} />}</noscript>`. A browser that runs scripts has a `<noscript>`'s content as text, and Preact finds no elements to hydrate there, so `preact/debug` logs a hydration mismatch in development. React doesn't render a `<noscript>`'s content in the browser, and neither does Preact when `preact/compat` is loaded.

See [Rendering a part of a page in the browser only](rendering-modes.md#rendering-a-part-of-a-page-in-the-browser-only) for `ClientOnly`.

**The whole page in the visitor's language.** Make the page in the language folder client-rendered:

```ts
// vite.config.ts
pages({
  mode: (route) =>
    route.pattern === "/{lang}{+notFound}" ? "client" : undefined,
  // The other options.
});
```

`404.html` is then a [shell](rendering-modes.md), and the browser renders the page that matches its URL. At `/es/no-such-page`, the page, its layout, and the document's `lang` are Spanish. A path under no language's prefix has the first of `navigator.languages` that the site has, and the first language for a visitor who prefers none of them. When a language has the prefix `/`, such a path has that language.

- **The page and the layouts above it must have no server code**, such as a `serverLoad`. A URL without a file has no data file, so the browser couldn't fetch the page's data.
- **A browser that runs no scripts shows an empty page**, because a shell has no content.
- **The visitor's choice comes before `navigator.languages`** with the [`clientLanguage` option](#the-visitors-choice-in-the-browser).

### A `404.html` for each language

Some hosts send the nearest `404.html` above a path without a file: `es/404.html` for `/es/no-such-page`, and the root's `404.html` for `/no-such-page`. `notFound` takes a list of paths for such a host. The build writes each path's document as `404.html` in the path's folder:

```ts
// vite.config.ts
import { site } from "./src/addresses.ts";
import type { Pattern } from "./src/routes.gen.ts";

pages({
  addresses: { module: "src/addresses.ts", export: "site" },
  prerender: {
    paths: (routes) =>
      routes
        .map((route) => route.pattern as Pattern)
        .filter((pattern) => /^\/\{lang\}[^{]*$/.test(pattern))
        .flatMap((pattern) => site.alternates(pattern).map(({ href }) => href)),
    notFound: [
      "/404",
      // "/en/404" and "/es/404".
      ...site
        .alternates("/{lang}{+notFound}", { notFound: "/404" })
        .map(({ href }) => href),
    ],
  },
});
```

The build writes `404.html`, `en/404.html`, and `es/404.html`. With the page in the language folder, as in [The 404 page](#the-404-page), each language's file has the whole page in that language: the message, the layout, and the document's `lang`, in a browser that runs no scripts too.

- **Cloudflare sends the nearest `404.html`** for a Worker's static assets with `notFoundHandling: "404-page"`, and on Cloudflare Pages. See [Static site generation](https://developers.cloudflare.com/workers/static-assets/routing/static-site-generation/) in Cloudflare's documentation.
- **Netlify sends the root's `404.html` by itself**, and a folder's with a line in `public/_redirects`: `/es/* /es/404.html 404`. See [Custom 404 page handling](https://docs.netlify.com/manage/routing/redirects/redirect-options/#custom-404-page-handling) in Netlify's documentation.
- **A host that only sends the root's `404.html`** ignores the other files. Use one of the four ways above there.
- **The root's `404.html` is for a path under no language's prefix.** It has the page in the first language.
- **When a language has the prefix `/`, leave `"/404"` out of the list.** `alternates()` returns `/404` for that language, and two paths in one folder are an error.
- **The page can keep its `serverLoad`.** `notFound` accepts a document with the status 404 or 200.
- **`useParams()` has the path that the build requested**, which is `/404` after the language. A [language switcher](#a-language-switcher) on the page links to `/en/404` and `/es/404`, and none of its links has `aria-current`, because the browser is at another URL. Mark the file's language by the first segment of `useLocation().rendered.pathname` there: It's `es` in `es/404.html`. In the root's file it's `404`, which is no language, so no link is marked. `useParams().lang` is the first language in the root's file. It would mark that language there, also when the page shows its message in the visitor's language, as the page below does.
- **The host has a file at each of the switcher's links.** A host that serves `es/404.html` at `/es/404`, as Cloudflare does, responds with the status 200 there. The visitor reads the 404 page in the other language, but a crawler or a monitor receives a page that exists. Add `{ name: "robots", content: "noindex" }` to the `elements` of the page's `head`.

**One page for the root's file and for a language's file.** The root's `404.html` is for a path under no language's prefix, so the page can show its message in the visitor's language there, as in [A 404 page on a static site](#a-404-page-on-a-static-site). A language's file already has its language. `useLocation().rendered` is the URL that the build requested, at every URL that the host sends the file for: `/404` in the root's file, and `/es/404` in the Spanish file. Its first segment tells the two apart:

```tsx
// src/routes/[lang]/[...notFound].page.tsx
import { ClientOnly, useLocation } from "@bartokjs/react";

export default function NotFound() {
  // `es` in `es/404.html`, which the build rendered for `/es/404`: in the
  // build, and at `/es/no-such-page`, where the browser shows the file.
  const inPath = useLocation().rendered.pathname.split("/")[1];

  if (isLanguage(inPath)) {
    return (
      <main>
        <Messages languages={[inPath]} />
      </main>
    );
  }

  return (
    <main>
      <ClientOnly
        fallback={
          <noscript>
            <Messages languages={LANGUAGES} />
          </noscript>
        }
      >
        <VisitorsMessage />
      </ClientOnly>
    </main>
  );
}
```

`Messages`, `isLanguage()`, and `VisitorsMessage` are the ones of [A 404 page on a static site](#a-404-page-on-a-static-site). `useParams().lang` can't tell the two files apart: It's the first language in the root's file, and `en` in `en/404.html`. The browser's URL, `useLocation().current`, can't be rendered from: On a host that only sends the root's `404.html`, the browser is at `/es/no-such-page` with the file that the build rendered for `/404`. See [The URL that a page was rendered for](pages-and-layouts.md#the-url-that-a-page-was-rendered-for).

### With or without the `serverLoad`

The 404 page's `serverLoad` only sets the status, and a static host sets the status itself. The page works on a static site with it and without it, and each choice changes something else:

- **Without the `serverLoad`, the development server responds with the status 200** at a path without a page, because nothing else sets the status there. A link inside the site to a path without a page shows the 404 page without a request.
- **With the `serverLoad`, the development server responds with a 404**, as the host does. A link inside the site to a path without a page then requests the page's data, which has no file. The browser loads the path as a document, and shows the host's `404.html`.
- **Keep the `serverLoad` when something reads the status in development**, such as a test or `curl`. The client-rendered page, the fourth way, must not have one.
