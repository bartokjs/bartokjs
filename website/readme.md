# Bartok's website

A trial of the site, built with [Bartok Pages](../packages/pages) and rendered with Preact. It has a home page and the documentation. It's deployed to Cloudflare, at [bartokjs.dev](https://bartokjs.dev).

```sh
pnpm build                              # at the root: the site imports the built packages
pnpm --filter @bartokjs/website dev
pnpm --filter @bartokjs/website build   # writes every page as a file, into dist/client
pnpm --filter @bartokjs/website start   # the built server, to look at those files
```

## Deploying

The site is a Worker without code on Cloudflare, whose static assets are the files of `dist/client`. `cloudflare.config.ts` has its name, its domain, and what a path without a file gets (`404.html`). Cloudflare serves a page's file at the page's path without `.html`, and redirects a path with a trailing slash to the one without. The build writes a `_headers` file (`headersFile` in `vite.config.ts`), which makes the files with a hash in their names immutable.

```sh
pnpm --filter @bartokjs/website run deploy   # cf deploy dist/client, after a build
```

The workflow [`website.yml`](../.github/workflows/website.yml) builds and deploys:

- **When a release is published**, from the release's tag. The site shows the documentation of the commit that it was built from, so its pages describe the version that's on npm. A prerelease isn't deployed.
- **By hand**, from the branch that the run is started from, for a change to the site itself: `gh workflow run website.yml`.

The workflow needs two repository secrets: `CLOUDFLARE_API_TOKEN`, a token from Cloudflare's "Edit Cloudflare Workers" template, and `CLOUDFLARE_ACCOUNT_ID`.

The documentation is read where it is: `packages/bartokjs/docs` is under `/docs`, and `packages/pages/docs` under `/docs/pages`. A folder's `README.md` is at the folder's path. Nothing is copied, and the Markdown files have nothing for the site in them.

