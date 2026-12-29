// The server functions of a build: the client is built first, and the
// server's routes have those that the client's chunks name. An app in a
// temporary folder, built by the plugins, with stand-ins for the packages.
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
import { createBuilder, createLogger, type Plugin } from "vite";
import { afterAll, describe, expect, it } from "vitest";
import { fsRoutes } from "./fs-routes.ts";
import { routes, type RoutesOptions } from "./routes.ts";
import { formId } from "./server-forms.ts";

const FILES: Record<string, string> = {
	// So that what is built for the server is a module.
	"package.json": `{ "type": "module" }`,
	"src/entry.client.ts": [
		`import { find, routes } from "./routes.client.gen.ts";`,
		`(globalThis as { app?: unknown }).app = { find, routes };`,
	].join("\n"),
	"src/entry.server.ts": `export { pages } from "./routes.gen.ts";\n`,
	"src/routes/layout.ts": `export default function Layout() {}\n`,
	// A form of its own, and one of the two mutations of a module: the
	// other is behind a condition that no build meets.
	"src/routes/(home).page.ts": [
		`import { serverForm } from "@bartokjs/pages";`,
		`import { purge, save } from "../actions.ts";`,
		`const send = serverForm(() => "send-body");`,
		`export default function Home() {`,
		`	if (DEV_TOOLS) return [purge];`,
		`	return [send, save];`,
		`}`,
	].join("\n"),
	"src/actions.ts": [
		`import { serverMutation } from "@bartokjs/pages";`,
		`export const save = serverMutation(() => "save-body");`,
		`export const purge = serverMutation(() => "purge-body");`,
	].join("\n"),
	// What nothing imports.
	"src/unused.ts": [
		`import { serverQuery } from "@bartokjs/pages";`,
		`export const orphan = serverQuery(() => "orphan-body");`,
	].join("\n"),
	// A folder whose pages are none of the app's, with a layout of its own.
	"src/routes/dev/layout.ts": `export default function Dev() {}\n`,
	"src/routes/dev/tools.page.ts": [
		`import { serverForm } from "@bartokjs/pages";`,
		`import { wipe } from "./actions.ts";`,
		`const reset = serverForm(() => "reset-body");`,
		`export default function Tools() { return [reset, wipe]; }`,
	].join("\n"),
	"src/routes/dev/actions.ts": [
		`import { serverMutation } from "@bartokjs/pages";`,
		`export const wipe = serverMutation(() => "wipe-body");`,
	].join("\n"),
};

const ID = {
	send: formId("src/routes/(home).page.ts", "send"),
	save: formId("src/actions.ts", "save", "mutation"),
	purge: formId("src/actions.ts", "purge", "mutation"),
	orphan: formId("src/unused.ts", "orphan", "query"),
	reset: formId("src/routes/dev/tools.page.ts", "reset"),
	wipe: formId("src/routes/dev/actions.ts", "wipe", "mutation"),
};

// The packages, for an app in a folder with nothing installed: each gives
// back what it was given, so that the built routes can be read.
const STAND_INS: Record<string, string> = {
	bartokjs: [
		`export const chain = () => ({});`,
		`export const plugin = () => ({`,
		`	used: [],`,
		`	use(given) { this.used.push(given); return this; },`,
		`});`,
	].join("\n"),
	"@bartokjs/pages": [
		`export const page = (options) => options;`,
		`export const forms = (load, levels) => ({ load, levels });`,
		`export const mutations = (options) => options;`,
		`export const queries = (options) => options;`,
		`export const reserved = () => ({});`,
		`export const serverForm = (fn) => ({ fn });`,
		`export const serverMutation = (fn) => ({ fn });`,
		`export const serverQuery = (fn) => ({ fn });`,
		`export const assetsFromManifest = () => ({});`,
	].join("\n"),
	"@bartokjs/pages/client": [
		`export const matcher = () => () => undefined;`,
		`export const mutation = (id, prefix) => ({ id, prefix });`,
		`export const query = (id, prefix) => ({ id, prefix });`,
	].join("\n"),
	"test-renderer/server": `export const renderer = {};`,
	"test-renderer/browser": `export const renderer = {};`,
};

