# Playground for React

The app that the renderer of [Bartok Pages](../packages/pages) for [React](../packages/react) is tried in, as the [playground](../playground) is for Preact's. It is small on purpose: what it has is what React does differently.

```sh
pnpm build                                         # the app imports the built packages
pnpm --filter @bartokjs/playground-react dev       # the Vite dev server, with the app in it
pnpm --filter @bartokjs/playground-react build     # the client and the server into dist/
pnpm --filter @bartokjs/playground-react start     # the built server, on port 3001
```

- `src/routes/(home).page.tsx`: data from the server, and a counter to see that the page was hydrated.
- `src/routes/slow/(slow).page.tsx`: a part inside a `<Suspense>` that takes a second. The rest of the document is in the browser at once, with a fallback, and is taken over there meanwhile: its counter counts before the part has come; the part says a title of its own, which only the browser's head has. To a crawler the page is sent whole, a second later, with that title in the document: `src/shared.ts`, a chain that the server's entry uses before the pages, puts `renderOptions` into the context, with `stream: false` for a user agent that looks like one (`curl -A Googlebot localhost:3001/slow`).
- `src/routes/held/(held).page.tsx`: a page that waits half a second with no `<Suspense>` around it. The server sends the document when it is there, and in the browser the page before it stays until then.
- `src/routes/broken/(broken).page.tsx`: a part inside a `<Suspense>` that throws on the server and not in the browser. The server logs it and sends the fallback in its place, and React in the browser renders the part. The page's own hook adds `failOnSuspenseError` to what the app said, so to a crawler, which is sent the page whole, it is a 500 and not a fallback to keep.
- `src/shared.ts`: what the app has before its pages. `routes()` is told of it in `vite.config.ts` (`context`), so the home page's load reads `ctx.renderOptions` with its type, the hook of the page above requires it, and `pages` does not compile in an entry that leaves it out.
- `src/routes/[...notFound].page.tsx`: a 404.

Like the playground, it has the two packages for pages as they are written (`resolve.alias` in `vite.config.ts`, `paths` in `tsconfig.json`) and their plugins for Vite as they were built, and its two written files are committed (`src/routes.gen.ts`, `src/routes.client.gen.ts`). `start` sets `NODE_ENV=production`, with `cross-env` so that it does in the shells of Windows too: without it Node would give the server the React for development.
