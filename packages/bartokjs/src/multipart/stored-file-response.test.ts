import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "vitest";
import { createNodeListener } from "../adapter-node/node-listener.ts";
import { bartok } from "../http.ts";
import { BartokResponse, empty, FILE, type FileBody } from "../response.ts";
import { memoryStorage } from "./memory-storage.ts";
import { storedFile } from "./stored-file-response.ts";
import { StoredFile, type StoredFileInit } from "./stored-file.ts";

// Twenty-six letters, so that a part is easy to tell.
const LETTERS = "abcdefghijklmnopqrstuvwxyz";
const STORED = new Date("2026-01-02T03:04:05.678Z").getTime();
// As a header has it: whole seconds.
const STORED_HEADER = "Fri, 02 Jan 2026 03:04:05 GMT";

const encoder = new TextEncoder();

async function* textOf(text: string): AsyncGenerator<Uint8Array> {
	yield await Promise.resolve(encoder.encode(text));
}

const dir = mkdtempSync(join(tmpdir(), "bartok-stored-file-"));
writeFileSync(join(dir, "on-disk"), LETTERS.toUpperCase());

// The ranges that were read from the storage.
const opened: [start: number, end: number][] = [];

// A kept file of a storage of its own, which notes what is read.
const fileOf = (init: Partial<StoredFileInit> = {}) =>
	new StoredFile({
		key: "k",
		name: "letters.txt",
		type: "text/plain",
		size: LETTERS.length,
		lastModified: STORED,
		kept: true,
		async *open(start, end) {
			opened.push([start, end]);
			yield await Promise.resolve(encoder.encode(LETTERS.slice(start, end)));
		},
		...init,
	});

const uploads = memoryStorage();

const app = bartok()
	.all("/letters", (ctx) => storedFile(ctx.request, fileOf()))
	.get("/untyped", (ctx) => storedFile(ctx.request, fileOf({ type: "" })))
	.get("/empty", (ctx) => storedFile(ctx.request, fileOf({ size: 0 })))
	.get("/tagged", (ctx) =>
		storedFile(ctx.request, fileOf({ etag: '"from-the-storage"' })),
	)
	.get("/told", (ctx) =>
		storedFile(ctx.request, fileOf({ etag: '"from-the-storage"' }), {
			etag: '"told"',
			contentType: "text/x-letters",
			headers: { "cache-control": "max-age=60" },
		}),
	)
	.get("/typed-by-header", (ctx) =>
		storedFile(ctx.request, fileOf(), {
			contentType: "text/x-ignored",
			headers: {
				"content-type": "text/x-header",
				"x-content-type-options": "another",
			},
		}),
	)
	.get("/download", (ctx) =>
		storedFile(
			ctx.request,
			fileOf({ name: "..\\..\\Informe año.pdf", type: "application/pdf" }),
			{ download: true },
		),
	)
	.get("/download-as", (ctx) =>
		storedFile(ctx.request, fileOf(), { download: 'visits "2026".csv' }),
	)
	.get("/not-a-download", (ctx) =>
		storedFile(ctx.request, fileOf(), { download: false }),
	)
	// A file whose storage says where it is: the storage has the small
	// letters and the file system the capitals, to tell who read which.
	.get("/on-disk", (ctx) =>
		storedFile(ctx.request, fileOf({ "~path": () => join(dir, "on-disk") })),
	)
	.get("/uploads/{key}", async (ctx) => {
		const file = await uploads.get(ctx.params.key);
		return file ? storedFile(ctx.request, file) : empty({ status: 404 });
	})
	// A hook that reads the body, as one that compresses would.
	.useGroup("/read", (group) =>
		group
			.afterSerialization(async (response) => {
				let text = "";
				for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
					text += new TextDecoder().decode(chunk);
				}
				return new BartokResponse(`read: ${text}`);
			})
			.get("/on-disk", (ctx) =>
				storedFile(
					ctx.request,
					fileOf({ "~path": () => join(dir, "on-disk") }),
				),
			),
	);

