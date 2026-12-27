// The plugin that answers `?assets`, in a Vite of the tests' own: asked
// through the runner of a development server, and built.
import {
	mkdir,
	mkdtemp,
	readFile,
	realpath,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
	createBuilder,
	createServer,
	isRunnableDevEnvironment,
	normalizePath,
	type ViteDevServer,
} from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Assets } from "../assets.ts";
import { assets } from "./assets.ts";
import { changeable, watching } from "./fixture-watching.ts";

const FILES: Record<string, string> = {
	"package.json": `{ "type": "module" }\n`,
	// What a server has: it asks by importing, and is its own boundary of
	// what is replaced when a module changes, as an entry under vavite is.
	"src/server.ts": [
		`export const entry = () => import("./entry.client.ts?assets");`,
		`export const page = () => import("./page.ts?assets");`,
		`export const other = () => import("./other.ts?assets");`,
		`export { title } from "./page.ts";`,
		`if (import.meta.hot) import.meta.hot.accept();`,
	].join("\n"),
	"src/entry.client.ts": [
		`import "./global.css";`,
		// Kept in a build: an export that nobody imports would not be.
		`globalThis.pages = [() => import("./page.ts"), () => import("./other.ts")];`,
	].join("\n"),
	"src/page.ts": [
		`import styles from "./page.module.css";`,
		`import "./part.ts";`,
		`export const title = styles.title;`,
		`export const later = () => import("./lazy.ts");`,
	].join("\n"),
	"src/part.ts": `import "./part.css";\nexport const part = 1;\n`,
	"src/lazy.ts": `import "./lazy.css";\nexport const lazy = 1;\n`,
	"src/other.ts": `export const other = 1;\n`,
	"src/global.css": `body { margin: 0 }\n`,
	"src/page.module.css": `.title { color: rgb(1, 2, 3) }\n`,
	"src/part.css": `.part { color: rgb(4, 5, 6) }\n`,
	"src/more.css": `.more { color: rgb(7, 8, 9) }\n`,
	"src/lazy.css": `.lazy { color: rgb(10, 11, 12) }\n`,
};

interface Server {
	entry(): Promise<{ default: Assets }>;
	page(): Promise<{ default: Assets }>;
	other(): Promise<{ default: Assets }>;
	title: string;
}

let root: string;

const plugin = () =>
	assets({
		clientEntry: "src/entry.client.ts",
		runtime: fileURLToPath(new URL("../assets.ts", import.meta.url)),
	});

beforeAll(async () => {
	// The folder as Vite will name it, where the temporary one is a link.
	root = await realpath(await mkdtemp(join(tmpdir(), "playground-assets-")));
	for (const [name, content] of Object.entries(FILES)) {
		await mkdir(dirname(join(root, name)), { recursive: true });
		await writeFile(join(root, name), content);
	}
});

