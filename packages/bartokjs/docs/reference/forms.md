# Forms

`parseFormData()` reads the form in a request's body, and puts it in the context as `body`. The body is a `FormData`, which is what form validation libraries take. `parseFormData()` reads `multipart/form-data`, with or without files, and `application/x-www-form-urlencoded`.

```ts
import { parseFormData } from "bartokjs/forms";

app.post("/articles", parseFormData(), ({ body }) => {
  const title = body.get("title"); // a string
  const cover = body.get("cover"); // a File
  // Or all of it to a library: parseWithZod(body, { schema })
});
```

A multipart body is parsed as it arrives, and the limits are enforced during parsing, so a form that's too large is rejected as soon as it exceeds a limit. The limits are:

- `maxFileSize` (4 MiB).
- `maxFiles` (16).
- `maxFieldSize` (64 KiB).
- `maxFieldsSize` (1 MiB), for all the fields together. It counts the fields' values, and also the names of the fields and the files, because those are kept in memory too.
- `maxParts` (1024).
- `maxSize`, for the whole body, including the parts that are skipped. It has no default, because the other limits already bound how much is kept.

A limit of `0` disables that limit.

An `application/x-www-form-urlencoded` form can't be split into parts as it arrives, so it's read as a whole. **Only `maxSize` and `maxParts` apply to it**: 1 MiB by default, and 1024 name-value pairs. The limits for a field and for a file don't apply.

A form that exceeds a limit gets the error `payloadTooLarge` (413), whose details name the `limit`. A body that isn't a complete, well-formed form gets `invalidFormData` (400), and a body with another content type gets `unsupportedMediaType` (415). An error map defines the responses of these errors.

**`contentTypes` limits the parser to one of the two content types.** `parseFormData({ contentTypes: ["application/x-www-form-urlencoded"] })` responds to a multipart form with `unsupportedMediaType` (415), so a route that expects no files never parses a multipart body. `parseFormData({ contentTypes: ["multipart/form-data"] })` rejects a URL-encoded form the same way. `files`, `storage`, and `upload` require `multipart/form-data`: With `application/x-www-form-urlencoded` alone, `parseFormData()` throws a `TypeError` when it's called.

**With a schema**, the form is validated, and `ctx.body` is the schema's output: `parseFormData(NewArticleForm)`. You can pass the schema as the only argument, or as the `schema` option. The schema receives the `FormData` itself, so it has to be a schema that takes a form. It can come from a form validation library, or you can write it yourself. Converting the form into an object is the schema's job: It decides which fields are numbers, which fields can occur more than once, and what an empty field means. A form that doesn't match the schema gets `schemaMismatch` (422), and the files that were stored for it are removed.

For the typed client, a route with this parser accepts a `FormData` or a `URLSearchParams`, whatever the schema is. With `contentTypes`, the route accepts only the one that's sent as a listed content type. The field names aren't part of the type.

A file's `type` is the content type of its part, in lower case, or `text/plain` when the part has none. So you can compare it directly with a list of the types that a route accepts. The client chooses the type and the name, and neither one tells you what the file really contains.

## Storing uploaded files

By default, a file is read into memory. The `storage` option stores each file somewhere else as it arrives, and the `files` option lists the fields that may contain a file.

```ts
import { parseFormData, StoredFile, storedFile } from "bartokjs/forms";
import { diskStorage } from "bartokjs/disk-storage";

const uploads = diskStorage({ directory: "./uploads" });
const coverTypes = ["image/jpeg", "image/png", "image/webp"];

const articleForm = parseFormData({
  files: ["cover", "attachments"],
  storage: uploads,
  maxFileSize: 100 * 1024 * 1024,
});

app.post("/articles", articleForm, async ({ body }) => {
  const cover = StoredFile.from(body.get("cover"));
  if (!coverTypes.includes(cover.type)) return empty({ status: 415 });
  await cover.keep();
  await db.articles.insert({ title: body.get("title"), cover: cover.key });
  // ...
});

app.get("/covers/{key}", async (ctx) => {
  const cover = await uploads.get(ctx.params.key);
  if (!cover) return empty({ status: 404 });
  return storedFile(ctx.request, cover);
});
```

