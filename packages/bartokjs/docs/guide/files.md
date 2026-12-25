# Files

In Express, files mean two more packages: `express.static` is built in, but uploads need `multer`. Fastify has a plugin for each, and Hono has a `serveStatic` for every runtime. Bartok has both in the box, in entries of their own so that you only load what you use: `bartokjs/static` for sending files, and `bartokjs/forms` for receiving them.

## Sending a directory

`serveStatic` is a small app that sends the files of a directory. You `use` it where the files should be found:

```ts
import { bartok, text } from "bartokjs";
import { serveStatic } from "bartokjs/static";

const app = bartok()
  .get("/api/hello", () => text("Hello"))
  .use("/assets", serveStatic("public/assets"))
  .use(serveStatic("public"));
```

`public/assets/logo.png` is at `/assets/logo.png`, and `public/robots.txt` is at `/robots.txt`. A request for a directory gets its `index.html`.

It does what you'd expect from a file server. The content type comes from the extension. Responses have an `ETag`, so a browser that has the file gets a 304 the next time. `Range` requests work, so a video player can seek.

Some things to know:

- **Where there's no file, the request goes on.** `serveStatic("public")` at the root doesn't shadow your routes, wherever you put it. It only takes what it has a file for, and the rest gets your 404.
- **A path can't leave the directory.** `/assets/../../etc/passwd` is resolved before any route is looked for, so it never reaches the file system.
- **Files that start with a dot aren't sent**, unless you allow them with `dotfiles: true`. Your `.env` stays where it is.
- **`headers` adds headers to every file.** For files with a hash in their name, that's where the long `cache-control` goes:

```ts
import { bartok } from "bartokjs";
import { serveStatic } from "bartokjs/static";

const app = bartok().use(
  "/assets",
  serveStatic("public/assets", {
    headers: { "cache-control": "public, max-age=31536000, immutable" },
  }),
);
```

By default the file system is checked on every request, so a file that you change is picked up at once. That's what you want in development. For a directory that doesn't change while the server runs, like the output of a build, `prescan: true` reads it once at the start and remembers which files exist. [Serving a single-page app](../recipes/serving-a-single-page-app.md) has the whole setup for a frontend that a bundler built, with the fallback to `index.html` and files that were compressed by the build.

## Sending one file

`file` makes a response out of a single file. It takes the request, to see whether the client already has it or only wants a part:

```ts
import { bartok } from "bartokjs";
import { file } from "bartokjs/static";

const app = bartok().get("/terms", (ctx) =>
  file(ctx.request, "legal/terms-2026.pdf"),
);
```

The path is used as it is. **If you build it out of something the client sent** without checking it, someone will request `../../.env`. A file that doesn't exist is an error, so the client gets a 500.

A browser opens a PDF in a tab. To make it save the file instead, add `download`:

```ts
import { bartok } from "bartokjs";
import { file } from "bartokjs/static";

const app = bartok().get("/terms/download", (ctx) =>
  file(ctx.request, "legal/terms-2026.pdf", {
    download: "Terms of service.pdf",
  }),
);
```

