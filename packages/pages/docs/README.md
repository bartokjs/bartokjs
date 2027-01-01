# Bartok Pages

Bartok Pages is a metaframework (think Next.js, React Router, or TanStack Start) built on top of [Bartok](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/README.md) and [Vite](https://vite.dev). It has pages and nested layouts, a rendering mode for each page, data loading on the server and in the browser, server functions, and client-side navigation, with React or Preact as the UI library.

Each page of this documentation covers one part of Bartok Pages, and can be read alone. The hooks and the link component are in the renderer's readme: [`@bartokjs/react`](https://github.com/bartokjs/bartokjs/blob/main/packages/react/readme.md) or [`@bartokjs/preact`](https://github.com/bartokjs/bartokjs/blob/main/packages/preact/readme.md). The server is a Bartok app, so [Bartok's documentation](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/README.md) covers routes, hooks, and everything else outside the pages.

## Start here

- [Setup](setup.md): the Vite config, the two entries, the first page, and the instructions for a coding agent
- [Server, static site, or single-page app](choosing-a-setup.md): which of the three setups an app needs
- [Coming from a Vite single-page app](coming-from-a-vite-single-page-app.md): what changes for an app that had an `index.html` and a client-side router

## Pages

- [Pages and layouts](pages-and-layouts.md): file names, path parameters, everything that a page or a layout can export, which load function to use, the order of the before-load and load functions, and the URL that a page was rendered for
- [Loading data in the browser](loading-data-in-the-browser.md): `clientLoad`, `clientBeforeLoad`, `NO_MATCH` and `rewrite()` in the browser, and the path parameters in a component
- [Loading data on both sides](loading-data-on-both-sides.md): `load` and `beforeLoad`, which run on the server for a document and in the browser for a navigation, and a `fetch` for the app's own API on both sides
- [Services](services.md): objects that are created for each request on the server and once in the browser, such as a typed API client or a query client, for load functions and components
- [Rendering modes](rendering-modes.md): server-rendered and hydrated pages, client-rendered pages, shells, and `ClientOnly` for a part of a page
- [Render options](render-options.md): `renderOptions`, and a page that must not be streamed
- [Running a script before the first paint](running-a-script-before-the-first-paint.md): an inline script in the head, for a dark mode
- [Navigating outside a component](navigating-outside-a-component.md): the navigation that `start()` returns
- [Refetching a page's data](refetching-a-pages-data.md): `useRefetch()`, on demand, at an interval, or when the visitor returns
- [HTML in a page's data](html-in-a-pages-data.md): `markup()` and `<Markup>`, for HTML from Markdown or a CMS that a document contains once, and buttons in that HTML
- [Markdown](markdown.md): a folder of Markdown files behind one page, and a page that's a Markdown file
- [The app's context in the pages' types](app-context.md): a session or another hook before the pages, in every level's types
- [Server-only and client-only files](server-only-and-client-only-files.md): `*.server.*` and `*.client.*`
- [Trailing slashes](trailing-slashes.md): a single URL for every page
- [Localized routes](localized-routes.md): a URL for each language's version of a page
- [Content security policy](content-security-policy.md): a nonce for the document's scripts and styles

## Server functions

- [Server forms](server-forms.md): `serverForm()` and `useForm()`, for forms that work without a script
- [Mutations](mutations.md): `serverMutation()`, a server function that the browser calls with a value, and optimistic updates with React's `useOptimistic`
- [Queries](queries.md): `serverQuery()`, a server function that the browser calls with a GET, and calling it on the server, with the request's context or through an `AsyncLocalStorage`
- [Using a query library](using-a-query-library.md): mutations and queries with TanStack Query
- [Server functions in a build](server-functions-in-a-build.md): which server functions the server build includes
- [Deploying a new version](deploying-a-new-version.md): tabs that still run the old version, and changing, moving, or removing a server function

## Building and deploying

- [Prerendering pages](prerendering-pages.md): pages that the build writes as files
- [Static sites](static-sites.md): every page prerendered, with no server at run time
- [Single-page apps](single-page-apps.md): `pages({ spa: true })`, with Vite's `index.html` and no server entry
- [Serving the client build's files](serving-the-client-builds-files.md): `staticFiles()`, and a platform that serves the files itself
- [The runtime's own server in development](runtime-server-in-development.md): Bun's server, Deno's server, or uWebSockets.js beside Vite
- [Cloudflare Workers](cloudflare-workers.md): the setup with Cloudflare's Vite plugin
- [Fastly Compute](fastly-compute.md): the setup with `vite-plugin-fastly` and Fastly's static publisher
- [Hot reloading on the server](hot-reloading-on-the-server.md): a connection pool or a store that survives an edit
- [Vite config defaults](vite-config-defaults.md): what `pages()` sets in Vite's config
- [The package's entries](package-entries.md): `@bartokjs/pages` and its five other entries

## Extending Bartok Pages

- [Writing a plugin](writing-a-plugin.md): routes, hooks, services, a component around every page, HTML in a streamed document, and pages in another file format
- [Reserved paths and query parameters](reserved-paths-and-query-parameters.md): `/_app`, and the query parameters that Bartok Pages uses