**A file in a field that isn't listed is skipped without being read.** It isn't in the form, it isn't stored, and it doesn't count toward `maxFiles`. **`storage` requires `files`**: Without `files`, `parseFormData()` throws a `TypeError` when it's called. Otherwise, a client could make the server store a file on every request, by sending it in a field that the app never reads. The file would be removed afterwards, but it would be written first. If you don't know a form's file fields in advance, use [an upload handler](#upload-handlers).

**A stored file is temporary until you keep it.** When the request ends, in whatever way, every `StoredFile` of the form is removed unless `keep()` was called on it. So no file is left behind when a schema rejects the form, when the handler throws, or when a file arrives in a field that the handler never reads, which a schema drops silently. A file that wasn't kept can't be read after the handler returns, not even by a response that streams it. The response doesn't wait for the removals. They're passed to `request.waitUntil()`.

- **A `StoredFile` is a `File`** whose content stays in the storage. Its `name`, `type`, and `size` are set when it's created, so a schema can check them without reading the content. `stream()`, `bytes()`, `arrayBuffer()`, and `text()` call `open(start, end)` to get the bytes, and `slice()` returns a blob that requests its own range when it's read. A stream that's created but never read doesn't open the file. A read fails when the storage returns a different number of bytes than `size`. `keep()` marks the file as kept, and calls the `keep` function that the `StoredFile` was created with. A storage uses that function to move the file out of a temporary location, for example. `remove()` deletes the file from the storage. A removed file can't be kept, so `keep()` fails after `remove()`.
- **`StoredFile.from(file)` narrows a `File` to a `StoredFile`**, for the places where the type is `File`. It returns the same object, or throws a `TypeError` when the object isn't a `StoredFile`. A schema that the browser uses too has to say `z.file()`, because a browser has plain files, and its output type is `File`. A schema that's only used on the server can say `z.file().pipe(z.instanceof(StoredFile))`, and its output type is `StoredFile`.
- **A stored file has a `key`**, which the storage generates, and which identifies the file in the storage. Save the key, in a database for example, to get the file from the storage later. The key doesn't change when the file is kept. It isn't derived from the name that the client sent. That name is the file's `name`, unchanged, and the storage doesn't use it.
- **`maxFileSize` is enforced while a file is being stored.** A file that exceeds it is rejected at that point, and the part of it that was already stored is removed.
- **When reading the form fails**, because of a limit or because the body ends early, the files that were stored up to that point are removed. The response doesn't wait for the removals. They're passed to `request.waitUntil()`.
- **A failed removal** is reported in the same way as an unhandled error, and it doesn't change the response.
- **A stored file can't be copied as a blob.** Anything that creates a new blob from a file (`new Blob([file])`, `structuredClone`, `formData.append(name, file, anotherName)`) reads the file's own memory, and a stored file has nothing there. Read the file, or `slice()` it.

### Sending a stored file

`storedFile(request, file)` creates a response that sends a kept file from any storage. It responds to conditional requests and range requests as [`file()`](files.md) does for a file in the file system. It's in `bartokjs/forms` and doesn't use a file system, so it also runs on a platform that only has a bucket.

```ts
app.get("/attachments/{key}", async (ctx) => {
  const attachment = await uploads.get(ctx.params.key);
  if (!attachment) return empty({ status: 404 });
  return storedFile(ctx.request, attachment, { download: true });
});
```

