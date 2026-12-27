# Render options

A page has several levels: its layouts, and the page itself. Each level can export `renderOptions`, which controls how the page is rendered for a request. It's an object, or a function that accepts the request's context and returns one, possibly as a promise. The levels' options are merged into one object, key by key, with an inner level overriding an outer one, and the page's renderer receives the result. Bartok Pages itself reads one option, `stream`. Set it to `false` for a page that must not be streamed. Such a page is sent in one piece, after all of it has been rendered. A client that runs no scripts, like a crawler, needs the page in one piece:

```ts
// src/routes/layout.tsx
import { isbot } from "isbot";
import type { RenderOptions } from "@bartokjs/pages";

export function renderOptions(ctx: Levels["layout"]["ctx"]): RenderOptions {
  return { stream: !isbot(ctx.request.headers.get("user-agent")) };
}
```

`renderOptions` is server-only, and it isn't in the browser's copy of the module. It's only called when a document is rendered. So unlike a layout's hook, it doesn't make the pages under it send a request to the server on every navigation. If a hook creates something that the rendering needs, the hook puts it into the context under any name, and the function reads it from there. The nonce of a content security policy isn't a render option; see [Content security policy](content-security-policy.md).
