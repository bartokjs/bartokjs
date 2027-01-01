# Bartok Pages for Preact

`@bartokjs/preact` is the [Preact](https://preactjs.com) renderer for [Bartok Pages](https://github.com/bartokjs/bartokjs/tree/main/packages/pages), a metaframework built on top of Bartok and Vite. It renders the pages on the server, hydrates them in the browser, and exports the components and the hooks that pages use.

```sh
npm install bartokjs @bartokjs/pages @bartokjs/preact preact
npm install -D vite @preact/preset-vite vavite
```

```ts
// vite.config.ts
import { pages } from "@bartokjs/preact/vite";

// A page or a component
import { Link, useLocation } from "@bartokjs/preact";
```

See [Setup](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/setup.md) in Bartok Pages' documentation for a complete app, which is written for React there. Three things differ with Preact:

- **The Vite config** has Preact's preset and this package's `pages()`:

  ```ts
  // vite.config.ts
  import { pages } from "@bartokjs/preact/vite";
  import preact from "@preact/preset-vite";
  import { vavite } from "vavite";
  import { defineConfig } from "vite";

  export default defineConfig({
    plugins: [preact(), pages(), vavite()],
  });
  ```

- **`tsconfig.json`** needs `"jsxImportSource": "preact"` beside `"jsx": "react-jsx"`.
- **The components and the hooks** come from `@bartokjs/preact`.

The server entry, the browser entry, and the pages are the same as with React.

## Components and hooks

`@bartokjs/preact` exports:

- `Link` is a link that navigates to a page of the app without a full page load. It renders an `<a>` and accepts the props of an `<a>`, and these:
  - `replace`: with `true`, the navigation replaces the current history entry, where it otherwise adds one.
  - `scroll`: with `false`, the page keeps its scroll position and the focus. That's for a change that the visitor sees as a change within one page, such as a tab or a filter. Otherwise, the new page is at its top, or at the element that the URL's fragment names.
  - `prefetch`: when the page's modules are prefetched, before a click. The default is `"hover"`.
    - `"eager"`: as soon as the link is in the document.
    - `"viewport"`: when the link first enters the viewport.
    - `"idle"`: when the link is in the viewport and the browser is idle. It falls back to `"hover"` in a browser without `requestIdleCallback()`.
    - `"hover"`: when the pointer enters the link, when the link is touched, or when it receives the focus.
    - `"tap"`: when a click or a touch begins.
    - `"never"`: not before the click.
  - `preload`: whether the page's data is requested from the server at the same time. The default is `false`. The data is kept for ten seconds, and for one URL at a time. A `clientLoad` or a `load` doesn't run before the navigation.

  A navigation to a page whose modules are already loaded only sends a request if the page has data on the server. So a page without server data that was prefetched opens without a network connection.

  The link sets `aria-current="page"` when it links to the page that's shown, and `data-pending` while the page that it links to is being navigated to.

- `LinkContainer` is a `<div>` for HTML that isn't written with `Link`. Inside it, a plain link to one of the app's pages navigates without a full page load, by the same rules as a `Link`. It accepts `replace`, `scroll`, `prefetch` (`"hover"`, `"tap"`, or `"never"`), and `preload`. For HTML from the server, such as rendered Markdown or an article from a CMS, use `Markup`, which is a `LinkContainer` too.
- `Markup` is a `<div>` that shows the HTML of a `markup()` value, which a load function returned: `<Markup value={props.body} />`. A server-rendered document contains the HTML once, in this element, and the page's data doesn't repeat it. It accepts the props of a `LinkContainer`, and handles the links in the HTML the same way. See [HTML in a page's data](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/html-in-a-pages-data.md) for the details.
- `ClientOnly` renders its children in the browser only: `<ClientOnly fallback={<p>Loading…</p>}><Map /></ClientOnly>`. The server renders `fallback` in their place, and the browser renders the children after it has hydrated the page. With the `suspense` option, it's also a `<Suspense>` boundary with the same fallback; see [Suspense](#suspense). The children can be a function, which is called in the browser alone. See [Rendering a part of a page in the browser only](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/rendering-modes.md#rendering-a-part-of-a-page-in-the-browser-only) for the details.
- A `<noscript>` with elements inside logs a hydration mismatch in development, with `preact/debug`: A browser that runs scripts has a `<noscript>`'s content as text, and Preact finds no elements to hydrate there. Render the content on the server only: `<noscript>{typeof document === "undefined" && <Links />}</noscript>`. With `preact/compat` loaded, Preact doesn't render a `<noscript>`'s content in the browser, as React doesn't, and nothing is logged.
- `useLocation()` returns `current`, the URL of the component's page, and `pending`, the URL of the page that's being navigated to. `current` is the page's own URL from the page's first render on. It also returns `rendered`, the URL that the page was rendered for. `rendered` differs from `current` after a rewrite on the server, where it has the rewrite's target, and in a prerendered document that the host sends at another URL, such as a static site's `404.html`. See [The URL that a page was rendered for](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/pages-and-layouts.md#the-url-that-a-page-was-rendered-for).
- `useParams()` returns the path parameters of the component's page, percent-decoded: `const { slug } = useParams<Levels["links/[slug].page"]>();` on the page `links/[slug].page.tsx`. The type parameter is a page's or a layout's type from the generated routes, and the hook returns that level's parameters, so a renamed parameter is a type error. `useParams<{ slug: string }>()` also compiles, with a type that nothing checks. Neither form checks that the component is rendered on that page.
- `usePattern()` returns the pattern of the route of the component's page, in Bartok's notation: `/links/{slug}` on the page `links/[slug].page.tsx`, at every URL of the page. A layout's component is rendered for many pages, and the pattern identifies the page that's shown. `usePattern<Pattern>()` has the type `Pattern` from the generated routes, the union of the pages' patterns. With localized routes, a language switcher passes the pattern to `site.alternates()`; see [Localized routes](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/localized-routes.md#a-language-switcher).
- `useRequestContext()` returns the context of the request that the page is rendered for, on the server: Bartok's context, with what the hooks before the page added to it. It returns `undefined` in the browser. A component passes it to a server query that it calls while it renders, `search.run(ctx, input)`, which then works on both sides. See [Calling a query on the server](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/queries.md#calling-a-query-on-the-server). `useRequestContext<Levels["layout"]["ctx"]>()` has a level's context type from the generated routes, which nothing checks.
- `useServices()` returns the app's services of the side that renders the component: the request's services on the server, and the browser's services in the browser. `useServices<Services>()` has their types, with `Services` from the generated routes. It throws outside a page. See [Services](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/services.md) for how an app creates them.
- `useNavigate()` returns a function that navigates to a URL, like a clicked `Link`. The function returns nothing, and doesn't wait for the page: `useLocation().pending` has the URL of the page that's loading. Code that isn't a component uses the navigation that `start()` returns. See [Navigating outside a component](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/navigating-outside-a-component.md) for the details.
- `useNavigationBlocker(condition)` holds back navigations to another page while `condition` is true, for a page with changes that would be lost. It returns `isBlocking`, `leave()`, and `stay()`, so that the component can ask the visitor whether to leave the page.
- `useForm(serverForm, options)` returns the props that submit a `<form>` to a server form, and the form's state. See [Server forms](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/server-forms.md) for the details.
- `useRefetch(options)` fetches the page's data again. See [Refetching a page's data](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/refetching-a-pages-data.md) for the details.

The package has no component or hook for the document's head. A page or a layout sets its title and its tags with its `head` export. See [Exports](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/pages-and-layouts.md#exports) for the details.

## The Vite plugin

`pages(options)` from `@bartokjs/preact/vite` is the Vite plugin for an app that renders its pages with Preact. It registers this package as the renderer named `"preact"`, and it includes the Vite plugins of Bartok Pages. It accepts the options of Bartok Pages, and `suspense` (see [Suspense](#suspense)).

`pages()` doesn't include Preact's Vite preset. Add `@preact/preset-vite` to the app's dev dependencies and to its plugins, before `pages()`.

The package has four more entries. `@bartokjs/preact/server` and `@bartokjs/preact/browser` are the renderer's server half and its browser half, and each exports `renderer`. `@bartokjs/preact/server-suspense` and `@bartokjs/preact/browser-suspense` are the two halves for an app with the `suspense` option. The generated routes import them, so an app's own code doesn't.

## Using libraries that are written for React

A library that imports `react` must get Preact instead, everywhere it's loaded: in the browser bundle, in the server bundle, and by the runtime itself when the bundler leaves the library external, as Vite does for a server's dependencies. A bundler alias, which Preact's Vite plugin sets, only affects what's bundled. A library that the runtime imports gets React itself, if React is installed, and its first hook fails with "Invalid hook call", because Preact renders the page.

So declare the replacement in `package.json`, which every tool reads, with Preact's `@preact/compat` package:

```json
{
  "dependencies": {
    "preact": "^11.0.0",
    "react": "npm:@preact/compat",
    "react-dom": "npm:@preact/compat"
  }
}
```

The packages that are installed as `react` and `react-dom` are then `@preact/compat`, which is `preact/compat` under another name, and everything that imports either gets it: Vite, Node, Bun, another bundler, or a library's own dependencies. A library that's written for React, like TanStack Query, then works in development and in a build, without any mention of it in Vite's configuration. `@preact/compat` has no types: Type-check with `skipLibCheck`, or add the `paths` from Preact's documentation, which make a type checker use Preact's types as React's.

When `package.json` can't declare the replacement, as in an app that's built for both renderers, add the library to `ssr.noExternal`. Vite then bundles the library, and the alias applies to it:

```ts
// vite.config.ts
export default defineConfig({
  ssr: { noExternal: ["@tanstack/react-query"] },
  // …
});
```

Add an entry for each such library, and for each of its dependencies that imports React.

## Suspense

Preact's core can't suspend, and it renders a page synchronously, to a string. An app that uses `Suspense`, `lazy`, or `use` from `preact/compat` has to set the `suspense` option:

```ts
// vite.config.ts
plugins: [preact(), pages({ suspense: true }), /* ... */],
```

The server then waits for every part (`renderToStringAsync`) and sends the page when it's complete, with Preact's markers around each part that suspended. When the browser hydrates the page, it keeps the server's HTML for a part until the part is ready in the browser too, so no fallback is shown during hydration. A client-side navigation to the page shows the fallback. Nothing is streamed. Without the option, a part that suspends on the server throws an error, and the error's message names the option.

- Each part needs a `<Suspense>` around it. The server works without one, because Preact waits for the part anyway. The browser doesn't work without one: In development, Preact reports `Missing Suspense` there, and the page isn't hydrated.
- A promise that's created during rendering is created again on every render. Create it outside the component, or in a component above the `<Suspense>`.
- `ClientOnly` is a `<Suspense>` boundary with this option: A child that suspends shows the `fallback` of the `ClientOnly` around it. Without the option, `ClientOnly` doesn't load `preact/compat`, and a child that suspends needs a `<Suspense>` of its own inside it.

## Requirements

Preact, Bartok Pages, and Vite are peer dependencies, so an app has one copy of each.

## The package's source

See [`src/readme.md`](https://github.com/bartokjs/bartokjs/blob/main/packages/preact/src/readme.md) for a description of the modules, if you want to read or change the package's source.

See [the changelog](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/CHANGELOG.md) for each version's changes, with the breaking changes first. Read it before you upgrade. All of Bartok's packages have the same version and one changelog, which the `bartokjs` package includes: `node_modules/bartokjs/CHANGELOG.md` in an app.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartokjs/graphs/contributors).
