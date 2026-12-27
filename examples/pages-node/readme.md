# Bartok Pages on Node

A small app with pages, rendered with React, that runs on Node. Vite builds it, and [vavite](https://github.com/cyco130/vavite) runs the server entry inside Vite's development server. The app is a link shortener that only lists its links, so there's nothing to set up.

```sh
pnpm install
pnpm dev
```

`pnpm dev` starts Vite's development server on port 5173.

| Page            | What it shows                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------ |
| `/`             | A prerendered page. The build renders it once, and the server sends it as a file.                |
| `/links`        | A page that the server renders for every request, with a filter that runs in the browser.        |
| `/links/{slug}` | A page with a parameter. For a slug that doesn't exist, it's a 404 with the page's own boundary. |
| Any other path  | A 404 from the catch-all page.                                                                   |

- `vite.config.ts` has three plugins: React's, `pages()` from `@bartokjs/react/vite`, and vavite.
- `src/entry.server.ts` is the server entry. It's a Bartok app that uses the pages. In development, it exports a listener for Vite's server. The built server calls `serve()`, and it serves the client build's files with `staticFiles()`.
- `src/entry.client.tsx` is the browser entry. It hydrates the page that the server rendered.
- `src/routes` has the pages and the root layout. `pages()` generates `src/routes.gen.ts` and `src/routes.client.gen.ts` from them. Both are committed.
- `src/links.ts` has the links, which stand in for a database.
- `public/robots.txt` is a file that's served as it is.

## Build and start

```sh
pnpm build
pnpm start
```

`pnpm build` builds the server into `dist/server` and the browser's files into `dist/client`. Then it prerenders the home page: It starts the built server on a free port, requests `/` and the page's data, and writes both into `dist/client`. Add a path to `prerender` in `vite.config.ts` to prerender another page.

`pnpm start` runs the built server on port 3000, or on the `PORT` of the environment. It sets `NODE_ENV` to `production`, which selects React's production build.

`staticFiles()` sends each kind of file with its own `cache-control`: The files in `/_app/assets` are immutable, the prerendered home page is revalidated on every request, and `robots.txt` is cached for an hour.

[Bartok Pages' documentation](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/README.md) covers pages, layouts, and the plugin's options, and [The server](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/server.md) explains the options of `serve()`.

`pnpm test` type-checks the app.
