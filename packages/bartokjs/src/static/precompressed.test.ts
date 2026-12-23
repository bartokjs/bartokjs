// Files that were compressed before, beside the files that they are of:
// `serveStatic` with `precompressed`.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import {
	createServer,
	request as httpRequest,
	type IncomingHttpHeaders,
	type Server,
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	brotliCompressSync,
	brotliDecompressSync,
	gunzipSync,
	gzipSync,
} from "node:zlib";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createNodeListener } from "../adapter-node/node-listener.ts";
import { bartok } from "../http.ts";
import {
	scanStatic,
	serveStatic,
	type ServeStaticOptions,
} from "./serve-static.ts";

const dir = mkdtempSync(join(tmpdir(), "bartok-precompressed-"));
const at = (...names: string[]) => join(dir, ...names);

const SCRIPT = "console.log('a script that is worth compressing');\n".repeat(
	200,
);
const STYLE = "body { color: black }\n".repeat(200);
const PAGE = "<p>a page that is worth compressing</p>\n".repeat(200);

mkdirSync(at("docs"));
writeFileSync(at("app.js"), SCRIPT);
writeFileSync(at("app.js.br"), brotliCompressSync(SCRIPT));
writeFileSync(at("app.js.gz"), gzipSync(SCRIPT));
// Not what `zstd` gives: nothing here reads it.
writeFileSync(at("app.js.zst"), "as if by zstd");
writeFileSync(at("style.css"), STYLE);
writeFileSync(at("style.css.gz"), gzipSync(STYLE));
writeFileSync(at("plain.txt"), "alone");
writeFileSync(at("docs", "index.html"), PAGE);
writeFileSync(at("docs", "index.html.br"), brotliCompressSync(PAGE));
// A file of that name with nothing that it is of.
writeFileSync(at("orphan.br"), "an orphan");

afterAll(() => {
	rmSync(dir, { recursive: true, force: true });
});

type Mode = "prescan" | "manifest";

const modeOf = (mode: Mode): ServeStaticOptions =>
	mode === "prescan"
		? { prescan: true }
		: {
				manifest: JSON.parse(
					JSON.stringify(scanStatic(dir)),
				) as ServeStaticOptions["manifest"],
			};

interface Answer {
	status: number;
	headers: IncomingHttpHeaders;
	body: Buffer;
}

