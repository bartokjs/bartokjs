# Loading data in the browser

A level's `clientLoad` only runs in the browser. It's for data that only a browser has, like something that it stored or the app's own cache, and for data that doesn't need a request to the server:

```tsx
import type { Levels } from "../routes.gen.ts";

type Level = Levels["inbox.page"];

export function serverLoad(ctx: Level["ctx"]) {
  return { messages: messagesOf(ctx.user) };
}

export async function clientLoad({ serverData }: Level["client"]) {
  return { ...(await serverData()), draft: localStorage.getItem("draft") };
}

export default function Inbox(props: Level["props"]) {
  // The server rendered without the draft.
  return <Compose draft={"draft" in props ? props.draft : null} />;
}
```

- **Its return value is the level's data**, and it replaces what `serverLoad` returned. A level without a `clientLoad` behaves like a level whose `clientLoad` returns `serverData()` unchanged. A `clientLoad` can return `redirect()` and `refused()`, as a `serverLoad` can. If it throws, the level fails with a 500, and the error is reported the way a browser reports an uncaught error.
- **Its argument** (`Levels["…"]["client"]`) has `params`, `url`, a `signal` that's aborted when the page isn't going to be shown after all, `locals` (what the browser's before-load functions returned, see `clientBeforeLoad` below), `serverData()`, which returns a promise of what the level's `serverLoad` returned (with nothing in it for a level without one), and `served`, which is the same data when it's already in the browser.
- **A component reads the path parameters with the renderer's `useParams()` hook**: `const { id } = useParams<Levels["links/[id].page"]>();`, with the page's type from the generated routes, or `useParams<{ id: string }>()`, with a type that nothing checks. A load function has them in its argument: `params` in a `clientLoad`, and `ctx.params` in a `serverLoad`. A parameter is already percent-decoded, so don't decode it again.
- **A load function for both sides** is a pair that calls the same function: `serverLoad` for a document, and a `clientLoad` that doesn't send a request to the server for a navigation. `served` keeps the pair from loading the same data twice. It's the level's server data for the page that the server rendered, for a shell that came with data, and after a form (whose response has the page's data). It's `undefined` for a navigation and for a refetch. For example: `clientLoad: (c) => c.served ?? getPosts(c.params.tag)`. When the `serverLoad` returned nothing, `served` is an empty object.
- **The server receives one request** for all of a page's levels, as always. A `clientLoad` doesn't wait for that request unless it calls `serverData()`, so whatever it fetches itself is fetched in parallel, and the load functions of a page's levels run concurrently.
- **The server receives no request at all** when every level of the page that has something on the server (hooks, a before-load function, or a load function) has a `clientLoad` too, and none of them calls `serverData()`. A load function that already has its data, in its own cache, shows the page without a request to the server. The request is sent when the first of them calls `serverData()`. Nothing on the server runs for a navigation that sends no request, not even a hook that guards the page: A `clientLoad` on the layout that has the guard opts into that. When a level has something on the server and no `clientLoad`, the request is sent at once, as before.
- **On the server**, the page is rendered with what `serverLoad` returned, and the browser hydrates it with the same data. `clientLoad` runs right after that, with `serverData()` resolved from the document, and the page is rendered again with what it returned (unless that's the server's data unchanged). So a level's props are one or the other, and their type reflects that: `Levels["…"]["props"]` is the server's data or the browser's, and a component must treat a value that only the browser adds as optional.
- **A client-rendered page** (see [Rendering modes](rendering-modes.md)) has the `clientLoad`'s data from its first render, because there's nothing to hydrate. Its `props` type is the type of the `clientLoad`'s data alone.
- **When the server responds with something else** (a redirect, a level that refused, another page), the browser acts on that response, and the `clientLoad`s' return values are discarded.
- **A refetch** (`useRefetch()`) and a submitted form run `clientLoad` again, as they send a request to the server again.
- **`clientLoad` is removed from the server build**, along with the imports that only it used, just as `serverLoad` is removed from the browser build.
- **Not available in a `clientLoad`**: The options of `loaded()` (`common`, a status, headers) only apply on the server, and they aren't read from a `clientLoad`. `NO_MATCH` and `rewrite()` are server-only too.

A layout's `clientBeforeLoad` is the browser's before-load function. Use it for values that the load functions under it share, and for decisions that don't need the server:

```tsx
export function clientBeforeLoad({
  url,
}: Levels["app/layout"]["clientBefore"]) {
  const session = readSession();
  if (!session) return redirect(`/login?from=${url.pathname}`);
  return { cache: cacheFor(session) };
}
```

- **When it runs**: every time the browser loads a page under the layout, after the outer layouts' `clientBeforeLoad`s, before any `clientLoad`, and before the request to the server. For the page that the server rendered, it runs once the browser has hydrated the page, just before the `clientLoad`s.
- **Its return value** is in the `locals` of the inner layouts, and of every `clientLoad` from its own level inward, typed by the generated routes. These `locals` are the browser's. The `ctx.locals` that `serverBeforeLoad` returns are the server's, and neither side has the other's.
- **`redirect()`** sends the browser to another URL, and the server receives no request for the page. **`refused()`**, or an error that it throws, is a failure of its level: The levels from it inward load nothing, and the outer layouts are shown with their data, which is requested from the server as for any page. (The server may refuse an outer level, and the browser shows that refusal instead.)
- **The server's hooks and before-load functions still guard the page's data.** `clientBeforeLoad` only controls what the browser shows, based on the data that the browser has.
- **The request for the server's data waits for it**, for the pages under a layout that has a `clientBeforeLoad`. The request is no longer sent at the same time as the request for the page's modules.
