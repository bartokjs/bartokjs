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
  },
});
```

- **The app still needs a server entry.** The build starts the built server to request the pages, and nothing runs the server after the build. The server entry from [Setup](setup.md) works unchanged. `staticFiles()` is optional in it, because the host serves the files.
- **Every page must be in `paths`,** and a page with a parameter in its path must be there once for each value. A path that isn't in the list has no file, so the host can't serve the page at its URL. The function above returns the pattern of each page without a parameter, which is that page's path, so a new page is prerendered without a change to the config. Vite's config can import the module that has a parameter's values, as `slugs` above.
- **A `serverLoad` runs when the app is built.** Its data is in the page's file and in the page's data file. Server forms, mutations, and queries need a server, so they don't work on a static site.
- **Pages can be hydrated or client-rendered.** By default, a page's file has the HTML that the server rendered. With `mode: () => "client"`, every file is a shell, and the browser renders the page; see [Rendering modes](rendering-modes.md).
- **`notFound: true` writes `404.html`.** The build requests `/404` and writes the response as `404.html`. The response must be an HTML document, with the status 404 or 200. Add a catch-all page at the root, `[...notFound].page.tsx`, to respond at that path, or name a page's path with `notFound: "/not-found"`. Hosts such as [Cloudflare Pages](https://developers.cloudflare.com/pages/configuration/serving-pages/) and [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-custom-404-page-for-your-github-pages-site) send `404.html` for a path that has no file.
- **With hydrated pages, `404.html` has the catch-all page as the server rendered it.** Every URL without a file shows that page.
- **With client-rendered pages, `404.html` is a shell,** and the browser renders the page that matches the URL that it's at: the catch-all page, or a page with a parameter (`/links/nope` matches `links/[slug].page.tsx`). That page must have nothing on the server in any of its levels, such as a `serverLoad`. A URL without a file has no data file either, so the browser can't get the page's data, and it shows the renderer's plain boundary with the status 404. A page with a parameter that loads its data in a `clientLoad` must handle a value that doesn't exist.
- **A page that's rendered from `404.html` has the status 404.** A browser shows the page all the same, but a link preview or a monitor sees a missing page. For the status 200, add a rewrite on the host from the page's paths to a prerendered shell. A shell without data renders the page that matches the URL, whichever page the shell was written for. On Cloudflare Pages and on Netlify, a rewrite is a line with the status 200 in `public/_redirects`, such as `/links/* /links 200`; see [Redirects](https://developers.cloudflare.com/pages/configuration/redirects/) and [Rewrites and proxies](https://docs.netlify.com/routing/redirects/rewrites-proxies/).
- **`vite preview` doesn't serve a static site.** It doesn't send `pricing.html` at `/pricing`, or `404.html` for a path without a file. Use the host's local server to look at the build, such as `wrangler pages dev dist/client` for Cloudflare Pages.

An app whose pages need no server at all can be built without a server entry; see [Single-page apps](single-page-apps.md). Not available yet: a check that every page is in `paths`.