afterAll(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("in the development server", () => {
	let server: ViteDevServer;

	const ask = async (): Promise<Server> => {
		const { ssr } = server.environments;
		if (!isRunnableDevEnvironment(ssr)) throw new Error("No runner.");
		return ssr.runner.import("/src/server.ts");
	};

	const names = (found: Assets) =>
		(found.styles ?? []).map((style) =>
			normalizePath(relative(root, style.id)),
		);

	// Waits for what a change does to be there.
	async function eventually<T>(
		read: () => Promise<T>,
		check: (value: T) => boolean,
	) {
		const until = Date.now() + 10_000;
		for (;;) {
			const value = await read();
			if (check(value)) return value;
			if (Date.now() > until) {
				throw new Error("No change in time: " + JSON.stringify(value));
			}

			await new Promise((resolve) => setTimeout(resolve, 50));
		}
	}

	beforeAll(async () => {
		server = await createServer({
			root,
			configFile: false,
			logLevel: "silent",
			appType: "custom",
			server: { middlewareMode: true, ws: false },
			optimizeDeps: { noDiscovery: true },
			plugins: [plugin()],
		});

		// The watcher has to have seen the folder before a file changes.
		await watching(server, join(root, "src"));
	});

	afterAll(async () => {
		await server.close();
	});

	it("gives the CSS that a module reaches through what it imports, and not through what it imports when it wants to", async () => {
		const found = (await (await ask()).page()).default;
		expect(names(found)).toEqual(["src/page.module.css", "src/part.css"]);
		expect(found.scripts).toBeUndefined();
		expect(found.css).toBeUndefined();
	});

	it("gives the text of each, with the names that the server's own import of a CSS module has", async () => {
		const asked = await ask();
		const [module, part] = (await asked.page()).default.styles!;
		expect(asked.title).toMatch(/^_title_/);
		expect((await module!.css()).default).toContain(
			`.${asked.title} { color: rgb(1, 2, 3) }`,
		);
		expect((await part!.css()).default).toContain(`.part {`);
	});

	it("gives the entry of the browser Vite's client and itself to run", async () => {
		const found = (await (await ask()).entry()).default;
		expect(found.scripts).toEqual(["/@vite/client", "/src/entry.client.ts"]);
		expect(names(found)).toEqual(["src/global.css"]);
	});

	it("gives a module without CSS an empty list", async () => {
		expect((await (await ask()).other()).default).toEqual({ styles: [] });
	});

	it("follows a change of the text", async () => {
		const read = async () => {
			const styles = (await (await ask()).page()).default.styles!;
			return (await styles[1]!.css()).default;
		};

		await writeFile(join(root, "src/part.css"), `.part { color: black }\n`);
		expect(
			await eventually(read, (text) => text.includes("black")),
		).not.toContain("rgb");
	});

	it("follows a change of what is imported, however far in", async () => {
		const read = async () => names((await (await ask()).page()).default);

		await writeFile(
			join(root, "src/part.ts"),
			`import "./part.css";\nimport "./more.css";\nexport const part = 2;\n`,
		);
		expect(await eventually(read, (found) => found.length === 3)).toEqual([
			"src/page.module.css",
			"src/part.css",
			"src/more.css",
		]);

		await changeable();
		await writeFile(join(root, "src/part.ts"), FILES["src/part.ts"]!);
		expect(await eventually(read, (found) => found.length === 2)).toEqual([
			"src/page.module.css",
			"src/part.css",
		]);
	});
});

describe("built", () => {
	let built: Server;
	let manifest: Record<string, { file: string; css?: string[] }>;

	beforeAll(async () => {
		await writeFile(join(root, "src/part.css"), FILES["src/part.css"]!);

		const builder = await createBuilder({
			root,
			configFile: false,
			logLevel: "silent",
			plugins: [plugin()],
			environments: {
				client: {
					build: {
						outDir: "dist/client",
						rolldownOptions: { input: "src/entry.client.ts" },
					},
				},
				ssr: {
					build: {
						// A whole path, as a plugin for a platform may set it:
						// the client's is from the root.
						outDir: join(root, "dist/server"),
						rolldownOptions: { input: "src/server.ts" },
					},
				},
			},
		});

		await builder.buildApp();

		manifest = (
			await import(
				pathToFileURL(join(root, "dist/server/bartok-pages-client-manifest.js"))
					.href
			)
		).default;
		built = await import(
			pathToFileURL(join(root, "dist/server/server.js")).href
		);
	});

	it("builds the client and the server, and moves the client's manifest to where the server imports it", async () => {
		expect(Object.keys(manifest)).toContain("src/entry.client.ts");
		// A host serves the client's folder, so nothing of it stays there.
		await expect(stat(join(root, "dist/client/.vite"))).rejects.toMatchObject({
			code: "ENOENT",
		});
	});

	it("leaves a manifest that the app's config asked for in the client build", async () => {
		const builder = await createBuilder({
			root,
			configFile: false,
			logLevel: "silent",
			plugins: [plugin()],
			environments: {
				client: {
					build: {
						outDir: "dist/asked/client",
						manifest: "files.json",
						rolldownOptions: { input: "src/entry.client.ts" },
					},
				},
				ssr: {
					build: {
						outDir: "dist/asked/server",
						rolldownOptions: { input: "src/server.ts" },
					},
				},
			},
		});

		await builder.buildApp();

		const kept = JSON.parse(
			await readFile(join(root, "dist/asked/client/files.json"), "utf8"),
		);
		const written = await import(
			pathToFileURL(
				join(root, "dist/asked/server/bartok-pages-client-manifest.js"),
			).href
		);
		expect(written.default).toEqual(kept);
	});

	it("gives a module its file and its style sheets, from the client's build", async () => {
		const found = (await built.page()).default;
		const chunk = manifest["src/page.ts"]!;

		expect(found.scripts).toBeUndefined();
		expect(found.styles).toBeUndefined();
		expect(found.preloads![0]).toBe("/" + chunk.file);
		// Its own first. A chunk may import the entry's, and then has the
		// entry's style sheet as well.
		expect(chunk.css).toHaveLength(1);
		expect(found.css![0]).toBe("/" + chunk.css![0]!);

		// With what the page and its part have, and not what is imported later.
		const sheet = await readFile(
			join(root, "dist/client", chunk.css![0]!),
			"utf8",
		);
		// Made small: `rgb(1, 2, 3)` is `#010203`.
		expect(sheet).toContain("#010203");
		expect(sheet).toMatch(/\.part\s*\{/);
		expect(sheet).not.toContain(".lazy");
		// The names of the server's build are those of the client's.
		expect(sheet).toContain(`.${built.title}`);

		for (const file of found.preloads!) {
			expect((await stat(join(root, "dist/client", file))).isFile()).toBe(true);
		}
	});

	it("gives the entry of the browser itself to run, and its style sheet", async () => {
		const found = (await built.entry()).default;
		const chunk = manifest["src/entry.client.ts"]!;
		expect(found.scripts).toEqual(["/" + chunk.file]);
		expect(found.css).toEqual(chunk.css!.map((file) => "/" + file));
	});

	it("gives a module without CSS its file alone", async () => {
		const found = (await built.other()).default;
		expect(found.css!.join()).not.toContain("page");
		expect(found.preloads![0]).toBe("/" + manifest["src/other.ts"]!.file);
	});
});
