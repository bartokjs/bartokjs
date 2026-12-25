import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createNodeListener } from "../adapter-node/node-listener.ts";
import { bartok } from "../http.ts";
import type { BartokRequest } from "../request.ts";
import { BartokResponse, FILE, text, type FileBody } from "../response.ts";
import { contentTypeOf, file } from "./file.ts";

const dir = mkdtempSync(join(tmpdir(), "bartok-file-"));
const at = (name: string) => join(dir, name);
// Twenty-six letters, so that a part is easy to tell.
const LETTERS = "abcdefghijklmnopqrstuvwxyz";
const CHANGED = new Date("2026-01-02T03:04:05.678Z");
// As a header has it: whole seconds.
const CHANGED_HEADER = "Fri, 02 Jan 2026 03:04:05 GMT";

writeFileSync(at("letters.txt"), LETTERS);
utimesSync(at("letters.txt"), CHANGED, CHANGED);
writeFileSync(at("empty.txt"), "");
writeFileSync(at("page.html"), "<p>Hi</p>");
writeFileSync(at("data"), new Uint8Array([0, 1, 2, 3]));
writeFileSync(at("año 2026.txt"), LETTERS);

const app = bartok()
	.all("/letters", (ctx) => file(ctx.request, at("letters.txt")))
	.get("/empty", (ctx) => file(ctx.request, at("empty.txt")))
	.get("/page", (ctx) => file(ctx.request, at("page.html")))
	.get("/data", (ctx) => file(ctx.request, at("data")))
	.get("/missing", (ctx) => file(ctx.request, at("nothing.txt")))
	.get("/told", (ctx) =>
		file(ctx.request, at("letters.txt"), {
			size: 26,
			etag: '"strong"',
			contentType: "text/x-letters",
			headers: { "cache-control": "max-age=60" },
		}),
	)
	// A file that is not as long as the response was told: letters.txt has
	// grown from 4 bytes for the one, and shrunk from 30 for the other.
	.get("/grown", (ctx) => file(ctx.request, at("letters.txt"), { size: 4 }))
	.get("/shrunk", (ctx) => file(ctx.request, at("letters.txt"), { size: 30 }))
	// A file that was there when it was looked up, which this is told, and
	// that is gone when it is to be sent.
	.get("/vanished", (ctx) => file(ctx.request, at("nothing.txt"), { size: 5 }))
	.get("/sized", (ctx) => file(ctx.request, at("letters.txt"), { size: 26 }))
	.get("/forever", (ctx) =>
		file(ctx.request, at("letters.txt"), {
			headers: {
				"cache-control": "public, max-age=31536000, immutable",
				"x-more": "1",
			},
		}),
	)
	.get("/ping", () => text("PONG"))
	.get("/download", (ctx) =>
		file(ctx.request, at("año 2026.txt"), { download: true }),
	)
	.get("/download-as", (ctx) =>
		file(ctx.request, at("letters.txt"), {
			download: "The letters.txt",
			headers: { "content-disposition": "inline" },
		}),
	)
	.get("/typed-by-header", (ctx) =>
		file(ctx.request, at("letters.txt"), {
			contentType: "text/x-ignored",
			headers: { "content-type": "text/x-header" },
		}),
	)
	.get(
		"/marked",
		() =>
			new BartokResponse({
				[FILE]: { path: at("letters.txt"), start: 2, end: 5, whole: false },
				async *[Symbol.asyncIterator]() {
					yield new TextEncoder().encode("not the file");
				},
			} as FileBody),
	)
	// A hook that reads the body, as one that compresses would.
	.useGroup("/read", (group) =>
		group
			.afterSerialization(async (response) => {
				let text = "";
				for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
					text += new TextDecoder().decode(chunk);
				}
				return new BartokResponse(text.toUpperCase());
			})
			.get("/letters", (ctx) => file(ctx.request, at("letters.txt")))
			.get("/grown", (ctx) => file(ctx.request, at("letters.txt"), { size: 4 }))
			.get("/shrunk", (ctx) =>
				file(ctx.request, at("letters.txt"), { size: 30 }),
			),
	)
	// A hook that puts another response in the place of the file's.
	.useGroup("/replaced", (group) =>
		group
			.afterSerialization(() => new BartokResponse("another"))
			.get("/missing", (ctx) =>
				file(ctx.request, at("nothing.txt"), { size: 3 }),
			),
	);

let server: Server;
let port: number;
let origin: string;
const reported: unknown[] = [];

