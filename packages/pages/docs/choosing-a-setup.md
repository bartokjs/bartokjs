# Server, static site, or single-page app

An app with pages is deployed in one of three ways. The first question is whether a server runs when a visitor requests a page:

| At run time                                  | Setup                                                                                                                                                                                                                              |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A server                                     | The default. A page is server-rendered and hydrated, or client-rendered; see [Rendering modes](rendering-modes.md). Pages that are the same for every visitor can be prerendered; see [Prerendering pages](prerendering-pages.md). |
| No server, and some or all pages prerendered | A static site: every page is in `prerender.paths`, and the server entry only runs while the app is built; see [Static sites](static-sites.md). A page that only the browser renders has the mode `"client"`.                       |
| No server, and no page prerendered           | A single-page app: `pages({ spa: true })`, with Vite's `index.html` and no server entry; see [Single-page apps](single-page-apps.md).                                                                                              |

An app that prerenders its landing page and client-renders everything else is a static site, and not a single-page app, because `spa` doesn't support `prerender`.
