# The source of Bartok Pages for React

This page describes the modules of `@bartokjs/react`, for someone who reads or changes the package's source. See [the package's readme](../readme.md) for how to use the package.

- `nest.ts`: the parts of a page as one element.
- `server.ts` and `browser.ts`: the two halves of the renderer. Each exports `renderer`.
- `context.ts`, `link.tsx`, `link-container.tsx`, `markup.tsx`, and `client-only.tsx`: what a page imports through `index.ts`. `useRequestContext()` and `useServices()` read one context, which has the `Reach`.
- `vite.ts`: `pages()`. It also names the preamble of React's fast refresh as the first import of the browser's generated routes. It reads the names of the app's plugins after Vite resolves the config, so it knows which of React's plugins the app has.

In development, `browser.ts` also tells React's fast refresh not to invalidate a page or a layout because of its exports that aren't components (`common`, `head`, `boundaryHead`). It does that through `window.__getReactRefreshIgnoredExports`, which React's Vite plugin calls. Bartok Pages applies an edit of those exports to the screen itself.

`<ClientOnly>` reads whether React is hydrating from `useSyncExternalStore()`, whose server snapshot React also uses while it hydrates. So a hydrated `<ClientOnly>` renders its fallback first, as the server did, and one that React renders by itself renders its children at once. The hook is in a component inside the `<Suspense>`, so that the boundary's own props don't change while React hydrates it.

`browser.ts` puts an error boundary around each part of a page. The boundary tells Bartok Pages about an error that the part threw while it was rendered, and Bartok Pages then shows the level's `Boundary`.

The package is type-checked and tested against the core's source next to it, and not against its build, through `paths` in `tsconfig.json` (the build uses `tsconfig.build.json`, which doesn't have them) and aliases in `vitest.config.ts`.
