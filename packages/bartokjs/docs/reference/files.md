# Files

`file()` creates a response that sends a single file. It's in a separate entry, because it needs a file system:

```ts
import { bartok } from "bartokjs";
import { file } from "bartokjs/static";

const app = bartok().get("/robots.txt", (ctx) =>
  file(ctx.request, "public/robots.txt"),
);
```

- **The body is a stream that's marked as a file.** A hook that reads a response's body reads it like any other stream. It's an async iterable of the file's bytes, and the file is only opened when the body is first read, so a response that isn't sent doesn't open the file. An adapter recognizes the file and sends it in the most efficient way that its runtime has. On Bun, that's a `Bun.file`, which Bun sends without reading it into the program. On Deno, it's an open file handle, when the whole file is sent. On Node, it's a file system stream.
- **It responds as a file server does.** The response has `content-type`, `content-length`, `etag`, `last-modified`, and `accept-ranges`. A conditional request whose copy is still fresh (`If-None-Match`, or `If-Modified-Since` when the request has no entity tag) gets a 304. The date must be in the format that `Last-Modified` is sent in. Any other value is ignored and the file is sent in full. For example, `If-Modified-Since: 2030` doesn't get a 304, although JavaScript's `Date.parse()` would accept `2030` as a date. A range request (`Range` with a single range, and `If-Range`) gets a 206 with that part, or a 416 when the range is outside of the file. A request for more than one range gets the whole file. A `HEAD` request gets the headers, and the file isn't opened.
- **The content type** is derived from the file extension for the types that web servers commonly send, and it's `application/octet-stream` for the others. The `contentType` option overrides it. The `headers` option adds headers such as `cache-control` to the response for the file, for a part of it, and to a 304, but not to a 416.
- **`download: true` sends the file as a download**, with a `Content-Disposition` header that has the last segment of the path as the file name. `download: "terms.pdf"` sets another name. See [Downloads](#downloads) for how the name is encoded.
- **You can pass what you already know about the file**: `size`, `lastModified`, and `etag`. With `size`, `file()` doesn't ask the file system about the file, and it returns the response instead of a promise.
- **The path is used as it is.** Never put a value from the request into it without validating it. A missing file is an error, so the response is a 500. If the file may be missing, check first and return `NO_MATCH`.

This doesn't add a new kind of response body. A body is still empty, a string, bytes, or an async iterable of bytes. A file body is an async iterable that also has the `FILE` symbol as a key. Its value has the file's path, the first and the last byte to send, and whether that range is the whole file.

`file()` takes a path. For a file in a storage, such as an upload that was kept, use [`storedFile()`](forms.md#sending-a-stored-file) from `bartokjs/forms`. It responds in the same way, and it doesn't need a file system.

## Downloads

`contentDisposition(fileName)` creates the value of a `Content-Disposition` header, which makes a browser save a response as a file under that name. It's in the main entry, because a download isn't always a file:

```ts
import { bartok, BartokResponse, contentDisposition } from "bartokjs";

const app = bartok().get("/visits.csv", () => {
  const csv = "day,visits\n2026-12-24,1024\n";

  return new BartokResponse(csv, {
    headers: {
      "content-type": "text/csv;charset=UTF-8",
      "content-disposition": contentDisposition("visits.csv"),
    },
  });
});
```

- **The file name can be any text.** A name that has a non-ASCII character, a quote, a backslash, or a percent sign is sent twice. `filename*` has the name encoded in UTF-8, which every current browser reads. `filename` has `_` in place of each of those characters, for a client that only reads that parameter. Control characters are removed. `contentDisposition("año 2026.pdf")` returns `attachment; filename="a_o 2026.pdf"; filename*=UTF-8''a%C3%B1o%202026.pdf`.
- **A header that's concatenated from a file name fails for some names.** A header can't contain a character above U+00FF, so a response with `日本語.pdf` written into its header fails when it's sent. Clients also disagree on whether a backslash escapes a quote, so a name with a quote can end up as a different name.
- **It doesn't sanitize the name as a file name.** Pass a name that a client sent through [`safeFileName()`](forms.md#file-names) first.
- **The second argument is the disposition type**, which is `"attachment"` by default. `contentDisposition("report.pdf", "inline")` is for a response that the browser displays, such as a PDF. The browser then uses the name when the user saves the file. Without a file name, the value is the type alone.
- **`file()` and `storedFile()` call it for their `download` option.**

## Serving a directory

`serveStatic()` is an app that serves the files of a directory. Mount it under the path where the files should be available:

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

- **By default, it's a single route, however many files there are**: a `GET` route (which also handles `HEAD`) for every path under its mount point. The `exact` option, described below, adds a route for each file that you choose. The directory is a path, which is resolved against the program's working directory, or a `file:` URL (`new URL("./public", import.meta.url)`).
- **By default, it asks the file system on every request**, so it sees a file that's added, changed, or removed while the server runs. Each file is sent as `file()` sends it: with a 304 for a copy that's still fresh, with range requests, and with an entity tag that's made from the file's size and modification time.
- **`prescan: true` reads the directory once instead**, when `serveStatic()` is called. Requests are then handled from that list, without asking the file system. It's meant for a directory that doesn't change while the server runs, such as a build's output. A file that's added later isn't found. A file that's changed later is sent with the size that it had: When it has grown, only that many bytes are sent. When it has shrunk, the connection is closed where the file ends, because the response has already declared its length. With `prescan`, a missing directory is an error at startup.
- **When there's no file, the request continues.** The route returns `NO_MATCH`, so a route that's added later for the same path gets the request, and `onNoRoute` gets it after the last route. You can put a static app at the root before the app's routes or after them, because it only handles the paths that it has a file for.
- **By default, a directory is served with its `index.html`.** A request for a directory without a trailing slash is redirected (301) to the path with one, so that the page's relative links resolve against the right path. A request for a file with a trailing slash isn't found. For a rewritten request, the redirect goes to the path that the client sent, not to the path where the files are, and the trailing slash of the client's path is the one that counts. The `index` option names another file, or disables the index with `false`. An index file whose name starts with a dot is only sent with `dotfiles`.
- **`cleanUrls: true` also serves an HTML file at its path without `.html`**: `pricing.html` at `/pricing`. `/pricing.html` still works. When a directory of the same name has an index file, `/pricing` is the file and `/pricing/` is the directory's index. A file that's named `pricing`, without an extension, comes before `pricing.html`. Without `prescan` or a manifest, a path that has no file costs one more call to the file system.
- **`exact` gives files routes of their own**, in addition to the single route. The most specific pattern wins in Bartok, so an app's route such as `/{page}` or `/blog/{slug}` handles a path before the single route of `serveStatic()` is asked, even when the directory has a file for that path. A file with its own route has a fixed path. A fixed path wins over a pattern, and over a route with the same path that's added later. `exact: true` does it for every file, and a function chooses the files: `exact: (file) => file.path.endsWith(".html")`. The function is called once for each file, at startup. `exact` requires `prescan` or a manifest, and `serveStatic()` throws without one. Finding a route takes the same time with thousands of these routes, but each one adds to the startup time and to the memory. Leave a directory of many files that no route of the app matches, such as a build's hashed assets, to the single route. A file with a brace in its name is always left to it.
- **A path can't leave the directory.** Dot segments in a path are resolved before the route is matched, whether they're percent-encoded or not, so `/assets/../secret` never reaches this route. The rest of the path is decoded segment by segment. A segment isn't found if it's empty, or if it contains a slash, a backslash, or a NUL once it's decoded. On Windows, a segment also isn't found if Windows would read it as a different name: a name with a colon, a name that ends with a dot or a space, a device name such as `NUL`, or a file's short name such as `GITIGN~1`. Symbolic links in the directory are followed, wherever they point, so don't let the people who upload files create links.
- **By default, dotfiles aren't sent**, and neither is anything under a directory whose name starts with a dot. `dotfiles: true` sends them.
- **`contentType` and `headers`** can be functions that take the file (its path, size, and modification time). Use them for a content type that the built-in table doesn't have, or for headers that differ by file. They're called on every request. With `prescan` or a manifest, they're called once for each file, at startup.

## A manifest

`scanStatic()` reads a directory and returns a manifest of its files, as an object that can be serialized as JSON. The app's build script writes it once:

```ts
import { writeFileSync } from "node:fs";
import { scanStatic } from "bartokjs/static";

writeFileSync("dist/static.json", JSON.stringify(scanStatic("dist/client")));
```

The app then loads the manifest at run time:

```ts
import manifest from "./static.json" with { type: "json" };

const app = bartok().use(serveStatic("dist/client", { manifest }));
```

- **The directory isn't read at startup**, and the file system isn't asked about any file. A request is handled from the manifest, and the file is opened when it's sent. A file that isn't in the manifest isn't sent, even if it's in the directory.
- **The entity tag is a hash of the file's content.** `scanStatic()` reads each file and computes its `etag` from the content. The tag stays the same when the app is built again and the file hasn't changed, even on another machine, where a file's modification time means little. Such a file has no `last-modified`. With `hash: false`, the files aren't read, and the manifest has the modification time instead of the tag.
- **`dotfiles` is an option of `scanStatic()`** when you use a manifest, because it decides which files the manifest has. `index`, `contentType`, and `headers` are still options of `serveStatic()`.
- **The manifest is a plain object**: `{ version: 1, files: { "/css/site.css": { size, etag } } }`, with each file under its path relative to the directory. You can create it in other ways too, for example from the list of files that a bundler wrote.

`prescan: true` does the same without the manifest file: It calls `scanStatic()` at startup, with `hash: false`.

## Precompressed files

A build that writes `app.js.br` and `app.js.gz` next to `app.js` compresses each file once, and with a better ratio than a server that compresses on every request. The `precompressed` option serves those files:

```ts
const app = bartok().use(
  serveStatic("dist/client", { manifest, precompressed: true }),
);
```

- **A client that accepts the encoding gets the compressed file as a representation of the original**: with the content type of `app.js`, `Content-Encoding: br`, and `Vary: Accept-Encoding`. A client that doesn't accept it gets `app.js`, also with the `Vary` header, because the choice depends on the request. A file without a compressed copy is served as usual.
- **`true` means `["br", "gzip"]`**, for files that end in `.br` and `.gz`. A list names the encodings in the order of preference, and `"zstd"` stands for `.zst`. Among the encodings that the client accepts with a quality value above 0, the list's order decides, not the client's.
- **It requires `prescan` or a manifest**, and it throws without one. The compressed copies are found when the directory is read. That way, a request doesn't need another call to the file system, and a file without a compressed copy costs nothing extra.
- **A cache treats each encoding as a separate file.** Each one has its own entity tag, its own size, and its own ranges, because a `Range` refers to the bytes that are sent.
- **`serveStatic()` doesn't compress anything, and it doesn't check that the compressed copy matches the original.** A request for a compressed file by its own name, like `/app.js.br`, gets that file as an ordinary file.
