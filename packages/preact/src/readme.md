# The source of Bartok Pages for Preact

This page describes the modules of `@bartokjs/preact`, for someone who reads or changes the package's source. See [the package's readme](../readme.md) for how to use the package.

- `nest.ts`: the parts of a page as one element.
- `server.ts` and `browser.ts`: the two halves of the renderer. Each exports `renderer`.
- `server-suspense.ts`: the server half that waits for the parts that suspend.
- `context.ts`, `link.tsx`, `link-container.tsx`, and `markup.tsx`: what a page imports through `index.ts` (`Link`, `LinkContainer`, `Markup`, `useLocation()`, `useParams()`, `useNavigate()`, `useNavigationBlocker(condition)`). `<Markup value>` is a `LinkContainer` whose content is the HTML of a `markup()` value, so the links inside it navigate as a `<Link>` does.
- `vite.ts`: `pages()`.

`browser.ts` puts an error boundary around each part of a page. The boundary tells Bartok Pages about an error that the part threw while it was rendered, and Bartok Pages then shows the level's `Boundary`.

The package is type-checked and tested against the core's source next to it, and not against its build, through `paths` in `tsconfig.json` (the build uses `tsconfig.build.json`, which doesn't have them) and aliases in `vitest.config.ts`. `Suspense` is only in `preact/compat`, and nothing here imports it except the tests.
