# HTML in a page's data

A page that shows HTML from the server, such as rendered Markdown, an article from a CMS, or highlighted code, usually sends that HTML twice. The server renders it into the document, and the browser needs the same string again to hydrate the page, so the HTML is in the page's data too. With `markup()` and the renderer's `<Markup>`, a document contains the HTML once:

```tsx
// src/routes/posts/[slug].page.tsx
import { markup, refused } from "@bartokjs/pages";
import { Markup } from "@bartokjs/react";
import { renderMarkdown } from "../../markdown.server.ts";
import { findPost } from "../../posts.server.ts";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["posts/[slug].page"];

export async function serverLoad({ params }: Level["serverLoad"]) {
  const post = await findPost(params.slug);
  if (!post) return refused(404);

  return { title: post.title, body: markup(renderMarkdown(post.markdown)) };
}

export default function PostPage(props: Level["props"]) {
  return (
    <article>
      <h1>{props.title}</h1>
      <Markup className="prose" value={props.body} />
    </article>
  );
}
```

- **A server-rendered document contains the HTML once**, in the element that `<Markup>` renders. The page's data in the document refers to that element, and doesn't repeat the HTML. The browser reads the HTML from the element when it hydrates the page.
- **Every other response contains the HTML itself**: the page's data when a visitor navigates to the page, a client-rendered page's shell, when the shell has the page's data (see [Rendering modes](rendering-modes.md)), and the result of a [mutation](mutations.md) or a [query](queries.md), which can return a `markup()` value too.
- **`markup()` doesn't escape or sanitize the HTML.** Only pass HTML that your server made, or HTML that you sanitized. Markdown from visitors can contain raw HTML, unless the Markdown library is configured to escape it.
- **A `markup()` value can be anywhere in the data**: in an object or an array, in a layout's data, and in the common data. A page can have several. The value's type is `MarkupHandle`, from `@bartokjs/pages`, for a component that receives one as a prop.
- **A component can't read the HTML from the value.** In the browser, the value from a server-rendered document has no HTML until `<Markup>` shows it. When the page needs something from the HTML, such as a title or a list of headings, the load function returns it as separate data.
- **`<Markup>` renders a `<div>`**, and it accepts a `<div>`'s props. A link in the HTML to one of the app's pages navigates without a full page load, as in a `LinkContainer`, and `<Markup>` accepts the same options: `replace`, `scroll`, `prefetch`, and `preload`. See the renderer's readme for them: [`@bartokjs/react`](https://github.com/bartokjs/bartokjs/blob/main/packages/react/readme.md) or [`@bartokjs/preact`](https://github.com/bartokjs/bartokjs/blob/main/packages/preact/readme.md).
- **The code that creates the HTML isn't sent to the browser.** The browser's module of a page has no `serverLoad`, and no import that only `serverLoad` used. So a Markdown library or a syntax highlighter that only a load function calls stays on the server. See [Server-only and client-only files](server-only-and-client-only-files.md) for a file name that guarantees it.
- **A value that the page doesn't show at first**, such as the content of a tab that isn't open, is at the end of the document, in a script that doesn't run (`type="application/json"`). When a component shows the value, the browser reads the HTML from that script, without a request.
- **The same HTML leaves the element as it is.** When the page's data arrives again with the same HTML, after a [refetch](refetching-a-pages-data.md) or a navigation to a page whose layout shows the same value, `<Markup>` doesn't touch the element's content. A `<details>` that the visitor opened stays open, and a selection stays selected. Different HTML replaces the content.
- **Don't rely on a `<script>` in the HTML.** It runs when the browser loads the document. It doesn't run after a navigation, when the browser sets the HTML as the element's content.
- **With React, a document can lack a value's HTML**, and the browser then requests the page's data, which has it. The element is empty until the data arrives. It happens in two cases. In the first, the server rendered the value inside a `<Suspense>` that failed afterwards, so React rendered the fallback in its place, and the browser renders that part. In the second, a component shows a value that the server didn't render while a streamed document is still arriving. The end of the document, which has that value's HTML, isn't there yet. Preact's documents aren't streamed, so neither case occurs.
- **Not available yet**: components inside the HTML. For content with components in it, a page can be an MDX file. See [Pages in another file format](writing-a-plugin.md#pages-in-another-file-format) for the plugin that it needs. A button in the HTML doesn't need a component. See [Buttons in the HTML](#buttons-in-the-html) for how to handle its clicks.

## Buttons in the HTML

No component renders the HTML, so a button inside it can't have an `onClick` of its own. Use event delegation instead: The server writes the button into the HTML, with an attribute that names what the button does, and one `onClick` on `<Markup>` handles the clicks on every button.

This example adds a "Copy" button to each block of code. The server renders a block of code like this:

```html
<div class="code">
  <pre><code>npm install bartokjs</code></pre>
  <button type="button" data-action="copy">Copy</button>
</div>
```

The page's handler finds the button that was clicked, and copies the text of the block that the button is in:

```tsx
// src/routes/posts/[slug].page.tsx
import type { MouseEvent } from "react";

function act(event: MouseEvent<HTMLDivElement>) {
  if (!(event.target instanceof Element)) return;

  const button = event.target.closest('[data-action="copy"]');
  const code = button?.closest(".code")?.querySelector("pre")?.textContent;
  if (!button || !code) return;

  void navigator.clipboard.writeText(code).then(() => {
    button.textContent = "Copied";
    setTimeout(() => {
      button.textContent = "Copy";
    }, 2000);
  });
}

export default function PostPage(props: Level["props"]) {
  return (
    <article>
      <h1>{props.title}</h1>
      <Markup className="prose" value={props.body} onClick={act} />
    </article>
  );
}
```

With Preact, the handler's parameter is the DOM's `MouseEvent`, and the rest is the same.

- **Write the button on the server**, when the HTML is rendered. Most Markdown libraries let you replace how a block of code is rendered. TanStack Markdown has extensions for it, with a `renderHtml()` function.
- **The handler works for every `markup()` value that the element shows.** The listener is on the `<Markup>` element, so it also handles the buttons of the next page's HTML after a navigation. A `<script>` in the HTML wouldn't run then.
- **Keep a button's state in the DOM**, as the example does with the button's label. `<Markup>` doesn't touch the element's content while the HTML is the same, so a label or a class that the handler changed stays. Different HTML replaces the content, and the state with it.
- **Links in the HTML still navigate.** `<Markup>` calls your `onClick` first, and then handles a click on a link. To keep a link from navigating, call `event.preventDefault()` in your handler.
- **A component beside `<Markup>` can read the HTML's elements.** A list of the page's headings that marks the current section is an example. The load function returns the headings and their IDs as separate data, and the component finds each heading with `document.getElementById()`, in an effect that depends on that data.
- **Event delegation is for clicks and other events that bubble.** Content that renders from its own state, such as a chart, needs a component, which the HTML can't contain yet.

See [Markdown](markdown.md) for two complete setups: a folder of Markdown files behind one page, and a page that's a Markdown file.
