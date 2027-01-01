# Bartok Pages for React

`@bartokjs/react` is the [React](https://react.dev) renderer for [Bartok Pages](https://github.com/bartokjs/bartokjs/tree/main/packages/pages), a metaframework built on top of Bartok and Vite. It renders the pages on the server as a stream, hydrates them in the browser, and exports the components and the hooks that pages use.

```sh
npm install bartokjs @bartokjs/pages @bartokjs/react react react-dom
npm install -D vite @vitejs/plugin-react vavite
```

```ts
// vite.config.ts
import { pages } from "@bartokjs/react/vite";

// A page or a component
import { Link, useLocation } from "@bartokjs/react";
```

See [Setup](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/setup.md) in Bartok Pages' documentation for a complete app.

## Components and hooks

`@bartokjs/react` exports:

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
- `ClientOnly` renders its children in the browser only: `<ClientOnly fallback={<p>Loading…</p>}><Map /></ClientOnly>`. The server renders `fallback` in their place, and the browser renders the children after it has hydrated the page. It's also a `<Suspense>` boundary with the same fallback, for a child that suspends, such as a `lazy()` component. The children can be a function, which is called in the browser alone. See [Rendering a part of a page in the browser only](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/rendering-modes.md#rendering-a-part-of-a-page-in-the-browser-only) for the details.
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

`pages(options)` from `@bartokjs/react/vite` is the Vite plugin for an app that renders its pages with React. It registers this package as the renderer named `"react"`, and it includes the Vite plugins of Bartok Pages. It accepts the options of Bartok Pages, and `preamble`.

`pages()` doesn't include React's Vite plugin. Add `@vitejs/plugin-react` to the app's dev dependencies and to its plugins, before `pages()`. So an app can upgrade Vite and React's plugin without waiting for a release of this package.

Fast refresh needs a module of React's plugin to run in the browser before any component, so the generated routes import it first. `pages()` finds React's plugin among the app's plugins and imports that plugin's module: `@vitejs/plugin-react/preamble`, or `@vitejs/plugin-react-swc/preamble`. Set the `preamble` option to a module's name to import another module, or to `false` to import none.

The package has two more entries, `@bartokjs/react/server` and `@bartokjs/react/browser`. They're the renderer's server half and its browser half, and each exports `renderer`. The generated routes import them, so an app's own code doesn't.

## Streaming and Suspense

The server sends a page as a stream (`renderToReadableStream`).

- The server waits for everything that's outside every `<Suspense>`. The document is sent when that part is ready, with its status, and a page that throws there is a server error.
- A part inside a `<Suspense>` is sent when it's ready, after its fallback. The document's head is complete before that, because it's made from the page's data, and not from anything that's rendered. An error that's thrown inside a `<Suspense>` is logged on the server, and the browser renders that part itself.
- The browser hydrates what's outside every `<Suspense>` as soon as it arrives, without waiting for the rest. A button there works while another part of the page is still on its way, and it keeps its state when that part arrives. (This is `bootstrapModules`: React writes the browser entry's script after the first part.)
- In the browser, a navigation is a transition. A page that suspends outside every `<Suspense>` leaves the previous page on the screen until it's ready, and the link to it has `data-pending` in the meantime.
- While an async transition of the app is pending, React shows no navigation. That's a function that `startTransition` was called with, or a form's `action`, which is still awaiting something. The page is shown when the transition ends. A transition can call `navigate()`, which returns nothing, and it can await `refetch()` of `useRefetch()`, which doesn't wait for the page of a redirect.

A page that must not be streamed (`stream: false` in the `renderOptions` that a page or a layout exports, for a crawler) is sent when all of it is ready (`allReady`). Nothing in it is pending, and no script moves a part into its place. An error inside a `<Suspense>` is handled as it is in a stream: It's logged on the server, and the fallback is sent in that place, so that the browser renders the part itself. A client that runs no scripts receives the fallback there. With `failOnSuspenseError: true` next to `stream: false`, such an error fails the whole page as a server error, so that no client is left with a fallback. `failOnSuspenseError` is an option of this package's `RenderOptions`, which extends the `RenderOptions` of Bartok Pages.

React sends no fallback for a `<Suspense>` that has no element around it, and it holds the page back until the content is ready. To avoid that, give the layout an element around its children.

In an app whose `Content-Security-Policy` has a nonce, the renderer passes the nonce to React (the `nonce` option of `renderToReadableStream`). React writes it on the browser entry's script, and on the inline scripts that put a later part into its place. See [Content security policy](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/content-security-policy.md) in Bartok Pages' documentation for how the app provides the nonce.

The built server loads the React build that `NODE_ENV` selects when the server starts. Without `NODE_ENV=production`, that's the development build, which is slower and logs more. So set it in the command that starts the server, with `cross-env` if the command also has to run in Windows shells:

```json
{
  "scripts": {
    "start": "cross-env NODE_ENV=production node dist/server/entry.server.js"
  }
}
```

A server that has React in its bundle (a worker, which has no `process`) has to be built with the value defined: `define: { "process.env.NODE_ENV": '"production"' }` for the server's environment in Vite's configuration, unless the platform's Vite plugin already does that.

## Errors while a page is rendered in the browser

When a page or a layout throws while it's rendered in the browser, Bartok Pages shows the level's `Boundary`. React also logs such an error to the console, as it does for any error boundary, so the error appears there twice.

## Requirements

React 19 is required, for `use()` and for `ref` as a prop of `Link`. React, React DOM, Bartok Pages, and Vite are peer dependencies, so an app has one copy of each.

## The package's source

See [`src/readme.md`](https://github.com/bartokjs/bartokjs/blob/main/packages/react/src/readme.md) for a description of the modules, if you want to read or change the package's source.

See [the changelog](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/CHANGELOG.md) for each version's changes, with the breaking changes first. Read it before you upgrade. All of Bartok's packages have the same version and one changelog, which the `bartokjs` package includes: `node_modules/bartokjs/CHANGELOG.md` in an app.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartokjs/graphs/contributors).
