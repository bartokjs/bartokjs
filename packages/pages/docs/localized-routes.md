# Localized routes

A site in several languages can have a URL for each language's version of a page, such as `/about` and `/es/acerca-de`. Write each page once, in a folder for the language parameter (`src/routes/[lang]/about.page.tsx`). Define the addresses with [`bartokjs/localized-routes`](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md) in a separate module, and pass the module's path to `pages()`:

```ts
// src/addresses.ts
import { addresses, byLanguage } from "bartokjs/localized-routes";

export const site = addresses(
  byLanguage({
    languages: {
      en: { prefix: "/" },
      es: {
        paths: {
          "/about": "/acerca-de",
          "/products/{id}": "/productos/{id}",
        },
      },
    },
  }),
);

// vite.config.ts
pages({ addresses: { module: "src/addresses.ts", export: "site" } });
```

```tsx
// src/routes/[lang]/layout.tsx
import type { ReactNode } from "react";
import { Link } from "@bartokjs/react";
import { site } from "../../addresses.ts";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["[lang]/layout"];

export function serverLoad(ctx: Level["ctx"]) {
  return { lang: ctx.params.lang };
}

export const head: Level["head"] = ({ lang }) => ({
  htmlAttributes: { lang },
});

export default function Layout(
  props: Level["props"] & { children: ReactNode },
) {
  const { lang } = props;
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

- **The server renders each page at its addresses.** `about.page.tsx` responds at `/about` with `ctx.params.lang` as `en`, and at `/es/acerca-de` with `es`. A request for the page's own path, `/es/about`, is redirected to `/es/acerca-de`, and a request for `/de/about` receives the catch-all page, or a 404. See [Localized routes](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md) in Bartok's reference for the ways to define addresses, such as a domain for each language.
- **A key of `paths` is a page's path without the language**, with its parameters in braces: `/about` for `[lang]/about.page.tsx`, and `/products/{id}` for `[lang]/products/[id].page.tsx`. A page without an entry keeps its path, as at `/es/about`.
- **The browser finds a page at the same addresses.** A link to `/es/acerca-de` navigates without loading a document. A link or a `navigate()` to `/es/about` goes to `/es/acerca-de`, without a request for `/es/about`.
- **Create links with `site.href()`**, in a component or in a load function. `site.alternates()` returns a page's address in every language, for a language switcher.
- **A page's data is under the page's address**: `/_app/data/es/acerca-de/data.json`. `pagePathOf(ctx.request)` returns `/es/acerca-de` for that request.
- **Write the addresses in [`prerender`](prerendering-pages.md)**, and not the pages' own paths: `prerender: ["/about", "/es/acerca-de"]`.
- **A server form is submitted to the page's address.** A mutation or a query in a module under `[lang]` runs with the language of the page that calls it in `ctx.params.lang`. The URLs under `/_app/fn` aren't localized.
- **An address on another host is another site for the browser.** A link to it loads a document there. The browser compares an address's `host` with `location.host`. When languages have their own hosts, create the links with `site.at(url)`, where `url` is `useLocation().current` in a component and `ctx.request.toURL()` in a load function. A link then has the page's port, so the hosts work on a development server. See [Links between hosts](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#links-between-hosts) for the rules.
- **An address can have its own form of a query string**, such as translated names of query parameters, with the two functions of its `query`. The server and the browser both call `fromRoute()` when they go from a page's own path to its address. A page reads its query string as the client sent it, so the page calls your function itself to translate the names. See [Translating query parameters](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#translating-query-parameters).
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

`byLanguage()` can also add paths that redirect to the visitor's language: `/` with its `root` option, and paths such as `/auto/about` with `auto`. See [Redirecting to the visitor's language](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#redirecting-to-the-visitors-language) for the options.

- **The server responds to such a path**, with a redirect to the page's address in the language of the request's `Accept-Language` header. A link to the path loads a document.
- **Such a path can't be prerendered**, because its response is a redirect. A [static site](static-sites.md) has no server to choose the language.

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

- **`language`** receives the request context and the page's languages. When it returns one of them, a redirecting path goes to the page in that language. See [A language that the visitor chose earlier](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#a-language-that-the-visitor-chose-earlier).
- **`use`** receives an address and its route, and returns a chain whose hooks run for requests for that address only. It's called with the page's address for the page and for its data, so a guard in the chain protects both. See [Hooks and meta for one address](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md#hooks-and-meta-for-one-address).
- **A chain that `use` returns doesn't run for a prerendered page**, which is a file, or for a mutation or a query, whose paths aren't localized. A layout's `serverHooks` run for mutations and queries.
- **The options can require what the app's [`context`](app-context.md) adds**, as `ctx.cookie` here. When the context doesn't provide it, the generated routes don't compile.
- **Only the server imports the module.** It must not import the generated routes. `localized` requires `addresses`, and `spa` doesn't support it.
- `localized` can also be a string, which names a module whose default export has the options.