- **It responds as a file server does.** The response has `content-type`, `content-length`, `etag`, `last-modified`, and `accept-ranges`. A conditional request whose copy is still fresh gets a 304, and a `HEAD` request gets the headers. Neither one reads the content. A range request gets a 206 with that part, and only that part is read from the storage. With `s3Storage()`, the bucket is asked for the same range. A range outside of the file gets a 416.
- **The entity tag comes from the storage when it has one.** `s3Storage()` passes on the object's `ETag`. For the other storages, the tag is a weak one that's made from the file's size and modification time, as `file()` makes it. A client resumes an interrupted download with `If-Range`, which compares the bucket's tag, or the date when the tag is a weak one.
- **The content type is the file's `type`**, which is the type that the client sent with the upload. The response also has `x-content-type-options: nosniff`, so a browser doesn't guess a different type. A browser that displays an HTML or SVG file runs the scripts in it, with your site's origin. Check the type when the file is uploaded, as the example above does, or send the file as a download.
- **`download: true` sends the file as a download.** The response gets a `Content-Disposition` header with the file's `name`, which is passed through [`safeFileName()`](#file-names) first. `download: "report.pdf"` sets another name. See [Downloads](files.md#downloads) for how the name is encoded.
- **The other options are the same as for `file()`**: `etag`, `contentType`, and `headers`, which adds headers such as `cache-control` to every response except a 416.
- **The file must be kept.** `storedFile()` throws a `TypeError` for a temporary file. A temporary file is removed when its request ends, before a response could send it.
- **A file from `diskStorage()` is sent as `file()` sends it.** The body is marked as a file with its path, so an adapter sends it in the most efficient way that its runtime has.
- **With `s3Storage()`, a response takes two requests to the bucket.** `get()` sends a `HEAD` request, and the body is a `GET` request. A 304 and a response to a `HEAD` request only take the first one.

### The storage interface

A storage is an object with four methods. `parseFormData()` only calls the first one. You can also use a storage without a form.

- **`store(content, { name, type })`** stores the bytes of an `AsyncIterable` as a temporary file, and returns the `StoredFile`. When the iterable throws halfway, the part that was already stored is removed, and `store()` throws the same error.
- **`get(key)`** returns a kept file, with the name and the type that it was stored with, or `undefined`. A key that the storage didn't generate doesn't match any file, so you can take a key from a URL without validating it. `get()` doesn't return temporary files.
- **`remove(key)`** removes a kept file. `file.remove()` does the same when you have the `StoredFile`, whether it was kept or not.
- **`sweep(olderThan)`** removes the temporary files that are older than the given number of milliseconds (an hour by default), and returns how many it removed. Such files are left behind when a program crashes between storing a file and the end of the request. **Bartok never calls `sweep()` for you**, and it has no scheduler. A long-running server can use a timer (see below). On a platform without a long-running process, use the platform's scheduler, which either calls a function (a worker's `scheduled()`) or sends a request to a route that's protected by [a token](tokens.md):

  ```ts
  app.post("/tasks/sweep", withToken, async () =>
    json({ removed: await uploads.sweep() }),
  );
  ```

  A sweep that's interrupted has removed the files that it got to, and the next sweep continues from there.

**`diskStorage({ directory })`**, from `bartokjs/disk-storage`, stores files in a directory. It works on Node, Bun, and Deno.

- A file is written to `.tmp` inside the directory, under its key, which is a UUID. `temporaryDirectory` sets another location, which has to be on the same file system. `keep()` moves the file into the directory itself, where its file name is the key and its content is unchanged. The file's name and type are in `<key>.json` next to it. That file is written when the file is kept, so a file that isn't kept only ever takes up one file on the disk.
- The directories are created when the first file is stored. They're reserved for the storage, and several programs can share them.
- Call `sweep()` when the program starts, and periodically after that: `setInterval(() => void uploads.sweep(), 60 * 60 * 1000).unref()`. A file's age is counted from its last write, so an upload that takes longer than `olderThan` isn't removed while it's still arriving.
- `keep()` doesn't sync the file to the disk before it returns, and neither do most programs that accept uploads. After a power failure, a key may point to an incomplete file.

**`s3Storage({ bucket, region, credentials })`**, from `bartokjs/s3-storage`, stores files in an S3 bucket, or in a bucket of an S3-compatible service such as Cloudflare R2 or MinIO. It doesn't use an SDK: It signs its requests itself with the Web Crypto API, and sends them with `fetch`, so it runs on every runtime that has both.

```ts
import { s3Storage } from "bartokjs/s3-storage";

const uploads = s3Storage({
  bucket: "my-app",
  region: "eu-central-1",
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
  },
  prefix: "uploads/",
});

// Cloudflare R2
s3Storage({
  endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
  region: "auto",
  bucket: "my-app",
  credentials,
});
```