beforeAll(async () => {
	// What the handler reports, and what the adapter does.
	const onUnhandledError = (error: unknown) => reported.push(error);
	server = createServer(
		createNodeListener(app.createHandler({ onUnhandledError }), {
			onUnhandledError,
		}),
	);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	port = (server.address() as AddressInfo).port;
	origin = `http://127.0.0.1:${port}`;
});

afterAll(() => {
	server.close();
	rmSync(dir, { recursive: true });
});

const get = (path: string, headers: Record<string, string> = {}) =>
	fetch(origin + path, { headers });

// All that comes back on one connection for what is written to it, until
// the server closes it.
function onOneConnection(requests: string): Promise<string> {
	return new Promise((resolve) => {
		const socket = connect(port, "127.0.0.1");
		let received = "";
		socket.setEncoding("latin1");
		socket.on("data", (chunk: string) => (received += chunk));
		socket.on("error", () => {});
		socket.on("close", () => resolve(received));
		socket.write(requests);
	});
}

// A request, and a second one behind it that asks for the connection to be
// closed.
const withNext = (path: string) =>
	`GET ${path} HTTP/1.1\r\nHost: x\r\n\r\n` +
	"GET /ping HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n";

describe("a file", () => {
	test("is sent with what a client needs to know about it", async () => {
		const response = await get("/letters");
		expect(response.status).toBe(200);
		expect(await response.text()).toBe(LETTERS);
		expect(response.headers.get("content-type")).toBe(
			"text/plain;charset=UTF-8",
		);
		expect(response.headers.get("content-length")).toBe("26");
		expect(response.headers.get("accept-ranges")).toBe("bytes");
		expect(response.headers.get("last-modified")).toBe(CHANGED_HEADER);
		expect(response.headers.get("etag")).toMatch(/^W\/"1a-[0-9a-f]+"$/);
	});

	test("has the type that its name says", async () => {
		expect((await get("/page")).headers.get("content-type")).toBe(
			"text/html;charset=UTF-8",
		);
		const data = await get("/data");
		expect(data.headers.get("content-type")).toBe("application/octet-stream");
		expect(new Uint8Array(await data.arrayBuffer())).toEqual(
			new Uint8Array([0, 1, 2, 3]),
		);

		expect(contentTypeOf("a/b/style.CSS")).toBe("text/css;charset=UTF-8");
		expect(contentTypeOf("a.dir/noext")).toBe("application/octet-stream");
		expect(contentTypeOf("font.woff2")).toBe("font/woff2");
	});

	test.each([
		"constructor",
		"__proto__",
		"toString",
		"hasOwnProperty",
		"valueOf",
	])("a name that ends in .%s has no type of its own", (end) => {
		expect(contentTypeOf(`x.${end}`)).toBe("application/octet-stream");
	});

	test("that is empty is sent as nothing", async () => {
		const response = await get("/empty");
		expect(response.status).toBe(200);
		expect(response.headers.get("content-length")).toBe("0");
		expect(await response.text()).toBe("");
	});

	test("for a HEAD has its headers and is not sent", async () => {
		const response = await fetch(`${origin}/letters`, { method: "HEAD" });
		expect(response.status).toBe(200);
		expect(response.headers.get("content-length")).toBe("26");
		expect(response.headers.get("etag")).not.toBeNull();
		expect(await response.text()).toBe("");
	});

	test("that is not there, or is no file, is an error", async () => {
		reported.length = 0;
		expect((await get("/missing")).status).toBe(500);
		expect((reported[0] as { code?: string }).code).toBe("ENOENT");

		const request = { method: "GET", headers: new Headers() };
		await expect(file(request, dir)).rejects.toThrow("Not a file");
	});
});

describe("a file that cannot be opened when it is to be sent", () => {
	test("is a bare 500 and is reported, and the connection goes on", async () => {
		reported.length = 0;
		const received = await onOneConnection(withNext("/vanished"));
		expect(received.startsWith("HTTP/1.1 500 Internal Server Error\r\n")).toBe(
			true,
		);
		// Nothing of the response that was to be.
		expect(received).not.toContain("content-length: 5\r\n");
		expect(received).not.toContain("accept-ranges");
		expect(received.endsWith("\r\n\r\nPONG")).toBe(true);
		expect(reported).toHaveLength(1);
		expect((reported[0] as { code?: string }).code).toBe("ENOENT");
	});

	test("so is one that has none of the bytes that were asked for", async () => {
		reported.length = 0;
		const received = await onOneConnection(
			"GET /shrunk HTTP/1.1\r\nHost: x\r\nRange: bytes=27-29\r\n\r\n" +
				"GET /ping HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n",
		);
		expect(received.startsWith("HTTP/1.1 500 Internal Server Error\r\n")).toBe(
			true,
		);
		expect(received).not.toContain("content-range");
		expect(received.endsWith("\r\n\r\nPONG")).toBe(true);
		expect(reported).toHaveLength(1);
		expect(String(reported[0])).toMatch(/ended before all 3 bytes/);
	});
});

