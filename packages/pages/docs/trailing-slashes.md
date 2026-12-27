# Trailing slashes

`/about` and `/about/` are the same page: Bartok's routes ignore a trailing slash. By default, the page is served at both URLs, and the browser's address bar keeps the slash. `trailingSlash` gives every page a single URL:

```ts
// vite.config.ts
pages({ trailingSlash: "redirect" });
```

- **With `"redirect"`, the server redirects a request for the document** at `/about/` to `/about`, with a 308. None of the page's hooks and load functions run for the redirect.
- **The browser does the same without a request.** A link or a `navigate()` to `/about/` goes to `/about`, and so does a load function's redirect. If a document is loaded at `/about/` from a static file host or as [a single-page app](single-page-apps.md), the browser removes the slash from the address bar.
- **With `"canonical"`, the page is still served at `/about/`.** Its document has the header `Link: </about>; rel="canonical"`, and the browser changes nothing.
- **The parameter of a catch-all page never has the slash**, with or without the option: For `docs/[...path].page.tsx`, `path` is `/intro` at both `/docs/intro` and `/docs/intro/`, and it's empty at `/docs/`. So the option applies to catch-all pages too.
- **The option is for pages only.** For the app's other routes, use Bartok's [`trailingSlash()`](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/trailing-slash.md), which the pages use on the server. When only the app uses the plugin, it applies to the pages' documents too, but the browser keeps the slash on a navigation.
- **With `"redirect"`, write the paths in [`prerender`](prerendering-pages.md) without a trailing slash.** A redirect fails the build. Don't use the option on a host that adds a slash to every path.
