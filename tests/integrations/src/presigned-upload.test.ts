// What the recipe "Uploads that go straight to the bucket" says
// (`packages/bartokjs/docs/recipes/uploads-straight-to-the-bucket.md`: correct
// it together with its page), as tests: a route signs an address with
// aws4fetch, the file is sent to the bucket itself, and `s3Storage()` finds
// it afterwards.
//
// A bucket's signatures cannot be made up, so this runs against a service
// that is named in `BARTOK_TEST_S3`, in the shape that the core's tests of
// the storage take it in (the first of them), and is skipped without it. It
// has been run against Versity Gateway 1.12.0 in Docker and against
// Cloudflare R2.
import { AwsClient } from "aws4fetch";
import { bartok, empty, json, parseJson } from "bartokjs";
import { createFetchHandler } from "bartokjs/fetch";
import { storedFile } from "bartokjs/forms";
import { s3Storage } from "bartokjs/s3-storage";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

interface Target {
	endpoint: string;
	region: string;
	bucket: string;
	accessKeyId: string;
	secretAccessKey: string;
}

const named = (JSON.parse(process.env.BARTOK_TEST_S3 || "[]") as Target[])[0];

describe.skipIf(!named)("an upload that goes straight to the bucket", () => {
	// The body of a suite that is skipped runs all the same, for its names.
	const { endpoint, region, bucket, accessKeyId, secretAccessKey } = named ?? {
		endpoint: "http://s3.invalid",
		region: "us-east-1",
		bucket: "none",
		accessKeyId: "none",
		secretAccessKey: "none",
	};
	const prefix = `recipe-${Date.now()}/`;

	// As the page has it, from here.
	const credentials = { accessKeyId, secretAccessKey };
	const uploads = s3Storage({ bucket, region, endpoint, credentials, prefix });
	const signer = new AwsClient({ ...credentials, region, service: "s3" });

	const MAX_SIZE = 100 * 1024 * 1024;

	const NewUpload = z.object({
		name: z.string().min(1).max(255),
		type: z.string().min(1).max(255),
		size: z.number().int().positive().max(MAX_SIZE),
	});

	const app = bartok()
		.post("/uploads", parseJson(NewUpload), async (ctx) => {
			const { name, type, size } = ctx.body;
			const key = crypto.randomUUID();

			// What the browser has to send with the file, as it is here.
			const headers = {
				"content-type": type,
				"x-amz-meta-name": encodeURIComponent(name),
				"x-amz-meta-type": encodeURIComponent(type),
			};

			const url = new URL(`${endpoint}/${bucket}/${prefix}${key}`);
			url.searchParams.set("X-Amz-Expires", String(expires));
			const signed = await signer.sign(url, {
				method: "PUT",
				headers: { ...headers, "content-length": String(size) },
				aws: { signQuery: true, allHeaders: true },
			});

			return json({ key, url: signed.url, headers }, { status: 201 });
		})
		.post("/uploads/{key}/done", async (ctx) => {
			const file = await uploads.get(ctx.params.key);
			if (!file) return empty({ status: 404 });

			// Here the app writes down that it has the file.
			return json({ name: file.name, type: file.type, size: file.size });
		})
		.get("/files/{key}", async (ctx) => {
			const file = await uploads.get(ctx.params.key);
			if (!file) return empty({ status: 404 });

			return storedFile(ctx.request, file, {
				contentType: "application/octet-stream",
			});
		});
	// To here.

	// How long an address is good for, in seconds: the page says 300.
	let expires = 300;

	const handle = createFetchHandler(app.createHandler());
	const ask = (path: string, body?: unknown) =>
		handle(
			new Request(`http://app.test${path}`, {
				method: "POST",
				...(body !== undefined && {
					body: JSON.stringify(body),
					headers: { "content-type": "application/json" },
				}),
			}),
		);

	interface Signed {
		key: string;
		url: string;
		headers: Record<string, string>;
	}

	const bytes = new TextEncoder().encode("the content of the file");
	const sign = async (size = bytes.length) =>
		(await (
			await ask("/uploads", {
				name: "Résumé (final).pdf",
				type: "text/plain",
				size,
			})
		).json()) as Signed;

	beforeAll(async () => {
		// The bucket, where the service does not have it yet.
		const made = await signer.fetch(`${endpoint}/${bucket}`, { method: "PUT" });
		await made.arrayBuffer();
	});

	it("is taken by the bucket, and the storage has the file with its name, its type and its size", async () => {
		const { key, url, headers } = await sign();

		const sent = await fetch(url, { method: "PUT", body: bytes, headers });
		await sent.arrayBuffer();
		expect(sent.status).toBe(200);

		const done = await ask(`/uploads/${key}/done`);
		expect(done.status).toBe(200);
		expect(await done.json()).toEqual({
			name: "Résumé (final).pdf",
			type: "text/plain",
			size: bytes.length,
		});

		const read = await handle(new Request(`http://app.test/files/${key}`));
		expect(read.headers.get("content-type")).toBe("application/octet-stream");
		expect(await read.text()).toBe("the content of the file");

		// The bucket's own entity tag, and a part of the file by it.
		const part = await handle(
			new Request(`http://app.test/files/${key}`, {
				headers: { range: "bytes=4-10", "if-range": read.headers.get("etag")! },
			}),
		);
		expect(part.status).toBe(206);
		expect(await part.text()).toBe("content");

		const file = (await uploads.get(key))!;
		expect(file.kept).toBe(true);
		await file.remove();
		expect(await uploads.get(key)).toBeUndefined();
	});

	it("is not there for the app until the file was sent", async () => {
		const { key } = await sign();
		expect((await ask(`/uploads/${key}/done`)).status).toBe(404);
		expect((await ask("/uploads/not-a-key/done")).status).toBe(404);
	});

	it("is refused by the app when it is over the limit, before anything is signed", async () => {
		const large = await ask("/uploads", {
			name: "a.bin",
			type: "application/octet-stream",
			size: MAX_SIZE + 1,
		});
		expect(large.status).toBe(422);
	});

	it.each([
		["a file of another size", { body: new Uint8Array(bytes.length + 1) }],
		["another type", { headers: { "content-type": "text/html" } }],
		["another name", { headers: { "x-amz-meta-name": "other.txt" } }],
		["no name", { omit: "x-amz-meta-name" }],
		["another method", { method: "GET" }],
	] as [string, Changed][])(
		"is refused by the bucket with %s",
		async (_, changed) => {
			const { key, url, headers } = await sign();

			const sentHeaders: Record<string, string> = {
				...headers,
				...changed.headers,
			};
			if (changed.omit) delete sentHeaders[changed.omit];
			const method = changed.method ?? "PUT";
			const sent = await fetch(url, {
				method,
				headers: sentHeaders,
				...(method === "PUT" && { body: changed.body ?? bytes }),
			});
			await sent.arrayBuffer();

			expect(sent.status).toBe(403);
			expect(await uploads.get(key)).toBeUndefined();
		},
	);

	it("is refused by the bucket once the address has run out", async () => {
		expires = 1;
		const { key, url, headers } = await sign();
		expires = 300;
		await new Promise((resolve) => setTimeout(resolve, 2500));

		const sent = await fetch(url, { method: "PUT", body: bytes, headers });
		await sent.arrayBuffer();

		expect(sent.status).toBe(403);
		expect(await uploads.get(key)).toBeUndefined();
	});
});

interface Changed {
	body?: Uint8Array<ArrayBuffer>;
	headers?: Record<string, string>;
	omit?: string;
	method?: string;
}