`download: true` uses the file's own name. For a download that isn't a file, like a CSV export that you generate, `contentDisposition` from `bartokjs` creates the same header. See [Downloads](../reference/files.md#downloads) for an example.

## Receiving files

A browser sends files in a form, and [`parseFormData`](reading-the-request.md#forms-and-other-bodies) reads forms. A file in one is a `File`, the same thing a browser gives you:

```ts
import { bartok, text } from "bartokjs";
import { parseFormData } from "bartokjs/forms";

const app = bartok().post(
  "/avatar",
  parseFormData({ maxFileSize: 512 * 1024 }),
  async (ctx) => {
    const avatar = ctx.body.get("avatar");
    if (!(avatar instanceof File)) return text("No file", { status: 400 });

    const bytes = await avatar.bytes();
    return text(`Got ${avatar.name}: ${bytes.length} bytes of ${avatar.type}`);
  },
);
```

Everything has a limit: 4 MiB for a file and 16 files in a form, unless you say otherwise. A form that exceeds a limit gets a 413 as soon as it does, not after the whole form has arrived.

The name and the type of a file are whatever the client says they are. A file called `photo.png` of type `image/png` can have anything in it. If you use the name for something, `safeFileName` from `bartokjs/forms` takes the dangerous parts out of it.

## Files that don't fit in memory

That example keeps the whole file in memory, which is fine for an avatar and not for a video. For those, give the parser a storage. Each file goes there as it comes in, and your handler gets a `File` that knows where its content is:

```ts
import { bartok, json } from "bartokjs";
import { diskStorage } from "bartokjs/disk-storage";
import { parseFormData, StoredFile } from "bartokjs/forms";

const uploads = diskStorage({ directory: "./uploads" });

const app = bartok().post(
  "/videos",
  parseFormData({
    files: ["video"],
    storage: uploads,
    maxFileSize: 500 * 1024 * 1024,
  }),
  async (ctx) => {
    const video = StoredFile.from(ctx.body.get("video"));
    await video.keep();

    return json({ key: video.key, size: video.size }, { status: 201 });
  },
);
```

Three things are different from the version in memory:

- **`files` lists the fields that may have a file.** It's required with a storage. Without it, anybody could fill your disk by sending files in fields that nobody looks at. A file in a field that isn't listed is skipped without being read.
- **A stored file is temporary until you `keep()` it.** If your handler throws, or the form doesn't pass its schema, or you just don't call it, the file is removed when the request is over. There's nothing for you to clean up.
- **`key` is how you find the file again.** The storage generated it, and it has nothing to do with the name that the client gave. Keep it in your database, and get the file with `uploads.get(key)`.

Sending it back is a route that reads from the storage:

```ts
import { bartok, empty } from "bartokjs";
import { diskStorage } from "bartokjs/disk-storage";
import { storedFile } from "bartokjs/forms";

const uploads = diskStorage({ directory: "./uploads" });

const app = bartok().get("/videos/{key}", async (ctx) => {
  const video = await uploads.get(ctx.params.key);
  if (!video) return empty({ status: 404 });

  return storedFile(ctx.request, video);
});
```

A key that the storage didn't generate finds nothing, so it's safe to take one from the URL.

`storedFile` responds like `file` does. A browser that has the video already gets a 304, and `Range` requests work, so a player can seek. It works the same way with every storage. With S3, only the part that the player asked for is fetched from the bucket.

The content type is the one that came with the upload, which means that the client chose it. If anybody can upload, check the type when you receive the file, or pass `{ download: true }`. The browser then saves the file under its name and doesn't display it.

### Where the files go

| Storage           | From                    | Where                                             |
| ----------------- | ----------------------- | ------------------------------------------------- |
| `diskStorage()`   | `bartokjs/disk-storage` | A directory, on Node, Bun, and Deno               |
| `s3Storage()`     | `bartokjs/s3-storage`   | S3, or anything that speaks its protocol, like R2 |
| `memoryStorage()` | `bartokjs/forms`        | Memory, for your tests                            |

`s3Storage` has no SDK behind it. It signs its requests with Web Crypto and sends them with `fetch`, so it runs on the edge too. For files that are too large to pass through your server, see [Uploads that go straight to the bucket](../recipes/uploads-straight-to-the-bucket.md).

If the process dies in the middle of a request, a temporary file can be left behind. `uploads.sweep()` removes the old ones, and nothing calls it for you. On a server, call it when you start and then every hour or so.

## Summary

1. `serveStatic(directory)` sends a directory. It only takes requests that it has a file for.
2. `file(ctx.request, path)` sends one file. The path is used as it is, so it's yours to check when a part of it comes from the client.
3. `parseFormData()` gives you uploads as `File` objects, in memory, with limits.
4. With a `storage`, files go to disk or S3 as they arrive, and they're removed again unless you `keep()` them.
5. `storedFile(ctx.request, file)` sends a stored file back, from any storage.
