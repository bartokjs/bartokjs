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

- **The server renders each page at its addresses.** `about.page.tsx` responds at `/en/about` with `ctx.params.lang` as `en`, and at `/es/acerca-de` with `es`. The page doesn't respond at its own path, `/es/about`, because the Spanish page has another address. See [Localized routes](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md) in Bartok's reference for the ways to define addresses, such as a domain for each language.
- **Every language has a prefix**, which is the language's tag by default: `/en` and `/es`. No page is at `/`, so `root` redirects a request for `/` to the home page in the visitor's language. See [Redirecting to the visitor's language](#redirecting-to-the-visitors-language) for the redirect, and [A default language without a prefix](#a-default-language-without-a-prefix) for a site with `/about` and `/es/acerca-de`.
- **The 404 page goes in the language folder**, as `[lang]/[...notFound].page.tsx`. It then has the folder's layout and an address in each language. See [The 404 page](#the-404-page) for the page, and for the paths without a language.
- **A language's key is its tag**: the value of `lang`, the default prefix, and the tag that a browser's `Accept-Language` is matched against. Use a tag without a region, `pt`, unless the site has two regions of one language. A browser that asks for `pt-BR` alone gets `pt`, and doesn't get `pt-PT`.
- **A key of `paths` is a page's path without the language**, with its parameters in braces: `/about` for `[lang]/about.page.tsx`, and `/products/{id}` for `[lang]/products/[id].page.tsx`. A page without an entry keeps its path: `[lang]/contact.page.tsx` is at `/es/contact`.
- **The browser finds a page at the same addresses.** A link to `/es/acerca-de` navigates without loading a document. A link to the page's own path, `/es/about`, shows [the 404 page](#the-404-page), as a request for that path does.
- **The language is a path parameter, so no load function returns it.** A `head` function receives the parameters, a component reads them with `useParams()`, and a load function has them in `ctx.params`. A layout with a `serverLoad` that only returned the language would make the browser request data for every page under it.
- **Create links with `site.href()`**, in a component or in a load function. `site.alternates()` returns a page's address in every language. See [A language switcher](#a-language-switcher) for a component that uses it.
- **`addresses<Pattern>(…)` limits the patterns to the pages' own.** `Pattern` is a type from the generated routes, the union of the pages' patterns: `import type { Pattern } from "./routes.gen.ts"` in the addresses' module. A pattern that no page has is then a type error in `site.href()` and `site.alternates()`.
- **A component that takes a pattern as a prop needs a narrower type**, when it calls `site.href(pattern, { lang })`: `Pattern` also has the pages with another parameter, and a catch-all page. This type has the patterns whose only parameter is the language, with `PathParams` from `bartokjs`: `type LangOnly = { [P in Pattern]: keyof PathParams<P> extends "lang" ? P : never }[Pattern]`.
- **A page's data is under the page's address**: `/_app/data/es/acerca-de/data.json`. `pagePathOf(ctx.request)` returns `/es/acerca-de` for that request.
- **Write the addresses in [`prerender`](prerendering-pages.md)**, and not the pages' own paths: `prerender: ["/en/about", "/es/acerca-de"]`. See [On a static site](#on-a-static-site) for a function that returns every page's addresses.
- **A server form is submitted to the page's address.** A mutation or a query in a module under `[lang]` runs with the language of the page that calls it in `ctx.params.lang`. The URLs under `/_app/fn` aren't localized.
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

export function serverLoad(ctx: Level["ctx"]) {
  const { id } = ctx.params;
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
- **To remember the visitor's choice, set a cookie in the link's `onClick`**: `` document.cookie = `lang=${language}; path=/; max-age=31536000` ``. On a server, the [`language` option](#the-options-of-localizedroutes) reads the cookie for a [redirecting path](#redirecting-to-the-visitors-language). On a static site, the [page at `/`](#redirecting-to-the-visitors-language-on-a-static-site) reads it.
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
- **The browser finds the page at the same paths.** A link to a path without a page shows the 404 page without loading a document. For a path without a language, the browser chooses the first of `navigator.languages` that the site has. When the page has a `serverLoad`, as here, the response with the page's data has the server's choice, and the page is rendered in that language.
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
- **`use`** receives an address and its route, and returns a chain whose hooks run for requests for that address only. It's called with the page's address for the page and for its data, so a guard in the chain protects both. See [Hooks and meta for one address](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#hooks-and-meta-for-one-address).
- **A chain that `use` returns doesn't run for a prerendered page**, which is a file, or for a mutation or a query, whose paths aren't localized. A layout's `serverHooks` run for mutations and queries.
- **The options can require what the app's [`context`](app-context.md) adds**, as `ctx.cookie` here. When the context doesn't provide it, the generated routes don't compile.
- **Only the server imports the module.** It must not import the generated routes. `localized` requires `addresses`, and `spa` doesn't support it.
- `localized` can also be a string, which names a module whose default export has the options.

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

- **The page is outside the language folder, so it has no addresses.** It responds at its own path, `/`.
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

`notFound: true` writes one file, `404.html`, and the host sends it for every path without a file, under every language's prefix. The build requests `/404` for it, which is a path without a language. A static host sends the file with the status 404 itself, so the page needs no `serverLoad`. There are four ways to write the page, and the simplest comes first.

**The default language.** Write the page in the language folder, as in [The 404 page](#the-404-page), without its `serverLoad`. `404.html` then has the page in the first language, or in the language whose prefix is `/`. A visitor at `/es/no-such-page` reads the English page. The layout's links and the document's `lang` are English there too, because the browser hydrates what the build rendered. A link inside the site to a path without a page is different: The browser renders the page itself, in the language of the path.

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
  // The language of the path. A path without one has the first of the
  // browser's languages that the site has, where "es-MX" matches "es".
  const inPath = pathname.split("/")[1];
  const language = isLanguage(inPath)
    ? inPath
    : (navigator.languages.map((tag) => tag.split("-")[0]).find(isLanguage) ??
      "en");
  return <Messages languages={[language]} />;
}
```

- **`404.html` has every language's message in a `<noscript>`**, for a browser that runs no scripts. A browser that runs them shows one message: in the language of its URL, or in the visitor's language at a path without one.
- **`useLocation()` returns the URL that the browser is at**, on a page from `404.html` too. `useParams()` and the page's `head` have what the build rendered for `/404`, so the language comes from the URL here.
- **A path under no language's prefix has no language**, so the component reads `navigator.languages` there. `ClientOnly` renders it in the browser only, where `navigator` exists. When a language has the prefix `/`, every path under no other language's prefix belongs to that language, and the component needs no `navigator.languages`.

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
