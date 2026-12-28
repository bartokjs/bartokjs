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

export async function serverLoad(ctx: Level["ctx"]) {
  const post = await findPost(ctx.params.slug);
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
- **Not available yet**: components inside the HTML. For content with components in it, a page can be an MDX file. See [Pages in another file format](writing-a-plugin.md#pages-in-another-file-format) for the plugin that it needs.

See [Markdown](markdown.md) for two complete setups: a folder of Markdown files behind one page, and a page that's a Markdown file.
