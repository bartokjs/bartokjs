import {
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createNodeListener } from "../adapter-node/node-listener.ts";
import { rewrite } from "../composer.ts";
import { bartok } from "../http.ts";
import { text } from "../response.ts";
import {
	scanStatic,
	serveStatic,
	type ServeStaticOptions,
} from "./serve-static.ts";

const dir = mkdtempSync(join(tmpdir(), "bartok-static-"));
const root = join(dir, "public");
const at = (...names: string[]) => join(root, ...names);

mkdirSync(at("docs", "deep"), { recursive: true });
mkdirSync(at("bare"));
mkdirSync(at(".hidden"));
mkdirSync(at("other.html"));
mkdirSync(at("dotted"));
writeFileSync(join(dir, "secret.txt"), "secret");
writeFileSync(at("index.html"), "<p>Home</p>");
writeFileSync(at("style.css"), "body{}");
writeFileSync(at("with space.txt"), "space");
writeFileSync(at("çay.txt"), "tea");
writeFileSync(at(".env"), "KEY=1");
writeFileSync(at(".hidden", "inside.txt"), "inside");
writeFileSync(at("docs", "index.html"), "<p>Docs</p>");
writeFileSync(at("docs", "deep", "page.html"), "<p>Deep</p>");
writeFileSync(at("docs", "data.bin"), new Uint8Array([1, 2, 3]));
writeFileSync(at("other.html", "index.htm"), "<p>Other</p>");
writeFileSync(at("dotted", ".index.html"), "<p>Dotted</p>");
symlinkSync(join(dir, "secret.txt"), at("link.txt"));
symlinkSync(at("docs", "deep"), at("linked"));
symlinkSync(join(dir, "nowhere.txt"), at("broken.txt"));

// A directory with a link to itself in it.
const looped = join(dir, "looped");
mkdirSync(join(looped, "inner"), { recursive: true });
writeFileSync(join(looped, "inner", "file.txt"), "file");
symlinkSync(looped, join(looped, "inner", "back"));

type Mode = "live" | "prescan" | "manifest";

// What asks for a mode. A manifest goes through JSON, as one that was
// written down does.
const modeOf = (mode: Mode, dotfiles = false): ServeStaticOptions =>
	mode === "live"
		? {}
		: mode === "prescan"
			? { prescan: true }
			: {
					manifest: JSON.parse(
						JSON.stringify(scanStatic(root, { dotfiles })),
					) as ServeStaticOptions["manifest"],
				};

const makeApp = (mode: Mode) =>
	bartok()
		.use("/assets", serveStatic(root, modeOf(mode)))
		.use(
			"/plain",
			serveStatic(pathToFileURL(root), {
				...modeOf(mode, true),
				index: false,
				dotfiles: true,
				contentType: (found) =>
					found.path.endsWith(".bin") ? "application/x-thing" : undefined,
				headers: { "cache-control": "max-age=60" },
			}),
		)
		.use(
			"/each",
			serveStatic(root, {
				...modeOf(mode),
				index: "index.htm",
				headers: (found) => ({ "x-size": String(found.size) }),
			}),
		)
		// An index file whose name starts with a dot, without the dotfiles
		// and with them.
		.use("/dot", serveStatic(root, { ...modeOf(mode), index: ".index.html" }))
		.use(
			"/dots",
			serveStatic(root, {
				...modeOf(mode, true),
				index: ".index.html",
				dotfiles: true,
			}),
		)
		.get("/assets/later.txt", () => text("later"))
		.use(serveStatic(root, modeOf(mode)))
		.get("/app", () => text("app"))
		// Public paths for files that are used somewhere else.
		.get("/manual", () => rewrite("/assets/docs"))
		.get("/guide{+rest}", (ctx) => rewrite(`/assets/docs${ctx.params.rest}`))
		.onNoRoute(() => text("nothing here", { status: 404 }));

afterAll(() => {
	rmSync(dir, { recursive: true, force: true });
});

