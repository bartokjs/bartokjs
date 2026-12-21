# Files

`file()` makes the response that sends one file. It is in an entry of its own, since it needs a file system:

```ts
import { bartok } from "bartokjs";
import { file } from "bartokjs/static";

const app = bartok().get("/robots.txt", (ctx) =>
  file(ctx.request, "public/robots.txt"),
);
```

- **The body is a stream that says that it is a file.** A hook that reads the body of a response reads it as any stream: it is an async iterable of the file's bytes, opened when it is first read and not before, so a response that is not sent opens nothing. An adapter sees that it is a file and sends it the way that is best where it runs: on Bun as a file of Bun's (`Bun.file`), which Bun sends without reading it into the program, on Deno as a file that Deno has open (for a whole file), on Node with a stream of the file system.
- **It answers as a file server does.** The response has `content-type`, `content-length`, `etag`, `last-modified` and `accept-ranges`. A request that has a copy which is still good (`If-None-Match`, or `If-Modified-Since` where there is no tag) gets a 304. The date has to be one as `Last-Modified` is sent, or it is ignored: `2030` is no date here. A request for a part (`Range` with one range, and `If-Range`) gets a 206 with that part, or a 416 when the file has no such part; for more than one range it gets the whole file. A `HEAD` gets the headers, and the file is not opened.
- **The content type** follows from the end of the name, for the usual types of what a web server sends, and is `application/octet-stream` for the rest. The option `contentType` says another, and `headers` adds headers such as `cache-control`: to the file, a part of it and a 304, and not to a 416.
- **What is known about the file can be given**: `size`, `lastModified`, `etag`. With `size` the file system is not asked about the file, and `file()` returns the response and not a promise.
- **The path is taken as it is.** What a request says must not become part of it unchecked. A file that is not there is an error, so a 500: for a file that may not be there, look first and return `NO_MATCH`.

The kinds of body a response can have stay what they were: nothing, a string, bytes, or an async iterable of bytes. A body that is a file is the last of these, with the mark `FILE` that gives its path, the first and the last byte to send, and whether that is the whole file.

## A directory

`serveStatic()` is an app that sends the files of a directory. Use it where the files are to be found:

```ts
import { bartok, text } from "bartokjs";
import { serveStatic } from "bartokjs/static";

const app = bartok()
  .use(
    "/assets",
    serveStatic("public/assets", {
      headers: { "cache-control": "public, max-age=31536000, immutable" },
    }),
  )
  .get("/api/hello", () => text("Hello"))
  .use(serveStatic("public"));
```

- **It is one route, whatever the number of files**: a `GET` (so a `HEAD` too) for everything under the place where it is used. The directory is a path, read against the directory that the program runs in, or a `file:` URL (`new URL("./public", import.meta.url)`).
- **The file system is asked for every request**, so a file that is added, changed or removed while the server runs is seen. Each file is sent as `file()` sends one: with a 304 for a copy that is still good, with parts, with a tag of its size and time.
- **`prescan: true` reads the directory once instead**, when `serveStatic()` is called, and a request is answered from what was found then, without asking the file system. It is for a directory that does not change while the server runs, such as what a build has made: a file that is added is not found, and one that is changed is sent with the size it had: no further than that when it has grown, and with the connection closed where it ends when it has shrunk, since the response has said how long it is. A directory that is not there is then an error at the start.
- **Where there is no file, the request goes on.** The route returns `NO_MATCH`, so a route that is added later for the same path gets the request, and `onNoRoute` after the last. A static app at the root can stand before the routes of the app or after them; it takes only what it has a file for.
- **A directory sends its `index.html`.** Asked for without a slash at its end, it is answered with a redirect (301) to the path with one, so that the links in the page are read against the right path. A file asked for with a slash at its end is not found. For a request that was rewritten, the redirect is to the path that came, not to the one where the files are, and it is that path's slash that counts. The option `index` names another file, or is `false` for none. One whose name starts with a dot is sent with `dotfiles` only.
- **A path cannot leave the directory.** Dots in a path are resolved before a route is looked for, encoded or not, so `/assets/../secret` never reaches this route. What is left is decoded name by name, and a name that is empty, or has a slash, a backslash or a NUL in it once decoded, is not found. A link in the directory is followed, wherever it leads: do not let those who upload make links.
- **Names that start with a dot are not sent**, neither files nor what is under such a directory, unless `dotfiles` is `true`.
- **`contentType` and `headers`** can be functions that are given the file (its path, size and time of last change): for a type that the table lacks, or for headers that differ by file. They are called for every request, and with `prescan` or a manifest once for a file, at the start.

## A manifest

`scanStatic()` reads a directory and says what it has, as an object that can be written down as JSON. A script that builds the app writes it once:

```ts
import { writeFileSync } from "node:fs";
import { scanStatic } from "bartokjs/static";

writeFileSync("dist/static.json", JSON.stringify(scanStatic("dist/client")));
```

And the app is given it when it runs:

```ts
import manifest from "./static.json" with { type: "json" };

const app = bartok().use(serveStatic("dist/client", { manifest }));
```

- **The directory is not read at the start**, and no file is asked about: a request is answered from the manifest, and the file is opened when it is sent. What the manifest lacks is not sent, whatever the directory has.
- **A tag of what is in the file.** `scanStatic()` reads each file and gives it an `etag` made of its content, so the tag is the same after the app is built again with the file unchanged, on another machine too, where the time of a file means little. Such a file has no `last-modified`. With `hash: false` the files are not read, and the manifest has the time in place of the tag.
- **`dotfiles` is an option of `scanStatic()`** then, since it decides what the manifest has. `index`, `contentType` and `headers` stay options of `serveStatic()`.
- **The manifest is plain**: `{ version: 1, files: { "/css/site.css": { size, etag } } }`, each file by its path under the directory. It can be made by other means, such as from what a bundler says it wrote.

`prescan: true` is the same without the file: `scanStatic()` at the start, with `hash: false`.

## Files that were compressed before

A build that writes `app.js.br` and `app.js.gz` beside `app.js` has done the work of compressing once, and better than a server does it for each request. `precompressed` sends those:

```ts
const app = bartok().use(
  serveStatic("dist/client", { manifest, precompressed: true }),
);
```

- **A client that takes it is sent the compressed file as the file that it is of**: with the content type of `app.js`, `Content-Encoding: br` and `Vary: Accept-Encoding`. One that does not is sent `app.js`, also with the `Vary`, since which of them is sent hangs on the request. A file with nothing beside it is as ever.
- **`true` is `["br", "gzip"]`**, for files that end in `.br` and `.gz`. A list names the encodings, the one that is rather sent first; `"zstd"` is `.zst`. Among those that the client takes, with a weight that is not 0, the order of the list decides and not the client's.
- **It needs `prescan` or a manifest**, and is an error without one: which files have such a file beside them is found when the directory is read, so a request costs no question to the file system, and a file with nothing beside it costs nothing more than before.
- **Each form is a file of its own to a cache**: its own tag, its own size, and its own parts, since a `Range` is a part of what is sent.
- **Nothing is compressed here, and nothing checks that the two are the same file.** A compressed file that is asked for by its own name is sent as the file that it is.
