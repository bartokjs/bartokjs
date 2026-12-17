# Bartok Pages for React

[React](https://react.dev) as the renderer of [Bartok Pages](../pages): what renders the pages on the server and takes them over in the browser, and what a page of React imports.

```ts
// vite.config.ts
import { reactRenderer } from "@bartokjs/react/vite";

// A page or a component
import { Link, useHead, useLocation } from "@bartokjs/react";
```

- `@bartokjs/react`: `Link`, `useLocation()`, `useNavigate()`, `useNavigationBlocker(condition)`, `useHead(props)` and `<Head>`.
- `@bartokjs/react/server` and `/browser`: the two halves of the renderer, each exporting `renderer`. The written routes import them; an app does not.
- `@bartokjs/react/vite`: `reactRenderer(options)`, which brings React's own plugin for Vite and gives the two modules under the name `"react"`.

## What waits

A page is sent as a stream (`renderToReadableStream`).

- What is outside every `<Suspense>` is waited for: the document is sent when it is there, with its status and its head, and a page that throws there is an error of the server.
- What is inside a `<Suspense>` is sent when it is there, after its fallback. What it says of the head (`useHead`) is not in the document, which was sent by then: the browser's head has it once the page is hydrated. What throws there is logged on the server, and the browser renders that part itself.
- In the browser a navigation is a transition: a page that waits outside every `<Suspense>` leaves the page before it on the screen until it is there, and a link to it says `data-pending` meanwhile.

A page that may not be a stream (`renderOptions` in the context with `stream: false`, which a hook puts there, for a crawler) is sent when all of it is there (`allReady`): nothing in it is a fallback, no script moves a part into its place, and the document's head has what the parts inside a `<Suspense>` said too. What throws inside a `<Suspense>` is an error of the server there, as what throws outside one is: such a reader may run no scripts, so nobody would render that part.

React sends no fallback for a `<Suspense>` that has no element around it, and holds the page until its content is there. A layout with an element of its own is enough.

Built, the server has whichever React `NODE_ENV` names when it starts: without `NODE_ENV=production` it is the one for development.

## What is in `src/`

`nest.ts` (the parts as one element), `server.ts` and `browser.ts` (the two halves, each exporting `renderer`), `context.ts` and `link.tsx` (what a page imports, through `index.ts`), and `vite.ts`: `reactRenderer()`, which also names React's preamble for fast refresh (`@vitejs/plugin-react/preamble`) as what the browser's written routes import first.

It is checked and tested against the core's source beside it, not its build: `paths` in `tsconfig.json` (the build uses `tsconfig.build.json`, without them) and aliases in `vitest.config.ts`. React, React DOM and the core are peers, of which an app has one each. It takes React 19: `use()`, and `ref` as a prop of `Link`.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartok/graphs/contributors).