describe.each([
	["read at the start", "prescan"],
	["from a manifest", "manifest"],
	["live", "live"],
] as const)("%s", (_, mode) => {
	const live = mode === "live";
	let server: Server;
	let port: number;
	let origin: string;

	beforeAll(async () => {
		server = createServer(createNodeListener(makeApp(mode).createHandler()));
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		port = (server.address() as AddressInfo).port;
		origin = `http://127.0.0.1:${port}`;
	});

	afterAll(async () => {
		server.closeAllConnections();
		await new Promise((resolve) => server.close(resolve));
	});

	const get = (path: string, init?: RequestInit) =>
		fetch(origin + path, { redirect: "manual", ...init });

	// A path as it is written: `fetch` would resolve its dots first.
	function raw(path: string): Promise<{ status: number; body: string }> {
		return new Promise((resolve, reject) => {
			const sent = httpRequest(
				{ host: "127.0.0.1", port, path },
				(response) => {
					let body = "";
					response.setEncoding("utf8");
					response.on("data", (chunk: string) => (body += chunk));
					response.on("end", () =>
						resolve({ status: response.statusCode ?? 0, body }),
					);
				},
			);
			sent.on("error", reject);
			sent.end();
		});
	}

	describe("a file", () => {
		test("is sent with its type and size", async () => {
			const response = await get("/assets/style.css");
			expect(response.status).toBe(200);
			expect(response.headers.get("content-type")).toBe(
				"text/css;charset=UTF-8",
			);
			expect(response.headers.get("content-length")).toBe("6");
			if (mode === "manifest") {
				// A tag of what is in the file, and no time.
				expect(response.headers.get("etag")).toMatch(/^"[\w-]{22}"$/);
				expect(response.headers.get("last-modified")).toBeNull();
			} else {
				expect(response.headers.get("etag")).toMatch(/^W\/"/);
				expect(response.headers.get("last-modified")).not.toBeNull();
			}
			expect(await response.text()).toBe("body{}");
		});

		test("in a directory in a directory", async () => {
			const response = await get("/assets/docs/deep/page.html");
			expect(await response.text()).toBe("<p>Deep</p>");
		});

		test("where the app is used without a prefix", async () => {
			const response = await get("/style.css?v=2");
			expect(await response.text()).toBe("body{}");
		});

		test("with a name that is encoded in the path", async () => {
			expect(await (await get("/assets/with%20space.txt")).text()).toBe(
				"space",
			);
			expect(await (await get("/assets/%C3%A7ay.txt")).text()).toBe("tea");
		});

		test("answers a HEAD without a body", async () => {
			const response = await get("/assets/style.css", { method: "HEAD" });
			expect(response.status).toBe(200);
			expect(response.headers.get("content-length")).toBe("6");
			expect(await response.text()).toBe("");
		});

		test("answers a request that has a good copy with a 304", async () => {
			const first = await get("/assets/style.css");
			const etag = first.headers.get("etag")!;
			await first.text();
			const second = await get("/assets/style.css", {
				headers: { "if-none-match": etag },
			});
			expect(second.status).toBe(304);
		});

		test("answers a request for a part", async () => {
			const response = await get("/assets/style.css", {
				headers: { range: "bytes=0-3" },
			});
			expect(response.status).toBe(206);
			expect(await response.text()).toBe("body");
		});

		test("is not sent for another method", async () => {
			const response = await get("/assets/style.css", { method: "POST" });
			expect(response.status).toBe(404);
		});

		test("is not sent for a path with a slash at its end", async () => {
			const response = await get("/assets/style.css/");
			expect(response.status).toBe(404);
		});

		test("that is added while the server runs is seen only live", async () => {
			const name = `new-${mode}.txt`;
			expect((await get(`/assets/${name}`)).status).toBe(404);
			writeFileSync(at(name), "new");
			try {
				const response = await get(`/assets/${name}`);
				expect(response.status).toBe(live ? 200 : 404);
				expect(await response.text()).toBe(live ? "new" : "nothing here");
			} finally {
				unlinkSync(at(name));
			}
			expect((await get(`/assets/${name}`)).status).toBe(404);
		});

		test("under a link to a directory is sent", async () => {
			expect(await (await get("/assets/linked/page.html")).text()).toBe(
				"<p>Deep</p>",
			);
		});

		test("is not found for a link that leads nowhere", async () => {
			expect((await get("/assets/broken.txt")).status).toBe(404);
		});

		test("that a link leads to is sent", async () => {
			expect(await (await get("/assets/link.txt")).text()).toBe("secret");
		});
	});

	describe("no file", () => {
		test("goes on to the next route", async () => {
			const response = await get("/assets/later.txt");
			expect(await response.text()).toBe("later");
		});

		test("goes on to a route after an app without a prefix", async () => {
			expect(await (await get("/app")).text()).toBe("app");
		});

		test("goes on to onNoRoute", async () => {
			const response = await get("/assets/nothing.txt");
			expect(response.status).toBe(404);
			expect(await response.text()).toBe("nothing here");
		});

		test("for a path under a file", async () => {
			const response = await get("/assets/style.css/more");
			expect(response.status).toBe(404);
		});
	});

	describe("a directory", () => {
		test("sends its index file", async () => {
			const response = await get("/assets/docs/");
			expect(response.headers.get("content-type")).toBe(
				"text/html;charset=UTF-8",
			);
			expect(await response.text()).toBe("<p>Docs</p>");
		});

		test("is redirected to the path with a slash", async () => {
			const response = await get("/assets/docs?x=1");
			expect(response.status).toBe(301);
			expect(response.headers.get("location")).toBe("/assets/docs/?x=1");
		});

		test("that the app is used at", async () => {
			const bare = await get("/assets");
			expect(bare.status).toBe(301);
			expect(bare.headers.get("location")).toBe("/assets/");
			expect(await (await get("/assets/")).text()).toBe("<p>Home</p>");
			expect(await (await get("/")).text()).toBe("<p>Home</p>");
		});

		test("that a request was rewritten to is redirected to the path that came", async () => {
			// Not to where the files are for the app.
			const manual = await get("/manual?x=1");
			expect(manual.status).toBe(301);
			expect(manual.headers.get("location")).toBe("/manual/?x=1");

			const guide = await get("/guide");
			expect(guide.status).toBe(301);
			expect(guide.headers.get("location")).toBe("/guide/");
			expect(await (await get("/guide/")).text()).toBe("<p>Docs</p>");
			expect(await (await get("/guide/deep/page.html")).text()).toBe(
				"<p>Deep</p>",
			);
		});

		test("that a path with a slash was rewritten to without one is sent", async () => {
			// `/manual/` reaches the route of `/manual`, which rewrites to a
			// path without a slash. The browser has its slash.
			const response = await get("/manual/");
			expect(response.status).toBe(200);
			expect(await response.text()).toBe("<p>Docs</p>");
		});

		test("without an index file is not found", async () => {
			expect((await get("/assets/bare")).status).toBe(404);
			expect((await get("/assets/bare/")).status).toBe(404);
		});

		test("is not found where there is no index", async () => {
			expect((await get("/plain/docs/")).status).toBe(404);
			expect((await get("/plain/docs")).status).toBe(404);
			expect(await (await get("/plain/docs/index.html")).text()).toBe(
				"<p>Docs</p>",
			);
		});

		test("has no index file by a name with a dot at its start, without the dotfiles", async () => {
			expect((await get("/dot/dotted/")).status).toBe(404);
			expect((await get("/dot/dotted")).status).toBe(404);
			expect((await get("/dot/dotted/.index.html")).status).toBe(404);

			expect(await (await get("/dots/dotted/")).text()).toBe("<p>Dotted</p>");
			expect((await get("/dots/dotted")).status).toBe(301);
			expect(await (await get("/dots/dotted/.index.html")).text()).toBe(
				"<p>Dotted</p>",
			);
		});

		test("sends the index file of another name", async () => {
			expect((await get("/each/docs/")).status).toBe(404);
			expect(await (await get("/each/other.html/")).text()).toBe(
				"<p>Other</p>",
			);
		});
	});

	describe("a path that would leave the directory", () => {
		test("by dots is resolved before the route", async () => {
			// `/assets/../secret.txt` is `/secret.txt`, which the directory lacks.
			expect((await raw("/assets/../secret.txt")).status).toBe(404);
			expect((await raw("/assets/%2e%2e/secret.txt")).status).toBe(404);
			expect((await raw("/assets/docs/../../secret.txt")).status).toBe(404);
		});

		test("by an encoded slash or backslash is not found", async () => {
			for (const path of [
				"/assets/..%2Fsecret.txt",
				"/assets/..%2fsecret.txt",
				"/assets/..%5Csecret.txt",
				"/assets/docs%2F..%2F..%2Fsecret.txt",
				"/assets/%2e%2e%2fsecret.txt",
				"/assets/docs%2Fdata.bin",
			]) {
				const response = await raw(path);
				expect([path, response.status]).toEqual([path, 404]);
				expect(response.body).toBe("nothing here");
			}
		});

		test("by a NUL, or by what cannot be decoded, is not found", async () => {
			expect((await raw("/assets/style.css%00.txt")).status).toBe(404);
			expect((await raw("/assets/%E0%A4%A")).status).toBe(404);
			expect((await raw("/assets/%")).status).toBe(404);
		});

		test("with an empty segment is not found", async () => {
			expect((await raw("/assets//style.css")).status).toBe(404);
			expect((await raw("/assets/docs//index.html")).status).toBe(404);
			expect((await raw("//style.css")).status).toBe(404);
			expect((await raw("//example.com")).status).toBe(404);
		});
	});

	describe("names that start with a dot", () => {
		test("are not sent", async () => {
			expect((await get("/assets/.env")).status).toBe(404);
			expect((await get("/assets/.hidden/inside.txt")).status).toBe(404);
			expect((await get("/assets/%2Eenv")).status).toBe(404);
		});

		test("are sent where the option says so", async () => {
			expect(await (await get("/plain/.env")).text()).toBe("KEY=1");
			expect(await (await get("/plain/.hidden/inside.txt")).text()).toBe(
				"inside",
			);
		});
	});

	describe("options", () => {
		test("headers for every file", async () => {
			const response = await get("/plain/style.css");
			expect(response.headers.get("cache-control")).toBe("max-age=60");
			await response.text();
		});

		test("headers from a function", async () => {
			const response = await get("/each/style.css");
			expect(response.headers.get("x-size")).toBe("6");
			await response.text();
		});

		test("a content type from a function, or from the name", async () => {
			const told = await get("/plain/docs/data.bin");
			expect(told.headers.get("content-type")).toBe("application/x-thing");
			await told.arrayBuffer();
			const named = await get("/plain/style.css");
			expect(named.headers.get("content-type")).toBe("text/css;charset=UTF-8");
			await named.text();
		});
	});
});

describe("a directory that is read at the start", () => {
	test("is an error when it is not there", () => {
		expect(() => serveStatic(join(dir, "none"), { prescan: true })).toThrow(
			/ENOENT/,
		);
		expect(() => serveStatic(join(dir, "none"))).not.toThrow();
	});

	// A server for one test, and what it answers a path with.
	async function withServer(
		handler: Parameters<typeof createNodeListener>[0],
		run: (ask: (path: string) => Promise<[number, string]>) => Promise<void>,
	) {
		const one = createServer(createNodeListener(handler));
		await new Promise<void>((resolve) => one.listen(0, "127.0.0.1", resolve));
		const { port } = one.address() as AddressInfo;
		try {
			await run(async (path) => {
				const response = await fetch(`http://127.0.0.1:${port}${path}`);
				return [response.status, await response.text()];
			});
		} finally {
			one.closeAllConnections();
			await new Promise((resolve) => one.close(resolve));
		}
	}

	test("is read once, with a link to a directory above it left out", async () => {
		const handler = bartok()
			.use(serveStatic(looped, { prescan: true }))
			.createHandler();
		await withServer(handler, async (ask) => {
			expect(await ask("/inner/file.txt")).toEqual([200, "file"]);
			expect((await ask("/inner/back/inner/file.txt"))[0]).toBe(404);
		});
	});

	test("calls the functions of the options once for a file", async () => {
		let calls = 0;
		const handler = bartok()
			.use(
				serveStatic(root, {
					prescan: true,
					headers: () => ({ "x-call": String(++calls) }),
				}),
			)
			.createHandler();
		const before = calls;
		expect(before).toBeGreaterThan(0);
		await withServer(handler, async (ask) => {
			expect(await ask("/style.css")).toEqual([200, "body{}"]);
			expect(await ask("/style.css")).toEqual([200, "body{}"]);
		});
		expect(calls).toBe(before);
	});
});

describe("scanStatic", () => {
	test("says what a directory has, by path and in order", () => {
		const manifest = scanStatic(root);
		expect(manifest.version).toBe(1);
		expect(Object.keys(manifest.files)).toEqual([
			"/docs/data.bin",
			"/docs/deep/page.html",
			"/docs/index.html",
			"/index.html",
			"/link.txt",
			"/linked/page.html",
			"/other.html/index.htm",
			"/style.css",
			"/with space.txt",
			"/çay.txt",
		]);
		expect(manifest.files["/style.css"]).toEqual({
			size: 6,
			etag: expect.stringMatching(/^"[\w-]{22}"$/) as string,
		});
	});

	test("gives the same tag to the same content, and another to other", () => {
		const scanned = join(dir, "scanned");
		mkdirSync(scanned);
		writeFileSync(join(scanned, "a.txt"), "same");
		writeFileSync(join(scanned, "b.txt"), "same");
		writeFileSync(join(scanned, "c.txt"), "else");
		// More than one piece is read.
		writeFileSync(join(scanned, "big.bin"), new Uint8Array(200_000).fill(7));
		writeFileSync(join(scanned, "empty.txt"), "");
		const { files } = scanStatic(pathToFileURL(scanned));
		expect(files["/a.txt"]!.etag).toBe(files["/b.txt"]!.etag);
		expect(files["/a.txt"]!.etag).not.toBe(files["/c.txt"]!.etag);
		expect(files["/big.bin"]).toEqual({
			size: 200_000,
			etag: expect.stringMatching(/^"[\w-]{22}"$/) as string,
		});
		expect(files["/empty.txt"]!.size).toBe(0);
		expect(scanStatic(scanned)).toEqual(scanStatic(scanned));
	});

	test("takes names with a dot at their start when told to", () => {
		const { files } = scanStatic(root, { dotfiles: true });
		expect(files["/.env"]).toBeDefined();
		expect(files["/.hidden/inside.txt"]).toBeDefined();
	});

	test("gives the time and no tag without hash", () => {
		const { files } = scanStatic(root, { hash: false });
		expect(files["/style.css"]).toEqual({
			size: 6,
			lastModified: expect.any(Number) as number,
		});
	});

	test("is an error for a directory that is not there", () => {
		expect(() => scanStatic(join(dir, "none"))).toThrow(/ENOENT/);
	});
});

describe("a manifest", () => {
	test("is all that is sent, and the directory is not read", async () => {
		// Not there, and no error: nothing is read at the start.
		expect(() =>
			serveStatic(join(dir, "none"), {
				manifest: { version: 1, files: { "/a.txt": { size: 1 } } },
			}),
		).not.toThrow();

		// A manifest that has less than the directory, and more.
		const reported: unknown[] = [];
		const server = createServer(
			createNodeListener(
				bartok()
					.use(
						serveStatic(root, {
							manifest: {
								version: 1,
								files: {
									"/style.css": { size: 6 },
									"/gone/index.html": { size: 1 },
								},
							},
						}),
					)
					.createHandler(),
				// A file that cannot be opened is the listener's to report.
				{ onUnhandledError: (error) => void reported.push(error) },
			),
		);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		const get = (path: string) => fetch(origin + path, { redirect: "manual" });

		try {
			const listed = await get("/style.css");
			expect(listed.status).toBe(200);
			expect(await listed.text()).toBe("body{}");

			// In the directory, and not in the manifest: not sent, and not
			// looked for.
			expect((await get("/index.html")).status).toBe(404);
			expect((await get("/")).status).toBe(404);
			expect((await get("/docs")).status).toBe(404);
			expect((await get("/docs/")).status).toBe(404);
			expect((await get("/docs/data.bin")).status).toBe(404);
			expect(reported).toEqual([]);

			// In the manifest, and not in the directory: the manifest is
			// believed, for the redirect of a directory too, until the file
			// is opened.
			const redirect = await get("/gone");
			expect(redirect.status).toBe(301);
			expect(redirect.headers.get("location")).toBe("/gone/");
			expect((await get("/gone/")).status).toBe(500);
			expect(reported).toHaveLength(1);
			expect((reported[0] as { code?: string }).code).toBe("ENOENT");
		} finally {
			server.closeAllConnections();
			await new Promise((resolve) => server.close(resolve));
		}
	});

	test("of a version that is not known is an error", () => {
		expect(() =>
			serveStatic(root, { manifest: { version: 2, files: {} } }),
		).toThrow(/version 2/);
	});
});
