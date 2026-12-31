# Single-page apps

`pages({ spa: true })` builds the app as a single-page app (SPA), with no server. Vite's own `index.html` is the document of every page, as in any Vite app, and the browser renders every page. The build is a folder of files for a static file host. There's no server entry, and no plugin that runs one:

```ts
// vite.config.ts
import { pages } from "@bartokjs/react/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), pages({ spa: true })],
});
```

```html
<!-- index.html -->
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>My app</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/entry.client.tsx"></script>
  </body>
</html>
```

The packages are the same as in [Setup](setup.md), without vavite, and the browser entry is the same too. See [the `pages-spa` example](https://github.com/bartokjs/bartokjs/tree/latest/examples/pages-spa) for a whole app. `vite` starts Vite's development server, and `vite build` writes the site to `dist`.

- **Every page is client-rendered.** A level loads its data in `clientLoad` or in `load`, and a layout guards its pages in `clientBeforeLoad` or in `beforeLoad`; see [Loading data in the browser](loading-data-in-the-browser.md) and [Loading data on both sides](loading-data-on-both-sides.md). Both kinds of load function can set common data for a layout above them, with `loaded(props, { common })`. The build fails for anything that needs a server: `serverLoad`, `serverBeforeLoad`, `serverHooks`, or `renderOptions` in a page or a layout, a server form, a mutation, or a query, and a `mode` that's anything but `"client"` or `"none"`.
- **Every page has the same document.** The browser finds the page by its path, runs its load functions, renders it, and then updates the head to what the page's levels declare.
- **The head of `index.html` is the page's head.** The plugin adds the head's end marker (`<meta name="bartok-pages-head-end">`) at the end of the head that `index.html` has, so the title and the tags there are part of the managed head: A page's `title` replaces the title of `index.html`. A tag that's after the marker, such as the tags that Vite adds for the build, is left alone. Vite's `transformIndexHtml` hooks run for `index.html`, so a plugin that adds tags to it works.
- **A script that must run before the first paint**, like the dark mode script of [Running a script before the first paint](running-a-script-before-the-first-paint.md), goes into the head of `index.html`.
- **The host must send `index.html` for every path that has no file.** This is called a fallback or a rewrite. Vite's development server and `vite preview` do it. On Cloudflare Workers, set the static assets' `not_found_handling` to `"single-page-application"`; see [Single Page Application (SPA)](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/) for the configuration. On Netlify, add the line `/* /index.html 200` to a `_redirects` file in the `public` folder; see [History pushState and single-page apps](https://docs.netlify.com/routing/redirects/rewrites-proxies/#history-pushstate-and-single-page-apps). Without a fallback, only `/` has a page, and a reload anywhere else receives the host's 404.
- **A load function and a before-load function can return `NO_MATCH` and `rewrite()`**, as they can in an app with a server: The browser shows the next page that matches the URL, or the page at another path. See [Declining a page and rewriting in the browser](loading-data-in-the-browser.md#declining-a-page-and-rewriting-in-the-browser).
- **A path that no page matches** shows the catch-all page, if the app has one (`[...notFound].page.tsx`), and the renderer's plain boundary with the status 404 otherwise. The host sets the document's own status, which is 200 with a fallback.
- **`src/routes.gen.ts` is still generated**, because the pages and the layouts import their types from it (`Levels`). Nothing imports it at run time, so it isn't in the build.
- **`pages()` sets less of Vite's config.** It sets `appType` to `"spa"`, which makes Vite serve `index.html`, and `build.assetsDir` to `_app/assets`. It sets no input and no output folder: Vite builds `index.html` into `dist`, as usual. `spa` doesn't support `prerender` and `clientEntry`.
