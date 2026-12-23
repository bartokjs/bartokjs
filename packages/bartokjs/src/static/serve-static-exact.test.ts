import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { createNodeListener } from "../adapter-node/node-listener.ts";
import { bartok } from "../http.ts";
import { text } from "../response.ts";
import {
	scanStatic,
	serveStatic,
	type ServeStaticOptions,
} from "./serve-static.ts";

const dir = mkdtempSync(join(tmpdir(), "bartok-static-exact-"));
const at = (...names: string[]) => join(dir, ...names);

mkdirSync(at("docs"));
mkdirSync(at("pricing"));
mkdirSync(at("blog"));
mkdirSync(at("_app", "data", "blog", "first"), { recursive: true });
writeFileSync(at("index.html"), "<p>Home, written</p>");
writeFileSync(at("pricing.html"), "<p>Pricing, written</p>");
writeFileSync(at("pricing", "index.html"), "<p>The folder of pricing</p>");
writeFileSync(at("docs", "index.html"), "<p>Docs, written</p>");
writeFileSync(at("blog", "first.html"), "<p>First, written</p>");
writeFileSync(at("blog", "çay time.html"), "<p>Tea, written</p>");
writeFileSync(at("_app", "data", "blog", "first", "data.json"), `{"first":1}`);
writeFileSync(at("about"), "a file without an end");
writeFileSync(at("about.html"), "<p>About, written</p>");
writeFileSync(at("style.css"), "body{}");
writeFileSync(at("{odd}.html"), "<p>Odd</p>");

afterAll(() => {
	rmSync(dir, { recursive: true, force: true });
});

const servers: Server[] = [];

afterAll(async () => {
	for (const server of servers) {
		server.closeAllConnections();
		await new Promise((resolve) => server.close(resolve));
	}
});

// An app with routes of its own that match what the directory has, the
// files before them.
async function serving(options: ServeStaticOptions) {
	const handler = bartok()
		.use(serveStatic(dir, options))
		.get("/", () => text("the app's home"))
		.get("/pricing", () => text("the app's pricing"))
		.get("/blog/{slug}", (ctx) => text(`the app's ${ctx.params.slug}`))
		.get("/_app/data/blog/{slug}/data.json", () => text("the app's data"))
		.get("/{page}", (ctx) => text(`the app's page ${ctx.params.page}`))
		.createHandler();
	const server = createServer(createNodeListener(handler));
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;
	return async (path: string): Promise<[number, string]> => {
		const response = await fetch(`http://127.0.0.1:${port}${path}`, {
			redirect: "manual",
		});
		return [
			response.status,
			response.headers.get("location") ?? (await response.text()),
		];
	};
}