let server: Server;
let origin: string;

beforeAll(async () => {
	server = createServer(createNodeListener(app.createHandler()));
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
	server.close();
	rmSync(dir, { recursive: true });
});

beforeEach(() => {
	opened.length = 0;
});

const get = (path: string, headers: Record<string, string> = {}) =>
	fetch(origin + path, { headers });

// A request as `storedFile()` reads one.
const asked = (headers: Record<string, string> = {}, method = "GET") => ({
	method,
	headers: new Headers(headers),
});

describe("a stored file", () => {
	test("is sent with what a client needs to know about it", async () => {
		const response = await get("/letters");
		expect(response.status).toBe(200);
		expect(await response.text()).toBe(LETTERS);
		expect(response.headers.get("content-type")).toBe("text/plain");
		expect(response.headers.get("content-length")).toBe("26");
		expect(response.headers.get("accept-ranges")).toBe("bytes");
		expect(response.headers.get("last-modified")).toBe(STORED_HEADER);
		expect(response.headers.get("etag")).toBe(`W/"1a-${STORED.toString(16)}"`);
		expect(response.headers.get("content-disposition")).toBeNull();
		expect(opened).toEqual([[0, 26]]);
	});

	test("has the type that it was stored with, which a browser is told not to guess", async () => {
		const typed = await get("/letters");
		expect(typed.headers.get("content-type")).toBe("text/plain");
		expect(typed.headers.get("x-content-type-options")).toBe("nosniff");

		const untyped = await get("/untyped");
		expect(untyped.headers.get("content-type")).toBe(
			"application/octet-stream",
		);
		expect(untyped.headers.get("x-content-type-options")).toBe("nosniff");
	});

	test("that is empty is sent as nothing, and is not read", async () => {
		const response = await get("/empty");
		expect(response.status).toBe(200);
		expect(response.headers.get("content-length")).toBe("0");
		expect(await response.text()).toBe("");
		expect(opened).toEqual([]);
	});

	test("for a HEAD has its headers and is not read", async () => {
		const response = await fetch(`${origin}/letters`, { method: "HEAD" });
		expect(response.status).toBe(200);
		expect(response.headers.get("content-length")).toBe("26");
		expect(response.headers.get("etag")).not.toBeNull();
		expect(await response.text()).toBe("");
		expect(opened).toEqual([]);
	});

	test("of a storage is found by its key and sent", async () => {
		const file = await uploads.store(textOf(LETTERS), {
			name: "letters.txt",
			type: "text/plain",
		});
		await file.keep();

		const response = await get(`/uploads/${file.key}`);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("text/plain");
		expect(await response.text()).toBe(LETTERS);

		const part = await get(`/uploads/${file.key}`, { range: "bytes=-3" });
		expect(part.status).toBe(206);
		expect(await part.text()).toBe("xyz");

		const again = await get(`/uploads/${file.key}`, {
			"if-none-match": response.headers.get("etag")!,
		});
		expect(again.status).toBe(304);

		expect((await get("/uploads/none")).status).toBe(404);
	});

	test("that is not kept is refused, and is sent once it is kept", async () => {
		const file = await uploads.store(textOf(LETTERS), { name: "draft.txt" });

		expect(() => storedFile(asked(), file)).toThrow(TypeError);
		expect(() => storedFile(asked(), file)).toThrow(
			/storedFile\(\) requires a kept file.*keep\(\)/,
		);

		await file.keep();
		expect(storedFile(asked(), file).status).toBe(200);
	});
});