- `src/doc-paths.ts`: which file is at which path, and what a link of a Markdown file is on the site. A relative link to a file that the site shows, or a link to it on GitHub, is the file's path here. A link to anything else in the repository goes to GitHub, and an image is loaded from there. Vite's config imports the module too, for the paths that the build writes.
- `src/docs.server.ts`: a file as HTML, with its title and headings, and the links of a contents page. [TanStack Markdown](https://github.com/TanStack/markdown) parses and renders, and [TanStack Highlight](https://github.com/TanStack/highlight) colours the code, with classes that `src/routes/highlight.css` has a light and a dark theme for. The files are a glob of Vite's (`?raw`), so an edit to one in development is an edit to a module of the server, and the page that is open asks for its data again.
- `src/routes/docs/[...path].page.tsx`: every page of the documentation. Its `serverLoad` returns the HTML as a `markup()` value, which the page shows with `<Markup>`: a document has the HTML once, and the browser has neither the Markdown nor the renderer. A link inside the HTML navigates as a `<Link>` does.
- The links to the previous and the next page, under a page, follow one order of reading for each documentation (`orderOf()` in `src/docs.server.ts`): the contents page, then the pages that it links to, in its order, each once. A linked page that lists pages itself is followed by those: the reference's contents page by the reference, and the deploying page by the platforms of its table.
- `src/routes/docs/layout.tsx`: the links beside a page, from the contents page of the documentation, or of the page's own folder where that has one (the reference). A linked page that has pages in a table (the deploying page, with the platforms) has those under it, with their own titles: no contents page lists them.
- `src/routes/(home).page.tsx`: the home page, with the pitch of the repository's readme. Its code is the documentation's own: `sampleOf()` in `src/docs.server.ts` reads a block of code out of a Markdown file (the readme's app, two blocks of the tour, three platforms' entry files, the page of Bartok Pages' readme), and the build fails when a file no longer has the block. `src/routes/home.css` has its styles.
- `src/routes/layout.tsx`, `src/routes/layout.css`: the header, the footer, and the site's colours, each a pair of a light and a dark one (`light-dark()`). The typefaces are Lexend for the headings, Outfit for the text, and Cascadia Mono for the code, whose files are the site's own (the `@fontsource-variable` packages).
- `src/logo.tsx`: the logo in the header, as an SVG in the page. It's the hat of Hattip's logo with a plum band, and the name in MuseoModerno semi-bold as the outlines of its letters, so the site loads no typeface for it. The name takes the colour of the header's text, and the hat has an outline in that colour on a dark background. The same module has the hat alone (`Hat`), which the home page shows over its heading: with the pointer on it, or tapped, the hat is tipped, once (the class `tipping`, which is removed when the animation ends), unless the reader has asked for reduced motion.
- `public/favicon.svg`, `public/favicon.ico`: the site's icon, which is the logo's hat. The SVG draws the hat's outline when the browser's theme is dark. The ICO is for browsers without SVG icons: it has the hat at 16, 32, and 48 pixels, always with the outline.
- `src/theme.tsx`: the switch between the light and the dark theme, in the header. Without a choice the site follows the system's setting, by its style sheet alone. A reader's choice is the class `light` or `dark` on the root, kept in `localStorage`, and a script in the document's head sets the class before the first paint. See [Running a script before the first paint](../packages/pages/docs/running-a-script-before-the-first-paint.md) for that script. A choice that's the same as the system's setting isn't kept, so the site follows the system again.
- `src/search.tsx`: the search, a button in the header that opens a dialog (a slash, or Ctrl or Command with K, opens it too). The search runs in the browser, on an index that the browser downloads when the dialog is first opened: about 96 kB gzipped, in a file of its own with a hash in its name.
- `src/search-index.ts`: builds the index from the Markdown files. A section is a heading of the first three levels with the text and the code under it, and the contents pages are left out. A plugin in `vite.config.ts` makes the index a module (`virtual:search-index`, typed in `src/virtual.d.ts`), which the search imports dynamically. In development the index is built when it's first requested, and it doesn't change until Vite restarts.
- `src/search.ts`: what the index is, and the search itself, which the builder and the browser share. A word in the query matches the words that begin with it, a plural matches its singular, and a word that matches nothing matches the words that are one edit away. A result must have every word. A word in a page's title counts for most, then a word in a section's heading, then a word in the text.
- What a search engine reads is in the heads of `src/routes/layout.tsx` and of the documentation's page: a title, a description, the page's address on `bartokjs.dev` (`ORIGIN` in `src/doc-paths.ts`) as its canonical URL, and the Open Graph tags. A page's title ends with what the page is a part of ("Routes | Bartok", "Routes | Reference | Bartok", "Mutations | Bartok Pages"), so no two pages have the same one. A page's description is made of the Markdown as it is (`descriptionAt()` in `src/docs.server.ts`): what the contents page says after the page's link, unless that begins with code, and then the sentences that the page begins with, up to 200 characters together. A page that begins with a heading or with code alone, and has no line in a contents page, has no description. The home page says the site's name as structured data (JSON-LD, a `WebSite`), and a page of the documentation says the contents pages that it's under (a `BreadcrumbList`): a search engine shows those above a result, in the place of the domain and the address.
- `public/card.png`: the picture that another site shows with a link to this one, 1200 by 630 pixels: the logo, the home page's heading, and a line under it, on the hero's colour.
- `sitemap.xml` and `robots.txt` are written into the client's build by a plugin in `vite.config.ts`, since prerendering writes pages alone. The sitemap has the home page and every page of the documentation.
- `src/routes.gen.ts`, `src/routes.client.gen.ts`: the written routes, committed, as an app's are.

Not there yet: the readmes of the other packages, and a check that every link has a page. An image of a Markdown file is loaded from GitHub: it waits for pages that only the server has, which will need a way for a module of the server to have a file in the client's build.