- **A file is stored under a temporary prefix**, with its key, which is a UUID. The temporary prefix is `tmp/` after `prefix`, unless `temporaryPrefix` sets another one. **`keep()` copies the object** to `prefix` and deletes the temporary one, because S3 can't rename an object. That takes two requests, and the service does the copying, which takes longer for a larger file. A file over 5 GB can't be kept, because that's the largest object that S3 copies in a single request.
- **A small file is uploaded in a single request.** A file that's larger than `partSize` (8 MiB by default, and at least 5 MiB) is sent as a multipart upload, in parts of that size, one after the other. So only one part of a file is in memory while it's being stored. A file can have up to 10,000 parts.
- **A file's name and type are in its object's metadata**, as `x-amz-meta-name` and `x-amz-meta-type`, percent-encoded. The type is also the object's `Content-Type`. The metadata has room for about a kilobyte of name, which is more than any file name on a disk has. A longer name is truncated, and the file has the truncated name.
- **`sweep()` removes the files that a crashed program left behind.** It lists the objects under the temporary prefix. It also aborts the multipart uploads that were started and never completed, which the service bills for until they're aborted. The bucket can do the same instead: Give it a lifecycle rule that expires the objects under the temporary prefix after a day, and one that aborts incomplete multipart uploads. A lifecycle rule counts in days, so the cleanup takes a day or two.
- **`credentials` can be a function**, which is called for each request. Use it for a role's temporary credentials, which change over time. A `sessionToken` is sent when the credentials have one.
- **A request is retried when the service responds with a status of 500 or above, or when the request doesn't reach the service.** It's retried twice, unless `retries` sets another number. When the service rejects a request, an `S3Error` is thrown, with the `status` and the `code` that the service returned, such as `NoSuchKey`.
- **The requests use path-style URLs.** The bucket is in the URL's path, and not in the host name: `https://s3.eu-central-1.amazonaws.com/my-app/…`. Set `endpoint` to use a service other than AWS.

**`memoryStorage()`**, from `bartokjs/forms`, keeps whole files in memory. It's meant for [testing](testing.md) code that accepts uploads. You can inspect its contents in the `temporary` and `kept` maps, which have the files by key.

### Upload handlers

Use the `upload` option when a storage isn't flexible enough. You pass it instead of `storage`. It's a function that's called with each file as the file arrives, along with the form as it has been read so far. Its return value becomes the field's value in the form.

```ts
const articleForm = parseFormData({
  files: ["cover"],
  upload: async (file, form) => {
    // The fields before the file input are in the form already.
    if (!(await mayUpload(form.get("project")))) return;
    return uploads.store(file.stream, {
      name: file.filename,
      type: file.contentType,
    });
  },
});
```

- **It returns one of three things.** A `File` goes into the form, and if it's a `StoredFile`, it's temporary until it's kept. A string, such as a key, goes into the form as it is: Bartok doesn't know what the string refers to, and it never removes anything for it. Returning nothing rejects the file, which is then skipped without being read.
- **You can create a `StoredFile` yourself**, from a name, a size, and a function that opens a range of the content: `new StoredFile({ key, name, type, size, open: (start, end) => …, keep: () => …, remove: () => … })`. A storage that you write returns such objects. The checks that Bartok's own storages are tested with are available as `fileStorageChecks(make)` from `bartokjs/store-checks`. [Writing a store](../extending/writing-a-store.md#running-bartoks-checks-on-your-store) shows how to run them on your storage.
- **`maxFileSize` is enforced while the handler reads the file.** `file.stream` throws a `FormDataLimitError` when the file exceeds the limit. A storage then removes the part that it had already stored. A handler that stores the file itself has to remove that part itself.

### File names

A client can send any string as a file's name: a path, a name that a file system rejects, or a name that's displayed as a different one. The storages don't use it. **`safeFileName(name)`** is for a program that does use it, for a download or for a file that it writes itself. `storedFile()` calls it for `download: true`. It returns the last segment of a path, without invisible characters and without the characters that a file system rejects. The result isn't a hidden file, isn't a Windows device name, and is at most 255 bytes long, with its extension preserved. `safeFileName("../../etc/passwd")` returns `"passwd"`. When nothing is left of a name, it returns `"file"`, or the second argument if there is one. It doesn't check what kind of file it is: `evil.php` stays `evil.php`. Two different names can produce the same result, so the result can't be used as a unique key.