describe("a request that has a copy of a stored file", () => {
	test("with the tag of the file gets a 304, and nothing is read", async () => {
		const first = await get("/letters");
		await first.text();
		opened.length = 0;

		const response = await get("/letters", {
			"if-none-match": first.headers.get("etag")!,
		});
		expect(response.status).toBe(304);
		expect(response.headers.get("etag")).toBe(first.headers.get("etag"));
		expect(response.headers.get("content-length")).toBeNull();
		expect(response.headers.get("x-content-type-options")).toBeNull();
		expect(await response.text()).toBe("");
		expect(opened).toEqual([]);

		const other = await get("/letters", { "if-none-match": '"another"' });
		expect(other.status).toBe(200);
		expect(await other.text()).toBe(LETTERS);
	});

	test("that is not older than the file gets a 304", async () => {
		expect(
			(await get("/letters", { "if-modified-since": STORED_HEADER })).status,
		).toBe(304);
		expect(
			(
				await get("/letters", {
					"if-modified-since": "Thu, 01 Jan 2026 00:00:00 GMT",
				})
			).status,
		).toBe(200);
	});

	test("the storage's tag is the file's, and a tag in the options counts before it", async () => {
		const tagged = await get("/tagged");
		expect(tagged.headers.get("etag")).toBe('"from-the-storage"');
		expect(
			(await get("/tagged", { "if-none-match": '"from-the-storage"' })).status,
		).toBe(304);

		const told = await get("/told");
		expect(told.headers.get("etag")).toBe('"told"');
		expect(
			(await get("/told", { "if-none-match": '"from-the-storage"' })).status,
		).toBe(200);
		expect((await get("/told", { "if-none-match": '"told"' })).status).toBe(
			304,
		);
	});
});

describe("a request for a part of a stored file", () => {
	test.each([
		["bytes=2-5", "cdef", "bytes 2-5/26", [2, 6]],
		["bytes=20-", "uvwxyz", "bytes 20-25/26", [20, 26]],
		["bytes=-3", "xyz", "bytes 23-25/26", [23, 26]],
		["bytes=24-99", "yz", "bytes 24-25/26", [24, 26]],
		["bytes=0-0", "a", "bytes 0-0/26", [0, 1]],
	])(
		"%s gets the part, which is all that is read",
		async (range, text, said, read) => {
			const response = await get("/letters", { range });
			expect(response.status).toBe(206);
			expect(await response.text()).toBe(text);
			expect(response.headers.get("content-range")).toBe(said);
			expect(response.headers.get("content-length")).toBe(String(text.length));
			expect(response.headers.get("content-type")).toBe("text/plain");
			expect(response.headers.get("x-content-type-options")).toBe("nosniff");
			expect(opened).toEqual([read]);
		},
	);

	test("that the file does not have gets a 416, without the headers that were given for the file", async () => {
		const response = await get("/told", { range: "bytes=26-" });
		expect(response.status).toBe(416);
		expect(response.headers.get("content-range")).toBe("bytes */26");
		expect(response.headers.get("cache-control")).toBeNull();
		expect(response.headers.get("x-content-type-options")).toBeNull();
		expect(opened).toEqual([]);
	});

	test("goes on from a copy by the storage's tag, and by the date where the tag is weak", async () => {
		const byTag = await get("/tagged", {
			range: "bytes=2-5",
			"if-range": '"from-the-storage"',
		});
		expect(byTag.status).toBe(206);
		expect(await byTag.text()).toBe("cdef");

		const changed = await get("/tagged", {
			range: "bytes=2-5",
			"if-range": '"what-it-was"',
		});
		expect(changed.status).toBe(200);
		expect(await changed.text()).toBe(LETTERS);

		const weak = (await get("/letters")).headers.get("etag")!;
		const byWeakTag = await get("/letters", {
			range: "bytes=2-5",
			"if-range": weak,
		});
		expect(byWeakTag.status).toBe(200);
		expect(await byWeakTag.text()).toBe(LETTERS);

		const byDate = await get("/letters", {
			range: "bytes=2-5",
			"if-range": STORED_HEADER,
		});
		expect(byDate.status).toBe(206);
		expect(await byDate.text()).toBe("cdef");
	});
});

