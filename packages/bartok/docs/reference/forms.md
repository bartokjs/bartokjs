# Forms

`parseFormData()` reads the form that a request has as its body, and puts it in the context as `body`: a `FormData`, which is what a library that validates forms takes. It reads `multipart/form-data`, with or without files, and `application/x-www-form-urlencoded`.

```ts
import { parseFormData } from "bartokjs/multipart";

app.post("/articles", parseFormData(), ({ body }) => {
  const title = body.get("title"); // a string
  const cover = body.get("cover"); // a File
  // Or all of it to a library: parseWithZod(body, { schema })
});
```

A multipart body is read as it comes, and the limits hold while it is, so a form that is too large is refused where it passes a limit: `maxFileSize` (4 MiB), `maxFiles` (16), `maxFieldSize` (64 KiB), `maxFieldsSize` (1 MiB for all the fields together: their values, and the names of the fields and the files, which are kept as well), `maxParts` (1024) and `maxSize`, for the whole body with what is skipped (none by default: the others say how much is kept). A limit of `0` is none.

A form that is `application/x-www-form-urlencoded` has no parts to tell apart while it comes, and is read whole, so **`maxSize` and `maxParts` are the limits that hold for it**: 1 MiB by default, and 1024 pairs of a name and a value. The limits of a field and of a file have nothing to hold there.

A form over a limit is answered with the error `payloadTooLarge` (413), whose details say which `limit`; a body that is not a whole form with `invalidFormData` (400); another content type with `unsupportedMediaType` (415). An error map says what these look like.

**With a schema**, as the only argument or as the option `schema`, the form is checked, and `ctx.body` is what the schema gives: `parseFormData(NewArticleForm)`. The schema is given the `FormData` itself, so it is one that takes a form, of a library that validates forms or of your own. Making an object of a form (which fields are numbers, which come more than once, what an empty one means) is left to it. A form that does not fit is answered with `schemaMismatch` (422), and the files that were stored for it are removed.

For the typed client a route with this parser takes a `FormData` or a `URLSearchParams`, whatever the schema: the names of the fields are not in the type.

A file has the `type` that its part said, in lower case, or `text/plain` when the part said none. So a list of the types that a route takes can be checked against it as it is. The type and the name are what the client says, and say nothing of what is in the file.

## Files that are not to be in memory

Without more, a file is read into memory. `storage` says where the files go instead, each as it comes, and `files` says which fields may have one.

```ts
import { parseFormData, StoredFile } from "bartokjs/multipart";
import { diskStorage } from "bartokjs/disk-storage";

const uploads = diskStorage({ directory: "./uploads" });

const articleForm = parseFormData({
  files: ["cover", "attachments"],
  storage: uploads,
  maxFileSize: 100 * 1024 * 1024,
});

app.post("/articles", articleForm, async ({ body }) => {
  const cover = StoredFile.from(body.get("cover"));
  await cover.keep();
  await db.articles.insert({ title: body.get("title"), cover: cover.key });
  // ...
});

app.get("/covers/{key}", async ({ params }) => {
  const cover = await uploads.get(params.key);
  if (!cover) return empty({ status: 404 });
  return new BartokResponse(cover.stream(), {
    headers: { "content-type": cover.type },
  });
});
```

