# Content security policy

A `Content-Security-Policy` with a nonce allows a script or a style only when its `nonce` attribute has the value that's in the response's header. The value has to be new for each response, and every script and style of the document needs it: the app's own, the inline scripts that React sends with a streamed page, and the HTML that a plugin writes. In Bartok Pages, a hook creates the nonce, puts it into the context as `cspNonce`, and sets the header. Bartok Pages reads `ctx.cspNonce` when it renders a document, and writes the nonce on everything that the policy applies to.

```ts
// src/shared.ts
import { chain, type BaseContext } from "bartokjs";

export const shared = chain<BaseContext>()
  .derive("cspNonce", () => crypto.randomUUID())
  .afterSerialization((response, ctx) => {
    const nonce = `'nonce-${ctx.cspNonce}'`;
    response.headers.set(
      "content-security-policy",
      `script-src ${nonce}; style-src ${nonce}; object-src 'none'; base-uri 'self'`,
    );
  });

// src/entry.server.ts
bartok().use(shared).use(pages);
```

You write the policy yourself, and this one is only an example. With a `cspNonce` in the context, the document has the nonce in these places:

- **The app's scripts and style sheets**: the browser entry, the modules that are preloaded, the style sheets of the page's levels, and in development, the styles that Vite puts into the document.
- **The tags of the levels' `head` exports**: every `<script>` and `<style>`, and every `<link>` to a style sheet or to a preload. The server writes the nonce on them, and the browser sets it on the ones that it adds after a navigation. You don't write the nonce in a `head`.
- **The renderer's own scripts.** React writes an inline script for each part of a streamed page that arrives later, and the tag of the browser entry. `@bartokjs/react` passes the nonce to React. Preact writes no script of its own.
- **A `<meta property="csp-nonce">` tag**, whose `nonce` is the value. Vite's client reads the nonce from this tag: in development for the styles that it adds, and in a build for the style sheets and the preloads of a dynamic import. It's the tag that Vite's `html.cspNonce` option writes into an `index.html`.
- **The HTML that a plugin writes**: A plugin's `serverRender` function receives the nonce; see [Hooks for a server-rendered document](writing-a-plugin.md#hooks-for-a-server-rendered-document).

The page's data is in a `<script type="application/json">`, which a browser doesn't run, so a policy doesn't apply to it and it has no nonce.

- **Set `cspNonce` before the pages**: in the chain that the app uses before `pages`, as above, or in a plugin's `serverHooks`. A layout's `serverHooks` don't run for the shell of a [client-rendered page](rendering-modes.md), so a nonce that a layout's hook creates isn't in that document. The nonce isn't a [render option](render-options.md) for the same reason: No level's `renderOptions` is called for a shell, or for a page whose root layout failed.
- **The value must be base64**: letters, digits, `+`, `/`, `-`, and `_`, with up to two `=` at the end. A policy's nonce can't contain any other character. `crypto.randomUUID()` returns such a value, and so does a base64 encoding of random bytes. Any other value fails the document with a 500 response, so a nonce is never written into HTML unescaped, even when your hook reads it from a header that a proxy sets.
- **The nonce belongs to the document.** After a navigation in the browser, the page's data comes with a new header and a new nonce, and nothing uses that nonce: The document's policy stays in force, with the nonce that the document was sent with.
- **`base-uri` can't be `'none'`.** The navigation adds a `<base>` element with the URL of the page that's shown, which relative URLs resolve against. `'self'` allows it.
- **A nonce doesn't allow a `style` attribute.** With a nonce in `style-src`, a browser refuses the `style` attributes of the HTML that the server rendered. Use a class instead. See [`style-src`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/style-src) on MDN for what the directive applies to.
- **A [prerendered page](prerendering-pages.md) can't have a nonce.** The file would have the nonce of the request that the build sent, and every response needs a new one. Its policy has to allow the app's scripts by their origin (`'self'`), and an inline script by its hash.
- **A [single-page app](single-page-apps.md) has no server** to create a nonce, so the rule for a prerendered page applies to it too.