describe("a file that is not as long as the response says", () => {
	const request = {
		method: "GET",
		headers: new Headers(),
	} as unknown as BartokRequest;

	test("that has grown is sent as far as the response says", async () => {
		const received = await onOneConnection(withNext("/grown"));
		expect(received).toContain("content-length: 4\r\n");
		// The next response of the connection starts where those bytes end.
		expect(received).toContain("\r\n\r\nabcdHTTP/1.1 200 OK\r\n");
		expect(received.endsWith("\r\n\r\nPONG")).toBe(true);
	});

	test("that has shrunk takes the connection with it, and is reported", async () => {
		reported.length = 0;
		const received = await onOneConnection(withNext("/shrunk"));
		expect(received).toContain("content-length: 30\r\n");
		// No second response, which would be read as the rest of the first.
		expect(received.endsWith(`\r\n\r\n${LETTERS}`)).toBe(true);
		expect(reported).toHaveLength(1);
		expect(String(reported[0])).toMatch(/ended before all 30 bytes/);
	});

	test("a part of it too", async () => {
		reported.length = 0;
		const received = await onOneConnection(
			"GET /shrunk HTTP/1.1\r\nHost: x\r\nRange: bytes=20-29\r\n\r\n",
		);
		expect(received).toContain("HTTP/1.1 206 ");
		expect(received.endsWith("\r\n\r\nuvwxyz")).toBe(true);
		expect(reported).toHaveLength(1);
		expect(String(reported[0])).toMatch(/ended before all 10 bytes/);
	});

	test("read as a stream, it is the same", async () => {
		const read = async (size: number) => {
			let all = "";
			const body = file(request, at("letters.txt"), { size }).body;
			for await (const chunk of body as FileBody) {
				all += new TextDecoder().decode(chunk);
			}
			return all;
		};

		expect(await read(4)).toBe("abcd");
		await expect(read(30)).rejects.toThrow(/ended before all 30 bytes/);

		// And so for a hook that reads the body.
		expect(await (await get("/read/grown")).text()).toBe("ABCD");
		reported.length = 0;
		expect((await get("/read/shrunk")).status).toBe(500);
		expect(reported).toHaveLength(1);
		expect(String(reported[0])).toMatch(/ended before all 30 bytes/);
	});
});

describe("a request that has a copy", () => {
	test("with the tag of the file gets a 304", async () => {
		const etag = (await get("/letters")).headers.get("etag")!;
		const strong = etag.slice(2);

		for (const tags of [etag, strong, `"other", ${etag}`, "*"]) {
			const response = await get("/letters", { "if-none-match": tags });
			expect(response.status).toBe(304);
			expect(response.headers.get("etag")).toBe(etag);
			expect(response.headers.get("last-modified")).toBe(CHANGED_HEADER);
			expect(response.headers.get("content-length")).toBeNull();
			expect(await response.text()).toBe("");
		}

		expect((await get("/letters", { "if-none-match": '"other"' })).status).toBe(
			200,
		);
	});

	test("that is not older than the file gets a 304", async () => {
		const since = (value: string) =>
			get("/letters", { "if-modified-since": value }).then((r) => r.status);
		expect(await since(CHANGED_HEADER)).toBe(304);
		expect(await since("Sat, 03 Jan 2026 00:00:00 GMT")).toBe(304);
		expect(await since("Thu, 01 Jan 2026 00:00:00 GMT")).toBe(200);
		expect(await since("not a date")).toBe(200);
	});

	test.each([
		"2030",
		"2027-01-01",
		"2027-01-01T00:00:00Z",
		"1 January 2027",
		"Sat, 03 Jan 2026 00:00:00",
		"Sat, 03 Jan 2026 00:00:00 +0000",
		"Sat, 03 Jan 2026 00:00:00 GMT, Sat, 03 Jan 2026 00:00:00 GMT",
	])("by a date that is none of HTTP gets the file: %s", async (value) => {
		const response = await get("/letters", { "if-modified-since": value });
		expect(response.status).toBe(200);
		expect(await response.text()).toBe(LETTERS);
	});

	test("that asks for any file at all gets a 304 where nothing tells a copy", async () => {
		const response = await get("/sized", { "if-none-match": "*" });
		expect(response.status).toBe(304);
		expect(response.headers.get("etag")).toBeNull();
		expect(await response.text()).toBe("");

		for (const tags of ['"other"', 'W/"1a-0"', "", '"other", *']) {
			const status = (await get("/sized", { "if-none-match": tags })).status;
			expect(status).toBe(tags.endsWith("*") ? 304 : 200);
		}
	});

	test("the tag counts where the request has both", async () => {
		const response = await get("/letters", {
			"if-none-match": '"other"',
			"if-modified-since": CHANGED_HEADER,
		});
		expect(response.status).toBe(200);
	});

	test("only for a request that reads", async () => {
		const response = await fetch(`${origin}/letters`, {
			method: "POST",
			headers: { "if-none-match": "*", range: "bytes=0-1" },
		});
		expect(response.status).toBe(200);
		expect(await response.text()).toBe(LETTERS);
	});
});

