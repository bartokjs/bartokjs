# Bartok Pages for Preact

[Preact](https://preactjs.com) as the renderer of [Bartok Pages](../pages): what renders the pages on the server and takes them over in the browser, and what a page of Preact imports.

```ts
// vite.config.ts
import { preactRenderer } from "@bartokjs/preact/vite";

// A page or a component
import { Link, useLocation } from "@bartokjs/preact";
```

- `@bartokjs/preact`: `Link`, `LinkContainer` (a `<div>` whose links go to the app's pages without loading a document, whoever wrote them: for HTML from a CMS or from Markdown, given as `dangerouslySetInnerHTML`; it takes `replace`, `scroll`, `prefetch` (`"hover"`, `"tap"` or `"never"`) and `preload` as a `Link` does, and follows a click by a `Link`'s rules), `useLocation()` (`current` is the URL of the page that the component is on, from the page's first render, and `pending` that of the page on its way), `useNavigate()`, `useNavigationBlocker(condition)`, `useForm(serverForm, options)` for a form that is sent to a server form, and `useRefetch(options)` for the page's data asked for again (see the pages' readme for both). The head of a page is not here: a page or a layout exports it (`head`, see the pages' readme).
- `@bartokjs/preact/server` and `/browser`: the two halves of the renderer, each exporting `renderer`. The written routes import them; an app does not.
- `@bartokjs/preact/server-suspense`: the server's half for pages with parts that wait, which the written routes import in the place of `/server` when the plugin is told so.
- `@bartokjs/preact/vite`: `preactRenderer(options)`, which brings Preact's own plugins for Vite and gives the two modules under the name `"preact"`. Its options are those of Preact's plugin, and `suspense`.

## Libraries that are written for React

A library that imports `react` is to be given Preact in its place wherever it is loaded: in the browser's bundle, in the server's, and by the runtime itself, where the bundler left the library outside (Vite does for a server's dependencies). An alias of the bundler's, which Preact's plugin for Vite sets, reaches what is bundled and nothing else: a library that the runtime imports is given React itself, if it is installed, and its first hook fails ("Invalid hook call"), since what renders is Preact.

So it is said where everything looks, in `package.json`, with the package that Preact has for it:

```json
{
  "dependencies": {
    "preact": "^11.0.0",
    "react": "npm:@preact/compat",
    "react-dom": "npm:@preact/compat"
  }
}
```

What is installed as `react` and `react-dom` is then `@preact/compat`, which is `preact/compat` by another name, and whatever asks for either gets it: Vite, Node, Bun, another bundler, a library's own dependencies. This was tried with TanStack Query in an app outside this repository, installed from the packages as they are packed: in development and built, with nothing said of the library in Vite's configuration. `@preact/compat` has no types; the type check passed there with `skipLibCheck`, and Preact's documentation has the `paths` for a checker that is to see Preact's types as React's.

Where `package.json` cannot say it, as in an app that is built for both (the test app of this repository, `tests/pages`), the library is named as one that Vite does not leave outside, and the alias reaches it:

```ts
// vite.config.ts
export default defineConfig({
  ssr: { noExternal: ["@tanstack/react-query"] },
  // …
});
```

That is one line for each such library, and for those that they bring.

## Parts that wait

Preact by itself has nothing that waits, and a page is rendered at once, as a string. An app that uses the `Suspense`, `lazy` or `use` of `preact/compat` says so:

```ts
// vite.config.ts
plugins: [preactRenderer({ suspense: true }), /* ... */],
```

The server then waits for every part (`renderToStringAsync`) and sends the page when all of it is there, with Preact's marks around each part that waited. When the browser takes the page over it keeps what the server wrote of a part until it has the part too, so no fallback is shown then; one is when the page is gone to without loading a document. Nothing is streamed. Without the option a part that waits on the server is an error, which names the option.

- Each part needs a `<Suspense>` around it. The server does not mind one without (Preact waits for it all the same), but the browser does: Preact says `Missing Suspense` there in development, and the page is not taken over.
- A promise that is made while rendering is made again each time: keep it outside the component, or in one above the `<Suspense>`.

In `src/`: `nest.ts` (the parts as one element), `server.ts` and `browser.ts` (the two halves, each exporting `renderer`), `server-suspense.ts` (the server's half that waits), `context.ts`, `link.tsx` and `link-container.tsx` (what a page imports, through `index.ts`: `Link`, `useLocation()`, `useNavigate()`, `useNavigationBlocker(condition)`), and `vite.ts`: `preactRenderer()`, which brings Preact's plugins for Vite and gives the two modules under the name `"preact"`. `browser.ts` has an error boundary around each part of a page, which tells the pages of what the part threw while it was rendered: they show the level's `Boundary` then.

It is checked and tested against the core's source beside it, not its build: `paths` in `tsconfig.json` (the build uses `tsconfig.build.json`, without them) and aliases in `vitest.config.ts`. Preact and the core are peers, of which an app has one each; `Suspense` is still of `preact/compat` alone, and nothing here imports it but the tests.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartok/graphs/contributors).
