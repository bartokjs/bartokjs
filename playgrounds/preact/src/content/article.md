---
title: Markup
---

# HTML that the server made

This page's content is Markdown that the server turned into HTML in its `serverLoad`. The document has the HTML once, in the page. The page's data refers to the element and does not repeat it.

## What to look at

- View the document's source: the script `bartok-pages-data` has no text of this article.
- Go to [the notes](/markup/notes), a page that is a Markdown file, and come back. The data that the browser requests for a navigation has the HTML.
- Press "Load again". The time changes and this element stays as it is.

## A table and some code

| Response      | The HTML is in |
| ------------- | -------------- |
| A document    | the page       |
| A page's data | the data       |

```ts
export function serverLoad() {
  return { body: markup(renderMarkdown(source).html) };
}
```

A link to [another page of the app](/todo) navigates without loading a document, and [a link elsewhere](https://example.com/) is the browser's.
