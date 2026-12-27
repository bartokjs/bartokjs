# Coming from a Vite single-page app

An app that was built with Vite and a client-side router changes in these places:

- **`index.html` is gone**, unless the app stays a single-page app; see [Single-page apps](single-page-apps.md). The server writes each page's document. The tags that `index.html` had for every page go into the root layout's `head`: links and other tags in `elements`, and the language in `htmlAttributes`. CSS that must apply before the style sheets load is a `style` element there. A layout needs no component for this:

  ```tsx
  // src/routes/layout.tsx
  import type { Levels } from "../routes.gen.ts";
  import "./global.css";

  export const head: Levels["layout"]["head"] = {
    htmlAttributes: { lang: "en" },
    elements: [
      { tagName: "link", rel: "icon", href: "/favicon.svg" },
      { tagName: "style", textContent: "html { background: #000; }" },
    ],
  };
  ```

- **The root element is `<div id="root">`.** CSS that selected another element, such as `#app`, must select `#root`.
- **A plain `<a>` loads a document.** Some routers, such as preact-iso, navigate in the browser for every link on the page. Bartok Pages does that for the renderer's `Link`, and for the links inside a `LinkContainer`. A link that wasn't converted still works, with a full page load, so everything that the app kept in memory is lost on it.
- **`useParams()` comes from the renderer** (`@bartokjs/react` or `@bartokjs/preact`), and returns the path parameters of the component's page. A load function has them in its argument. See [Loading data in the browser](loading-data-in-the-browser.md).
- **The browser entry has more in it than a client-side router.** Bartok Pages' client is in the entry chunk with the UI library. It navigates, loads the pages' data, updates the head, and submits forms. For a small app with Preact, the entry chunk is about 50 KB, and 19 KB with gzip: Preact is about 14 KB of the 50, and Bartok Pages about 26 KB. Each page and each layout is a chunk of its own. The entry chunk also has the list of the app's pages, so it grows with the app, by about 0.3 to 0.4 KB for each page.
- **A layout stays mounted** while the visitor navigates between its pages. State that must survive a navigation between pages belongs in a layout's component.
- **An object that lives as long as the tab**, such as a Web Worker or an audio context, goes into a client-only file: `engine.client.ts`. The server doesn't run or build that file, so it can use `window` at its top level. Every export of the file is `undefined` on the server, so use them in effects and in event handlers only, which the server doesn't run. A value that the server renders too, such as the object's initial state, must be in a module without `.client.` in its name. See [Server-only and client-only files](server-only-and-client-only-files.md).
- **`vite build` builds the client and the server.** `pages()` sets Vite's `builder` option, which is what `vite build --app` does. A single-page app (`spa: true`) only has the client build.
- **The client build is in `dist/client`**, and not in `dist`. A deploy script that uploaded `dist` must upload `dist/client`. The build doesn't delete the files that an earlier build left in `dist` itself.