describe.each([
	["read at the start", (): ServeStaticOptions => ({ prescan: true })],
	[
		"from a manifest",
		(): ServeStaticOptions => ({
			manifest: JSON.parse(JSON.stringify(scanStatic(dir))),
		}),
	],
])("files as routes of their own, %s", (_, mode) => {
	test("without it a route of the app with that path, or with a parameter there, comes before the file", async () => {
		const ask = await serving({ ...mode(), cleanUrls: true });

		expect(await ask("/")).toEqual([200, "the app's home"]);
		expect(await ask("/pricing")).toEqual([200, "the app's pricing"]);
		expect(await ask("/blog/first")).toEqual([200, "the app's first"]);
		expect(await ask("/style.css")).toEqual([200, "the app's page style.css"]);
		expect(await ask("/docs/")).toEqual([200, "the app's page docs"]);
		// Nothing of the app's matches this one.
		expect(await ask("/pricing/index.html")).toEqual([
			200,
			"<p>The folder of pricing</p>",
		]);
	});

	test("with it a file is sent before both", async () => {
		const ask = await serving({ ...mode(), cleanUrls: true, exact: true });

		expect(await ask("/")).toEqual([200, "<p>Home, written</p>"]);
		expect(await ask("/index.html")).toEqual([200, "<p>Home, written</p>"]);
		expect(await ask("/pricing")).toEqual([200, "<p>Pricing, written</p>"]);
		expect(await ask("/pricing.html")).toEqual([
			200,
			"<p>Pricing, written</p>",
		]);
		expect(await ask("/blog/first")).toEqual([200, "<p>First, written</p>"]);
		expect(await ask("/_app/data/blog/first/data.json")).toEqual([
			200,
			`{"first":1}`,
		]);
		expect(await ask("/style.css")).toEqual([200, "body{}"]);

		// What has no file is still the app's.
		expect(await ask("/blog/second")).toEqual([200, "the app's second"]);
		expect(await ask("/_app/data/blog/second/data.json")).toEqual([
			200,
			"the app's data",
		]);
		expect(await ask("/contact")).toEqual([200, "the app's page contact"]);
	});

	test("a directory's index is one too, with its redirect", async () => {
		const ask = await serving({ ...mode(), exact: true });

		expect(await ask("/docs/")).toEqual([200, "<p>Docs, written</p>"]);
		// `/docs` would be the app's page otherwise.
		expect(await ask("/docs")).toEqual([301, "/docs/"]);
	});

	test("a name that an address encodes is found as it comes", async () => {
		const ask = await serving({ ...mode(), cleanUrls: true, exact: true });

		expect(await ask("/blog/%C3%A7ay%20time")).toEqual([
			200,
			"<p>Tea, written</p>",
		]);
		expect(await ask("/blog/çay time.html")).toEqual([
			200,
			"<p>Tea, written</p>",
		]);
	});

	test("a function says which files", async () => {
		const ask = await serving({
			...mode(),
			cleanUrls: true,
			exact: (file) => file.path.endsWith("first.html"),
		});

		expect(await ask("/blog/first")).toEqual([200, "<p>First, written</p>"]);
		expect(await ask("/pricing")).toEqual([200, "the app's pricing"]);
		expect(await ask("/")).toEqual([200, "the app's home"]);
	});

	test("a file with a brace in its name is left to the one route", async () => {
		const handler = bartok()
			.use(serveStatic(dir, { ...mode(), exact: true }))
			.createHandler();
		const server = createServer(createNodeListener(handler));
		servers.push(server);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const { port } = server.address() as AddressInfo;

		const response = await fetch(`http://127.0.0.1:${port}/%7Bodd%7D.html`);
		expect(await response.text()).toBe("<p>Odd</p>");
	});
});

describe.each([
	["asked every time", (): ServeStaticOptions => ({})],
	["read at the start", (): ServeStaticOptions => ({ prescan: true })],
])("a page without `.html` in its path, %s", (_, mode) => {
	const app = async (options: ServeStaticOptions) => {
		const handler = bartok()
			.use(serveStatic(dir, { ...mode(), ...options }))
			.createHandler();
		const server = createServer(createNodeListener(handler));
		servers.push(server);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const { port } = server.address() as AddressInfo;
		return async (path: string): Promise<[number, string]> => {
			const response = await fetch(`http://127.0.0.1:${port}${path}`, {
				redirect: "manual",
			});
			return [
				response.status,
				response.headers.get("location") ?? (await response.text()),
			];
		};
	};

	test("is not sent unless asked for", async () => {
		const ask = await app({});

		expect((await ask("/blog/first"))[0]).toBe(404);
		expect(await ask("/blog/first.html")).toEqual([
			200,
			"<p>First, written</p>",
		]);
		// The directory of that name, as ever.
		expect(await ask("/pricing")).toEqual([301, "/pricing/"]);
	});

	test("is sent for it, as an HTML document", async () => {
		const ask = await app({ cleanUrls: true });

		expect(await ask("/blog/first")).toEqual([200, "<p>First, written</p>"]);
		expect(await ask("/blog/first.html")).toEqual([
			200,
			"<p>First, written</p>",
		]);
		expect((await ask("/blog/first/"))[0]).toBe(404);
		expect((await ask("/blog/second"))[0]).toBe(404);
		expect((await ask("/style"))[0]).toBe(404);
	});

	test("comes before a directory of that name, whose index is under the path with a slash", async () => {
		const ask = await app({ cleanUrls: true });

		expect(await ask("/pricing")).toEqual([200, "<p>Pricing, written</p>"]);
		expect(await ask("/pricing/")).toEqual([
			200,
			"<p>The folder of pricing</p>",
		]);
		// A directory without such a page is redirected to.
		expect(await ask("/docs")).toEqual([301, "/docs/"]);
	});

	test("comes after a file of that very name", async () => {
		const ask = await app({ cleanUrls: true });

		expect(await ask("/about")).toEqual([200, "a file without an end"]);
		expect(await ask("/about.html")).toEqual([200, "<p>About, written</p>"]);
	});
});

test("files of their own need the files to be known at the start", () => {
	expect(() => serveStatic(dir, { exact: true })).toThrow(
		"`exact` requires `prescan` or a `manifest`",
	);
});