describe("the options of a stored file's response", () => {
	test("are what the response says", async () => {
		const response = await get("/told");
		expect(response.headers.get("content-type")).toBe("text/x-letters");
		expect(response.headers.get("cache-control")).toBe("max-age=60");

		const again = await get("/told", { "if-none-match": '"told"' });
		expect(again.status).toBe(304);
		expect(again.headers.get("cache-control")).toBe("max-age=60");
	});

	test("a content type and a `x-content-type-options` among the headers count", async () => {
		const response = await get("/typed-by-header");
		expect(response.headers.get("content-type")).toBe("text/x-header");
		expect(response.headers.get("x-content-type-options")).toBe("another");
	});

	test("`download: true` sends it as a download under its own name, made safe", async () => {
		const response = await get("/download");
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("application/pdf");
		expect(response.headers.get("content-disposition")).toBe(
			"attachment; filename=\"Informe a_o.pdf\"; filename*=UTF-8''Informe%20a%C3%B1o.pdf",
		);
		expect(await response.text()).toBe(LETTERS);

		const part = await get("/download", { range: "bytes=0-1" });
		expect(part.status).toBe(206);
		expect(part.headers.get("content-disposition")).toBe(
			response.headers.get("content-disposition"),
		);
	});

	test("`download` with a name sends it under that name", async () => {
		expect((await get("/download-as")).headers.get("content-disposition")).toBe(
			"attachment; filename=\"visits _2026_.csv\"; filename*=UTF-8''visits%20%222026%22.csv",
		);
		expect(
			(await get("/not-a-download")).headers.get("content-disposition"),
		).toBeNull();
	});
});

describe("the body of a stored file's response", () => {
	test("is a stream of the storage, and no file", () => {
		const response = storedFile(asked(), fileOf());
		expect(response.body).toBeInstanceOf(ReadableStream);
		expect(FILE in (response.body as object)).toBe(false);
		// Nothing is read for a response that is not sent.
		expect(opened).toEqual([]);
	});

	test("says that it is a file where the storage says where the file is", async () => {
		const path = join(dir, "on-disk");
		const file = fileOf({ "~path": () => path });
		expect(file["~path"]).toBe(path);
		expect(fileOf()["~path"]).toBeUndefined();

		const whole = storedFile(asked(), file).body as FileBody;
		expect(whole[FILE]).toEqual({ path, start: 0, end: 25, whole: true });

		const part = storedFile(asked({ range: "bytes=2-5" }), file)
			.body as FileBody;
		expect(part[FILE]).toEqual({ path, start: 2, end: 5, whole: false });
		expect(opened).toEqual([]);

		// What reads it as a stream reads the storage.
		let text = "";
		for await (const chunk of part) text += new TextDecoder().decode(chunk);
		expect(text).toBe("cdef");
		expect(opened).toEqual([[2, 6]]);
	});

	test("is read by the Node adapter from the file itself", async () => {
		expect(await (await get("/on-disk")).text()).toBe(LETTERS.toUpperCase());
		expect(await (await get("/on-disk", { range: "bytes=2-5" })).text()).toBe(
			"CDEF",
		);
		expect(opened).toEqual([]);
	});

	test("can be read by a hook, which reads the storage", async () => {
		expect(await (await get("/read/on-disk")).text()).toBe(`read: ${LETTERS}`);
		expect(opened).toEqual([[0, 26]]);
	});

	test("is none for a HEAD, a 304 and an empty file", () => {
		const file = fileOf();
		const tag = storedFile(asked(), file).headers.get("etag")!;
		expect(storedFile(asked({}, "HEAD"), file).body).toBeNull();
		expect(storedFile(asked({ "if-none-match": tag }), file).body).toBeNull();
		expect(storedFile(asked(), fileOf({ size: 0 })).body).toBeNull();
	});
});
