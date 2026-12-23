// The names that Windows reads as other names: see `READ_AS_ANOTHER` and
// `SHORT_NAME` in serve-static.ts. Windows alone can run these.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createFetchHandler } from "../adapter-fetch/fetch-handler.ts";
import { bartok } from "../http.ts";
import { serveStatic, type ServeStaticOptions } from "./serve-static.ts";

describe.runIf(process.platform === "win32")("on Windows", () => {
	// The directory for temporary files is on the system's drive, where
	// files have short names.
	let dir: string;
	// What the system lists, with the short name that it gave each file, if
	// it gave one.
	let listing: string;

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "bartok-static-windows-"));
		mkdirSync(join(dir, ".hidden"));
		mkdirSync(join(dir, "sub"));
		writeFileSync(join(dir, "app.js"), "script");
		writeFileSync(join(dir, ".env"), "KEY=1");
		writeFileSync(join(dir, ".hidden", "inside.txt"), "inside");
		writeFileSync(join(dir, "sub", "index.html"), "<p>Sub</p>");
		writeFileSync(join(dir, "a long name.txt"), "long");
		// A name of its own that looks like a short one.
		writeFileSync(join(dir, "copy~1.txt"), "copy");
		writeFileSync(join(dir, "page~2.html"), "<p>Page</p>");

		listing = execFileSync("cmd", ["/c", "dir", "/x", "/a", dir], {
			encoding: "utf8",
		});
	});

	afterAll(() => {
		rmSync(dir, { recursive: true });
	});

	const shortOf = (name: string) =>
		listing
			.split(/\r?\n/)
			.find((line) => line.endsWith(` ${name}`))
			?.match(/\s(\S+~\d\S*)\s+\S.*$/)?.[1];

	const ask = async (path: string, options: ServeStaticOptions = {}) => {
		const handle = createFetchHandler(
			bartok().use(serveStatic(dir, options)).createHandler(),
		);
		const response = await handle(new Request(`http://localhost${path}`));
		return { status: response.status, body: await response.text() };
	};

	test("a file is sent by its name, in any case", async () => {
		expect(await ask("/app.js")).toEqual({ status: 200, body: "script" });
		expect(await ask("/APP.JS")).toEqual({ status: 200, body: "script" });
	});

	test.each([
		"/app.js::$DATA",
		"/app.js:$DATA",
		"/app.js.",
		"/app.js%20",
		"/app.js...",
		"/sub::$INDEX_ALLOCATION/index.html",
		"/sub./index.html",
		"/NUL",
		"/nul.txt",
		"/sub/CON",
		"/COM1",
		"/C:/Windows/win.ini",
	])("%s is not found", async (path) => {
		expect((await ask(path)).status).toBe(404);
	});

	test("a hidden file is not sent by its short name", async (context) => {
		const env = shortOf(".env");
		const hidden = shortOf(".hidden");
		// A drive can be told to give no short names.
		if (!env || !hidden) return context.skip();

		expect((await ask(`/${env}`)).status).toBe(404);
		expect((await ask(`/${env.toLowerCase()}`)).status).toBe(404);
		expect((await ask(`/${hidden}/inside.txt`)).status).toBe(404);
		// With `dotfiles` it is sent by its own name alone as well.
		expect((await ask("/.env", { dotfiles: true })).status).toBe(200);
		expect((await ask(`/${env}`, { dotfiles: true })).status).toBe(404);
	});

	test("no file is sent by its short name", async (context) => {
		const long = shortOf("a long name.txt");
		if (!long) return context.skip();

		expect((await ask("/a%20long%20name.txt")).body).toBe("long");
		expect((await ask(`/${long}`)).status).toBe(404);
	});

	test("a name of a file's own that looks like a short one is sent", async () => {
		expect(await ask("/copy~1.txt")).toEqual({ status: 200, body: "copy" });
		expect(await ask("/COPY~1.TXT")).toEqual({ status: 200, body: "copy" });
		expect((await ask("/copy~2.txt")).status).toBe(404);
		expect((await ask("/page~2", { cleanUrls: true })).body).toBe(
			"<p>Page</p>",
		);
		expect((await ask("/page~2")).status).toBe(404);
	});
});
