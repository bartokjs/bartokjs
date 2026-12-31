# Loading data in the browser

A level's `clientLoad` only runs in the browser. It's for data that only a browser has, like something that it stored or the app's own cache, and for data that doesn't need a request to the server:

```tsx
import type { Levels } from "../routes.gen.ts";

type Level = Levels["inbox.page"];

export function serverLoad({ ctx }: Level["serverLoad"]) {
  return { messages: messagesOf(ctx.user) };
}

export async function clientLoad({ serverData }: Level["clientLoad"]) {
  return { ...(await serverData()), draft: localStorage.getItem("draft") };
}

export default function Inbox(props: Level["props"]) {
  // The server rendered without the draft.
  return <Compose draft={"draft" in props ? props.draft : null} />;
}
```

- **Its return value is the level's data**, and it replaces what `serverLoad` returned. A level without a `clientLoad` behaves like a level whose `clientLoad` returns `serverData()` unchanged. A `clientLoad` can return `redirect()`, `refused()`, `NO_MATCH`, and `rewrite()`, as a `serverLoad` can. If it throws, the level fails with a 500, and the error is reported the way a browser reports an uncaught error.
- **Its argument** (`Levels["…"]["clientLoad"]`) has `params`, `url`, a `signal` that's aborted when the page isn't going to be shown after all, `fetch` (the browser's, see [Calling the app's own API](loading-data-on-both-sides.md#calling-the-apps-own-api)), `services` (the browser's [services](services.md)), `locals` (what the browser's before-load functions returned, see `clientBeforeLoad` below), `serverData()`, which returns a promise of what the level's `serverLoad` returned (with nothing in it for a level without one), and `served`, which is the same data when it's already in the browser.
- **A component reads the path parameters with the renderer's `useParams()` hook**: `const { id } = useParams<Levels["links/[id].page"]>();`, with the page's type from the generated routes, or `useParams<{ id: string }>()`, with a type that nothing checks. Every load function has them in its argument, as `params`. A parameter is already percent-decoded, so don't decode it again.
- **`served` is the level's server data when the browser already has it**: for the page that the server rendered, for a shell that came with data, and after a form (whose response has the page's data). It's `undefined` for a navigation and for a refetch. When the `serverLoad` returned nothing, `served` is an empty object. With it, a `clientLoad` only loads what the server didn't: `clientLoad: (c) => c.served ?? getPosts(c.params.tag)`.
- **For one function that loads the same data on both sides, export `load`** in place of the pair. It runs on the server for a document and in the browser for a navigation, and it doesn't run again when the browser hydrates the page. See [Loading data on both sides](loading-data-on-both-sides.md).
- **A `clientLoad` that calls a server query passes its argument to `run()`**: `search.run(c, { text })`. The call is then for the page that the `clientLoad` loads. A plain call (`search({ text })`) is for the page that's shown, which during a navigation is the page that the visitor leaves, so a query under a folder with a path parameter gets that page's parameters.
- **The server receives one request** for all of a page's levels, as always. A `clientLoad` doesn't wait for that request unless it calls `serverData()`, so whatever it fetches itself is fetched in parallel, and the load functions of a page's levels run concurrently.
- **The server receives no request at all** when every level of the page that has something on the server (hooks, a before-load function, or a load function) has a `clientLoad` too, and none of them calls `serverData()`. A load function that already has its data, in its own cache, shows the page without a request to the server. The request is sent when the first of them calls `serverData()`. Nothing on the server runs for a navigation that sends no request, not even a hook that guards the page: A `clientLoad` on the layout that has the guard opts into that. When a level has something on the server and no `clientLoad`, the request is sent at once, as before.
- **On the server**, the page is rendered with what `serverLoad` returned, and the browser hydrates it with the same data. `clientLoad` runs right after that, with `serverData()` resolved from the document, and the page is rendered again with what it returned (unless that's the server's data unchanged). So a level's props are one or the other, and their type reflects that: `Levels["…"]["props"]` is the server's data or the browser's, and a component must treat a value that only the browser adds as optional.
- **A client-rendered page** (see [Rendering modes](rendering-modes.md)) has the `clientLoad`'s data from its first render, because there's nothing to hydrate. Its `props` type is the type of the `clientLoad`'s data alone.
- **When the server responds with something else** (a redirect, a level that refused, another page), the browser acts on that response, and the `clientLoad`s' return values are discarded.
- **A refetch** (`useRefetch()`) and a submitted form run `clientLoad` again, as they send a request to the server again.
- **`clientLoad` is removed from the server build**, along with the imports that only it used, just as `serverLoad` is removed from the browser build.
- **A `clientLoad` can set common data** with `loaded(props, { common })`, for a layout above it to read. See [Pages and layouts](pages-and-layouts.md#exports) for the `common` export. The server doesn't run a `clientLoad`, so a document is rendered with the layout's default, or with what a `serverLoad` set, and the value changes once the browser has run the `clientLoad`. After a navigation, the page is shown with the value from the start. The other options of `loaded()`, a status and headers, only apply on the server, and they aren't read from a `clientLoad`.

A layout's `clientBeforeLoad` is the browser's before-load function. Use it for values that the load functions under it share, and for decisions that don't need the server:

```tsx
export function clientBeforeLoad({
  url,
}: Levels["app/layout"]["clientBeforeLoad"]) {
  const session = readSession();
  if (!session) return redirect(`/login?from=${url.pathname}`);
  return { cache: cacheFor(session) };
}
```

- **When it runs**: every time the browser loads a page under the layout, after the outer layouts' `clientBeforeLoad`s, before any `clientLoad`, and before the request to the server. For the page that the server rendered, it runs once the browser has hydrated the page, just before the `clientLoad`s. See [The order of before-load and load functions](pages-and-layouts.md#the-order-of-before-load-and-load-functions) for the whole sequence, with the server's functions.
- **Its return value** is in the `locals` of the inner layouts' `clientBeforeLoad`s, and of every `clientLoad` from its own level inward, typed by the generated routes. These `locals` are the browser's. A `serverLoad` has the values that the `serverBeforeLoad`s returned in its own `locals`, and neither side has the other's.
- **`redirect()`** sends the browser to another URL, and the server receives no request for the page. **`refused()`**, or an error that it throws, is a failure of its level: The levels from it inward load nothing, and the outer layouts are shown with their data, which is requested from the server as for any page. (The server may refuse an outer level, and the browser shows that refusal instead.)
- **`NO_MATCH`** leaves the URL to the next page that matches it, and **`rewrite()`** shows the page at another path. No load function of the page runs. See [Declining a page and rewriting in the browser](#declining-a-page-and-rewriting-in-the-browser).
- **The server's hooks and before-load functions still guard the page's data.** `clientBeforeLoad` only controls what the browser shows, based on the data that the browser has.
- **The request for the server's data waits for it**, for the pages under a layout that has a `clientBeforeLoad`. The request is no longer sent at the same time as the request for the page's modules.
- **For a before-load function that the server runs for a document as well, export `beforeLoad`.** A redirect, a `NO_MATCH`, or a rewrite from it is then in the document's own response, and the browser doesn't replace a page that the visitor has already seen. See [A before-load function on both sides](loading-data-on-both-sides.md#a-before-load-function-on-both-sides).

See [Which load function to use](pages-and-layouts.md#which-load-function-to-use) for how a `clientLoad` compares with a `serverLoad` and a `load`.

## Declining a page and rewriting in the browser

A `load`, a `clientLoad`, a `beforeLoad`, and a `clientBeforeLoad` can return Bartok's `NO_MATCH` and `rewrite()`, as a hook and a `serverLoad` can. `@bartokjs/pages` exports both:

```tsx
// src/routes/links/[slug].page.tsx
import { NO_MATCH, rewrite } from "@bartokjs/pages";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["links/[slug].page"];

interface Link {
  url: string;
  visits: number;
}

export async function load({ params, signal }: Level["load"]) {
  const response = await fetch(`https://api.example.com/links/${params.slug}`, {
    signal,
  });
  // No such link: the app's catch-all page is shown.
  if (response.status === 404) return NO_MATCH;
  // The sign-in page, at the link's URL.
  if (response.status === 401) return rewrite("/sign-in");

  return { link: (await response.json()) as Link };
}
```

- **`NO_MATCH` leaves the URL to the next page that matches it**: a catch-all page, such as `[...notFound].page.tsx`, or the second of two pages at the same path (see [Pages and layouts](pages-and-layouts.md)). The browser finds that page as the server's router does, loads it, and shows it. The address bar keeps the URL, and no document is loaded.
- **`rewrite(path)` shows the page at another path.** The address bar keeps the URL here too. The target page's load functions get the target's `params` and the browser's `url`, and `useLocation().rendered` has the target's path with the URL's query string. See [The URL that a page was rendered for](pages-and-layouts.md#the-url-that-a-page-was-rendered-for).
- **They're the values that `bartokjs` exports**, so a hook and a `serverLoad` accept them too. Import them from `@bartokjs/pages` in a page or a layout.
- **A `load` and a `beforeLoad` return them on the server too**, for a document. Bartok's router continues with the next route, or with the rewrite's target, as it does for a `serverLoad`. So a document and a navigation show the same page.
- **A `clientLoad` and a `clientBeforeLoad` of a server-rendered page run after hydration.** The visitor sees the page that the server rendered, and then the other page replaces it. A `redirect()` from them has the same delay. When the document itself must show the other page, decide on the server as well: in a `load`, a `beforeLoad`, a `serverLoad`, or a hook. A client-rendered page has no such delay, because its document is a shell.
- **The browser requests the next page's server data with the `_declined` query parameter**, which names the pages that declined in the browser. The server skips those pages for that request, and the next page responds, behind its own hooks. Anyone can send the parameter, and receives what the next page sends to that visitor. So a page that declines in the browser is hidden, and it isn't protected. Guard a page's data on the server.
- **When no page is left**, the browser shows the renderer's plain boundary with the status 404: after a `NO_MATCH` without a next page, and after a rewrite to a path that has no page. It doesn't load a document, because the server would render the page that declined again. When the request for the next page's data gets no response, the status is 500.
- **More than 10 declines and rewrites for one navigation are an error.** It's reported the way a browser reports an uncaught error, and the browser shows the renderer's plain boundary with the status 500.
- **A refetch and a submitted form run the browser's load functions again**, for the page that's shown. When one of them declines or rewrites, the browser shows the other page, as after a navigation. With `stay: true`, the page stays as it is, and a refetch's `error` has the status 200. A page that's shown in another page's place is refetched by itself: The load functions of the page that declined don't run again until the next navigation.
- **A host of files ignores `_declined`**, and sends the path's data file as the build wrote it. When that file has the data of the page that declined, the browser shows the renderer's plain boundary with the status 404. See [Static sites](static-sites.md) for which pages have a data file.