`collectFormData(request, options)` does the same as `parseFormData()`, as a plain function. It returns `{ form, cleanup }`, and throws a `FormDataLimitError` or a `MultipartError`. Use the plugin unless you have a reason not to: With the function, you have to call `cleanup()` on every code path, and a file is left behind each time it isn't called.

## Streaming a form

`readFormData(request)` is a streaming parser for a `multipart/form-data` body. It yields the form's fields and files one by one, in the order that the client sent them, and it doesn't buffer them in memory.

```ts
import { readFormData } from "bartokjs/forms";
import { writeFile } from "node:fs/promises";

app.post("/projects/upload", async ({ request }) => {
  const fields: Record<string, string> = {};

  for await (const part of readFormData(request)) {
    if (part.filename === undefined) {
      fields[part.name] = await part.text(64 * 1024);
    } else {
      // The fields that came before the file are at hand here.
      await writeFile(pathFor(fields.project, part.name), part.stream);
    }
  }

  return empty();
});
```

A part has `name`, `filename` (`undefined` for a field), `contentType`, and its raw `headers`. Its body is available in the same three ways as a request's body: `stream`, `bytes(maxSize)`, and `text(maxSize)`.

- **Read a part before you ask for the next one.** When the next part is requested, the rest of the current part's body is skipped, and that part can't be read anymore. A read that's still in progress at that point, because it wasn't awaited, fails with a `TypeError`. It doesn't end as if the body were complete. The same applies to a file after its upload handler has returned.
- **The client decides the order.** A browser sends a form's controls in document order. So put a field that a file depends on, like a token or the ID of the record that the file belongs to, before the file input. The field has then been read when the file arrives.
- **The caller enforces the limits.** The caller sees every part, so it decides how many parts there can be, how large a field or a file can be, and which content types are accepted. `bytes(maxSize)` and `text(maxSize)` throw a `RangeError` for a larger body, and the parts after it can still be read. The reader has two options of its own: `maxHeaderSize` (8 KiB) for the headers of a single part, and `maxSize` for the whole body, including the parts that are skipped (no limit by default). The headers are buffered, so they always have a limit: A `maxHeaderSize` of `0` is an error, and it doesn't disable the limit.
- **A file name is exactly what the client sent**, and it isn't sanitized. Don't use it as a path. `safeFileName()` turns it into a name that can be used as one.
- **A file name is decoded in each of the ways that clients encode it.** Browsers, curl, and Node write a quote as `%22` and leave a backslash as it is, which is what the standard says. Go, Ruby, and some Python clients write `\"` and `\\`. A backslash before a quote is read as an escape when the header can't be parsed the standard way. Two backslashes are read as one when every backslash in the name is part of a pair. .NET writes a second name for every file, `filename*=utf-8''…`, and that name is used when both are present. As a result, a name from a browser with two backslashes in a row arrives with one, and a literal `%22` in a name arrives as a quote. These cases can't be told apart. A field's name is only decoded the standard way.
- **An empty file input** is sent as a part with the file name `""` and no content. A part with that file name that does have content is a file that a script sent (`new File([…], "")`).
- **An invalid body throws a `MultipartError` with a `code`.** The code is `contentType` for a request that isn't a `multipart/form-data` form. The call itself throws that one, before anything is read. During reading, the code is `malformed` or `truncated`. A body that ends before its closing delimiter is `truncated`, which is what an interrupted upload looks like. A part whose `Content-Disposition` header is ambiguous is `malformed`. That covers a `name` or a `filename` that occurs twice, a duplicate header, text after a closing quote, an unclosed quote, a backslash before a quote anywhere except in a file name, a `filename*` without a `filename`, and a `filename*` that isn't UTF-8. Another parser of the same bytes, like a proxy or a scanner, could read such a part as a different field, or as a file where this parser sees none. The file name is the only thing that another parser may read differently.

`readFormData()` is built on `readMultipart(stream, boundary)`, which reads any multipart body and isn't specific to forms. Its parts have `headers` and a body. `multipartBoundary(contentType, subtype?)` extracts the boundary from a `Content-Type` header. You can pass a part's `stream` to another `readMultipart()` call, for a body that has nested multipart parts.
