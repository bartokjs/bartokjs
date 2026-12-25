import { describe, expect, test } from "vitest";
import {
	assetsFromManifest,
	renderAssets,
	type ManifestChunk,
} from "./assets.ts";

// As Vite writes it: the entry imports its pages when it wants to, a page
// imports a chunk that it shares, and the shared chunk imports the entry.
const MANIFEST: Record<string, ManifestChunk> = {
	"src/entry.client.tsx": {
		file: "assets/entry-1.js",
		isEntry: true,
		imports: ["_vendor-1.js"],
		css: ["assets/entry-1.css"],
	},
	"_vendor-1.js": { file: "assets/vendor-1.js" },
	"_shared-1.js": {
		file: "assets/shared-1.js",
		imports: ["src/entry.client.tsx"],
		css: ["assets/shared-1.css"],
	},
	"src/routes/a.page.tsx": {
		file: "assets/a-1.js",
		imports: ["_shared-1.js"],
		css: ["assets/a-1.css"],
	},
};

describe("what a module needs, from the manifest of a build", () => {
	test("the entry is run, and what it imports is fetched early", () => {
		expect(assetsFromManifest(MANIFEST, "src/entry.client.tsx", "/")).toEqual({
			scripts: ["/assets/entry-1.js"],
			preloads: ["/assets/vendor-1.js"],
			css: ["/assets/entry-1.css"],
		});
	});

	test("a page is fetched early with everything it imports, and has the style sheets of all of it", () => {
		expect(
			assetsFromManifest(MANIFEST, "src/routes/a.page.tsx", "/app/"),
		).toEqual({
			preloads: [
				"/app/assets/a-1.js",
				"/app/assets/shared-1.js",
				"/app/assets/entry-1.js",
				"/app/assets/vendor-1.js",
			],
			css: [
				"/app/assets/a-1.css",
				"/app/assets/shared-1.css",
				"/app/assets/entry-1.css",
			],
		});
	});

	test("a module that was not built for the browser has nothing", () => {
		expect(assetsFromManifest(MANIFEST, "src/routes/b.page.tsx", "/")).toEqual(
			{},
		);
	});

	test("modules that import each other end", () => {
		const round: Record<string, ManifestChunk> = {
			a: { file: "a.js", imports: ["b"] },
			b: { file: "b.js", imports: ["a"] },
		};

		expect(assetsFromManifest(round, "a", "/")).toEqual({
			preloads: ["/a.js", "/b.js"],
			css: [],
		});
	});
});

describe("the tags of what the levels of a page need", () => {
	test("each thing once, in the order of the levels, and what is run is not also fetched early", async () => {
		const rendered = await renderAssets([
			assetsFromManifest(MANIFEST, "src/entry.client.tsx", "/"),
			assetsFromManifest(MANIFEST, "src/routes/a.page.tsx", "/"),
			assetsFromManifest(MANIFEST, "src/routes/a.page.tsx", "/"),
		]);

		expect(rendered.head).toBe(
			`<link rel="stylesheet" href="/assets/entry-1.css">` +
				`<link rel="stylesheet" href="/assets/a-1.css">` +
				`<link rel="stylesheet" href="/assets/shared-1.css">` +
				`<link rel="modulepreload" href="/assets/vendor-1.js">` +
				`<link rel="modulepreload" href="/assets/a-1.js">` +
				`<link rel="modulepreload" href="/assets/shared-1.js">`,
		);
		expect(rendered.scripts).toBe(
			`<script type="module" src="/assets/entry-1.js"></script>`,
		);
	});

	test("a style of development is written into the document with the id of its module, once", async () => {
		let imported = 0;
		const style = {
			id: `/app/src/a "b".css`,
			css: () => {
				imported++;
				return Promise.resolve({ default: `a > b { color: red }` });
			},
		};

		const rendered = await renderAssets([
			{ styles: [style] },
			{ styles: [style], scripts: ["/@vite/client", "/src/entry.tsx?a&b"] },
		]);

		expect(rendered.head).toBe(
			`<style type="text/css" data-vite-dev-id="/app/src/a &quot;b&quot;.css">` +
				`a > b { color: red }</style>`,
		);
		expect(imported).toBe(1);
		expect(rendered.scripts).toBe(
			`<script type="module" src="/@vite/client"></script>` +
				`<script type="module" src="/src/entry.tsx?a&amp;b"></script>`,
		);
	});

	test("a style cannot end its element", async () => {
		const rendered = await renderAssets([
			{
				styles: [
					{
						id: "a.css",
						css: () =>
							Promise.resolve({
								default: `a::after { content: "</style><script>" }`,
							}),
					},
				],
			},
		]);

		expect(rendered.head).toContain(`content: "<\\/style><script>" }</style>`);
		expect(rendered.head.match(/<\/style>/g)).toHaveLength(1);
	});

	test("every tag has the nonce of the document's policy, where there is one", async () => {
		const rendered = await renderAssets(
			[
				{
					scripts: ["/entry.js"],
					preloads: ["/chunk.js"],
					css: ["/a.css"],
					styles: [
						{ id: "a.css", css: () => Promise.resolve({ default: "a{}" }) },
					],
				},
			],
			`n"1`,
		);

		expect(rendered.head).toBe(
			`<style type="text/css" data-vite-dev-id="a.css" nonce="n&quot;1">a{}</style>` +
				`<link rel="stylesheet" href="/a.css" nonce="n&quot;1">` +
				`<link rel="modulepreload" href="/chunk.js" nonce="n&quot;1">`,
		);
		expect(rendered.scripts).toBe(
			`<script type="module" src="/entry.js" nonce="n&quot;1"></script>`,
		);
		// For a renderer that writes the tags itself.
		expect(rendered.modules).toEqual(["/entry.js"]);
	});

	test("nothing gives nothing", async () => {
		const nothing = { head: "", scripts: "", modules: [] };
		expect(await renderAssets([])).toEqual(nothing);
		expect(await renderAssets([{}])).toEqual(nothing);
	});
});
