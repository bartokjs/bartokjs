# Playground

A place to try ideas for rendering pages on Bartok: a page with its data route, layouts, client-side navigation, and renderers for more than one UI library. It is not a package and not the project's website. What works here may become packages later.

It is a Vite app run through [vavite](https://github.com/cyco130/vavite) and rendered with [Preact](https://preactjs.com). `@bartokjs/bartok` is linked from the workspace.

```sh
pnpm build                                   # the app imports the built package
pnpm --filter @bartokjs/playground dev       # the Vite dev server, with the app in it
pnpm --filter @bartokjs/playground build     # the client and the server into dist/
pnpm --filter @bartokjs/playground start     # the built server, on port 3000
```

- `src/lib/`: what is being tried.
  - `page.tsx`: `page(path, pageImporter, dataImporter)`, a plugin that adds a page route and, when the page has data, a data route at `/_app/data<path>/data.json`. The page route renders the page inside `App`, with what `load` returned as its props.
  - `jsx-response.ts`: `jsx(element)`, a typed response that renders a Preact element to HTML. It writes the page's props into the document as JSON (not escaped yet), which the client reads to hydrate.
- `src/entry.server.tsx`: the server. In development vavite runs it inside Vite's dev server; built, it listens by itself. It does not serve the client's files yet, so a built page is not hydrated.
- `src/entry.client.tsx`: what the browser runs. It finds the page for the path and hydrates what the server rendered.
- `src/routes/`: the app's pages (`*.page.tsx`) and their data (`*.data.ts`). `src/App.tsx` and `src/components/` are the rest of the app.
