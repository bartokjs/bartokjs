# Static sites

An app whose pages are all prerendered can be deployed to a static file host, with no server at run time. `dist/client` is the complete site: the prerendered pages, their data files, the scripts and style sheets, and the `public` folder's files.

```ts
// vite.config.ts
pages({
  prerender: {
    paths: (routes) => [
      // Every page without a path parameter.
      ...routes
        .map((route) => route.pattern)
        .filter((pattern) => !pattern.includes("{")),
      ...slugs.map((slug) => `/links/${slug}`),
    ],
    notFound: true,
    redirectsFile: true,
  },
});
```

- **The app still needs a server entry.** The build starts the built server to request the pages, and nothing runs the server after the build. The server entry from [Setup](setup.md) works unchanged. `staticFiles()` is optional in it, because the host serves the files. A copy of [`examples/pages-node`](https://github.com/bartokjs/bartokjs/tree/latest/examples/pages-node) also has a `start` script and the `cross-env` package for running the built server. A static site needs neither.
- **Every page must be in `paths`,** and a page with a parameter in its path must be there once for each value. A path that isn't in the list has no file, so the host can't serve the page at its URL. The function above returns the pattern of each page without a parameter, which is that page's path, so a new page is prerendered without a change to the config. With [localized routes](localized-routes.md#on-a-static-site), a page's paths are its addresses, and the function is another. Vite's config can import the module that has a parameter's values, as `slugs` above.
- **A `serverLoad` runs when the app is built.** Its data is in the page's file and in the page's data file. A `load` runs when the app is built too, for the page's file, and in the browser for a navigation; see [Loading data on both sides](loading-data-on-both-sides.md). Server forms, mutations, and queries need a server, so they don't work on a static site.
- **Pages can be hydrated or client-rendered.** By default, a page's file has the HTML that the server rendered. With `mode: () => "client"`, every file is a shell, and the browser renders the page; see [Rendering modes](rendering-modes.md).
- **`notFound: true` writes `404.html`.** The build requests `/404` and writes the response as `404.html`. The response must be an HTML document, with the status 404 or 200. Add a catch-all page at the root, `[...notFound].page.tsx`, to respond at that path, or name a page's path with `notFound: "/not-found"`. Hosts such as [Cloudflare Pages](https://developers.cloudflare.com/pages/configuration/serving-pages/) and [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-custom-404-page-for-your-github-pages-site) send `404.html` for a path that has no file.
- **A list of paths writes a `404.html` for each folder**: `notFound: ["/404", "/docs/404"]` writes `404.html` and `docs/404.html`. It's for a host that sends the nearest `404.html` above a path without a file, as Cloudflare does. See [A `404.html` for each language](localized-routes.md#a-404html-for-each-language) for a site in several languages.
- **With hydrated pages, `404.html` has the catch-all page as the server rendered it.** Every URL without a file shows that page. See [A 404 page on a static site](localized-routes.md#a-404-page-on-a-static-site) for a site in several languages, where one file is the 404 page of every language.
- **`useLocation().rendered` is the URL that the build requested.** The browser hydrates a page from `404.html` at another URL than the build rendered it for. `useLocation().current` is the browser's URL there, and `rendered` is `/404`, in the build and in the browser. Render from `rendered` what must match the file. See [The URL that a page was rendered for](pages-and-layouts.md#the-url-that-a-page-was-rendered-for) for the details.
- **With client-rendered pages, `404.html` is a shell,** and the browser renders the page that matches the URL that it's at: the catch-all page, or a page with a parameter (`/links/nope` matches `links/[slug].page.tsx`). That page must have no server code in any of its levels, such as a `serverLoad`. A URL without a file has no data file either, so the browser can't fetch the page's data, and it shows the renderer's plain boundary with the status 404. A page with a parameter that loads its data in a `clientLoad` must handle a value that doesn't exist.
- **A page that's rendered from `404.html` has the status 404.** A browser still shows the page, but a link preview or a monitor treats it as a missing page. For the status 200, the host needs a rewrite from the page's paths to a shell. A shell without data renders the page that matches the URL, whichever page the shell was written for.
- **`redirectsFile: true` writes the rewrites,** for a host that reads a `_redirects` file, such as Cloudflare Pages and Netlify. The build writes a shell for each client-rendered page with a path parameter, under `_app/shells`, and a line for the page in `_redirects`: `/links/:slug /_app/shells/links/slug 200` for `links/[slug].page.tsx`. A second line rewrites the same paths with a trailing slash, because the page matches both. So such a page responds at two URLs, where the host redirects a prerendered page's URL with a trailing slash. With `trailingSlash: "redirect"`, the browser removes the slash from the address bar; see [Trailing slashes](trailing-slashes.md). Cloudflare Pages allows 100 lines with a placeholder in a `_redirects` file, which is 50 such pages. A page gets a rewrite when no level has server code, and when each parameter is a whole segment of its path. A catch-all page gets none, because its paths are the ones that have no page. The lines of a `public/_redirects` file are kept, and they come first. A host uses the first line that matches, so the build warns about a line of yours that matches every path of a page with a rewrite, such as `/links/* /links 200`. The build's warnings begin with `warning:`, so a CI step can search the build's output for them. A shell is a file like any other: `_app/shells/links/slug.html` in the build, which the host also serves at `/_app/shells/links/slug`. On another host, write the rewrite in the host's configuration, from the page's paths to that file. See [Redirects](https://developers.cloudflare.com/pages/configuration/redirects/) and [Rewrites and proxies](https://docs.netlify.com/routing/redirects/rewrites-proxies/) for what the two hosts do with the file.
- **`vite preview` doesn't serve a static site.** It doesn't send `pricing.html` at `/pricing`, or `404.html` for a path without a file. Use the host's local server to look at the build, such as `wrangler pages dev dist/client` for Cloudflare Pages.

An app whose pages need no server at all can be built without a server entry; see [Single-page apps](single-page-apps.md). Not available yet: a check that every page is in `paths`.

## On Cloudflare Workers

A Worker can have static assets and no code. The site is then the Worker's assets, and Cloudflare serves each page's file at the page's path:

```ts
// cloudflare.config.ts
import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "my-site",
    compatibilityDate: "2026-12-01",
    assets: { notFoundHandling: "404-page" },
  },
});
```

`cf deploy dist/client` deploys the build. With Wrangler, the configuration names the folder:

```jsonc
// wrangler.jsonc
{
  "name": "my-site",
  "compatibility_date": "2026-12-01",
  "assets": {
    "directory": "./dist/client",
    "not_found_handling": "404-page",
  },
}
```

- **`notFoundHandling: "404-page"` sends `404.html`** for a path without a file. Without it, the response to such a path is a 404 with an empty body.
- **The configuration has no entry file.** This isn't the setup of [Cloudflare Workers](cloudflare-workers.md), where the app's server runs as the Worker. Vite's config stays as it is for a static site, with vavite and the server entry, which the build uses for prerendering.
- **Cloudflare reads `_headers` and `_redirects` from a Worker's assets**, as on Cloudflare Pages, so `headersFile: true` and `redirectsFile: true` apply here too. See [Static assets](https://developers.cloudflare.com/workers/static-assets/) in Cloudflare's documentation.
- **`wrangler dev` serves the site locally**, with the same configuration.