const standIns: Plugin = {
	name: "stand-ins",
	enforce: "pre",
	resolveId: (id) => (id in STAND_INS ? "\0" + id : null),
	load: (id) => (id.startsWith("\0") ? STAND_INS[id.slice(1)] : null),
};

const renderer: Plugin = {
	name: "test-renderer",
	api: {
		bartokPages: {
			renderer: {
				name: "test",
				server: "test-renderer/server",
				browser: "test-renderer/browser",
			},
		},
	},
};

const roots: string[] = [];

afterAll(async () => {
	for (const root of roots) await rm(root, { recursive: true, force: true });
});

// An app in a folder of its own, and what builds it.
async function app(
	files: Record<string, string> = {},
	warned: string[] = [],
	names: Record<string, string> = ID,
	prerender?: RoutesOptions["prerender"],
) {
	// The folder as Vite will name it, where the temporary one is a link.
	const root = await realpath(
		await mkdtemp(join(tmpdir(), "playground-used-")),
	);
	roots.push(root);
	for (const [name, content] of Object.entries({ ...FILES, ...files })) {
		await mkdir(dirname(join(root, name)), { recursive: true });
		await writeFile(join(root, name), content);
	}

	const order: string[] = [];
	const builder = await createBuilder({
		root,
		configFile: false,
		customLogger: {
			...createLogger("silent"),
			warn: (message) => void warned.push(message),
		},
		// As `import.meta.env.DEV` is in an app's build. (Here it follows
		// the tests' own `NODE_ENV`.)
		define: { DEV_TOOLS: "false" },
		plugins: [
			standIns,
			renderer,
			fsRoutes({
				mode: (route) =>
					route.page.startsWith("src/routes/dev/") ? "none" : undefined,
			}),
			routes({
				clientEntry: "src/entry.client.ts",
				...(prerender && { prerender }),
			}),
			{
				name: "order",
				buildStart() {
					order.push(this.environment.name);
				},
			},
		],
		environments: {
			ssr: { build: { rolldownOptions: { input: "src/entry.server.ts" } } },
		},
	});

	// The names of the server functions that the built routes have.
	const served = async (): Promise<string[]> => {
		const { pages } = (await import(
			pathToFileURL(join(root, "dist/server/entry.server.js")).href
		)) as {
			pages: {
				used: {
					load?: Record<string, unknown>;
					forms?: { load: Record<string, unknown> };
				}[];
			};
		};
		const ids = new Set(
			pages.used.flatMap((given) => [
				...Object.keys(given.load ?? {}),
				...Object.keys(given.forms?.load ?? {}),
			]),
		);
		return Object.entries(names)
			.filter(([, id]) => ids.has(id))
			.map(([name]) => name)
			.sort();
	};

	return { root, builder, order, served };
}

