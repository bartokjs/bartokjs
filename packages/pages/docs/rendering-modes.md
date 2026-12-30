# Rendering modes

The server renders a page and the browser hydrates it, unless the page's mode is `"client"`, which makes it a client-rendered page. You set the mode with the `mode` option of `pages()`, a function that's called for each page when the routes are collected:

```ts
// vite.config.ts
pages({
  mode: (route) =>
    route.pattern.startsWith("/app")
      ? "client"
      : route.pattern.startsWith("/dev") &&
          process.env.NODE_ENV === "production"
        ? "none"
        : undefined,
});
```

`mode: () => "client"` makes every page client-rendered. An app that uses the plugins of `@bartokjs/pages/vite` directly passes the same option to `fsRoutes()`.

The function receives the page's `pattern`, its file (`page`), and its `layouts`. It runs where Vite's config runs, so the command and the environment are available. It can return:

- `"hydrate"`, or nothing: The page is rendered on the server and hydrated.
- `"client"`: The page's document is a shell, and it's the same for every visitor (apart from the nonce of a [content security policy](content-security-policy.md), if the app has one): an empty root element, the style sheets and the modules of the page's levels, and the browser entry. None of the page's code runs for it: no hook, no before-load function, and no load function. Its head has the tags that the levels declare without the page's data, which means a `head` that's an object. A `head` that's a function isn't in it. The browser calls that one when the page is loaded. So the tags of a `head` object are sent to every visitor, as the modules are. The browser finds the page by its path, as it does for a link, requests the page's data if a level has anything on the server, and renders the page. So a page's guard responds to the request for the data, and not to the request for the document: A redirect is followed in the browser, a refusal shows the level's `Boundary` there, and the document's own status is 200.
- `{ mode: "client", data: true }`: a shell that has the page's data and its head in it. The hooks, the before-load functions, and the load functions run for the document, as they do for any page's document. So the status and the headers are the page's, a redirect redirects the document, the head is in the response, and the browser doesn't request anything before it renders. This is how a client-rendered app responds with a 404 at a path that has no page: Give the catch-all page this mode, and a `serverLoad` that returns `loaded({}, { status: 404 })`. With the mode `"client"`, the catch-all page's shell has the status 200.
- `"none"`: The file isn't a page of the app. This is mostly for pages that only exist in development. A server function in the file has no route either; see [Server functions in a build](server-functions-in-a-build.md).

The consequences:

- **The server build has no component of a client-rendered page**, and none of a layout whose pages are all client-rendered. `default` and `Boundary` are removed from the server's copy of the module, along with the code that only they used. So a client-rendered page can import things that only a browser can load, at the top of its module. A layout that also has a server-rendered page is complete on both sides.
- **Make a page client-rendered when its first render depends on something that only the browser has**, such as `localStorage`. A hydrated page must first render what the server rendered, so a stored value can only replace the server's value in an effect, and the visitor sees the server's value for a moment. A client-rendered page's first render is in the browser, so its component can read the storage while it renders.
- **A form on a client-rendered page** is submitted by the script, to the page's data URL. There's no form before the script runs, so the page accepts no form at its own URL.
- **The browser doesn't reload the document for something that it can't show at the document's URL**, because it would receive the same shell again. When the server responds to the data request with something that isn't page data (a hook's own 403, an error page of a hosting platform), the browser shows the renderer's plain boundary with that status, or with 500.
- **A client-rendered page is found by its path.** If one of the app's hooks before the pages rewrites a request to a `client` page that has no server data, the rewrite isn't followed: The browser doesn't know any page for the path that it's at.
- A plugin that provides pages sets the mode in each page's entry: `{ pattern, page, layouts, mode: "client", data: true }`. It provides a file that isn't a page too, with `mode: "none"`, so that the server functions under the file's layouts are known to have no page.

## Rendering a part of a page in the browser only

`ClientOnly` is for a part of a hydrated page that only the browser can render, such as a map, a chart, or anything that reads `window`, `localStorage`, or the browser's time zone. The renderer exports it:

```tsx
import { lazy } from "react";
import { ClientOnly } from "@bartokjs/react";

const Map = lazy(() => import("../components/map.tsx"));

export default function Office() {
  return (
    <main>
      <h1>Our office</h1>
      <ClientOnly fallback={<p>Loading the map…</p>}>
        <Map center={[41.01, 28.98]} />
      </ClientOnly>
      <ClientOnly>{() => <p>Your time zone: {timeZone()}</p>}</ClientOnly>
    </main>
  );
}

function timeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
```

- **The server renders `fallback` in place of the children**, and nothing without a `fallback`. No child component runs on the server.
- **The browser renders the children after it has hydrated the page.** A hydrated page's first render must match the server's HTML, so the first render has the fallback too.
- **On a page that the browser navigates to, the children are rendered at once**, without the fallback.
- **`ClientOnly` is a `Suspense` boundary with the same fallback.** A child that suspends, such as the `lazy()` component here, shows the fallback until it's ready. With Preact, `ClientOnly` is a `Suspense` boundary when `pages()` has `suspense: true`; see [Suspense](https://github.com/bartokjs/bartokjs/blob/main/packages/preact/readme.md#suspense) in the renderer's readme.
- **Pass a function as the children when creating the content fails on the server.** An element is created where it's written, so `<p>{timeZone()}</p>` as a plain child calls `timeZone()` on the server too, and an expression that reads `window` throws there. The function is called in the browser alone.
- **A module that the server can't import needs `lazy()`**, as the map here. `ClientOnly` doesn't remove an import from the server build, and the server never loads a lazy component's module inside it.
- **Make the whole page client-rendered** when most of it depends on the browser. `ClientOnly` is for a part of a page whose other parts the server renders.

Not available yet: a mode for a page that only the server renders, something to show in the root element before the script has run (the app's own CSS can do that for now, with `#root:empty::before`), layouts that the server renders around a page that it doesn't render, and a single load function that runs on both sides (a `serverLoad` and a `clientLoad` that call the same function do that for now).
