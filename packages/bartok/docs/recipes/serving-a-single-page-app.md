# Serving a single-page app

Your frontend is built by Vite or something like it, and the build leaves a directory with an `index.html` and a folder of files with hashes in their names. In Express, serving that is `express.static("dist")` and a `sendFile` in a catch-all route after it. Fastify has `@fastify/static` and `setNotFoundHandler`. In Bartok, it's `serveStatic()` twice and one route, and this recipe adds what a production setup wants on top: the right cache headers, files that were compressed by the build, and a server that doesn't look at the disk for every request.

## The files and the fallback

```ts
import { bartok, empty, json } from "bartokjs";
import { serve } from "bartokjs/serve";
import { file, serveStatic } from "bartokjs/static";

const app = bartok()
  .get("/api/links", () => json([]))
  .use(
    "/assets",
    serveStatic("dist/assets", {
      prescan: true,
      headers: { "cache-control": "public, max-age=31536000, immutable" },
    }),
  )
  .use(
    serveStatic("dist", {
      prescan: true,
      headers: { "cache-control": "no-cache" },
    }),
  )
  .get("{+path}", (ctx) =>
    ctx.request.headers.get("accept")?.includes("text/html")
      ? file(ctx.request, "dist/index.html", {
          headers: { "cache-control": "no-cache" },
        })
      : empty({ status: 404 }),
  );

serve(app);
```

[The most specific route wins](../guide/routes.md), so `/api/links` is the API's, and under `/assets` the first `serveStatic` answers, wherever they stand. Everything else goes to the second `serveStatic`, which sends a file if `dist` has one for the path, and `dist/index.html` for `/`. Where it has no file, it lets the request go on, and the last route gets it.

Those last two are the one place where the order counts. They have the same pattern, and of two routes with the same pattern, the one that was added first is tried first. With the fallback before the files, no file outside `/assets` would ever be sent.

**The last route is the fallback.** A single-page app has addresses like `/links/42` that only its router knows, and when somebody opens one directly, the server has to send the page. `{+path}` takes [the rest of the path](../guide/routes.md), whatever it is. It's written without a slash before it, because it stands for the slash too.

**It only answers a browser that's navigating.** That's what the check of `Accept` is for. Without it, a request for a script that isn't there any more, or a mistyped call to the API, would get the page with a 200, and the first sign of trouble would be `Unexpected token '<'` in the console. Those get a 404 now.

**The two kinds of files are cached differently.** A file with a hash in its name never changes, so the browser may keep it for a year without revalidating. `index.html` is the one file that changes without changing its name. `no-cache` doesn't mean that it isn't cached. It means that the browser revalidates every time, and gets a 304 when nothing has changed.

`prescan: true` reads each directory once, when the app starts. A request for a path that has no file is then answered without touching the file system, which matters here, since every address that only the frontend's router knows passes by on its way to the fallback.

## Files that the build compressed

A build can write `app-3f9a1c.js.br` and `app-3f9a1c.js.gz` beside `app-3f9a1c.js`. It compresses once, with more effort than a server can spend on each request. `precompressed` sends those files:

```ts
import { bartok } from "bartokjs";
import { serveStatic } from "bartokjs/static";

const app = bartok().use(
  "/assets",
  serveStatic("dist/assets", {
    prescan: true,
    precompressed: true,
    headers: { "cache-control": "public, max-age=31536000, immutable" },
  }),
);
```

A browser that sends `Accept-Encoding: gzip, br` gets the `.br` file as `app-3f9a1c.js`, with `Content-Encoding: br` and the content type of a script. One that only takes gzip gets the `.gz` file, and one that takes neither gets the file as it is. All three have `Vary: Accept-Encoding`, for the caches in between.

`true` means Brotli first and then gzip. A list sets another order, as in `precompressed: ["zstd", "br", "gzip"]`, where `zstd` is a file that ends in `.zst`.

It needs `prescan` or a manifest, which is next, and throws when it has neither. That's how it knows which files have a compressed one beside them without checking for each request.

Nothing is compressed by the server here. If the build didn't write the files, there's nothing to send, and nobody checks that the `.br` file is really the same script.

## A manifest

With `prescan`, the server walks the directory every time it starts. Where starting has to be fast, as on a platform that starts an instance when a request comes in, the build can do the walking. `scanStatic()` reads a directory and returns an object that you can save as JSON:

```ts
import { writeFileSync } from "node:fs";
import { scanStatic } from "bartokjs/static";

writeFileSync("static.json", JSON.stringify(scanStatic("dist")));
```

Run that after the build. The server reads the file and gives it to `serveStatic` in place of `prescan`:

```ts
import { readFileSync } from "node:fs";
import { bartok } from "bartokjs";
import { serveStatic } from "bartokjs/static";

const manifest = JSON.parse(readFileSync("static.json", "utf8"));

const app = bartok().use(
  serveStatic("dist", { manifest, precompressed: true }),
);
```

Now nothing is read at the start, and a file is opened when it's sent. What isn't in the manifest isn't sent, whatever the directory has.

The manifest has a second use. `scanStatic()` reads every file and makes its `ETag` from the content. Without a manifest, the tag is made from the file's size and its time of last change, and the time is different on every machine that the build ran on. With two servers behind a load balancer, a browser would get a new tag from each of them, and download a file again that it already has. A tag from the content is the same everywhere.

Keep the manifest outside the directory that it describes, or it'll be served too.

## Good to know

- **In development, this isn't what serves your frontend.** Vite's server does, with its own fallback. All of the above is for what the build made.
- **Paths are read against the directory that the program runs in.** If that isn't always the project's root, give a `file:` URL: `serveStatic(new URL("./dist", import.meta.url))`.
- **Files whose names start with a dot aren't sent**, so a `.vite` folder that the build left in `dist` stays private.
- **Behind a CDN, the same headers do the work.** The CDN keeps the files of `/assets` for a year and revalidates `index.html` each time, as a browser does.
