import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { bartok, text } from "bartokjs";
import { createFetchHandler } from "bartokjs/fetch";
import { afterAll, describe, expect, test } from "vitest";
import { staticFiles, type StaticFilesOptions } from "./static.ts";

// The client's build of an app with pages, two of which were written when
// it was built.
const dir = mkdtempSync(join(tmpdir(), "pages-static-"));
const at = (...names: string[]) => join(dir, ...names);

mkdirSync(at("_app", "assets"), { recursive: true });
mkdirSync(at("_app", "data", "pricing"), { recursive: true });
mkdirSync(at("static"));
mkdirSync(at(".vite"));
writeFileSync(at("_app", "assets", "entry-abc123.js"), "start()");
writeFileSync(at("static", "entry-abc123.js"), "start()");
writeFileSync(at("index.html"), "<p>Home, written</p>");
writeFileSync(at("pricing.html"), "<p>Pricing, written</p>");
writeFileSync(at("_app", "data", "data.json"), `["home"]`);
writeFileSync(at("_app", "data", "pricing", "data.json"), `["pricing"]`);
writeFileSync(at("robots.txt"), "User-agent: *");
writeFileSync(at(".vite", "manifest.json"), "{}");

afterAll(() => {
	rmSync(dir, { recursive: true, force: true });
});

// The files before routes that match their paths, as an app's pages do.
function app(options?: StaticFilesOptions, root: string | URL = dir) {
	const handler = createFetchHandler(
		bartok()
			.use(staticFiles(root, options))
			.get("/", () => text("the page of /"))
			.get("/pricing", () => text("the page of /pricing"))
			.get("/{page}", (ctx) => text(`the page of /${ctx.params.page}`))
			.get("/_app/data/data.json", () => text("the data of /"))
			.get("/_app/data/{page}/data.json", (ctx) =>
				text(`the data of /${ctx.params.page}`),
			)
			.createHandler(),
	);
	return async (path: string, headers?: Record<string, string>) => {
		const response = await handler(
			new Request(`http://localhost${path}`, headers && { headers }),
		);
		return {
			status: response.status,
			body: await response.text(),
			cache: response.headers.get("cache-control"),
			etag: response.headers.get("etag"),
		};
	};
}

describe("the files of the client's build", () => {
	test("a page that was written is sent for its path, and its data, before the page's own routes", async () => {
		const ask = app();

		expect(await ask("/")).toMatchObject({
			status: 200,
			body: "<p>Home, written</p>",
		});
		expect(await ask("/pricing")).toMatchObject({
			status: 200,
			body: "<p>Pricing, written</p>",
		});
		expect(await ask("/_app/data/data.json")).toMatchObject({
			body: `["home"]`,
		});
		expect(await ask("/_app/data/pricing/data.json")).toMatchObject({
			body: `["pricing"]`,
		});

		// A page that was not written is rendered, and its data asked for.
		expect(await ask("/about")).toMatchObject({ body: "the page of /about" });
		expect(await ask("/_app/data/about/data.json")).toMatchObject({
			body: "the data of /about",
		});
	});

	test("a file of the public folder is sent where a page has a parameter in its path", async () => {
		const ask = app();

		expect(await ask("/robots.txt")).toMatchObject({ body: "User-agent: *" });
		// Not what Vite leaves in a folder with a dot.
		expect(await ask("/.vite/manifest.json")).toMatchObject({ status: 404 });
	});

	test("each kind is kept by a browser for as long as it is good for", async () => {
		const ask = app();

		expect((await ask("/_app/assets/entry-abc123.js")).cache).toBe(
			"public, max-age=31536000, immutable",
		);
		expect((await ask("/")).cache).toBe("public, max-age=0, must-revalidate");
		expect((await ask("/pricing")).cache).toBe(
			"public, max-age=0, must-revalidate",
		);
		expect((await ask("/_app/data/pricing/data.json")).cache).toBe(
			"public, max-age=0, must-revalidate",
		);
		expect((await ask("/robots.txt")).cache).toBe("public, max-age=3600");
		// What the app answers itself has nothing of this.
		expect((await ask("/about")).cache).toBeNull();
	});

	test("a copy that is still good is not sent again", async () => {
		const ask = app();

		const first = await ask("/pricing");
		expect(first.etag).toBeTruthy();
		expect(
			await ask("/pricing", { "if-none-match": first.etag! }),
		).toMatchObject({ status: 304, body: "" });
	});

	test("the app says other times, or none", async () => {
		const ask = app({
			cacheControl: {
				assets: false,
				pages: "public, max-age=60",
				public: "public, max-age=86400",
			},
		});

		expect((await ask("/_app/assets/entry-abc123.js")).cache).toBeNull();
		expect((await ask("/pricing")).cache).toBe("public, max-age=60");
		expect((await ask("/robots.txt")).cache).toBe("public, max-age=86400");
	});

	test("the folder of what Vite built is the one that the app's config names", async () => {
		const ask = app({ assetsDir: "/static/" });

		expect((await ask("/static/entry-abc123.js")).cache).toBe(
			"public, max-age=31536000, immutable",
		);
		expect((await ask("/_app/assets/entry-abc123.js")).cache).toBe(
			"public, max-age=3600",
		);
	});

	test("the folder may be a URL of a file", async () => {
		const ask = app(undefined, pathToFileURL(dir));

		expect(await ask("/pricing")).toMatchObject({
			body: "<p>Pricing, written</p>",
		});
	});
});
