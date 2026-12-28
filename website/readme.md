# Bartok's website

A trial of the site, built with [Bartok Pages](../packages/pages) and rendered with Preact. It has a home page and the documentation. Nothing deploys it.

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
- `src/routes/(home).page.tsx`: the home page, with the pitch of the repository's readme. Its code is the documentation's own: `sampleOf()` in `src/docs.server.ts` reads a block of code out of a Markdown file (the readme's app, two blocks of the tour, three platforms' entry files, the page of Bartok Pages' readme), and the build fails when a file no longer has the block. `src/routes/home.css` has its styles.
- `src/routes/layout.tsx`, `src/routes/layout.css`: the header, the footer, and the site's colours, each a pair of a light and a dark one (`light-dark()`). The typefaces are Lexend for the headings, Outfit for the text, and Cascadia Mono for the code, whose files are the site's own (the `@fontsource-variable` packages).
- `src/logo.tsx`: the logo in the header, as an SVG in the page. It's the hat of Hattip's logo with a plum band, and the name in MuseoModerno semi-bold as the outlines of its letters, so the site loads no typeface for it. The name takes the colour of the header's text, and the hat has an outline in that colour on a dark background.
- `public/favicon.svg`, `public/favicon.ico`: the site's icon, which is the logo's hat. The SVG draws the hat's outline when the browser's theme is dark. The ICO is for browsers without SVG icons: it has the hat at 16, 32, and 48 pixels, always with the outline.
- `src/theme.tsx`: the switch between the light and the dark theme, in the header. Without a choice the site follows the system's setting, by its style sheet alone. A reader's choice is the class `light` or `dark` on the root, kept in `localStorage`, and a script in the document's head sets the class before the first paint. See [Running a script before the first paint](../packages/pages/docs/running-a-script-before-the-first-paint.md) for that script. A choice that's the same as the system's setting isn't kept, so the site follows the system again.
- `src/routes.gen.ts`, `src/routes.client.gen.ts`: the written routes, committed, as an app's are.

Not there yet: a search, the readmes of the other packages, and a check that every link has a page. An image of a Markdown file is loaded from GitHub: it waits for pages that only the server has, which will need a way for a module of the server to have a file in the client's build.
