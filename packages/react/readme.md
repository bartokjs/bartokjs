# Bartok Pages for React

[React](https://react.dev) as the renderer of [Bartok Pages](../pages): what renders the pages on the server and takes them over in the browser, and what a page of React imports.

```ts
// vite.config.ts
import { reactRenderer } from "@bartokjs/react/vite";

// A page or a component
import { Link, useLocation } from "@bartokjs/react";
```

- `@bartokjs/react`: `Link`, `LinkContainer` (a `<div>` whose links go to the app's pages without loading a document, whoever wrote them: for HTML from a CMS or from Markdown, given as `dangerouslySetInnerHTML`; it takes `replace`, `scroll`, `prefetch` (`"hover"`, `"tap"` or `"never"`) and `preload` as a `Link` does, and follows a click by a `Link`'s rules), `useLocation()` (`current` is the URL of the page that the component is on, from the page's first render, and `pending` that of the page on its way), `useNavigate()`, `useNavigationBlocker(condition)`, `useForm(serverForm, options)` for a form that is sent to a server form, and `useRefetch(options)` for the page's data asked for again (see the pages' readme for both). The head of a page is not here: a page or a layout exports it (`head`, see the pages' readme).
- `@bartokjs/react/server` and `/browser`: the two halves of the renderer, each exporting `renderer`. The written routes import them; an app does not.
- `@bartokjs/react/vite`: `reactRenderer(options)`, which brings React's own plugin for Vite and gives the two modules under the name `"react"`.

## What waits

A page is sent as a stream (`renderToReadableStream`).

- What is outside every `<Suspense>` is waited for: the document is sent when it is there, with its status, and a page that throws there is an error of the server.
- What is inside a `<Suspense>` is sent when it is there, after its fallback. The document's head is whole before that: it is made of the page's data, and of nothing that is rendered. What throws there is logged on the server, and the browser renders that part itself.
- The browser takes over what is outside every `<Suspense>` as soon as that is there, without waiting for the rest: a button there works while a part of the page is still on its way, and keeps what it has when the part comes. (`bootstrapModules`: React writes the script of the browser's entry after the first part.)
- In the browser a navigation is a transition: a page that waits outside every `<Suspense>` leaves the page before it on the screen until it is there, and a link to it says `data-pending` meanwhile.

A page that may not be a stream (`stream: false` in the `renderOptions` that a page or a layout exports, for a crawler) is sent when all of it is there (`allReady`): nothing in it waits, and no script moves a part into its place. What throws inside a `<Suspense>` is as it is in a stream: logged on the server, and sent as the fallback in that place, for the browser to render the part itself. A reader that runs no scripts has the fallback there. With `failOnSuspenseError: true` beside `stream: false` it fails the page, as an error of the server, so that nobody keeps a fallback: `RenderOptions` of this package has it, besides what the pages know.

React sends no fallback for a `<Suspense>` that has no element around it, and holds the page until its content is there. A layout with an element of its own is enough.

Built, the server has whichever React `NODE_ENV` names when it starts: without `NODE_ENV=production` it is the one for development, which is slower and says more. So the command that starts the server says it, with `cross-env` where the command is to run in the shells of Windows too:

```json
{
  "scripts": {
    "start": "cross-env NODE_ENV=production node dist/server/entry.server.js"
  }
}
```

A server that has React in its bundle (a worker, which has no `process`) is built with it said: `define: { "process.env.NODE_ENV": '"production"' }` for the server's environment in Vite's configuration, unless the platform's plugin for Vite does that.

## What is in `src/`

`nest.ts` (the parts as one element), `server.ts` and `browser.ts` (the two halves, each exporting `renderer`), `context.ts`, `link.tsx` and `link-container.tsx` (what a page imports, through `index.ts`), and `vite.ts`: `reactRenderer()`, which also names React's preamble for fast refresh (`@vitejs/plugin-react/preamble`) as what the browser's written routes import first. In development `browser.ts` also tells React's fast refresh (through `window.__getReactRefreshIgnoredExports`, which Vite's plugin for React asks) not to give a page or a layout up for its exports that are no components (`common`, `head`, `boundaryHead`): the pages bring an edit of those to the screen themselves. `browser.ts` has an error boundary around each part of a page, which tells the pages of what the part threw while it was rendered: they show the level's `Boundary` then. React says such an error in the console too, as it does for any error boundary, so it is there twice.

It is checked and tested against the core's source beside it, not its build: `paths` in `tsconfig.json` (the build uses `tsconfig.build.json`, without them) and aliases in `vitest.config.ts`. React, React DOM and the core are peers, of which an app has one each. It takes React 19: `use()`, and `ref` as a prop of `Link`.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartok/graphs/contributors).
