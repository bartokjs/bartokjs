# Bartok Pages for Preact

[Preact](https://preactjs.com) as the renderer of [Bartok Pages](../pages): what renders the pages on the server and takes them over in the browser, and what a page of Preact imports.

```ts
// vite.config.ts
import { preactRenderer } from "@bartokjs/pages-preact/vite";

// A page or a component
import { Link, useHead, useLocation } from "@bartokjs/pages-preact";
```

- `@bartokjs/pages-preact`: `Link`, `useLocation()`, `useNavigate()`, `useNavigationBlocker(condition)`, `useHead(props)` and `<Head>`.
- `@bartokjs/pages-preact/server` and `/browser`: the two halves of the renderer, each exporting `renderer`. The written routes import them; an app does not.
- `@bartokjs/pages-preact/vite`: `preactRenderer(options)`, which brings Preact's own plugins for Vite and gives the two modules under the name `"preact"`.

In `src/`: `nest.ts` (the parts as one element), `server.ts` and `browser.ts` (the two halves, each exporting `renderer`), `context.ts` and `link.tsx` (what a page imports, through `index.ts`: `Link`, `useLocation()`, `useNavigate()`, `useNavigationBlocker(condition)`, `useHead(props)` and `<Head>`), and `vite.ts`: `preactRenderer()`, which brings Preact's plugins for Vite and gives the two modules under the name `"preact"`.

It is checked and tested against the core's source beside it, not its build: `paths` in `tsconfig.json` (the build uses `tsconfig.build.json`, without them) and aliases in `vitest.config.ts`. Preact and the core are peers, of which an app has one each; `Suspense` is still of `preact/compat` alone, and nothing here uses it.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartok/graphs/contributors).
