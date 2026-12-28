# Playground for React

The app that the renderer of [Bartok Pages](../../packages/pages) for [React](../../packages/react) is tried in, as the [playground](../preact) is for Preact's. It is small on purpose: what it has is what React does differently.

```sh
pnpm build                                         # the app imports the built packages
pnpm --filter @bartokjs/playground-react dev       # the Vite dev server, with the app in it
pnpm --filter @bartokjs/playground-react build     # the client and the server into dist/
pnpm --filter @bartokjs/playground-react start     # the built server, on port 3001
```

- `src/routes/(home).page.tsx`: data from the server, and a counter to see that the page was hydrated.
- `src/routes/slow/(slow).page.tsx`: a part inside a `<Suspense>` that takes a second. The rest of the document is in the browser at once, with a fallback, and is taken over there meanwhile: its counter counts before the part has come. To a crawler the page is sent whole, a second later: the root layout's `renderOptions` says `stream: false` for a reader that `src/shared.ts` found to look like one (`curl -A Googlebot localhost:3001/slow`).
- `src/routes/held/(held).page.tsx`: a page that waits half a second with no `<Suspense>` around it. The server sends the document when it is there, and in the browser the page before it stays until then.
- `src/routes/broken/(broken).page.tsx`: a part inside a `<Suspense>` that throws on the server and not in the browser. The server logs it and sends the fallback in its place, and React in the browser renders the part. The page's own `renderOptions` adds `failOnSuspenseError` to what the root layout said, so to a crawler, which is sent the page whole, it is a 500 and not a fallback to keep.
- `src/routes/guestbook/(guestbook).page.tsx`: a form that is sent to a server form (`sign`, in the page's own module, with a schema written by hand), and the list that the page's load gives after it. It works with scripts turned off in the browser. `src/components/ClearGuestbook.tsx` has a server form beside the component that sends it, outside the folder of the pages, which answers with a redirect. The entries are in `src/guestbook.ts`, for as long as the server runs.
- `src/routes/crash/(crash).page.tsx`: a page that throws while it is rendered in the browser, when its button is clicked or, at `/crash?now`, at once (it reads its own address with `useLocation()`). Its `Boundary` is shown in its place, inside the root layout, with what was thrown and the title of its `boundaryHead`, and the page is back when it is gone to again.
- `src/routes/markup/(markup).page.tsx`: HTML as values of the page's data (`markup()`, shown with `<Markup>`), one of them inside a `<Suspense>` that takes a second. The document has each once, in its element, the second where React sends the part.
- `src/shared.ts`: what the app has before its pages: a chain that says whether the reader looks like a crawler (`ctx.crawler`). `pages()` is told of it in `vite.config.ts` (`context`), so the root layout's `renderOptions` and the home page's load read it with its type, and `pages` does not compile in an entry that leaves it out.
- `src/routes/[...notFound].page.tsx`: a 404.

Like the playground, it has the two packages for pages as they are written (`resolve.alias` in `vite.config.ts`, `paths` in `tsconfig.json`) and their plugins for Vite as they were built, and its two written files are committed (`src/routes.gen.ts`, `src/routes.client.gen.ts`). `start` sets `NODE_ENV=production`, with `cross-env` so that it does in the shells of Windows too: without it Node would give the server the React for development.
