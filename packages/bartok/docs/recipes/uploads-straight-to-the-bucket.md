# Uploads that go straight to the bucket

A file that's uploaded to your app passes through your server on its way to the bucket. That's fine until it isn't: A function on AWS Lambda takes a request of 6 MB at most, and one on Vercel 4.5 MB, so a larger file never reaches your app. And even on a server of your own, you may not want a 2 GB video to keep one of its connections busy for ten minutes.

The way around it is a presigned URL. Your app signs an address in the bucket that's good for one upload and for a few minutes, the browser sends the file to that address, and your server never sees the bytes. In Express you'd use AWS's SDK for the signature. [`s3Storage()`](../guide/files.md#files-that-dont-fit-in-memory) signs its own requests, but it doesn't make an address for somebody else to use, so this recipe adds [aws4fetch](https://github.com/mhart/aws4fetch) for that part. It's small, and like the storage it only needs Web Crypto, so it runs wherever Bartok does.

```sh
npm install aws4fetch
```

## Signing an address

The browser says what it wants to upload, and the app answers with where to send it:

```ts
import { AwsClient } from "aws4fetch";
import { bartok, json, parseJson } from "bartokjs";
import { s3Storage } from "bartokjs/s3-storage";
import { z } from "zod";

const endpoint = "https://s3.eu-central-1.amazonaws.com";
const region = "eu-central-1";
const bucket = "my-app-uploads";
const prefix = "uploads/";
const credentials = {
  accessKeyId: process.env.S3_ACCESS_KEY_ID!,
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
};

export const uploads = s3Storage({
  bucket,
  region,
  endpoint,
  credentials,
  prefix,
});
const signer = new AwsClient({ ...credentials, region, service: "s3" });

const MAX_SIZE = 100 * 1024 * 1024;

const NewUpload = z.object({
  name: z.string().min(1).max(255),
  type: z.string().min(1).max(255),
  size: z.number().int().positive().max(MAX_SIZE),
});

const app = bartok().post("/uploads", parseJson(NewUpload), async (ctx) => {
  const { name, type, size } = ctx.body;
  const key = crypto.randomUUID();

  // What the browser has to send with the file, exactly as it is here
  const headers = {
    "content-type": type,
    "x-amz-meta-name": encodeURIComponent(name),
    "x-amz-meta-type": encodeURIComponent(type),
  };

  const url = new URL(`${endpoint}/${bucket}/${prefix}${key}`);
  url.searchParams.set("X-Amz-Expires", "300");
  const signed = await signer.sign(url, {
    method: "PUT",
    headers: { ...headers, "content-length": String(size) },
    aws: { signQuery: true, allHeaders: true },
  });

  return json({ key, url: signed.url, headers }, { status: 201 });
});
```

`signQuery: true` puts the signature into the address, where a browser can use it without knowing your credentials. `X-Amz-Expires` is how long the address is good for, in seconds.

The signature covers more than the address. `allHeaders: true` makes aws4fetch sign the content type and the length too, which it leaves out otherwise. So the address is good for a `PUT` of this key, with this many bytes, of this type, under this name, for five minutes. The bucket refuses everything else with a 403, and that's what makes the limit in `NewUpload` a real one: A client can lie about the size when it asks, but then it can only upload a file of the size that it claimed.

## Sending the file

In the browser, that's three requests: one to your app, one to the bucket, and one to tell your app that the file is there.

```ts
async function upload(file: File): Promise<string> {
  const asked = await fetch("/uploads", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: file.name,
      type: file.type || "application/octet-stream",
      size: file.size,
    }),
  });
  if (!asked.ok) throw new Error(`The upload was refused: ${asked.status}`);
  const { key, url, headers } = (await asked.json()) as {
    key: string;
    url: string;
    headers: Record<string, string>;
  };

  const sent = await fetch(url, { method: "PUT", headers, body: file });
  if (!sent.ok) throw new Error(`The bucket refused the file: ${sent.status}`);

  const done = await fetch(`/uploads/${key}/done`, { method: "POST" });
  if (!done.ok) throw new Error(`The file wasn't found: ${done.status}`);

  return key;
}
```

The browser sets `Content-Length` itself, from the file, which is why it isn't among the headers that the app returns. If you want a progress bar, send the `PUT` with an `XMLHttpRequest`, since `fetch` doesn't report how much of a body it has sent.

## The file belongs to the storage

The address that the app signed isn't just anywhere in the bucket. It's where `s3Storage()` keeps its own files: under `prefix`, with a key of the kind that the storage generates, and with the name and the type in the two `x-amz-meta-` headers. So once the file is there, the storage finds it like any other:

```ts
import { bartok, BartokResponse, empty, json } from "bartokjs";
import { uploads } from "./uploads.ts";

const app = bartok()
  .post("/uploads/{key}/done", async (ctx) => {
    const file = await uploads.get(ctx.params.key);
    if (!file) return empty({ status: 404 });

    // Here you'd write the key to your database
    return json({ name: file.name, type: file.type, size: file.size });
  })
  .get("/files/{key}", async (ctx) => {
    const file = await uploads.get(ctx.params.key);
    if (!file) return empty({ status: 404 });

    return new BartokResponse(file.stream(), {
      headers: { "content-type": "application/octet-stream" },
    });
  });
```

`uploads.get()` asks the bucket, so `/done` doesn't have to believe the browser. It returns nothing for a file that was never sent and for a key that the storage couldn't have generated. From here on, it's the same `StoredFile` that an upload through [`parseFormData()`](../guide/files.md#files-that-dont-fit-in-memory) gives you, with `stream()`, `slice()`, and `remove()`.

## Good to know

- **The bucket has to allow the browser's request.** A `PUT` from your page to the bucket is a cross-origin request with headers of its own, so the bucket needs a CORS rule that allows the method `PUT` from your origin, with the headers `content-type`, `x-amz-meta-name`, and `x-amz-meta-type`. Without it, the browser refuses to send the file, and the error in the console is about CORS and says nothing about S3.
- **The name and the type are what the client said.** The signature keeps them from changing between the request to your app and the upload, but nobody checks that a file called `photo.jpg` is a photo. Don't send a file back with the type that came with it, unless you'd trust it from a form too. The example above sends everything as `application/octet-stream`.
- **A file that nobody reported stays in the bucket.** When the browser's tab is closed between the upload and `/done`, the file is there, and your database doesn't know it. `uploads.sweep()` won't find it, since it only looks for the storage's own temporary files. Write the key down when you sign the address, and remove the ones that are never reported with `uploads.remove(key)`. An address that was never used leaves nothing behind.
- **One `PUT` is 5 GB at most** on S3. Larger files need a multipart upload, with an address for each part, which this recipe doesn't cover.
- **Credentials of a role** have a session token, and both the storage and the signer need it: `new AwsClient({ ...credentials, sessionToken, region, service: "s3" })`. On [AWS Lambda](../aws-lambda.md#uploads) they're in the environment.
- **This relies on how `s3Storage()` lays out the bucket**: a kept file is the object `prefix + key`, the key is a UUID, and the name and the type are in `x-amz-meta-name` and `x-amz-meta-type`, encoded with `encodeURIComponent`.
- **What was tested.** The routes above ran against Versity Gateway, a server that speaks S3's protocol: the upload, the storage finding the file, and the bucket refusing another size, type, name, or method, and an address that has expired. AWS S3 and Cloudflare R2 themselves weren't tried, and neither was the browser's side, with CORS.
