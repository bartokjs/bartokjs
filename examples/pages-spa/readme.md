# Bartok Pages as a single-page app

A small app with pages, rendered with React, that runs entirely in the browser: a single-page app (SPA), with no server. Vite builds it into a folder of files for a static file host. The app is a link shortener that only lists its links, which it fetches from a JSON file of the site, so there's nothing to set up.

```sh
pnpm install
pnpm dev
```

`pnpm dev` starts Vite's development server on port 5173.

| Page            | What it shows                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------------ |
| `/`             | A page without data.                                                                                               |
| `/links`        | A page whose `clientLoad` fetches the links, with a filter.                                                        |
| `/links/{slug}` | A page with a parameter. For a slug that doesn't exist, its `clientLoad` refuses it, with the page's own boundary. |
| Any other path  | The catch-all page.                                                                                                |

- `vite.config.ts` has two plugins: React's, and `pages({ spa: true })` from `@bartokjs/react/vite`.
- `index.html` is the document of every page. It loads the browser entry, and has the root element that the pages are rendered into. The title of a page replaces its `<title>`.
- `src/entry.client.tsx` is the browser entry. It renders the page of the browser's address.
- `src/routes` has the pages and the root layout. `pages()` generates `src/routes.gen.ts` and `src/routes.client.gen.ts` from them. Both are committed. Nothing imports `src/routes.gen.ts` at run time: the pages import their types from it.
- `public/links.json` has the links, which stand in for an API. `src/links.ts` fetches them.

## Build and preview

```sh
pnpm build
pnpm preview
```

`pnpm build` writes the site to `dist`: `index.html`, the scripts and the style sheets in `dist/_app/assets`, and the `public` folder's files. `pnpm preview` serves `dist` on port 4173.

The host must send `index.html` for every path that has no file, as `vite preview` does. Otherwise only `/` has a page, and a reload at `/links` gets the host's 404. See [Single-page apps](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/single-page-apps.md) in Bartok Pages' documentation for how to configure Cloudflare and Netlify, and for what a single-page app can't have: the build fails for a `serverLoad` and anything else that needs a server.

`pnpm test` type-checks the app.