describe("the server functions of a build", () => {
	it("are those that the client build names, after the client is built first", async () => {
		const { root, builder, order, served } = await app();
		await builder.buildApp();

		expect(order).toEqual(["client", "ssr"]);
		// Not the mutation that only development uses, in a module whose
		// other one is used, nor what nothing imports, nor what is in a
		// folder without a page.
		expect(await served()).toEqual(["save", "send"]);

		// Nothing of a module that the server's routes no longer import.
		const files = await readFile(
			join(root, "dist/server/entry.server.js"),
			"utf8",
		);
		expect(files).not.toContain("orphan-body");
		expect(files).not.toContain("wipe-body");
		expect(files).not.toContain("reset-body");

		// The file itself has every function that has a page to be behind.
		const written = await readFile(join(root, "src/routes.gen.ts"), "utf8");
		for (const name of ["send", "save", "purge", "orphan"] as const) {
			expect(written).toContain(`"${ID[name]}": () => import(`);
		}
		expect(written).not.toContain(ID.reset);
		expect(written).not.toContain(ID.wipe);
		expect(written).not.toContain("routes/dev/");
	});

	it("are also those that `keepUntil` keeps, with a warning once the date is past", async () => {
		const actions = (date: string) => ({
			"src/actions.ts": [
				`import { serverMutation } from "@bartokjs/pages";`,
				`export const save = serverMutation(() => "save-body");`,
				`export const purge = serverMutation(() => "purge-body", { keepUntil: "${date}" });`,
			].join("\n"),
		});

		const warned: string[] = [];
		const kept = await app(actions("9999-12-31"), warned);
		await kept.builder.buildApp();
		expect(await kept.served()).toEqual(["purge", "save", "send"]);
		expect(warned).toEqual([]);

		// It is there all the same: what a build has does not depend on the
		// day.
		const past = await app(actions("2020-01-31"), warned);
		await past.builder.buildApp();
		expect(await past.served()).toEqual(["purge", "save", "send"]);
		expect(warned).toEqual([
			"warning: src/actions.ts: `purge` was to be kept until 2020-01-31. Delete it if no open tab uses it any more, or set a later date",
		]);
	});

	it("are found by an ID of their own, and not by a word that is the same", async () => {
		const { builder, served } = await app(
			{
				"src/actions.ts": [
					`import { serverMutation } from "@bartokjs/pages";`,
					`export const save = serverMutation(() => "save-body", { id: "save-it" });`,
					`export const purge = serverMutation(() => "purge-body", { id: "purge" });`,
				].join("\n"),
				"src/routes/(home).page.ts": [
					`import { save } from "../actions.ts";`,
					`export default function Home() {`,
					`	return [save, "to purge it all", { purge: 1 }];`,
					`}`,
				].join("\n"),
			},
			[],
			{ save: "save-it", purge: "purge" },
		);
		await builder.buildApp();
		expect(await served()).toEqual(["save"]);
	});

	it("fails for a function that `keepUntil` keeps and that is under a layout without a page", async () => {
		const { builder } = await app({
			"src/routes/dev/actions.ts": [
				`import { serverMutation } from "@bartokjs/pages";`,
				`export const wipe = serverMutation(() => "wipe-body", { keepUntil: "9999-12-31" });`,
			].join("\n"),
		});

		await expect(builder.buildApp()).rejects.toThrow(
			/`wipe` is a mutation that `keepUntil` keeps, but it has no route: .* or remove its `keepUntil`$/,
		);
	});

	it("gives the pages of the app to a function that says which to prerender", async () => {
		const given: string[][] = [];
		const { builder } = await app({}, [], ID, (pages) => {
			given.push(pages.map((page) => `${page.pattern} ${page.page}`));
			// Nothing to write, so no server is started.
			return [];
		});
		await builder.buildApp();

		// Not the file that is no page of the app.
		expect(given).toEqual([["/ src/routes/(home).page.ts"]]);
	});

	it("are those of the generated file when the server is built alone", async () => {
		const { builder, served } = await app();
		await builder.build(builder.environments.ssr!);

		expect(await served()).toEqual(["orphan", "purge", "save", "send"]);
	});

	it("fails for a function that a page uses and that is under a layout without a page", async () => {
		const { builder } = await app({
			"src/routes/(home).page.ts": [
				`import { wipe } from "./dev/actions.ts";`,
				`export default function Home() { return wipe; }`,
			].join("\n"),
		});

		await expect(builder.buildApp()).rejects.toThrow(
			'src/routes/dev/actions.ts: `wipe` is a mutation that the client build uses, but it has no route: every page under src/routes/dev/layout.ts has the mode "none"',
		);
	});

	it("fails for a function that a page uses and that is in a file which is no page", async () => {
		const { builder } = await app({
			"src/routes/(home).page.ts": [
				`import { reset } from "./dev/tools.page.ts";`,
				`export default function Home() { return reset; }`,
			].join("\n"),
			"src/routes/dev/tools.page.ts": [
				`import { serverForm } from "@bartokjs/pages";`,
				`export const reset = serverForm(() => "reset-body");`,
				`export default function Tools() { return reset; }`,
			].join("\n"),
		});

		await expect(builder.buildApp()).rejects.toThrow(
			'src/routes/dev/tools.page.ts: `reset` is a server form that the client build uses, but it has no route: the mode of src/routes/dev/tools.page.ts is "none"',
		);
	});
});