describe("a request for a part", () => {
	const part = async (range: string, headers: Record<string, string> = {}) => {
		const response = await get("/letters", { range, ...headers });
		return [
			response.status,
			await response.text(),
			response.headers.get("content-range"),
			response.headers.get("content-length"),
		];
	};

	test("gets the part", async () => {
		expect(await part("bytes=0-4")).toEqual([
			206,
			"abcde",
			"bytes 0-4/26",
			"5",
		]);
		expect(await part("bytes=23-")).toEqual([
			206,
			"xyz",
			"bytes 23-25/26",
			"3",
		]);
		expect(await part("bytes=-2")).toEqual([206, "yz", "bytes 24-25/26", "2"]);
		// More than there is, is as much as there is.
		expect(await part("bytes=20-99")).toEqual([
			206,
			"uvwxyz",
			"bytes 20-25/26",
			"6",
		]);
		expect(await part("bytes=-99")).toEqual([
			206,
			LETTERS,
			"bytes 0-25/26",
			"26",
		]);
	});

	test("that the file does not have gets a 416", async () => {
		expect(await part("bytes=26-")).toEqual([416, "", "bytes */26", "0"]);
		expect(await part("bytes=-0")).toEqual([416, "", "bytes */26", "0"]);
	});

	test("and the 416 does not have the headers that were given for the file", async () => {
		const whole = await get("/forever");
		expect(whole.headers.get("cache-control")).toBe(
			"public, max-age=31536000, immutable",
		);
		const part = await get("/forever", { range: "bytes=0-1" });
		expect(part.status).toBe(206);
		expect(part.headers.get("cache-control")).toBe(
			"public, max-age=31536000, immutable",
		);
		const copy = await get("/forever", {
			"if-none-match": whole.headers.get("etag")!,
		});
		expect(copy.status).toBe(304);
		expect(copy.headers.get("cache-control")).toBe(
			"public, max-age=31536000, immutable",
		);

		const none = await get("/forever", { range: "bytes=26-" });
		expect(none.status).toBe(416);
		expect(none.headers.get("cache-control")).toBeNull();
		expect(none.headers.get("x-more")).toBeNull();
		expect(none.headers.get("content-range")).toBe("bytes */26");
		expect(none.headers.get("accept-ranges")).toBe("bytes");
		expect(none.headers.get("etag")).toBe(whole.headers.get("etag"));
	});

	test("that is more than one, or none, gets the whole file", async () => {
		for (const range of [
			"bytes=0-1,4-5",
			"bytes=5-2",
			"bytes=-",
			"lines=0-1",
			"bytes=a-b",
		]) {
			expect(await part(range)).toEqual([200, LETTERS, null, "26"]);
		}
	});

	test("of a file that has changed since gets the whole file", async () => {
		const etag = (await get("/letters")).headers.get("etag")!;
		const status = (condition: string) =>
			part("bytes=0-4", { "if-range": condition }).then(([status]) => status);

		expect(await status(CHANGED_HEADER)).toBe(206);
		expect(await status("Thu, 01 Jan 2026 00:00:00 GMT")).toBe(200);
		// The same time, and not as a date of HTTP.
		expect(await status("2026-01-02T03:04:05Z")).toBe(200);
		// A weak tag does not say that the bytes are the same.
		expect(await status(etag)).toBe(200);

		const told = await get("/told", {
			range: "bytes=0-4",
			"if-range": '"strong"',
		});
		expect(told.status).toBe(206);
		expect(await told.text()).toBe("abcde");
		expect(
			(await get("/told", { range: "bytes=0-4", "if-range": '"old"' })).status,
		).toBe(200);
	});

	test("for a HEAD gets the headers of the part", async () => {
		const response = await fetch(`${origin}/letters`, {
			method: "HEAD",
			headers: { range: "bytes=0-4" },
		});
		expect(response.status).toBe(206);
		expect(response.headers.get("content-length")).toBe("5");
	});
});

