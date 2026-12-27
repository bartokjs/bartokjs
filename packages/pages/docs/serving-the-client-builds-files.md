# Serving the client build's files

On Node, Bun, and Deno, the server serves the client build's files itself. `staticFiles()` from `@bartokjs/pages/static` does that. Use it before the pages:

```ts
// src/entry.server.ts
import { bartok } from "bartokjs";
import { staticFiles } from "@bartokjs/pages/static";
import { pages } from "./routes.gen.ts";

const handler = bartok()
  .use(staticFiles(new URL("../client", import.meta.url)))
  .use(pages)
  .createHandler();
```

`staticFiles()` is Bartok's `serveStatic()` with the options that an app with pages needs. It reads the directory once, at startup. Every file is sent with an `ETag`, and each kind of file has its own `cache-control`:

| Files                                                        | `cache-control`                       | Option   |
| ------------------------------------------------------------ | ------------------------------------- | -------- |
| The files that Vite built, in `_app/assets`                  | `public, max-age=31536000, immutable` | `assets` |
| Prerendered pages, their data files, and any other HTML file | `public, max-age=0, must-revalidate`  | `pages`  |
| Everything else, which is the content of the `public` folder | `public, max-age=3600`                | `public` |

```ts
staticFiles(new URL("../client", import.meta.url), {
  cacheControl: { public: "public, max-age=86400", pages: false },
});
```

- A value in `cacheControl` replaces the default for that kind, and `false` sends no `cache-control`.
- A prerendered page is sent at its path (`pricing.html` at `/pricing`), and its data file at the path that the browser requests. Each of these files has its own route, so the page's route doesn't handle it.
- A file in the `public` folder has its own route too. Without one, a page with a parameter in its path, such as `/[page]`, would handle `/robots.txt`.
- `assetsDir` names the folder of the files that Vite built, for an app whose config sets `build.assetsDir`.
- `precompressed` is `serveStatic()`'s option of the same name.

When the platform serves the files, the app's headers don't apply to them. Cloudflare sends a worker's static assets with `cache-control: public, max-age=0, must-revalidate` and an `ETag`, which suits a prerendered page's data and the `public` folder. An HTML file can arrive without the `ETag`: A `workers.dev` address sends none, and a zone setting that rewrites HTML can remove it on a custom domain. A browser then downloads a prerendered page again on every visit. `pages({ headersFile: true })` writes a `_headers` file into the client build, with one rule that makes the files in `_app/assets` immutable. Cloudflare reads that file. When the app's `public` folder has a `_headers` file, the build keeps its content and adds the rule after it.
