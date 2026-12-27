# Bartok's website

A trial of the site, built with [Bartok Pages](../packages/pages) and rendered with Preact. It has the documentation and nothing else yet: the home page is the repository's readme. Nothing deploys it.

```sh
pnpm build                              # at the root: the site imports the built packages
pnpm --filter @bartokjs/website dev
pnpm --filter @bartokjs/website build   # writes every page as a file, into dist/client
pnpm --filter @bartokjs/website start   # the built server, to look at those files
```

The documentation is read where it is: `packages/bartokjs/docs` is under `/docs`, and `packages/pages/docs` under `/docs/pages`. A folder's `README.md` is at the folder's path. Nothing is copied, and the Markdown files have nothing for the site in them.

- `src/doc-paths.ts`: which file is at which path, and what a link of a Markdown file is on the site. A relative link to a file that the site shows, or a link to it on GitHub, is the file's path here. A link to anything else in the repository goes to GitHub, and an image is loaded from there. Vite's config imports the module too, for the paths that the build writes.
- `src/docs.server.ts`: a file as HTML, with its title and headings, and the links of a contents page. [TanStack Markdown](https://github.com/TanStack/markdown) parses and renders, and [TanStack Highlight](https://github.com/TanStack/highlight) colours the code, with classes that `src/routes/highlight.css` has a light and a dark theme for. The files are a glob of Vite's (`?raw`), so an edit to one in development is an edit to a module of the server, and the page that is open asks for its data again.
- `src/routes/docs/[...path].page.tsx`: every page of the documentation. Its `serverLoad` returns the HTML as a `markup()` value, which the page shows with `<Markup>`: a document has the HTML once, and the browser has neither the Markdown nor the renderer. A link inside the HTML navigates as a `<Link>` does.
- The links to the previous and the next page, under a page, follow one order of reading for each documentation (`orderOf()` in `src/docs.server.ts`): the contents page, then the pages that it links to, in its order, each once. A linked page that lists pages itself is followed by those: the reference's contents page by the reference, and the deploying page by the platforms of its table.
- `src/routes/docs/layout.tsx`: the links beside a page, from the contents page of the documentation, or of the page's own folder where that has one (the reference). A linked page that has pages in a table (the deploying page, with the platforms) has those under it, with their own titles: no contents page lists them.
- `src/routes.gen.ts`, `src/routes.client.gen.ts`: the written routes, committed, as an app's are.

Not there yet: a search, a home page of its own, the readmes of the other packages, and a check that every link has a page. An image of a Markdown file is loaded from GitHub: it waits for pages that only the server has, which will need a way for a module of the server to have a file in the client's build.