describe("what it is told about the file", () => {
	test("with the size, the response is there at once", async () => {
		const request = {
			method: "GET",
			headers: new Headers(),
		} as unknown as BartokRequest;
		// Not a promise, and nothing is asked: the file need not be there.
		const response = file(request, at("nothing.txt"), { size: 3 });
		expect(response).toBeInstanceOf(BartokResponse);
		expect(response.headers.get("content-length")).toBe("3");
		expect(response.headers.get("etag")).toBeNull();
		expect(response.headers.get("last-modified")).toBeNull();
		// It is not sent, and so the file is never opened.

		const dated = file(request, at("nothing.txt"), {
			size: 3,
			lastModified: CHANGED,
		});
		expect(dated.headers.get("last-modified")).toBe(CHANGED_HEADER);
		expect(dated.headers.get("etag")).toMatch(/^W\/"3-/);
	});

	test("is what the response says", async () => {
		const response = await get("/told");
		expect(await response.text()).toBe(LETTERS);
		expect(response.headers.get("etag")).toBe('"strong"');
		expect(response.headers.get("content-type")).toBe("text/x-letters");
		expect(response.headers.get("cache-control")).toBe("max-age=60");
		expect(response.headers.get("last-modified")).toBeNull();

		const again = await get("/told", { "if-none-match": '"strong"' });
		expect(again.status).toBe(304);
		expect(again.headers.get("cache-control")).toBe("max-age=60");
	});

	test("`download` sends it as a download, under the name of its path or the one that is given", async () => {
		const response = await get("/download");
		expect(response.status).toBe(200);
		expect(response.headers.get("content-disposition")).toBe(
			"attachment; filename=\"a_o 2026.txt\"; filename*=UTF-8''a%C3%B1o%202026.txt",
		);
		expect(await response.text()).toBe(LETTERS);

		const named = await get("/download-as", { range: "bytes=0-1" });
		expect(named.status).toBe(206);
		expect(named.headers.get("content-disposition")).toBe(
			'attachment; filename="The letters.txt"',
		);

		expect((await get("/letters")).headers.get("content-disposition")).toBe(
			null,
		);
		const tag = response.headers.get("etag")!;
		const again = await get("/download", { "if-none-match": tag });
		expect(again.status).toBe(304);
		expect(again.headers.get("content-disposition")).toBeNull();
	});

	test("a content type among the headers counts", async () => {
		const response = await get("/typed-by-header");
		expect(response.headers.get("content-type")).toBe("text/x-header");
	});
});

describe("the body of the response", () => {
	const request = {
		method: "GET",
		headers: new Headers(),
	} as unknown as BartokRequest;

	test("is a stream that says that it is a file", async () => {
		const whole = (await file(request, at("letters.txt"))).body as FileBody;
		expect(whole[FILE]).toEqual({
			path: at("letters.txt"),
			start: 0,
			end: 25,
			whole: true,
		});

		const part = (
			await file(
				{ method: "GET", headers: new Headers({ range: "bytes=2-5" }) },
				at("letters.txt"),
			)
		).body as FileBody;
		expect(part[FILE]).toEqual({
			path: at("letters.txt"),
			start: 2,
			end: 5,
			whole: false,
		});

		// Read as any stream, it gives what the mark says.
		let text = "";
		for await (const chunk of part) text += new TextDecoder().decode(chunk);
		expect(text).toBe("cdef");
	});

	test("is read by the Node adapter from the file itself", async () => {
		// A body with the mark whose own stream is not the file.
		const response = await get("/marked");
		expect(await response.text()).toBe("cdef");
	});

	test("can be read by a hook", async () => {
		const response = await get("/read/letters");
		expect(await response.text()).toBe(LETTERS.toUpperCase());
		const part = await get("/read/letters", { range: "bytes=0-2" });
		expect(await part.text()).toBe("ABC");
	});

	test("is not opened when the response is not sent", async () => {
		// The file is not there: opening it would fail.
		reported.length = 0;
		const response = await get("/replaced/missing");
		expect(await response.text()).toBe("another");
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(reported).toEqual([]);
	});

	test("is none for a HEAD, a 304 and an empty file", async () => {
		const head = { method: "HEAD", headers: new Headers() };
		expect((await file(head, at("letters.txt"))).body).toBeNull();
		expect((await file(request, at("empty.txt"))).body).toBeNull();
		const copy = {
			method: "GET",
			headers: new Headers({ "if-none-match": "*" }),
		};
		expect((await file(copy, at("letters.txt"))).body).toBeNull();
	});
});
