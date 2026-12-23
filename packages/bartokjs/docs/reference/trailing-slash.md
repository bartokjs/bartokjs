# Trailing slash

`/about` and `/about/` match the same route in Bartok, and get the same response. That's fine for an API. A page then has two URLs, though, which search engines, caches, and analytics can treat as two pages, and its relative links resolve to different URLs. `trailingSlash()` makes the path without the slash the page's only URL, or its canonical one.

```ts
import { bartok, html } from "bartokjs";
import { trailingSlash } from "bartokjs/trailing-slash";

const app = bartok()
  .use(trailingSlash("redirect"))
  .get("/", () => html("<h1>Home</h1>"))
  .get("/about", () => html("<h1>About</h1>"));
```

- **`"redirect"`** redirects `/about/` to `/about` with a 308.
- **`"canonical"`** handles `/about/` like `/about`, and adds the header `Link: </about>; rel="canonical"` to the response if its status is 200. Search engines take it as a hint for which URL to list. The visitor stays at `/about/`, so relative links still resolve against that path. If the route has set a canonical link in the `Link` header itself, that one is kept. The plugin doesn't look into the HTML, so a `<link rel="canonical">` there should name the same URL.
- **`"ignore"`** does nothing. It's for an app where only some routes have a policy.
- **Both keep the query string**, and both remove every slash at the end: `/about//?page=2` becomes `/about?page=2`. For a [rewritten](rewrites.md) request, they use the path that the client sent.
- **Only `GET` and `HEAD` requests are affected**, and only for the routes after `trailingSlash()`. A request that no route matches still gets its 404. A request with an `Upgrade` header is handled as it is, because WebSocket clients don't follow redirects.
- **A route whose pattern ends with `{+name}` is left alone.** The slash is a part of the parameter's value there, and the handler may need it. That includes `serveStatic()`, `mount()`, and `proxy()`. If the slash means nothing to such a route, give the route a policy of its own, as described below.
- **A path that starts with two slashes is left alone.** In a `Location` header, `//example.com/about` is a URL on another host, so such a redirect would be an open redirect.
- **A route's own policy** is in its [meta](meta.md):

  ```ts
  import { bartok, meta, text } from "bartokjs";
  import { trailingSlash, trailingSlashPolicy } from "bartokjs/trailing-slash";

  const app = bartok()
    .use(trailingSlash("redirect"))
    .get("/legacy", meta(trailingSlashPolicy, "ignore"), (ctx) =>
      text(`You asked for ${ctx.request.path}`),
    );
  ```

  The routes that `serveStatic()` adds with [`exact`](files.md) have the policy `"ignore"`, because a directory's `index.html` is served at the path with the slash.

- **Put it after `cors()`**, so that the redirect has the CORS headers. Without them, a script on another origin can't follow it.
- **In Bartok Pages**, set the option `trailingSlash` of the Vite plugin instead: `pages({ trailingSlash: "redirect" })`. It uses this plugin for the pages' documents, and it also applies when the browser navigates without loading a document. See [Trailing slashes](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/readme.md#trailing-slashes) for the details.

There's no policy that adds a slash, and `/about` and `/about/` can't be two routes. A pattern can't end with a slash. A handler that has to tell them apart can read `ctx.request.path`, which keeps the slash.
