# Bartok Pages for React

[React](https://react.dev) as the renderer of [Bartok Pages](../pages). This package renders the pages on the server and hydrates them in the browser, and it has what a React page imports.

```ts
// vite.config.ts
import { pages } from "@bartokjs/react/vite";

// A page or a component
import { Link, useLocation } from "@bartokjs/react";
```

- `@bartokjs/react` has what a page or a component imports:
  - `Link`.
  - `LinkContainer`, a `<div>` in which links to the app's pages navigate without loading a document, no matter who wrote them. It's for HTML from a CMS or from Markdown, which you set with `dangerouslySetInnerHTML`. It takes `replace`, `scroll`, `prefetch` (`"hover"`, `"tap"`, or `"never"`), and `preload` as a `Link` does, and it handles a click by the same rules as a `Link`.
  - `useLocation()`. Its `current` is the URL of the page that the component is on, from the page's first render on, and its `pending` is the URL of the page that's being navigated to.
  - `useNavigate()` and `useNavigationBlocker(condition)`.
  - `useForm(serverForm, options)` for a form that's submitted to a server form, and `useRefetch(options)` to fetch the page's data again. The readme of Bartok Pages describes both.

  There's nothing here for the head of a page: A page or a layout exports it (`head`, see the readme of Bartok Pages).

- `@bartokjs/react/server` and `/browser` are the two halves of the renderer, and each exports `renderer`. The generated routes import them. An app doesn't.
- `@bartokjs/react/vite` has `pages(options)`, the Vite plugin of an app whose pages are rendered with React. It registers the two modules as the renderer named `"react"`, and it includes the plugins of Bartok Pages. Its options are those of Bartok Pages, and `preamble`. It doesn't include React's own Vite plugin: Add `@vitejs/plugin-react` to the app's dev dependencies and to its plugins, before `pages()`. So an app upgrades Vite and React's plugin without waiting for a release of this package.

  Fast refresh needs a module of React's plugin to run in the browser before any component, and the generated routes import it first. `pages()` finds React's plugin among the app's plugins and names that module: `@vitejs/plugin-react/preamble`, or `@vitejs/plugin-react-swc/preamble`. The `preamble` option names another module, and `preamble: false` imports none.

## What waits

A page is sent as a stream (`renderToReadableStream`).

- The server waits for everything that's outside every `<Suspense>`. The document is sent when that part is ready, with its status, and a page that throws there is a server error.
- A part inside a `<Suspense>` is sent when it's ready, after its fallback. The document's head is complete before that, because it's made from the page's data, and not from anything that's rendered. An error that's thrown inside a `<Suspense>` is logged on the server, and the browser renders that part itself.
- The browser hydrates what's outside every `<Suspense>` as soon as it arrives, without waiting for the rest. A button there works while another part of the page is still on its way, and it keeps its state when that part arrives. (This is `bootstrapModules`: React writes the script of the browser's entry after the first part.)
- In the browser, a navigation is a transition. A page that suspends outside every `<Suspense>` leaves the previous page on the screen until it's ready, and the link to it has `data-pending` in the meantime.

A page that must not be streamed (`stream: false` in the `renderOptions` that a page or a layout exports, for a crawler) is sent when all of it is ready (`allReady`). Nothing in it is pending, and no script moves a part into its place. An error inside a `<Suspense>` is handled as it is in a stream: It's logged on the server, and the fallback is sent in that place, so that the browser renders the part itself. A client that runs no scripts gets the fallback there. With `failOnSuspenseError: true` next to `stream: false`, such an error fails the whole page as a server error, so that no client is left with a fallback. `failOnSuspenseError` is in this package's `RenderOptions`, in addition to the options that Bartok Pages has.

React sends no fallback for a `<Suspense>` that has no element around it, and it holds the page back until the content is ready. A layout that has an element of its own is enough to avoid that.

The built server loads the React build that `NODE_ENV` selects when the server starts. Without `NODE_ENV=production`, that's the development build, which is slower and logs more. So set it in the command that starts the server, with `cross-env` if the command also has to run in Windows shells:

```json
{
  "scripts": {
    "start": "cross-env NODE_ENV=production node dist/server/entry.server.js"
  }
}
```

A server that has React in its bundle (a worker, which has no `process`) has to be built with the value defined: `define: { "process.env.NODE_ENV": '"production"' }` for the server's environment in Vite's configuration, unless the platform's Vite plugin already does that.

## What is in `src/`

`nest.ts` (the parts as one element), `server.ts` and `browser.ts` (the two halves, each exporting `renderer`), `context.ts`, `link.tsx`, and `link-container.tsx` (what a page imports through `index.ts`), and `vite.ts`, which has `pages()`. `pages()` also names the preamble of React's fast refresh as the first import of the browser's generated routes. It reads the names of the app's plugins after Vite resolves the config, so it knows which of React's plugins the app has.

In development, `browser.ts` also tells React's fast refresh not to invalidate a page or a layout because of its exports that aren't components (`common`, `head`, `boundaryHead`). It does that through `window.__getReactRefreshIgnoredExports`, which React's Vite plugin calls. Bartok Pages applies an edit of those exports to the screen itself.

`browser.ts` puts an error boundary around each part of a page. The boundary tells Bartok Pages about an error that the part threw while it was rendered, and Bartok Pages then shows the level's `Boundary`. React logs such an error to the console too, as it does for any error boundary, so the error appears there twice.

The package is type-checked and tested against the core's source next to it, and not against its build, through `paths` in `tsconfig.json` (the build uses `tsconfig.build.json`, which doesn't have them) and aliases in `vitest.config.ts`. React, React DOM, and the core are peer dependencies, so an app has one copy of each. It requires React 19, for `use()` and for `ref` as a prop of `Link`.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartokjs/graphs/contributors).