**A file in a field that is not listed is skipped, unread.** It is not in the form, it is not stored, and it does not count as a file. **A `storage` is not taken without `files`**, and `parseFormData` throws a `TypeError` when it is made: a client could otherwise have a file stored for every request by sending it in a field that nobody looks at, and it would be removed afterwards, but written first. A form whose fields with files are not known beforehand has [an upload handler](#an-upload-handler).

**A stored file is temporary until it is kept.** When the request is done, however it ends, every `StoredFile` of the form is removed unless `keep()` was called on it. So nothing is left behind when a schema refuses the form, when the handler throws, or when a file came in a field that nobody looks at, which a schema drops without a word. A file that is not kept cannot be read after the handler has returned, not by a response that streams it either. The response does not wait for the removals: they are given to `request.waitUntil()`.

- **A `StoredFile` is a `File`** whose content is where it was stored. It has the `name`, the `type` and the `size` that it is given, so a schema's checks of those read nothing. `stream()`, `bytes()`, `arrayBuffer()` and `text()` ask `open(start, end)` for the bytes, and `slice()` gives a blob that asks for its own range when it is read. A stream that is made and never read opens nothing, and a read fails when the storage gives another number of bytes than the size says. `keep()` says that it stays, and has the storage do what that takes (`keep` of what it is made of, such as moving it out of a temporary place); `remove()` takes it away from where it is, and a file that was removed cannot be kept: `keep()` fails then.
- **`StoredFile.from(file)` is the file as a stored one**, where the types say `File`: the same object, or a `TypeError` for what is not one. A schema that the browser uses too has to say `z.file()`, since a browser has plain files, and what it gives is a `File`; a schema for the server alone can say `z.file().pipe(z.instanceof(StoredFile))` and give the type itself.
- **A stored file has a `key`**, which its storage made and knows it by. It is what a program keeps, in a database, to ask the storage for the file again, and it stays the same when the file is kept. It is not made of the name that the client gave: that one is the file's `name`, as it came, and names nothing in the storage.
- **`maxFileSize` holds while a file is stored.** One that passes it is refused there, and what was stored of it is removed.
- **When the form fails while it is read**, by a limit or because the body ends early, the files that were stored by then are removed. The answer does not wait for that: the removals are given to `request.waitUntil()`.
- **A removal that fails** is reported, as an unhandled error is, and changes no response.
- **A stored file is not copied.** What makes a new blob of a file (`new Blob([file])`, `structuredClone`, `formData.append(name, file, anotherName)`) reads the memory behind it, where a stored file has nothing. Read it, or `slice()` it.

### A storage

A storage is an object with four functions, and `parseFormData` uses the first alone. It can be used without a form.

- **`store(content, { name, type })`** stores what an `AsyncIterable` of bytes gives, as a temporary file, and gives the `StoredFile`. When the content fails halfway, what was stored of it is removed, and what the content threw is thrown.
- **`get(key)`** gives a file that was kept, with the name and the type that it was stored with, or nothing. A key that the storage did not make names nothing, so a key can come from a URL as it is. A temporary file is not given.
- **`remove(key)`** removes a file that was kept. `file.remove()` does the same for a file at hand, kept or not.
- **`sweep(olderThan)`** removes the temporary files that are older than so many milliseconds, an hour unless told, and gives their number. These are what a program left when it died between storing a file and the end of the request. **Nothing calls it for you**, and nothing here keeps a schedule. A program that stays has a timer of its own (below). Where none stays, the platform has a schedule, which calls a function (`scheduled()` of a worker) or asks a route, behind [a token](tokens.md):

  ```ts
  app.post("/tasks/sweep", withToken, async () =>
    json({ removed: await uploads.sweep() }),
  );
  ```

  A sweep that was cut short has removed what it got to, and the next one goes on from there.

**`diskStorage({ directory })`**, from `bartokjs/disk-storage`, stores files in a directory, on Node, Bun and Deno.

- A file is written to `.tmp` in the directory (`temporaryDirectory` says another place, on the same file system), under its key, a UUID. `keep()` moves it into the directory, where it is a file with the key as its name and the content as it came. Its name and its type are in `<key>.json` beside it, which is written when the file is kept: a file that is not kept costs one file, and no more.
- The directories are made when the first file is stored. They are the storage's own, and several programs can share them.
- Call `sweep()` when the program starts, and from time to time: `setInterval(() => void uploads.sweep(), 60 * 60 * 1000).unref()`. A file that is still written to is as young as its last chunk, so an upload that takes longer than the age is not taken away while it comes.
- Nothing is synced to the disk before `keep()` returns, as nothing is by most programs that take uploads. After a power cut a key may name a file that is not whole.

**`s3Storage({ bucket, region, credentials })`**, from `bartokjs/s3-storage`, stores files in a bucket of S3, or of a service that speaks its protocol, such as Cloudflare R2 or MinIO. It has no SDK behind it: it signs its requests itself, with the Web Crypto API, and sends them with `fetch`, so it runs wherever those are.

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

- **A file is stored under a temporary prefix**, `tmp/` after `prefix` unless `temporaryPrefix` says another, with its key, a UUID. **`keep()` copies it** to `prefix` and removes the temporary one, since S3 cannot rename: two requests, and a copy that the service makes, which takes longer the larger the file is. A file over 5 GB cannot be kept: that is the most that S3 copies in one request.
- **A small file is one request.** One that is larger than `partSize` (8 MiB, and no less than 5 MiB) is sent in parts of that size, one after the other, so one part of a file is in memory while it is stored. A file can have 10,000 parts.
- **The name and the type of a file are in the metadata of its object**, `x-amz-meta-name` and `x-amz-meta-type`, encoded as a part of a URL is. The type is also the `Content-Type` of the object. The metadata has room for about a kilobyte of name, which no name of a file on a disk is over: a longer one is cut, and the file has the name that was stored.
- **What a program left behind** is removed by `sweep()`, which lists what is under the temporary prefix, and also aborts the uploads in parts that were begun and never completed, for which the service bills until then. Or the bucket does it: give it a lifecycle rule that expires what is under the temporary prefix after a day, and one that aborts incomplete multipart uploads. The bucket counts in days, so it takes a day or two.
- **`credentials` can be a function**, which is asked for each request: for those of a role, which change. A `sessionToken` is sent when there is one.
- **A request that the service answers with a status from 500 up, or that does not reach it, is made again**, twice unless `retries` says otherwise. What it refuses is thrown as an `S3Error`, with the `status` and the `code` that the service gave, such as `NoSuchKey`.
- **The bucket is in the path of the URL**, and not in the name of the host: `https://s3.eu-central-1.amazonaws.com/my-app/…`. `endpoint` says another service than AWS.

**`memoryStorage()`**, from `bartokjs/multipart`, holds the files in memory, whole: it is for [the tests](testing.md) of what takes uploads, and what it holds is there to look at, as the maps `temporary` and `kept`, by key.

### An upload handler

`upload` is for what a storage does not say. It is given in place of `storage`: a function that is given each file while it comes, with the form so far, and returns what the form is to have for it.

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

- **What it returns** is a `File`, which is temporary until it is kept when it is a `StoredFile`; or a string, such as a key: nothing is known of what that names, and nothing removes it; or nothing, for a file that is not wanted: that one is skipped, unread.
- **A `StoredFile` can be made by hand**, of a name, a size and a function that opens a range of the content: `new StoredFile({ key, name, type, size, open: (start, end) => …, keep: () => …, remove: () => … })`. That is what a storage of your own gives. What the storages of the package are tested with is an entry of it: `fileStorageChecks(make)` of `bartokjs/store-checks`, see [Writing a store](../extending/writing-a-store.md#running-bartoks-checks-on-your-store).
- **`maxFileSize` holds while the handler reads**: `file.stream` fails with a `FormDataLimitError` when it passes the limit. A storage takes away what it had stored by then; a handler that stores by itself does that itself.

### The name of a file

The name that a client gives a file is whatever the client says: a path, a name that a file system refuses, one that is shown as another. The storages do not use it. **`safeFileName(name)`** is for a program that does, for a download or for a file of its own: it gives the last part of a path, without characters that are not seen or that a file system refuses, not hidden, not the name of a device on Windows, and at most 255 bytes long with its extension kept. `safeFileName("../../etc/passwd")` is `"passwd"`, and a name of which nothing is left is `"file"`, or what the second argument says. It does not say what a file is: `evil.php` stays `evil.php`. Two names can give the same one, so it is no key.

`collectFormData(request, options)` is the same as a function: it gives `{ form, cleanup }`, and throws a `FormDataLimitError` or a `MultipartError`. Use the plugin unless you know why not: with the function, calling `cleanup()` on every way out is yours, and a file is left behind for each time that it is not called.

## A form as it comes

`readFormData(request)` reads a `multipart/form-data` body as it comes: it gives the fields and the files of a form one by one, in the order that the client sent them, and keeps nothing of them in memory.

```ts
import { readFormData } from "bartokjs/multipart";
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

A part has `name`, `filename` (`undefined` for a field) and `contentType`, its raw `headers`, and its body in the three forms that a request has its own: `stream`, `bytes(maxSize)` and `text(maxSize)`.

- **A part is read before the next one is asked for.** What is left of its body then is skipped, and the part cannot be read any more. A read that is still going then, because nothing waited for it, fails with a `TypeError`: it does not end as if the body were whole. The same holds for a file once its upload handler has returned.
- **The order is the client's.** A browser sends the controls of a form in the order of the document, so a field that a file depends on (a token, the id of what it belongs to) goes before the file input, and is there when the file comes.
- **The limits are the caller's**, which sees every part: how many there are, how large a field or a file may be, which types are taken. A `maxSize` given to `bytes` or `text` throws a `RangeError` for a larger body, and the parts after it can still be read. The reader's own options are `maxHeaderSize` (8 KiB), for the headers of one part, and `maxSize`, for the whole body with what is skipped (no limit by default). The headers are kept, so they always have a limit: a `maxHeaderSize` of `0` is an error, not no limit.
- **A file name is what the client sent**, with nothing made safe: do not use it as a path. `safeFileName()` makes of it one that can be.
- **A file name is read in the ways that clients write it.** Browsers, curl and Node write a quote as `%22` and a backslash as it is, which is the standard. Go, Ruby and some clients of Python write `\"` and `\\`: a backslash before a quote is read so where the header cannot be read the standard's way, and two backslashes are one where every backslash of the name is one of two. .NET writes a second name for every file, `filename*=utf-8''…`, which is the name when both are there. So a name with two backslashes in a row from a browser comes as one, and `%22` that was in a name comes as a quote; nothing can tell those apart. The name of a field is read the standard's way alone.
- **An empty file input** is a part with the file name `""` and no content. A part with that name and content is a file that a script sent (`new File([…], "")`).
- **What is refused** is thrown as a `MultipartError` with a `code`: `contentType` for a request that is not such a form (thrown by the call, before anything is read), and `malformed` or `truncated` while reading. A body that ends before its closing delimiter is `truncated`, which is what an upload that was cut off looks like. A part whose `Content-Disposition` could be read in more than one way is `malformed`: a `name` or a `filename` that comes twice, the header itself twice, text behind a closing quote, a quote that is not closed, a backslash before a quote anywhere but in a file name, and a `filename*` without a `filename` or one that is not UTF-8. Another reader of the same bytes, a proxy or a scanner, could take such a part for another field, or for a file where this sees none. What the file is called is the one thing that another reader may see differently.

Under it is `readMultipart(stream, boundary)`, which reads any multipart body and knows nothing of forms: a part there has `headers` and a body. `multipartBoundary(contentType, subtype?)` gets the boundary from a header. A part's `stream` can be given to another `readMultipart`, for a body with multipart parts in it.
