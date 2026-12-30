# Prerendering pages

`pages({ prerender })` writes pages as files when the app is built. Use it for a page that's the same for every reader, such as a home page or a pricing page.

```ts
// vite.config.ts
pages({ prerender: ["/", "/pricing"] });
```

After the server and the client are built, the build starts the built server, requests each path and the page's data, writes the responses into the client build's directory, and stops the server:

- `/` is written as `index.html`, `/pricing` as `pricing.html`, and a path with a trailing slash, such as `/docs/`, as `docs/index.html`.
- A page's data is written to the path that the browser requests when a reader navigates to the page: `_app/data/pricing/data.json`. A page without server data has no data file.
- A response that isn't an HTML document with the status 200 fails the build, and the error names the path and the status. A redirect fails the build too.
- A client-rendered page's shell has the status 200 for every path that the page matches. If the app has a client-rendered catch-all page, a mistyped path in the list is written as that page's shell, and the build doesn't fail. With `notFound`, the build warns about a path whose document is the same as `404.html`.
- The build doesn't follow links. It writes the paths in the list and nothing else.
- A path in the list can't have a query string or a hash. A prerendered file is the same for every query string, and its content is what the server rendered for the path alone. A page that depends on the query string must read it in the browser, in a `clientLoad`. A component gets the build's URL from `useLocation().rendered`, which has no query string in a prerendered document; see [The URL that a page was rendered for](pages-and-layouts.md#the-url-that-a-page-was-rendered-for). If the page has nothing worth showing before the `clientLoad` has run, make it client-rendered; see [Rendering modes](rendering-modes.md).

The list can also be a function. The build calls it once with the app's pages, and it returns the paths. Each page has its `pattern`, which is the page's path in Bartok's notation (`/links/{slug}`), its file (`page`), its `layouts`, and its `mode`. The function can be `async`.

```ts
// vite.config.ts
pages({
  // Every page without a path parameter.
  prerender: (routes) =>
    routes
      .map((route) => route.pattern)
      .filter((pattern) => !pattern.includes("{")),
});
```

With localized routes, every page's pattern has the language parameter, and the paths to write are the pages' addresses. See [Localized routes](localized-routes.md#on-a-static-site) for a function that returns them.

A page with a path parameter must be in the list once for each value: `/links/bartok`, and not `/links/{slug}`. Keep the values in one module, and import it in both places, in Vite's config for the paths and in the page's `serverLoad` for the data:

```ts
// vite.config.ts
import { slugs } from "./src/slugs.ts";

pages({
  prerender: ["/", ...slugs.map((slug) => `/links/${slug}`)],
});
```

If the list has a path that the page refuses, the build fails, and the error names the path and the status.

The server is started with `node` and the server build's entry (`node dist/server/entry.server.js`), on a free port. The process has two more environment variables: `PORT`, which `serve()` reads when it's called without a `port`, and `BARTOK_PAGES_PRERENDER`, which is `"1"`. Pass an object to start the server another way:

```ts
pages({
  prerender: {
    paths: ["/", "/pricing"],
    command: "bun dist/server/entry.server.js",
    url: "http://localhost:4000",
  },
});
```

- `command` runs in a shell, in the app's root. It can be a package script or a platform's local server.
- With Cloudflare's Vite plugin, the command is `vite preview`, which runs the built worker in workerd: `command: "vite preview --port 4173 --strictPort"`, with `url: "http://localhost:4173"`. A worker doesn't have the process's environment variables, so it can't read `BARTOK_PAGES_PRERENDER`.
- `url` is the address where the server responds, and `PORT` is its port. A command that doesn't read `PORT` needs its own port option, and `url` must have the same port.
- A server that listens on `localhost` listens on one of its two addresses. When `url` has the host `localhost`, the build requests `127.0.0.1` and `[::1]` as well, and uses the address that responds.
- `command: false` starts nothing. The build requests the pages from a server that's already running at `url`.
- `timeout` is how long the build waits for the server's first response, in milliseconds. The default is 30 seconds.
- `notFound: true` writes `404.html`, and `redirectsFile: true` writes `_redirects`, for a static file host; see [Static sites](static-sites.md).

On a server with a file system, `staticFiles()` serves the prerendered files; see [Serving the client build's files](serving-the-client-builds-files.md). A worker on Cloudflare doesn't need anything: Cloudflare serves a static asset before it invokes the worker, and it serves `pricing.html` at `/pricing`. It redirects `/pricing.html` and `/pricing/` to `/pricing`.
