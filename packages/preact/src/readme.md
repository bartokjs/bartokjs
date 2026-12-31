# The source of Bartok Pages for Preact

This page describes the modules of `@bartokjs/preact`, for someone who reads or changes the package's source. See [the package's readme](../readme.md) for how to use the package.

- `nest.ts`: the parts of a page as one element.
- `server.ts` and `browser.ts`: the two halves of the renderer. Each exports `renderer`.
- `server-suspense.ts`: the server half that waits for the parts that suspend.
- `browser-suspense.ts`: the browser half for the same apps. It gives `<ClientOnly>` the `Suspense` of `preact/compat`.
- `context.ts`, `link.tsx`, `link-container.tsx`, `markup.tsx`, and `client-only.tsx`: what a page imports through `index.ts` (`Link`, `LinkContainer`, `Markup`, `ClientOnly`, `useLocation()`, `useParams()`, `useRequestContext()`, `useServices()`, `useNavigate()`, `useNavigationBlocker(condition)`). `<Markup value>` is a `LinkContainer` whose content is the HTML of a `markup()` value, so the links inside it navigate as a `<Link>` does.
- `vite.ts`: `pages()`.

`browser.ts` puts an error boundary around each part of a page. The boundary tells Bartok Pages about an error that the part threw while it was rendered, and Bartok Pages then shows the level's `Boundary`.

The package is type-checked and tested against the core's source next to it, and not against its build, through `paths` in `tsconfig.json` (the build uses `tsconfig.build.json`, which doesn't have them) and aliases in `vitest.config.ts`. `Suspense` is only in `preact/compat`, and nothing here imports it except `browser-suspense.ts` and the tests.

`<ClientOnly>` asks the browser half two things through a context (`Browser` in `context.ts`): whether the page is mounted, and the `Suspense` component, if the app has one. The server half provides no such context, so `<ClientOnly>` renders its fallback there. The browser half says that the page is mounted in a layout effect of its root, which runs after the layout effects of every `<ClientOnly>` in a hydrated page. So each of those renders its fallback first, as the server did, and a `<ClientOnly>` that's rendered later renders its children at once.