describe.each([
	["read at the start", "prescan"],
	["from a manifest", "manifest"],
] as const)("files that were compressed before, %s", (_, mode) => {
	let server: Server;
	let port: number;

	beforeAll(async () => {
		const app = bartok()
			.use("/both", serveStatic(dir, { ...modeOf(mode), precompressed: true }))
			.use(
				"/gzip-first",
				serveStatic(dir, { ...modeOf(mode), precompressed: ["gzip", "br"] }),
			)
			.use(
				"/zstd",
				serveStatic(dir, { ...modeOf(mode), precompressed: ["zstd", "br"] }),
			)
			.use(
				"/told",
				serveStatic(dir, {
					...modeOf(mode),
					precompressed: true,
					contentType: (found) =>
						found.path.endsWith(".js") ? "text/x-script" : undefined,
					headers: (found) => ({
						vary: "origin",
						// The path is the file system's: Windows has `\`.
						"x-asked": found.path.slice(dir.length).replaceAll("\\", "/"),
					}),
				}),
			)
			.use("/without", serveStatic(dir, modeOf(mode)));

		server = createServer(createNodeListener(app.createHandler()));
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		port = (server.address() as AddressInfo).port;
	});

	afterAll(() => {
		server.close();
		server.closeAllConnections();
	});

	// A client that decodes nothing.
	const ask = (
		path: string,
		headers: Record<string, string> = {},
		method = "GET",
	) =>
		new Promise<Answer>((resolve, reject) => {
			const sent = httpRequest(
				{ host: "127.0.0.1", port, path, method, headers },
				(response) => {
					const chunks: Buffer[] = [];
					response.on("data", (chunk: Buffer) => chunks.push(chunk));
					response.on("end", () =>
						resolve({
							status: response.statusCode!,
							headers: response.headers,
							body: Buffer.concat(chunks),
						}),
					);
				},
			);
			sent.on("error", reject);
			sent.end();
		});

	const taking = (encodings: string) => ({ "accept-encoding": encodings });

	test("the file that was compressed is sent to who takes it, as the file that it is of", async () => {
		const answer = await ask("/both/app.js", taking("gzip, deflate, br"));

		expect(answer.status).toBe(200);
		expect(answer.headers["content-encoding"]).toBe("br");
		expect(answer.headers["content-type"]).toBe(
			(await ask("/both/app.js")).headers["content-type"],
		);
		expect(answer.headers["content-type"]).toMatch(/javascript/);
		expect(answer.headers.vary).toBe("accept-encoding");
		expect(answer.headers["content-length"]).toBe(String(answer.body.length));
		expect(answer.body.length).toBeLessThan(SCRIPT.length / 10);
		expect(brotliDecompressSync(answer.body).toString()).toBe(SCRIPT);
	});

	test("the other form to who takes that alone", async () => {
		const answer = await ask("/both/app.js", taking("gzip"));

		expect(answer.headers["content-encoding"]).toBe("gzip");
		expect(gunzipSync(answer.body).toString()).toBe(SCRIPT);
	});

	test("and the file itself to who takes neither, which is said to hang on the request", async () => {
		for (const headers of [{}, taking("identity"), taking("deflate, zstd")]) {
			const answer = await ask("/both/app.js", headers);

			expect(answer.headers["content-encoding"]).toBeUndefined();
			expect(answer.body.toString()).toBe(SCRIPT);
			expect(answer.headers.vary).toBe("accept-encoding");
		}
	});

	test.each([
		["br;q=0, gzip", "gzip"],
		["br;q=0.1, gzip;q=1", "br"],
		["*", "br"],
		["*;q=0", undefined],
		["gzip, *;q=0", "gzip"],
		["br;q=0, *", "gzip"],
		["BR", "br"],
		[" gzip ; q=0.5 ,br; q=0", "gzip"],
		["br;q=nothing", undefined],
		["", undefined],
	])("Accept-Encoding: %s is answered with %s", async (encodings, expected) => {
		const answer = await ask("/both/app.js", taking(encodings));
		expect(answer.headers["content-encoding"]).toBe(expected);
	});

	test("the order of the list decides among what the client takes", async () => {
		const answer = await ask("/gzip-first/app.js", taking("br, gzip"));
		expect(answer.headers["content-encoding"]).toBe("gzip");

		const other = await ask("/zstd/app.js", taking("gzip, br, zstd"));
		expect(other.headers["content-encoding"]).toBe("zstd");
		expect(other.body.toString()).toBe("as if by zstd");

		// What the list does not name is not sent, whatever is there.
		const unnamed = await ask("/zstd/app.js", taking("gzip"));
		expect(unnamed.headers["content-encoding"]).toBeUndefined();
	});

	test("a file with one form has that one, and a file with none is as ever", async () => {
		const br = await ask("/both/style.css", taking("br"));
		expect(br.headers["content-encoding"]).toBeUndefined();
		expect(br.headers.vary).toBe("accept-encoding");
		expect(br.body.toString()).toBe(STYLE);

		const gzip = await ask("/both/style.css", taking("br, gzip"));
		expect(gzip.headers["content-encoding"]).toBe("gzip");

		const plain = await ask("/both/plain.txt", taking("br, gzip"));
		expect(plain.headers["content-encoding"]).toBeUndefined();
		expect(plain.headers.vary).toBeUndefined();
		expect(plain.body.toString()).toBe("alone");
	});

	test("the two forms have tags of their own, and a copy that is still good is not sent", async () => {
		const plain = await ask("/both/app.js");
		const br = await ask("/both/app.js", taking("br"));
		const gzip = await ask("/both/app.js", taking("gzip"));

		const tags = [plain, br, gzip].map((answer) => answer.headers.etag);
		expect(new Set(tags).size).toBe(3);
		for (const tag of tags) expect(tag).toBeTruthy();

		const again = await ask("/both/app.js", {
			...taking("br"),
			"if-none-match": br.headers.etag!,
		});
		expect(again.status).toBe(304);
		expect(again.body.length).toBe(0);
		expect(again.headers["content-encoding"]).toBeUndefined();
		expect(again.headers.vary).toBe("accept-encoding");

		// The tag of the other form is not the tag of this one.
		const other = await ask("/both/app.js", {
			...taking("br"),
			"if-none-match": plain.headers.etag!,
		});
		expect(other.status).toBe(200);
	});

	test("a part is a part of what is sent, and a HEAD has its headers", async () => {
		const whole = await ask("/both/app.js", taking("br"));

		const part = await ask("/both/app.js", {
			...taking("br"),
			range: "bytes=0-9",
		});
		expect(part.status).toBe(206);
		expect(part.headers["content-encoding"]).toBe("br");
		expect(part.headers["content-range"]).toBe(
			`bytes 0-9/${String(whole.body.length)}`,
		);
		expect(part.body.equals(whole.body.subarray(0, 10))).toBe(true);

		const head = await ask("/both/app.js", taking("br"), "HEAD");
		expect(head.status).toBe(200);
		expect(head.headers["content-encoding"]).toBe("br");
		expect(head.headers["content-length"]).toBe(String(whole.body.length));
		expect(head.body.length).toBe(0);
	});

	test("the index file of a directory has its form too", async () => {
		const answer = await ask("/both/docs/", taking("br"));

		expect(answer.status).toBe(200);
		expect(answer.headers["content-encoding"]).toBe("br");
		expect(answer.headers["content-type"]).toMatch(/^text\/html/);
		expect(brotliDecompressSync(answer.body).toString()).toBe(PAGE);

		const redirect = await ask("/both/docs", taking("br"));
		expect(redirect.status).toBe(301);
	});

	test("a compressed file that is asked for by its own name is a file", async () => {
		const answer = await ask("/both/app.js.br", taking("br"));

		expect(answer.status).toBe(200);
		expect(answer.headers["content-encoding"]).toBeUndefined();
		expect(brotliDecompressSync(answer.body).toString()).toBe(SCRIPT);

		const orphan = await ask("/both/orphan.br", taking("br"));
		expect(orphan.body.toString()).toBe("an orphan");
	});

	test("what the options say of a file is said of its forms, and their vary is kept", async () => {
		const answer = await ask("/told/app.js", taking("br"));

		expect(answer.headers["content-encoding"]).toBe("br");
		expect(answer.headers["content-type"]).toBe("text/x-script");
		// The file that was asked for, not the one that is sent.
		expect(answer.headers["x-asked"]).toBe("/app.js");
		expect(answer.headers.vary).toBe("origin, accept-encoding");

		const plain = await ask("/told/app.js");
		expect(plain.headers.vary).toBe("origin, accept-encoding");
		expect(plain.headers["content-type"]).toBe("text/x-script");
	});

	test("without the option nothing of it happens", async () => {
		const answer = await ask("/without/app.js", taking("br, gzip"));

		expect(answer.headers["content-encoding"]).toBeUndefined();
		expect(answer.headers.vary).toBeUndefined();
		expect(answer.body.toString()).toBe(SCRIPT);
	});
});

describe("precompressed without a directory that was read", () => {
	test("is an error when the app is made", () => {
		expect(() => serveStatic(dir, { precompressed: true })).toThrow(
			/requires `prescan` or a `manifest`/,
		);
		expect(() => serveStatic(dir, { precompressed: ["br"] })).toThrow();
	});

	test("but not with false or an empty list", () => {
		expect(() => serveStatic(dir, { precompressed: false })).not.toThrow();
		expect(() => serveStatic(dir, { precompressed: [] })).not.toThrow();
	});
});
