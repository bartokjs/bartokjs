# Playground for Solid

A trial of [Solid 2.0](https://www.solidjs.com) as a renderer of [Bartok Pages](../../packages/pages). There is no `@bartokjs/solid` package yet: the renderer is five files in this app, in [`src/renderer`](src/renderer), and `vite.config.ts` names its two halves to the plugins of `@bartokjs/pages` the way a renderer's own `pages()` would name its package. Nothing in `packages/` was changed for it.

```sh
pnpm build                                         # the app imports the built packages
pnpm --filter @bartokjs/playground-solid dev       # the Vite dev server, with the app in it
pnpm --filter @bartokjs/playground-solid build     # the client and the server into dist/
pnpm --filter @bartokjs/playground-solid start     # the built server, on port 3002
```

## The renderer

- `src/renderer/tree.ts`: the parts of a page as one tree, shared by the server and the browser, so that both allocate the same hydration IDs. Each part is a `Level`. A `Level` stays mounted while the part at its index has the same component, and its props are a store (`createProjection()`) that every new set of props is reconciled into. So a layout is rendered once and its props change under it, and a list item whose data didn't change keeps its element. `Root` renders Solid's `HydrationScript` before the parts: Solid's bootstrap script is inside the root element, and the browser's copy of the component renders nothing.
- `src/renderer/server.ts`: `renderToStream()`. The stream is returned when the shell is complete, and the entry script is written after the shell (`onCompleteShell`), so the browser hydrates the shell while the rest streams. With `stream: false`, the renderer awaits the whole page. When the request has a nonce for a content security policy (`scripts.nonce`), the renderer gives it to `renderToStream()` and to `HydrationScript`, and writes it on the entry script.
- `src/renderer/browser.ts`: `hydrate()` or `render()`, with signals that follow the source, the navigation, the forms, and the refetching.
- `src/renderer/context.ts`: `useLocation()`, `useNavigate()`, `useForm()`, and `useRefetch()`. Their results have reactive getters (`location.current`, `form.pending`), where the React and Preact hooks return plain values.
- `src/renderer/link.ts`: `Link`.

The renderer's files have no JSX. They use `createComponent()` and `dynamic()`, which are the same calls on the server and in the browser, so a package made of them needs no Solid compiler in its build.

## The pages

- `src/routes/(home).page.tsx`: data from the server, and a counter to see that the page was hydrated.
- `src/routes/slow/(slow).page.tsx`: a part inside a `<Loading>` that takes a second. The rest of the document is hydrated meanwhile: its counter counts before the part arrives. A crawler gets the page whole (`curl -A Googlebot localhost:3002/slow`).
- `src/routes/held/(held).page.tsx`: an async read with no `<Loading>` around it. The server sends the document when the read settles. In the browser, the previous page stays until then, and the link has `data-pending`.
- `src/routes/broken/(broken).page.tsx`: a part whose async read rejects on the server. With the page's own `<Errored>` around it, the server sends the fallback, and the browser keeps it. `/broken?early` and `/broken?late` have a second part with no `<Errored>`: see "Differences from React" below.
- `src/routes/guestbook/(guestbook).page.tsx`: two server forms. They work with scripts turned off.
- `src/routes/crash/(crash).page.tsx`: a page that throws in the browser, at a click or, at `/crash?now`, while it's rendered. Its `Boundary` replaces it inside the root layout.
- `src/routes/client/(client).page.tsx`: a client-rendered page (`mode` in `vite.config.ts`). Its document is an empty shell.
- `src/routes/[...notFound].page.tsx`: a 404, which also changes a prop of the root layout (`common`).

## Differences from React

- **A component runs once.** A page reads `props.entries` where it uses it, and doesn't destructure its props.
- **A rejected async read is serialized.** React retries a failed `<Suspense>` part in the browser. Solid tells the browser what the server was answered, and the browser doesn't ask again. So a part that rejects on the server with no `<Errored>` around it ends at the page's boundary in the browser. The renderer fails such a page on the server while it still can: when the rejection comes before the stream is returned (`/broken?early`), and always for a page that isn't streamed. After the stream began (`/broken?late`), the response is a 200, and the browser shows the boundary.
- **`<Loading>` doesn't catch a synchronous throw.** A component that throws on the server fails the page, inside a `<Loading>` or not.
- **Navigations are transitions without `startTransition()`.** A page that reads something pending outside a `<Loading>` is held behind the page that is shown.

## Not here yet

- `useNavigationBlocker()` and `LinkContainer`, which the other two renderers have.
- Head tags from Solid's own `useHead()`, and the asset links of `lazy()` chunks. `renderToStream()` hands them to `onHead`, and a renderer has no way to add to the document's head. A page's `head` export works as with the other renderers.
- The app's own `configureServerErrors()` hook. The renderer passes `onError` to `renderToStream()`, and a per-render hook replaces the ambient one.
- Tests. `tests/pages` is written for React and aliased to Preact, and Solid needs its own copy of every page there.
