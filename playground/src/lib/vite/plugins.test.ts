// The two plugins in Vite itself: its development server, and a build for
// the client and one for the server, of a small app in a temporary folder.
import {
	mkdir,
	mkdtemp,
	readFile,
	realpath,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { build, createServer, type Manifest, type Plugin } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { moduleId } from "./module-id.ts";
import { removeExports } from "./remove-exports.ts";

const PAGE = "src/routes/(home).page.ts";

const FILES: Record<string, string> = {
	// So that what is built for the server is a module.
	"package.json": `{ "type": "module" }`,
	[PAGE]: [
		`import { secret } from "../db.server.ts";`,
		`import { title } from "../title.ts";`,
		``,
		`export const load = (): string => secret;`,
		``,
		`export default function Page(): string {`,
		`	return title;`,
		`}`,
	].join("\n"),
	// What the browser runs: it imports the page when it needs it, as a
	// router does. (A page that is itself an input of the client's build
	// would be empty: Vite does not keep the exports of an entry there.)
	"src/entry.client.ts": [
		`void import("./routes/(home).page.ts").then((page) => {`,
		`	document.title = page.default();`,
		`});`,
	].join("\n"),
	"src/db.server.ts": `export const secret: string = "s3cret";\n`,
	"src/title.ts": `export const title: string = "Home";\n`,
};

let root: string;

const plugins = (): Plugin[] => [
	moduleId(),
	{
		...removeExports({ include: /\.page\.ts$/, remove: ["load"] }),
		applyToEnvironment: (environment) => environment.name === "client",
	},
];

beforeAll(async () => {
	// The folder as Vite will name it, where the temporary one is a link.
	root = await realpath(await mkdtemp(join(tmpdir(), "playground-vite-")));
	for (const [name, content] of Object.entries(FILES)) {
		await mkdir(dirname(join(root, name)), { recursive: true });
		await writeFile(join(root, name), content);
	}
});

afterAll(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("in the development server", () => {
	const serving = () =>
		createServer({
			root,
			configFile: false,
			logLevel: "silent",
			appType: "custom",
			server: { middlewareMode: true, ws: false },
			optimizeDeps: { noDiscovery: true },
			plugins: plugins(),
		});

	it("the server's module says which module it is, and has all of its exports", async () => {
		const server = await serving();
		try {
			const page = (await server.ssrLoadModule(`/${PAGE}`)) as {
				$moduleId: string;
				load(): string;
				default(): string;
			};
			expect(page.$moduleId).toBe(PAGE);
			expect(page.load()).toBe("s3cret");
			expect(page.default()).toBe("Home");

			// Every module of the app, unless told otherwise.
			const db = await server.ssrLoadModule("/src/db.server.ts");
			expect(db.$moduleId).toBe("src/db.server.ts");

			// The text of a module is not the module.
			const raw = await server.ssrLoadModule(`/${PAGE}?raw`);
			expect(Object.keys(raw)).toEqual(["default"]);
			expect(raw.default).toBe(FILES[PAGE]);
		} finally {
			await server.close();
		}
	});

	it("the browser's module has neither the export nor what it imported, and no ID", async () => {
		const server = await serving();
		try {
			const client = server.environments.client;
			const page = await client.transformRequest(`/${PAGE}`);
			expect(page?.code).toContain("export default function Page()");
			expect(page?.code).toContain("title");
			expect(page?.code).not.toContain("load");
			expect(page?.code).not.toContain("db.server");
			expect(page?.code).not.toContain("$moduleId");

			// The page is at the URL that its ID says.
			const graph = client.moduleGraph;
			expect((await graph.getModuleByUrl(`/${PAGE}`))?.file).toBe(
				join(root, PAGE).replaceAll("\\", "/"),
			);
			// What the removed export imported was never asked for.
			expect(await graph.getModuleByUrl("/src/db.server.ts")).toBeUndefined();
			expect(await graph.getModuleByUrl("/src/title.ts")).toBeDefined();
		} finally {
			await server.close();
		}
	});
});

describe("built", () => {
	it("the ID that the server's module has is the key of the client's manifest", async () => {
		await build({
			root,
			configFile: false,
			logLevel: "silent",
			plugins: plugins(),
			build: {
				outDir: "dist/client",
				manifest: true,
				minify: false,
				rolldownOptions: { input: { entry: "src/entry.client.ts" } },
			},
		});
		await build({
			root,
			configFile: false,
			logLevel: "silent",
			plugins: plugins(),
			build: { outDir: "dist/server", ssr: PAGE, minify: false },
		});

		const manifest = JSON.parse(
			await readFile(join(root, "dist/client/.vite/manifest.json"), "utf8"),
		) as Manifest;
		const served = (await import(
			pathToFileURL(join(root, "dist/server/(home).page.js")).href
		)) as { $moduleId: string; load(): string };

		expect(served.load()).toBe("s3cret");
		expect(Object.keys(manifest)).toContain(served.$moduleId);

		const entry = manifest[served.$moduleId]!;
		expect(entry.src).toBe(PAGE);
		expect(entry.isDynamicEntry).toBe(true);
		const built = await readFile(join(root, "dist/client", entry.file), "utf8");
		expect(built).toContain("function Page()");
		expect(built).toContain("Home");
		expect(built).not.toContain("s3cret");
		expect(built).not.toContain("load");
		expect(built).not.toContain("$moduleId");
	});
});
