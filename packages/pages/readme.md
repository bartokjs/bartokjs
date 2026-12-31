# Bartok Pages

Bartok Pages is a metaframework (think Next.js, React Router, or TanStack Start) built on top of [Bartok](https://github.com/bartokjs/bartokjs/tree/main/packages/bartokjs) and [Vite](https://vite.dev). It has:

- **Pages and nested layouts.** File-system routing is the default, and a Vite plugin can provide the routes instead.
- **A rendering mode for each page**: server-rendered and hydrated, client-rendered, or prerendered when the app is built. With React, a server-rendered page is streamed. An app can also be a single-page app, with no server at all.
- **Data loading** on the server (`serverLoad`), in the browser (`clientLoad`), or on both sides with one function (`load`), with types for each page's props.
- **Server functions**: forms that work without JavaScript, mutations, and queries.
- **HTML from the server that's sent once.** Rendered Markdown or an article from a CMS is in the document's HTML, and not in the page's data again.
- **Client-side navigation**, with prefetching and scroll restoration.
- **A typed `head` export** for each page's title and tags.
- **Bartok's hooks as guards.** A layout's `serverHooks` is a Bartok chain, so a Bartok plugin works for pages the same way it works for an API.
- **Plugins.** A Vite plugin can add routes, hooks before every page, a component around every page, and HTML to a document while it streams.
- **A choice of UI library.** The package doesn't depend on one. A renderer is a separate package, and there's one for [React](https://github.com/bartokjs/bartokjs/tree/main/packages/react) and one for [Preact](https://github.com/bartokjs/bartokjs/tree/main/packages/preact).
- **A choice of runtime**: Node, Bun, Deno, Cloudflare Workers, and Fastly Compute.

It's a preliminary version. There's an example app to copy for [Node](https://github.com/bartokjs/bartokjs/tree/latest/examples/pages-node), for [a custom server](https://github.com/bartokjs/bartokjs/tree/latest/examples/pages-custom-server) (Bun's, Deno's, or uWebSockets.js), for [Cloudflare Workers](https://github.com/bartokjs/bartokjs/tree/latest/examples/pages-cloudflare), for [Fastly Compute](https://github.com/bartokjs/bartokjs/tree/latest/examples/pages-fastly), and for [a single-page app](https://github.com/bartokjs/bartokjs/tree/latest/examples/pages-spa) with no server.

A page is a file in `src/routes`. It loads its data on the server, and its component receives the data as typed props:

```tsx
// src/routes/(home).page.tsx
import type { Levels } from "../routes.gen.ts";

export function serverLoad() {
  return { renderedAt: new Date().toISOString() };
}

export default function HomePage(props: Levels["(home).page"]["props"]) {
  return <h1>Rendered at {props.renderedAt}</h1>;
}
```

## Getting started

The quickest start is a copy of an example:

```sh
npx giget@latest gh:bartokjs/bartokjs/examples/pages-node#latest my-app
```

See [Setup](docs/setup.md) to set an app up by hand: the packages, the Vite config, the server entry, the browser entry, and the first page. An app can also be a static site or a single-page app. See [Server, static site, or single-page app](docs/choosing-a-setup.md) for how to choose.

## Documentation

- **[Setup](docs/setup.md)**: the Vite config, the two entries, and the first page. [Coming from a Vite single-page app](docs/coming-from-a-vite-single-page-app.md) lists what changes for an app that had an `index.html` and a client-side router.
- **[Pages and layouts](docs/pages-and-layouts.md)**: the file names, and everything that a page or a layout can export: its component, `serverLoad`, `serverHooks`, `head`, `Boundary`, and the others.
- **[Loading data in the browser](docs/loading-data-in-the-browser.md)**, with `clientLoad`, and **[on both sides](docs/loading-data-on-both-sides.md)**, with `load` and `beforeLoad`.
- **[Rendering modes](docs/rendering-modes.md)**, [prerendering](docs/prerendering-pages.md), [static sites](docs/static-sites.md), and [single-page apps](docs/single-page-apps.md).
- **[HTML in a page's data](docs/html-in-a-pages-data.md)**, with `markup()`, and [Markdown](docs/markdown.md).
- **[Server forms](docs/server-forms.md)**, [mutations](docs/mutations.md), and [queries](docs/queries.md), and [what changes for them when a new version is deployed](docs/deploying-a-new-version.md).
- **[Serving the client build's files](docs/serving-the-client-builds-files.md)** on Node, Bun, and Deno, and the setups for [Cloudflare Workers](docs/cloudflare-workers.md) and [Fastly Compute](docs/fastly-compute.md).
- **[Localized routes](docs/localized-routes.md)**, [trailing slashes](docs/trailing-slashes.md), and [a content security policy](docs/content-security-policy.md).
- **[Writing a plugin](docs/writing-a-plugin.md)**, for a library that integrates with Bartok Pages.
- **[The contents page](docs/README.md)** lists every page.
- **[`llms.txt`](llms.txt)** is for coding agents. It lists every page with a short description, and the ways in which Bartok Pages differs from other metaframeworks. See [Setup](docs/setup.md#working-with-a-coding-agent) for how to point your agent at it.

The hooks and the link component are in the renderer's readme: [`@bartokjs/react`](https://github.com/bartokjs/bartokjs/blob/main/packages/react/readme.md) or [`@bartokjs/preact`](https://github.com/bartokjs/bartokjs/blob/main/packages/preact/readme.md).

All of the documentation is in the package as well: the pages under `docs/`, and `llms.txt` beside them.

## The package's source

See [`src/readme.md`](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/src/readme.md) for a description of each module, if you want to read or change the package's source. The [playground](https://github.com/bartokjs/bartokjs/tree/main/playgrounds/preact) is the app that new features are tried in.

See [the changelog](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/CHANGELOG.md) for each version's changes, with the breaking changes first. Read it before you upgrade. All of Bartok's packages have the same version and one changelog, which the `bartokjs` package includes: `node_modules/bartokjs/CHANGELOG.md` in an app.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartokjs/graphs/contributors).
