# Bartok Pages for Preact

[Preact](https://preactjs.com) as the renderer of [Bartok Pages](../pages). This package renders the pages on the server and hydrates them in the browser, and it has what a Preact page imports.

```ts
// vite.config.ts
import { pages } from "@bartokjs/preact/vite";

// A page or a component
import { Link, useLocation } from "@bartokjs/preact";
```

- `@bartokjs/preact` has what a page or a component imports:
  - `Link`.
  - `LinkContainer`, a `<div>` in which links to the app's pages navigate without loading a document, no matter who wrote them. It's for HTML from a CMS or from Markdown, which you set with `dangerouslySetInnerHTML`. It takes `replace`, `scroll`, `prefetch` (`"hover"`, `"tap"`, or `"never"`), and `preload` as a `Link` does, and it handles a click by the same rules as a `Link`.
  - `useLocation()`. Its `current` is the URL of the page that the component is on, from the page's first render on, and its `pending` is the URL of the page that's being navigated to.
  - `useNavigate()` and `useNavigationBlocker(condition)`.
  - `useForm(serverForm, options)` for a form that's submitted to a server form, and `useRefetch(options)` to fetch the page's data again. The readme of Bartok Pages describes both.

  There's nothing here for the head of a page: A page or a layout exports it (`head`, see the readme of Bartok Pages).

- `@bartokjs/preact/server` and `/browser` are the two halves of the renderer, and each exports `renderer`. The generated routes import them. An app doesn't.
- `@bartokjs/preact/server-suspense` is the server half for pages with parts that suspend. The generated routes import it instead of `/server` when the plugin's `suspense` option is set.
- `@bartokjs/preact/vite` has `pages(options)`, the Vite plugin of an app whose pages are rendered with Preact. It registers the two modules as the renderer named `"preact"`, and it includes the plugins of Bartok Pages. Its options are those of Bartok Pages, and `suspense`. It doesn't include Preact's own Vite preset: Add `@preact/preset-vite` to the app's dev dependencies and to its plugins, before `pages()`.

## Libraries that are written for React

A library that imports `react` has to get Preact instead, everywhere it's loaded: in the browser bundle, in the server bundle, and by the runtime itself when the bundler leaves the library external, as Vite does for a server's dependencies. A bundler alias, which Preact's Vite plugin sets, only affects what's bundled. A library that the runtime imports gets React itself, if React is installed, and its first hook fails with "Invalid hook call", because Preact is what renders.

So declare the replacement in `package.json`, which every tool reads, with the package that Preact has for this:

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

When `package.json` can't declare it, as in an app that's built for both renderers (this repository's test app, `tests/pages`), add the library to `ssr.noExternal`. Vite then bundles the library, and the alias applies to it:

```ts
// vite.config.ts
export default defineConfig({
  ssr: { noExternal: ["@tanstack/react-query"] },
  // …
});
```

That's one entry for each such library, and for each of the libraries that it brings with it.

## Parts that wait

Preact by itself can't suspend, and it renders a page synchronously, to a string. An app that uses `Suspense`, `lazy`, or `use` from `preact/compat` has to set the `suspense` option:

```ts
// vite.config.ts
plugins: [preact(), pages({ suspense: true }), /* ... */],
```

The server then waits for every part (`renderToStringAsync`) and sends the page when it's complete, with Preact's markers around each part that suspended. When the browser hydrates the page, it keeps the server's HTML for a part until the part is ready in the browser too, so no fallback is shown during hydration. A fallback is shown when the page is reached by a navigation that doesn't load a document. Nothing is streamed. Without the option, a part that suspends on the server throws an error, and the error's message names the option.

- Each part needs a `<Suspense>` around it. The server works without one, because Preact waits for the part anyway. The browser doesn't: In development, Preact reports `Missing Suspense` there, and the page isn't hydrated.
- A promise that's created during rendering is created again on every render. Create it outside the component, or in a component above the `<Suspense>`.

The files in `src/` are `nest.ts` (the parts as one element), `server.ts` and `browser.ts` (the two halves, each exporting `renderer`), `server-suspense.ts` (the server half that waits for the parts that suspend), `context.ts`, `link.tsx`, and `link-container.tsx` (what a page imports through `index.ts`: `Link`, `useLocation()`, `useNavigate()`, `useNavigationBlocker(condition)`), and `vite.ts`, which has `pages()`. `browser.ts` puts an error boundary around each part of a page. The boundary tells Bartok Pages about an error that the part threw while it was rendered, and Bartok Pages then shows the level's `Boundary`.

The package is type-checked and tested against the core's source next to it, and not against its build, through `paths` in `tsconfig.json` (the build uses `tsconfig.build.json`, which doesn't have them) and aliases in `vitest.config.ts`. Preact and the core are peer dependencies, so an app has one copy of each. `Suspense` is still only in `preact/compat`, and nothing here imports it except the tests.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartokjs/graphs/contributors).
