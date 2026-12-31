# Markdown

Markdown that the server renders needs no JavaScript in the browser. A load function renders the Markdown and returns the HTML with `markup()`, and the document contains that HTML once. See [HTML in a page's data](html-in-a-pages-data.md) for how `markup()` and `<Markup>` work. This page shows two setups: a folder of Markdown files behind one page, as for documentation or a blog, and a single page that's a Markdown file.

The examples use [TanStack Markdown](https://github.com/TanStack/markdown). Any library that returns HTML works the same way.

For content with components in it, use MDX. See [Pages in another file format](writing-a-plugin.md#pages-in-another-file-format) for the setup.

## A folder of Markdown files behind one page

A server-only module imports the files and renders the one that a page asks for:

```ts
// src/content.server.ts
import { renderHtml } from "@tanstack/markdown/html";
import { parseMarkdown } from "@tanstack/markdown/parser";

// Each Markdown file under `src/content`, as a function that imports the
// file's text.
const files = import.meta.glob<string>("./content/**/*.md", {
  query: "?raw",
  import: "default",
});

export async function articleAt(path: string) {
  const source = await files[`./content${path}.md`]?.();
  if (source === undefined) return undefined;

  return {
    title: /^# (.+)$/m.exec(source)?.[1] ?? "Untitled",
    html: renderHtml(parseMarkdown(source)),
  };
}
```

A catch-all page shows the file at its path:

```tsx
// src/routes/docs/[...path].page.tsx
import { markup, refused } from "@bartokjs/pages";
import { Markup } from "@bartokjs/react";
import { articleAt } from "../../content.server.ts";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["docs/[...path].page"];

export async function serverLoad({ params }: Level["serverLoad"]) {
  // For `/docs/guide/routes`, `path` is `/guide/routes`.
  const article = await articleAt(params.path);
  if (!article) return refused(404);

  return { title: article.title, body: markup(article.html) };
}

export const head: Level["head"] = ({ title }) => ({ title });

export default function ArticlePage(props: Level["props"]) {
  return (
    <main>
      <Markup value={props.body} />
    </main>
  );
}
```

- **The server build contains the files' text.** `import.meta.glob` is Vite's function, and Vite resolves it when the app is built. The built server doesn't read the file system for an article, so the page also works on a platform without one.
- **In development, an edit to a Markdown file is shown in the open page**, without a full page load. The file is a module that the server runs, and the page requests its data again when such a module is edited.
- **A path without a file is a 404.** `refused(404)` renders the nearest `Boundary`.
- **A link from one file to another needs the other page's path**: `/docs/guide/hooks`, where the file has `hooks.md`. Rewrite the links when the Markdown is rendered. TanStack Markdown has the `urlTransform` option for it, which `parseMarkdown()` and `renderHtml()` accept. A rewritten link navigates without a full page load, because `<Markup>` handles the links inside it.
- **Syntax highlighting belongs in the same module.** Pass a highlighter to the Markdown library (`highlighter`, with TanStack Markdown). The browser receives the highlighted HTML and the theme's CSS, and not the highlighter.
- **To prerender the pages, list their paths.** A page with a path parameter must be in the list once for each value, and Vite's config can read the folder:

  ```ts
  // vite.config.ts
  import { globSync } from "node:fs";

  pages({
    prerender: globSync("**/*.md", { cwd: "src/content" }).map(
      (file) => "/docs/" + file.replaceAll("\\", "/").slice(0, -".md".length),
    ),
  });
  ```

  See [Prerendering pages](prerendering-pages.md) and [Static sites](static-sites.md) for the details.

## A page that's a Markdown file

A page can be the Markdown file itself, such as `src/routes/about.page.md`.

An MDX file can be a page in the same way, with MDX's own Vite plugin, and its content can use components. The content of an MDX page is the page's component, so the browser downloads it as JavaScript in addition to the HTML in the document. A page of plain Markdown doesn't need that. With the plugin below, its content reaches the browser as HTML, in the document or in the page's data, and never as JavaScript. See [Pages in another file format](writing-a-plugin.md#pages-in-another-file-format) for MDX pages.

The plugin compiles a `.page.md` file to a module with a `serverLoad` that returns the HTML, a `head` with the title from the frontmatter, and a component that shows the HTML:

```ts
// vite.config.ts
import type { PagesApi } from "@bartokjs/pages/vite";
import { pages } from "@bartokjs/react/vite";
import { renderHtml } from "@tanstack/markdown/html";
import { parseMarkdown } from "@tanstack/markdown/parser";
import react from "@vitejs/plugin-react";
import { vavite } from "vavite";
import { defineConfig, type Plugin } from "vite";

const markdownPages: Plugin = {
  name: "markdown-pages",
  enforce: "pre",
  api: {
    bartokPages: {
      levelExports(file) {
        if (file.endsWith(".md")) return ["serverLoad", "head"];
      },
    } satisfies PagesApi,
  },
  transform(source, id) {
    // An import with a query, such as `?raw`, is for another plugin, unless
    // the query is only Vite's version of the file.
    const [file, query = ""] = id.split("?");
    if (!file!.endsWith(".page.md") || !/^(?:[vt]=[^&]*&?)*$/.test(query)) {
      return;
    }

    const document = parseMarkdown(source);
    const html = renderHtml(document);
    const title =
      /^title:\s*(.+)$/m.exec(document.frontmatter ?? "")?.[1] ?? "Untitled";

    return {
      code: [
        `import { markup } from "@bartokjs/pages";`,
        `import { Markup } from "@bartokjs/react";`,
        `import { createElement } from "react";`,
        `const html = ${JSON.stringify(html)};`,
        `export function serverLoad() {`,
        `  return { body: markup(html) };`,
        `}`,
        `export const head = { title: ${JSON.stringify(title)} };`,
        `export default function MarkdownPage(props) {`,
        `  return createElement("main", null, createElement(Markup, { value: props.body }));`,
        `}`,
      ].join("\n"),
      map: null,
      moduleType: "js",
    };
  },
};

export default defineConfig({
  plugins: [markdownPages, react(), pages(), vavite()],
});
```

- **`levelExports` reports the module's exports.** Bartok Pages generates the routes before any plugin compiles a file, so the plugin has to say that a `.md` page will export `serverLoad` and `head`. See [Pages in another file format](writing-a-plugin.md#pages-in-another-file-format) for the details.
- **The browser's module has no HTML.** The HTML is a constant that only `serverLoad` uses. The browser's module of a page has no `serverLoad`, so it has no such constant either. It has the component and the `head`.
- **`moduleType: "js"` is required.** Vite determines a module's type from the file's extension, and the result of this `transform` is JavaScript. `enforce: "pre"` runs the plugin before Vite's own plugins.
- **TypeScript needs a declaration for the modules**, for the generated routes, which import the file:

  ```ts
  // src/markdown-pages.d.ts
  declare module "*.page.md" {
    import type { HeadOf, MarkupHandle } from "@bartokjs/pages";
    import type { ReactElement } from "react";

    export function serverLoad(): { body: MarkupHandle };
    export const head: HeadOf;
    export default function MarkdownPage(props: {
      body: MarkupHandle;
    }): ReactElement;
  }
  ```
