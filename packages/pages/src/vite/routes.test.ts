// The routes that are written from pages: the names of files, what a module
// exports, the file itself, and the two plugins in Vite.
import { readFileSync } from "node:fs";
import {
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	realpath,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { bartok } from "bartokjs";
import { createFetchHandler } from "bartokjs/fetch";
import { parse } from "devalue";
import {
	createServer,
	normalizePath,
	resolveConfig,
	type InlineConfig,
	type Plugin,
	type ResolvedConfig,
} from "vite";
import {
	afterAll,
	beforeAll,
	describe,
	expect,
	expectTypeOf,
	it,
} from "vitest";
import type { Levels } from "./fixture/routes.gen.ts";
import { changeable, watching } from "./fixture-watching.ts";
import { fsRoutes, patternOf, routesOf } from "./fs-routes.ts";
import { preBundled, rendererPlugins } from "./renderer-plugins.ts";
import { formId } from "./server-forms.ts";
import {
	exportsOf,
	generateClientRoutes,
	generateRoutes,
	routes,
	type PagesApi,
	type Renderer,
	type ResolvedRoute,
	type Route,
} from "./routes.ts";

// A renderer as a plugin gives it: files, by their whole paths.
const PREACT = {
	name: "preact",
	server: "/app/src/lib/preact/server.ts",
	browser: "/app/src/lib/preact/browser.ts",
};

// A plugin that gives one, for a Vite of the tests.
const renderer = (given = PREACT): Plugin => ({
	name: `test-renderer-${given.name}`,
	api: { bartokPages: { renderer: given } },
});

const OPTIONS = {
	root: "/app",
	file: "src/routes.gen.ts",
	clientFile: "src/routes.client.gen.ts",
	dir: "src/routes",
	source: "src",
	runtime: "./lib/index.ts",
	clientRuntime: "./lib/client.ts",
	clientEntry: false as const,
};

describe("the pattern of a page's file", () => {
	it.each([
		["(home).page.tsx", "/"],
		["about.page.tsx", "/about"],
		["todo/(todo).page.tsx", "/todo"],
		["(marketing)/pricing.page.tsx", "/pricing"],
		["users/[id].page.tsx", "/users/{id}"],
		["users/[id]/posts/[post].page.ts", "/users/{id}/posts/{post}"],
		["files/v[major].[minor].page.jsx", "/files/v{major}.{minor}"],
		["[...notFound].page.tsx", "{+notFound}"],
		["docs/[...path].page.mts", "/docs{+path}"],
		["index.page.tsx", "/index"],
		// Two dashes are a slash, in the name of a page or of a folder.
		["project--[id].page.tsx", "/project/{id}"],
		["edit-project--[id]/(edit).page.tsx", "/edit-project/{id}"],
		["api--v1/users--[id]--posts.page.tsx", "/api/v1/users/{id}/posts"],
		["(app)--settings.page.tsx", "/settings"],
		["docs--[...path].page.tsx", "/docs{+path}"],
		// One dash is a dash. And so is one that is written as `%2D`, to
		// Bartok, which reads a pattern as it reads a path: this is
		// `/a--b`. (Vite's development server gives no browser a module
		// with a `%` in its name, so it is of little use.)
		["a-b.page.tsx", "/a-b"],
		["a%2D-b.page.tsx", "/a%2D-b"],
		// A name that is not ASCII is itself, composed: a file system may
		// have it decomposed.
		["\u00fcr\u00fcn/[\u015fehir].page.tsx", "/\u00fcr\u00fcn/{\u015fehir}"],
		["u\u0308ru\u0308n/[s\u0327ehir].page.tsx", "/\u00fcr\u00fcn/{\u015fehir}"],
	])("%s is %s", (file, pattern) => {
		expect(patternOf(file)).toBe(pattern);
	});

	it("refuses a rest that is not the page's name, or not the whole of it", () => {
		expect(() => patternOf("[...rest]/more.page.tsx")).toThrow(
			/can only be at the end of the page's name/,
		);
		expect(() => patternOf("[...rest]--more.page.tsx")).toThrow(
			/can only be at the end of the page's name/,
		);
		expect(() => patternOf("files/x[...rest].page.tsx")).toThrow(
			/must be a whole name/,
		);
	});

	it("refuses two dashes with nothing on a side", () => {
		for (const file of ["--a.page.tsx", "a--.page.tsx", "a----b.page.tsx"]) {
			expect(() => patternOf(file)).toThrow(/have a name on both sides/);
		}
	});

	it("refuses a brace", () => {
		expect(() => patternOf("a{b}.page.tsx")).toThrow(/brace/);
	});
});

describe("the pages among files", () => {
	it("gives a page the layouts of its folder, whatever the dashes in its name say of its path", () => {
		const found = routesOf(
			[
				"layout.tsx",
				"admin/layout.tsx",
				"admin--stats.page.tsx",
				"admin/users--[id]/edit.layout.tsx",
				"admin/users--[id]/(user).page.tsx",
			],
			"src/routes",
		);

		expect(found).toEqual([
			{
				pattern: "/admin/stats",
				page: "src/routes/admin--stats.page.tsx",
				// Not the one of the folder `admin`, which it is not in.
				layouts: ["src/routes/layout.tsx"],
			},
			{
				pattern: "/admin/users/{id}",
				page: "src/routes/admin/users--[id]/(user).page.tsx",
				layouts: [
					"src/routes/layout.tsx",
					"src/routes/admin/layout.tsx",
					"src/routes/admin/users--[id]/edit.layout.tsx",
				],
			},
		]);
	});

	it("finds pages, each with the layouts of its folder and of those outside", () => {
		const found = routesOf(
			[
				"layout.tsx",
				"(home).page.tsx",
				"admin/b.layout.tsx",
				"admin/a.layout.tsx",
				"admin/users/[id].page.tsx",
				"admin/users/layout.ts",
				"admin/users/helper.ts",
				"adminx/other.page.tsx",
				"notes.md",
				"mylayout.tsx",
			],
			"src/routes",
		);

		expect(found).toEqual([
			{
				pattern: "/",
				page: "src/routes/(home).page.tsx",
				layouts: ["src/routes/layout.tsx"],
			},
			{
				pattern: "/admin/users/{id}",
				page: "src/routes/admin/users/[id].page.tsx",
				layouts: [
					"src/routes/layout.tsx",
					"src/routes/admin/a.layout.tsx",
					"src/routes/admin/b.layout.tsx",
					"src/routes/admin/users/layout.ts",
				],
			},
			{
				pattern: "/adminx/other",
				page: "src/routes/adminx/other.page.tsx",
				layouts: ["src/routes/layout.tsx"],
			},
		]);
	});

	it("takes a page or a layout with any extension but a style sheet's", () => {
		const found = routesOf(
			[
				"layout.tsx",
				// Beside a layout and a page, and neither.
				"layout.css",
				"(home).page.css",
				"(home).page.test.tsx",
				"notes.md",
				"docs/layout.mdx",
				"docs/(docs).page.mdx",
				"docs/intro.page.md",
				"docs/intro.page.scss",
				"docs/wide.layout.less",
				"docs/layout.tsx~",
			],
			"src/routes",
		);

		expect(found).toEqual([
			{
				pattern: "/docs",
				page: "src/routes/docs/(docs).page.mdx",
				layouts: ["src/routes/layout.tsx", "src/routes/docs/layout.mdx"],
			},
			{
				pattern: "/docs/intro",
				page: "src/routes/docs/intro.page.md",
				layouts: ["src/routes/layout.tsx", "src/routes/docs/layout.mdx"],
			},
		]);
	});
});

describe("what a module exports", () => {
	it("gives the names of values, and leaves types out", () => {
		const names = exportsOf(
			[
				`import type { A } from "./a.ts";`,
				`export type { A };`,
				`export interface Props { a: A }`,
				`export type Other = string;`,
				`export const common = { title: "x" }, more = 1;`,
				`export function serverLoad() {}`,
				`export class Thing {}`,
				`const hooks = 1;`,
				`export { hooks as serverHooks, type Props as P };`,
				`export { Boundary } from "./boundary.tsx";`,
				`export default function Page(props: Props) { return <p>{props.a}</p>; }`,
			].join("\n"),
			"x.page.tsx",
		);

		expect([...names].sort()).toEqual([
			"Boundary",
			"Thing",
			"common",
			"default",
			"more",
			"serverHooks",
			"serverLoad",
		]);
	});

	it("refuses what cannot be known by name", () => {
		expect(() => exportsOf(`export * from "./a.ts";`, "x.page.ts")).toThrow(
			/x\.page\.ts: `export \*`/,
		);
		expect(() =>
			exportsOf(`export const { serverLoad } = make();`, "x.page.ts"),
		).toThrow(/cannot be a destructuring pattern/);
	});

	it("says where the syntax is wrong", () => {
		expect(() => exportsOf(`export const = ;`, "x.page.ts")).toThrow(
			/^x\.page\.ts: /,
		);
	});
});

describe("the file of the routes", () => {
	const generate = (
		pages: (Omit<Route, "mode"> & { mode?: "hydrate" | "client" })[],
		exports: Record<string, string[]>,
	): string =>
		generateRoutes(
			pages.map((route) => ({
				...route,
				layouts: route.layouts ?? [],
				renderer: PREACT,
				plugin: "test",
			})),
			(module) => new Set(exports[module]),
			OPTIONS,
		);

	it("is a plugin without routes when there are no pages", () => {
		const code = generate([], {});
		expect(code).toContain(`export const pages = plugin();`);
		expect(code).toContain(`export interface Levels {\n}`);
		// Nothing of the library is used, so nothing of it is imported.
		expect(code).not.toContain(`./lib/index.ts`);
	});

	it("types a level with a load of the browser by both loads, and the loads of the browser by what they are given", () => {
		const code = generate(
			[
				{
					pattern: "/inbox/{box}",
					page: "src/routes/inbox/[box].page.tsx",
					layouts: ["src/routes/layout.tsx"],
				},
				{ pattern: "/plain", page: "src/routes/plain.page.tsx" },
			],
			{
				"src/routes/layout.tsx": ["default", "clientLoad", "clientBeforeLoad"],
				"src/routes/inbox/[box].page.tsx": [
					"default",
					"serverLoad",
					"clientLoad",
				],
				"src/routes/plain.page.tsx": ["default", "serverLoad"],
			},
		);

		// The server's data when the server renders, the browser's after.
		expect(code).toContain(
			[
				`\t"layout": {`,
				`\t\toutside: CtxOf<typeof base> & { params: PathParams<"/inbox/{box}"> };`,
				`\t\tctx: CtxOf<typeof base> & { params: PathParams<"/inbox/{box}"> };`,
				`\t\tprops: ({} | DataOf<typeof l0.clientLoad>);`,
				// A before-load has the locals of the layouts outside, and a
				// load its own level's too.
				`\t\tclientBeforeLoad: ClientBeforeLoadContext<PathParams<"/inbox/{box}">, {}>;`,
				`\t\tclientLoad: ClientLoadContext<PathParams<"/inbox/{box}">, {}, DataOf<typeof l0.clientBeforeLoad>>;`,
			].join("\n"),
		);
		expect(code).toContain(
			[
				`\t\tprops: Levels["layout"]["props"] & (DataOf<typeof p0.serverLoad> | DataOf<typeof p0.clientLoad>);`,
				// The server's load has the server's locals, of which there are
				// none here.
				`\t\tserverLoad: ServerLoadContext<PathParams<"/inbox/{box}">, Levels["inbox/[box].page"]["ctx"], {}>;`,
				`\t\tclientLoad: ClientLoadContext<PathParams<"/inbox/{box}">, DataOf<typeof p0.serverLoad>, DataOf<typeof l0.clientBeforeLoad>>;`,
			].join("\n"),
		);
		expect(code).toContain(
			`\t\tprops: DataOf<typeof p1.serverLoad>;\n\t\tserverLoad: ServerLoadContext<PathParams<"/plain">, Levels["plain.page"]["ctx"], {}>;\n\t\thead`,
		);
		expect(code).toMatch(
			/type ClientBeforeLoadContext,\n\ttype ClientLoadContext,/,
		);
	});

	it("types a level with a load of both sides by that load, and the load by the level's own context", () => {
		const code = generate(
			[
				{
					pattern: "/shop/{item}",
					page: "src/routes/shop/[item].page.tsx",
					layouts: ["src/routes/shop/layout.tsx"],
				},
			],
			{
				"src/routes/shop/layout.tsx": ["default", "serverBeforeLoad", "load"],
				"src/routes/shop/[item].page.tsx": ["default", "load"],
			},
		);

		expect(code).toContain(
			[
				`\t\tprops: DataOf<typeof l0.load>;`,
				// A before-load of the server stands beside it. What that
				// returns is no part of the load's `locals`.
				`\t\tserverBeforeLoad: ServerBeforeLoadContext<PathParams<"/shop/{item}">, Levels["shop/layout"]["ctx"], {}>;`,
				`\t\tload: LoadContext<PathParams<"/shop/{item}">, Levels["shop/layout"]["ctx"]>;`,
			].join("\n"),
		);
		expect(code).toContain(
			[
				`\t\tprops: Levels["shop/layout"]["props"] & DataOf<typeof p0.load>;`,
				`\t\tload: LoadContext<PathParams<"/shop/{item}">, Levels["shop/[item].page"]["ctx"]>;`,
			].join("\n"),
		);
		// Imported by its whole name, and nothing that ends with it.
		expect(code).toMatch(/\n\ttype LoadContext,\n/);
		expect(code).not.toContain("ClientLoadContext");
	});

	it("does not import the type of a load of both sides for a load of the browser", () => {
		const code = generate(
			[{ pattern: "/inbox", page: "src/routes/inbox.page.tsx" }],
			{ "src/routes/inbox.page.tsx": ["default", "clientLoad"] },
		);
		expect(code).toContain("\ttype ClientLoadContext,\n");
		expect(code).not.toMatch(/\n\ttype LoadContext,\n/);
	});

	it("types a before-load of both sides by the context after its layout's hooks, and the loads of both sides further in by what it gives", () => {
		const code = generate(
			[
				{
					pattern: "/shop/{item}",
					page: "src/routes/shop/[item].page.tsx",
					layouts: ["src/routes/layout.tsx", "src/routes/shop/layout.tsx"],
				},
				{
					pattern: "/plain",
					page: "src/routes/plain.page.tsx",
					layouts: ["src/routes/layout.tsx"],
				},
			],
			{
				"src/routes/layout.tsx": ["default", "beforeLoad", "clientLoad"],
				"src/routes/shop/layout.tsx": [
					"default",
					"serverHooks",
					"beforeLoad",
					"load",
				],
				"src/routes/shop/[item].page.tsx": ["default", "load"],
				"src/routes/plain.page.tsx": ["default", "load"],
			},
		);

		// The outermost has nobody's locals, and a load of the browser in
		// its level has none of its own either: those are the browser's.
		expect(code).toContain(
			[
				`\t\tbeforeLoad: BeforeLoadContext<PathParams<"/">, Levels["layout"]["ctx"], {}>;`,
				`\t\tclientLoad: ClientLoadContext<PathParams<"/">, {}, {}>;`,
			].join("\n"),
		);
		// One further in has the outer one's, and its level's load its own
		// too.
		expect(code).toContain(
			[
				`\t\tbeforeLoad: BeforeLoadContext<PathParams<"/shop/{item}">, Levels["shop/layout"]["ctx"], DataOf<typeof l0.beforeLoad>>;`,
				`\t\tload: LoadContext<PathParams<"/shop/{item}">, Levels["shop/layout"]["ctx"], DataOf<typeof l0.beforeLoad> & DataOf<typeof l1.beforeLoad>>;`,
			].join("\n"),
		);
		expect(code).toContain(
			`\t\tload: LoadContext<PathParams<"/shop/{item}">, Levels["shop/[item].page"]["ctx"], DataOf<typeof l0.beforeLoad> & DataOf<typeof l1.beforeLoad>>;`,
		);
		expect(code).toContain(
			`\t\tload: LoadContext<PathParams<"/plain">, Levels["plain.page"]["ctx"], DataOf<typeof l0.beforeLoad>>;`,
		);
		expect(code).toMatch(/\n\ttype BeforeLoadContext,\n/);
		expect(code).not.toContain("ClientBeforeLoadContext");
		// It is no hook of the server: the layout's chain is the one outside.
		expect(code).not.toContain("l0.beforeLoad)");
	});

	it("refuses a before-load of both sides beside another before-load of its layout", () => {
		const layout = (exports: string[]) => () =>
			generate(
				[
					{
						pattern: "/a",
						page: "src/routes/a.page.tsx",
						layouts: ["src/routes/layout.tsx"],
					},
				],
				{
					"src/routes/layout.tsx": ["default", ...exports],
					"src/routes/a.page.tsx": ["default"],
				},
			);

		for (const other of ["serverBeforeLoad", "clientBeforeLoad"]) {
			expect(layout(["beforeLoad", other])).toThrow(
				`src/routes/layout.tsx exports \`beforeLoad\` and \`${other}\`. \`beforeLoad\` must be the only before-load function of a layout, since it runs on the server and in the browser. Keep \`beforeLoad\` alone, or use \`serverBeforeLoad\` with \`clientBeforeLoad\``,
			);
		}

		// Beside the hooks and any load it is as any other mix.
		expect(
			layout(["beforeLoad", "serverHooks", "serverLoad", "clientLoad"]),
		).not.toThrow();
	});

	it("refuses a load of both sides beside another load of its level", () => {
		for (const other of ["serverLoad", "clientLoad"]) {
			expect(() =>
				generate([{ pattern: "/a", page: "src/routes/a.page.tsx" }], {
					"src/routes/a.page.tsx": ["default", "load", other],
				}),
			).toThrow(
				`src/routes/a.page.tsx exports \`load\` and \`${other}\`. \`load\` must be the only load function of a page, since it runs on the server and in the browser. Keep \`load\` alone, or use \`serverLoad\` with \`clientLoad\``,
			);
		}

		expect(() =>
			generate(
				[
					{
						pattern: "/a",
						page: "src/routes/a.page.tsx",
						layouts: ["src/routes/layout.tsx"],
					},
				],
				{
					"src/routes/layout.tsx": ["default", "load", "serverLoad"],
					"src/routes/a.page.tsx": ["default"],
				},
			),
		).toThrow("must be the only load function of a layout");

		// In another level it is as any other mix.
		expect(() =>
			generate(
				[
					{
						pattern: "/a",
						page: "src/routes/a.page.tsx",
						layouts: ["src/routes/layout.tsx"],
					},
				],
				{
					"src/routes/layout.tsx": ["default", "serverLoad", "clientLoad"],
					"src/routes/a.page.tsx": ["default", "load"],
				},
			),
		).not.toThrow();
	});

	it("has the browser ask the server for a page with a load of both sides only where a level has something of the server", () => {
		const pages = (exports: Record<string, string[]>) =>
			generateClientRoutes(
				[
					{
						pattern: "/shop",
						page: "src/routes/shop.page.tsx",
						layouts: ["src/routes/layout.tsx"],
						renderer: PREACT,
						plugin: "test",
					},
				],
				(module) => new Set(exports[module]),
				OPTIONS,
			);

		// The browser runs the load: nothing is asked.
		expect(
			pages({
				"src/routes/layout.tsx": ["default", "load"],
				"src/routes/shop.page.tsx": ["default", "load"],
			}),
		).toContain(`\t\tdata: false,`);
		// A guard of the server around it runs for every navigation.
		expect(
			pages({
				"src/routes/layout.tsx": ["default", "serverBeforeLoad"],
				"src/routes/shop.page.tsx": ["default", "load"],
			}),
		).toContain(`\t\tdata: true,`);
		expect(
			pages({
				"src/routes/layout.tsx": ["default"],
				"src/routes/shop.page.tsx": ["default", "serverHooks", "load"],
			}),
		).toContain(`\t\tdata: true,`);
		// A before-load of both sides is the browser's for a navigation:
		// nothing is asked for it, and what is asked waits for it.
		expect(
			pages({
				"src/routes/layout.tsx": ["default", "beforeLoad"],
				"src/routes/shop.page.tsx": ["default", "load"],
			}),
		).toContain(`\t\tdata: false,`);
		expect(
			pages({
				"src/routes/layout.tsx": ["default", "beforeLoad"],
				"src/routes/shop.page.tsx": ["default", "serverLoad"],
			}),
		).toContain(`\t\tdata: "waits" as const,`);
	});

	it("tells the browser to ask the server when a load of its own asks, where every level of the server has one", () => {
		const pages = (exports: Record<string, string[]>) =>
			generateClientRoutes(
				[
					{
						pattern: "/inbox",
						page: "src/routes/inbox.page.tsx",
						layouts: ["src/routes/layout.tsx"],
						renderer: PREACT,
						plugin: "test",
					},
				],
				(module) => new Set(exports[module]),
				OPTIONS,
			);

		expect(
			pages({
				"src/routes/layout.tsx": ["default", "serverHooks", "clientLoad"],
				"src/routes/inbox.page.tsx": ["default", "serverLoad", "clientLoad"],
			}),
		).toContain(`\t\tdata: "asked" as const,`);
		// A level with nothing of the server needs none.
		expect(
			pages({
				"src/routes/layout.tsx": ["default"],
				"src/routes/inbox.page.tsx": ["default", "serverLoad", "clientLoad"],
			}),
		).toContain(`\t\tdata: "asked" as const,`);
		// A layout that guards, and has no load of the browser: at once,
		// for every page under it.
		expect(
			pages({
				"src/routes/layout.tsx": ["default", "serverHooks"],
				"src/routes/inbox.page.tsx": ["default", "serverLoad", "clientLoad"],
			}),
		).toContain(`\t\tdata: true,`);
		expect(
			pages({
				"src/routes/layout.tsx": ["default"],
				"src/routes/inbox.page.tsx": ["default", "clientLoad"],
			}),
		).toContain(`\t\tdata: false,`);

		// After the before-loads of the browser, where a layout has one
		// and the server is asked whatever the loads say.
		expect(
			pages({
				"src/routes/layout.tsx": ["default", "clientBeforeLoad"],
				"src/routes/inbox.page.tsx": ["default", "serverLoad"],
			}),
		).toContain(`\t\tdata: "waits" as const,`);
		expect(
			pages({
				"src/routes/layout.tsx": ["default", "clientBeforeLoad"],
				"src/routes/inbox.page.tsx": ["default"],
			}),
		).toContain(`\t\tdata: false,`);
	});

	it("begins every level with what the app has before the pages, where it is told of a chain, and requires it", () => {
		const code = generateRoutes(
			[
				{
					pattern: "/",
					page: "src/routes/(home).page.tsx",
					layouts: ["src/routes/layout.tsx"],
					renderer: PREACT,
					plugin: "test",
				},
			],
			(module) =>
				new Set(
					module.endsWith("layout.tsx")
						? ["default", "serverHooks"]
						: ["default"],
				),
			{ ...OPTIONS, context: { module: "src/hooks.ts", export: "default" } },
		);

		// The type alone: the chain is the app's to use.
		expect(code).toContain(
			`import type { default as outside } from "./hooks.ts";`,
		);
		expect(code).toContain(
			[
				`type Outside = CtxOf<typeof outside>;`,
				`const base = chain<Outside>();`,
				`const hl0 = chain<Within<"/"> & Outside>().use(l0.serverHooks);`,
			].join("\n"),
		);
		expect(code).toContain(`export const pages = plugin<Outside>()`);
	});

	it("refuses the options of localizedRoutes() without addresses", () => {
		expect(() => routes({ localized: "src/localized.server.ts" })).toThrow(
			"`localized` requires `addresses`",
		);
	});

	it("refuses a choice of the language for the browser without addresses", () => {
		expect(() => routes({ clientLanguage: "src/language.ts" })).toThrow(
			"`clientLanguage` requires `addresses`",
		);
	});

	it("gives the pages their addresses on both sides, where it is told of them", () => {
		const routes = ["a", "b/{id}"].map((name) => ({
			pattern: "/" + name,
			page: `src/routes/${name}.page.tsx`,
			layouts: [],
			renderer: PREACT,
			plugin: "test",
		}));
		const exports = () => new Set(["default"]);
		const options = {
			...OPTIONS,
			addresses: { module: "src/addresses.ts", export: "site" },
		};

		const server = generateRoutes(routes, exports, options);
		expect(server).toContain(
			`import { site as addresses } from "./addresses.ts";`,
		);
		expect(server).toMatch(/^\tlocalizedPages,$/m);
		expect(server).toContain(
			`export const pages = plugin()\n\t.use(localizedPages(addresses))\n\t.use(reserved())\n`,
		);

		// The union of the patterns, for the type of the addresses.
		expect(server).toContain(
			[`export type Pattern =`, `\t| "/a"`, `\t| "/b/{id}";`].join("\n"),
		);

		// The browser's finder is made of the patterns, in the routes' order.
		const client = generateClientRoutes(routes, exports, options);
		expect(client).toContain(
			[
				`import { localizedFind } from "./lib/client.ts";`,
				`import { site as addresses } from "./addresses.ts";`,
			].join("\n"),
		);
		expect(client).toContain(
			[
				`export const find = localizedFind(`,
				`\taddresses,`,
				`\troutes.map((route) => route.pattern),`,
				`);`,
			].join("\n"),
		);
		// Each of the browser's routes has its own, which `usePattern()`
		// returns on the page.
		expect(client).toMatch(/\t\{\n\t\tpattern: "\/a",\n\t\tlayouts: \[/);
		expect(client).toMatch(
			/\t\{\n\t\tpattern: "\/b\/\{id\}",\n\t\tlayouts: \[/,
		);
		expect(client).not.toContain("matcher(");

		// A default export, and nothing of all this without the option.
		const byDefault = {
			...OPTIONS,
			addresses: { module: "src/addresses.ts", export: "default" },
		};
		expect(generateRoutes(routes, exports, byDefault)).toContain(
			`import addresses from "./addresses.ts";`,
		);
		expect(generateClientRoutes(routes, exports, byDefault)).toContain(
			`import addresses from "./addresses.ts";`,
		);
		// The options of `localizedRoutes()`, for the server alone.
		for (const [name, line] of [
			["own", `import { own as localized } from "./localized.server.ts";`],
			["localized", `import { localized } from "./localized.server.ts";`],
			["default", `import localized from "./localized.server.ts";`],
		] as const) {
			const withOptions = {
				...options,
				localized: { module: "src/localized.server.ts", export: name },
			};
			const written = generateRoutes(routes, exports, withOptions);
			expect(written).toContain(line);
			expect(written).toContain(
				`\n\t.use(localizedPages(addresses, localized))\n\t.use(reserved())\n`,
			);
			expect(generateClientRoutes(routes, exports, withOptions)).toBe(client);
		}
		expect(server).not.toContain("localized.server");

		// The app's choice of the visitor's language, for the browser alone:
		// after the host and the browser's languages, which the finder reads.
		for (const [name, line] of [
			["chosen", `import { chosen as language } from "./language.ts";`],
			["language", `import { language } from "./language.ts";`],
			["default", `import language from "./language.ts";`],
		] as const) {
			const withLanguage = {
				...options,
				clientLanguage: { module: "src/language.ts", export: name },
			};
			const written = generateClientRoutes(routes, exports, withLanguage);
			expect(written).toContain(
				[`import { site as addresses } from "./addresses.ts";`, line].join(
					"\n",
				),
			);
			expect(written).toContain(
				[
					`export const find = localizedFind(`,
					`\taddresses,`,
					`\troutes.map((route) => route.pattern),`,
					`\tundefined,`,
					`\tundefined,`,
					`\tlanguage,`,
					`);`,
				].join("\n"),
			);
			expect(generateRoutes(routes, exports, withLanguage)).toBe(server);
		}
		expect(client).not.toContain("language");

		expect(generateRoutes(routes, exports, OPTIONS)).not.toContain("ddresses");
		expect(generateClientRoutes(routes, exports, OPTIONS)).not.toContain(
			"ddresses",
		);
	});

	it("has each page import what its levels and the entry of the browser need in a document", () => {
		const code = generateRoutes(
			[
				{
					pattern: "/",
					page: "src/routes/(home).page.tsx",
					layouts: ["src/routes/layout.tsx"],
					renderer: PREACT,
					plugin: "test",
				},
				{
					pattern: "/a",
					page: "src/routes/a/a.page.tsx",
					layouts: ["src/routes/layout.tsx", "src/routes/a/layout.tsx"],
					renderer: PREACT,
					plugin: "test",
				},
			],
			() => new Set(["default"]),
			{ ...OPTIONS, clientEntry: "src/entry.client.tsx" },
		);

		expect(code).toContain(
			[
				`const entry = () => import("./entry.client.tsx?assets");`,
				`const al0 = () => import("./routes/layout.tsx?assets");`,
				`const al1 = () => import("./routes/a/layout.tsx?assets");`,
				`const ap0 = () => import("./routes/(home).page.tsx?assets");`,
				`const ap1 = () => import("./routes/a/a.page.tsx?assets");`,
			].join("\n"),
		);
		expect(code).toContain(`\t\t\tassets: [entry, al0, ap0],\n`);
		expect(code).toContain(`\t\t\tassets: [entry, al0, al1, ap1],\n`);

		// And nothing of it without an entry: pages of the server alone.
		const without = generateRoutes(
			[
				{
					pattern: "/",
					page: "src/routes/(home).page.tsx",
					layouts: [],
					renderer: PREACT,
					plugin: "test",
				},
			],
			() => new Set(["default"]),
			OPTIONS,
		);
		expect(without).not.toContain("assets");
	});

	describe("what renders a page", () => {
		const REACT = {
			name: "react",
			server: "@test/react/server",
			browser: "@test/react/browser",
		};
		const route = (name: string, renderer: Renderer, layout?: string) => ({
			pattern: "/" + name,
			page: `src/routes/${name}.page.tsx`,
			layouts: layout ? [layout] : [],
			renderer,
			plugin: "test",
		});
		const exports = () => new Set(["default"]);

		it("is imported by the server's file and named on each page: a file from where the written one is, a package as it is", () => {
			const code = generateRoutes(
				[route("a", PREACT), route("b", REACT), route("c", PREACT)],
				exports,
				{ ...OPTIONS, file: "src/gen/routes.gen.ts" },
			);

			expect(code).toContain(
				[
					`import { renderer as r0 } from "../lib/preact/server.ts";`,
					`import { renderer as r1 } from "@test/react/server";`,
				].join("\n"),
			);
			expect(code).toMatch(/pattern: "\/a",\n\t+id: 0,\n\t+renderer: r0,/);
			expect(code).toMatch(/pattern: "\/b",\n\t+id: 1,\n\t+renderer: r1,/);
			expect(code).toMatch(/pattern: "\/c",\n\t+id: 2,\n\t+renderer: r0,/);
		});

		it("is exported by the browser's file", () => {
			expect(
				generateClientRoutes([route("a", PREACT)], exports, OPTIONS),
			).toContain(`export { renderer } from "./lib/preact/browser.ts";`);
			expect(
				generateClientRoutes([route("a", REACT)], exports, OPTIONS),
			).toContain(`export { renderer } from "@test/react/browser";`);
			// Nothing to render.
			expect(generateClientRoutes([], exports, OPTIONS)).toContain(
				`export const renderer = undefined;`,
			);
		});

		it("has its preamble as the first thing that the browser's file imports", () => {
			const lines = (renderer: Renderer) =>
				generateClientRoutes([route("a", renderer)], exports, OPTIONS)
					.split("\n")
					.filter((line) => line.startsWith("import "));

			expect(lines({ ...REACT, preamble: "@test/react/preamble" })[0]).toBe(
				`import "@test/react/preamble";`,
			);
			expect(
				lines({ ...PREACT, preamble: "/app/src/lib/preact/first.ts" })[0],
			).toBe(`import "./lib/preact/first.ts";`);
			// And none for one that has none.
			expect(lines(REACT)).toEqual([
				`import { matcher } from "./lib/client.ts";`,
			]);
		});

		it("is the same for the pages of a layout", () => {
			expect(() =>
				generateRoutes(
					[
						route("a", PREACT, "src/routes/layout.tsx"),
						route("b", REACT, "src/routes/layout.tsx"),
					],
					exports,
					OPTIONS,
				),
			).toThrow(
				`src/routes/layout.tsx is a layout of pages with the renderer "preact" and of pages with the renderer "react": a layout can only have one renderer`,
			);
		});

		it("is one for all the pages in the browser, for now", () => {
			expect(() =>
				generateClientRoutes(
					[route("a", PREACT), route("b", REACT)],
					exports,
					OPTIONS,
				),
			).toThrow(
				"The pages have more than one renderer (preact, react), which is not implemented for the browser yet",
			);
		});
	});

	it("gives a page without anything of the server no data route", () => {
		const code = generate(
			[
				{ pattern: "/", page: "src/routes/(home).page.tsx" },
				{ pattern: "/a", page: "src/routes/a.page.tsx" },
			],
			{
				// How a page is rendered is the server's, and is not data.
				"src/routes/(home).page.tsx": ["default", "renderOptions"],
				"src/routes/a.page.tsx": ["default", "serverLoad"],
			},
		);

		expect(code).toContain(
			[
				`\t\tpage({`,
				`\t\t\tpattern: "/",`,
				`\t\t\tid: 0,`,
				`\t\t\trenderer: r0,`,
				`\t\t\tpage: () => import("./routes/(home).page.tsx"),`,
				`\t\t\tdata: false,`,
				`\t\t}),`,
			].join("\n"),
		);
		expect(code).toContain(
			[
				`\t\tpage({`,
				`\t\t\tpattern: "/a",`,
				`\t\t\tid: 1,`,
				`\t\t\trenderer: r0,`,
				`\t\t\tpage: () => import("./routes/a.page.tsx"),`,
				`\t\t}),`,
			].join("\n"),
		);
		expect(code).toContain(
			[
				`\t"a.page": {`,
				`\t\toutside: CtxOf<typeof base> & { params: PathParams<"/a"> };`,
				`\t\tctx: CtxOf<typeof base> & { params: PathParams<"/a"> };`,
				`\t\tprops: DataOf<typeof p1.serverLoad>;`,
				`\t\tserverLoad: ServerLoadContext<PathParams<"/a">, Levels["a.page"]["ctx"], {}>;`,
				`\t\thead: HeadOf<Levels["a.page"]["props"], PathParams<"/a">>;`,
				`\t};`,
			].join("\n"),
		);
	});

	it("says of a page that the browser renders that it is one, and whether it is loaded for its document", () => {
		const code = generate(
			[
				{ pattern: "/", page: "src/routes/(home).page.tsx", mode: "hydrate" },
				{ pattern: "/app", page: "src/routes/app.page.tsx", mode: "client" },
				{
					pattern: "/inbox",
					page: "src/routes/inbox.page.tsx",
					mode: "client",
					data: true,
				},
			],
			{
				"src/routes/(home).page.tsx": ["default"],
				"src/routes/app.page.tsx": ["default"],
				"src/routes/inbox.page.tsx": ["default", "serverLoad"],
			},
		);

		expect(code).toContain(
			[
				`\t\t\tpage: () => import("./routes/(home).page.tsx"),`,
				`\t\t\tdata: false,`,
				`\t\t}),`,
			].join("\n"),
		);
		expect(code).toContain(
			[
				`\t\t\tpage: () => import("./routes/app.page.tsx"),`,
				`\t\t\tdata: false,`,
				`\t\t\tmode: "client",`,
				`\t\t}),`,
			].join("\n"),
		);
		expect(code).toContain(
			[
				`\t\t\tpage: () => import("./routes/inbox.page.tsx"),`,
				`\t\t\tmode: "client",`,
				`\t\t\tload: true,`,
				`\t\t}),`,
			].join("\n"),
		);
	});

	it("gives a level that only the browser renders the props of its clientLoad alone", () => {
		const code = generate(
			[
				{
					pattern: "/songs/{slug}",
					page: "src/routes/app/song.page.tsx",
					layouts: ["src/routes/app/layout.tsx"],
					mode: "client",
				},
				{
					pattern: "/",
					page: "src/routes/(home).page.tsx",
					layouts: ["src/routes/layout.tsx"],
				},
				{
					pattern: "/inbox",
					page: "src/routes/inbox.page.tsx",
					layouts: ["src/routes/layout.tsx"],
					mode: "client",
				},
			],
			{
				"src/routes/layout.tsx": ["default", "clientLoad"],
				"src/routes/app/layout.tsx": ["default", "serverLoad", "clientLoad"],
				"src/routes/app/song.page.tsx": ["default", "clientLoad"],
				"src/routes/(home).page.tsx": ["default", "clientLoad"],
				"src/routes/inbox.page.tsx": ["default", "serverLoad", "clientLoad"],
			},
		);

		// A layout with a page that the server renders has both.
		expect(code).toContain(`\t\tprops: ({} | DataOf<typeof l0.clientLoad>);`);
		// A layout whose pages are all the browser's has its clientLoad's.
		expect(code).toContain(`\t\tprops: DataOf<typeof l1.clientLoad>;`);
		expect(code).toContain(
			`\t\tprops: Levels["app/layout"]["props"] & DataOf<typeof p`,
		);
		// The page that the server renders, under the first layout.
		expect(code).toMatch(
			/"\(home\)\.page": \{\n.*\n.*\n\t\tprops: Levels\["layout"\]\["props"\] & \(\{\} \| DataOf<typeof p\d\.clientLoad>\);/,
		);
		// A client-rendered page with a serverLoad too.
		expect(code).toMatch(
			/"inbox\.page": \{\n.*\n.*\n\t\tprops: Levels\["layout"\]\["props"\] & DataOf<typeof p\d\.clientLoad>;/,
		);
	});

	it("names a module outside the folder of pages by its whole path", () => {
		const code = generate([{ pattern: "/x", page: "plugins/x.page.tsx" }], {
			"plugins/x.page.tsx": ["default"],
		});
		expect(code).toContain(`\t"plugins/x.page": {`);
		expect(code).toContain(`import("../plugins/x.page.tsx")`);
	});

	it("types a layout's parameters by what its pages' paths share", () => {
		const code = generate(
			[
				{
					pattern: "/orgs/{org}/a",
					page: "src/routes/orgs/[org]/a.page.tsx",
					layouts: ["src/routes/orgs/[org]/layout.tsx"],
				},
				{
					pattern: "/orgs/{org}/files{+path}",
					page: "src/routes/orgs/[org]/files/[...path].page.tsx",
					layouts: ["src/routes/orgs/[org]/layout.tsx"],
				},
			],
			{
				"src/routes/orgs/[org]/layout.tsx": ["serverBeforeLoad"],
				"src/routes/orgs/[org]/a.page.tsx": ["default"],
				"src/routes/orgs/[org]/files/[...path].page.tsx": ["default"],
			},
		);

		expect(code).toContain(
			`const cl0 = chain<Within<"/orgs/{org}">>().beforeHandler(serverBefore(0, l0.serverBeforeLoad));`,
		);
		expect(code).toContain(
			`\t\tserverBeforeLoad: ServerBeforeLoadContext<PathParams<"/orgs/{org}">, Levels["orgs/[org]/layout"]["ctx"], {}>;`,
		);
	});

	it("types what is outside a level, for the level's own hooks", () => {
		const code = generate(
			[
				{
					pattern: "/orgs/{org}/members/{id}",
					page: "src/routes/orgs/[org]/members/[id].page.tsx",
					layouts: [
						"src/routes/layout.tsx",
						"src/routes/orgs/[org]/layout.tsx",
					],
				},
			],
			{
				"src/routes/layout.tsx": ["serverHooks", "serverBeforeLoad"],
				"src/routes/orgs/[org]/layout.tsx": ["serverHooks"],
				"src/routes/orgs/[org]/members/[id].page.tsx": [
					"default",
					"serverHooks",
				],
			},
		);

		// Not the level's own chain, which is made of its hooks: the chain
		// of the level outside, with the parameters of the level's own path.
		expect(code).toContain(
			[
				`\t"layout": {`,
				`\t\toutside: CtxOf<typeof base> & { params: PathParams<"/orgs/{org}/members/{id}"> };`,
				`\t\tctx: CtxOf<typeof hl0> & { params: PathParams<"/orgs/{org}/members/{id}"> };`,
			].join("\n"),
		);
		expect(code).toContain(
			[
				`\t"orgs/[org]/layout": {`,
				`\t\toutside: CtxOf<typeof cl0> & { params: PathParams<"/orgs/{org}/members/{id}"> };`,
				`\t\tctx: CtxOf<typeof hl1> & { params: PathParams<"/orgs/{org}/members/{id}"> };`,
			].join("\n"),
		);
		expect(code).toContain(
			[
				`\t"orgs/[org]/members/[id].page": {`,
				`\t\toutside: CtxOf<typeof hl1> & { params: PathParams<"/orgs/{org}/members/{id}"> };`,
				`\t\tctx: CtxOf<typeof hp0> & { params: PathParams<"/orgs/{org}/members/{id}"> };`,
			].join("\n"),
		);
	});

	it("keeps a layout's parameter beside a catch-all page of its folder", () => {
		// The rest has no slash before it: `/{lang}{+notFound}`.
		const code = generate(
			[
				{
					pattern: "/{lang}/about",
					page: "src/routes/[lang]/about.page.tsx",
					layouts: ["src/routes/[lang]/layout.tsx"],
				},
				{
					pattern: "/{lang}{+notFound}",
					page: "src/routes/[lang]/[...notFound].page.tsx",
					layouts: ["src/routes/[lang]/layout.tsx"],
				},
			],
			{
				"src/routes/[lang]/layout.tsx": ["serverBeforeLoad"],
				"src/routes/[lang]/about.page.tsx": ["default"],
				"src/routes/[lang]/[...notFound].page.tsx": ["default"],
			},
		);

		expect(code).toContain(
			`const cl0 = chain<Within<"/{lang}">>().beforeHandler(serverBefore(0, l0.serverBeforeLoad));`,
		);
		expect(code).toContain(
			`\t\tserverBeforeLoad: ServerBeforeLoadContext<PathParams<"/{lang}">, Levels["[lang]/layout"]["ctx"], {}>;`,
		);
		expect(code).toContain(
			`\t\thead: HeadOf<Levels["[lang]/layout"]["props"], PathParams<"/{lang}">>;`,
		);
	});

	it("refuses an export that a page or a layout does not have", () => {
		expect(() =>
			generate([{ pattern: "/", page: "src/routes/a.page.tsx" }], {
				"src/routes/a.page.tsx": ["default", "loader"],
			}),
		).toThrow(
			"src/routes/a.page.tsx: a page cannot export `loader`. Did you mean `serverLoad`?",
		);

		// A before-load is a layout's.
		expect(() =>
			generate([{ pattern: "/", page: "src/routes/a.page.tsx" }], {
				"src/routes/a.page.tsx": ["default", "serverBeforeLoad"],
			}),
		).toThrow(/a page cannot export `serverBeforeLoad`\. What it can export/);

		expect(() =>
			generate(
				[
					{
						pattern: "/",
						page: "src/routes/a.page.tsx",
						layouts: ["src/routes/layout.tsx"],
					},
				],
				{
					"src/routes/a.page.tsx": ["default"],
					"src/routes/layout.tsx": ["default", "beforeLoader"],
				},
			),
		).toThrow(
			"src/routes/layout.tsx: a layout cannot export `beforeLoader`. Did you mean `beforeLoad`?",
		);

		// One of both sides too.
		expect(() =>
			generate([{ pattern: "/", page: "src/routes/a.page.tsx" }], {
				"src/routes/a.page.tsx": ["default", "beforeLoad"],
			}),
		).toThrow(/a page cannot export `beforeLoad`\. What it can export/);
	});

	it("refuses a page without a component", () => {
		expect(() =>
			generate([{ pattern: "/", page: "src/routes/a.page.tsx" }], {
				"src/routes/a.page.tsx": ["serverLoad"],
			}),
		).toThrow(/a page must have its component as its default export/);
	});

	it("refuses two pages at one path, however their files say it, where the first cannot say that it is not there", () => {
		const both = (one: string, other: string) => () =>
			generate(
				[
					{ pattern: patternOf(one), page: one },
					{ pattern: patternOf(other), page: other },
				],
				{ [one]: ["default"], [other]: ["default"] },
			);

		expect(both("a/b.page.tsx", "a--b.page.tsx")).toThrow(
			"a--b.page.tsx and a/b.page.tsx are pages at the same path, /a/b, and the second would never be reached: the first has no export that can return `NO_MATCH` (serverHooks, serverBeforeLoad, serverLoad, beforeLoad, load, clientBeforeLoad, clientLoad), neither its own nor a layout's that the second is not in",
		);
		// A parameter by another name.
		expect(both("x/[id].page.tsx", "x/[slug].page.tsx")).toThrow(
			/are pages at the same path/,
		);
		// A group is no part of a path.
		expect(both("(one)/a.page.tsx", "(two)/a.page.tsx")).toThrow(
			/are pages at the same path/,
		);
		// A character and its percent-encoding, and the two forms of a
		// letter with a mark.
		expect(both("a-b.page.tsx", "a%2Db.page.tsx")).toThrow(
			/are pages at the same path/,
		);
		expect(both("\u00fc.page.tsx", "u\u0308.page.tsx")).toThrow(
			/are pages at the same path/,
		);
		expect(both("a/b.page.tsx", "a/c.page.tsx")).not.toThrow();
	});

	it("takes two pages at one path where the first can say that it is not there", () => {
		const pair = (
			exports: Record<string, string[]>,
			layouts: [string[], string[]] = [[], []],
		) =>
			generate(
				[
					{ pattern: "/", page: "(in)/(home).page.tsx", layouts: layouts[0] },
					{ pattern: "/", page: "(out)/(home).page.tsx", layouts: layouts[1] },
				],
				{
					"(in)/(home).page.tsx": ["default"],
					"(out)/(home).page.tsx": ["default"],
					...exports,
				},
			);

		// The first by its file's name has a load, a before-load or hooks.
		for (const name of ["serverLoad", "serverHooks"]) {
			const written = pair({ "(in)/(home).page.tsx": ["default", name] });
			expect(written).toContain(`"(out)/(home).page"`);
			// The second has nothing of the server, and a data route all the
			// same: the browser asks for the first, and is answered by it.
			expect(written).not.toContain("data: false");
		}

		// Or one that the browser runs, which can say it there.
		for (const name of ["load", "clientLoad"]) {
			const written = pair({ "(in)/(home).page.tsx": ["default", name] });
			expect(written).toContain(`"(out)/(home).page"`);
		}
		for (const name of ["clientBeforeLoad", "beforeLoad"]) {
			expect(
				pair({ "(in)/layout.tsx": ["default", name] }, [
					["(in)/layout.tsx"],
					[],
				]),
			).toContain(`"(out)/(home).page"`);
		}

		// Or a layout of its own has.
		expect(
			pair({ "(in)/layout.tsx": ["default", "serverBeforeLoad"] }, [
				["(in)/layout.tsx"],
				[],
			]),
		).toContain(`"(out)/(home).page"`);

		// A layout of both stands before both: what it says goes for the
		// second too.
		expect(() =>
			pair({ "layout.tsx": ["default", "serverBeforeLoad"] }, [
				["layout.tsx"],
				["layout.tsx"],
			]),
		).toThrow(/would never be reached/);

		// And so does the second having one, with the first having none.
		expect(() =>
			pair({ "(out)/(home).page.tsx": ["default", "serverLoad"] }),
		).toThrow(/would never be reached/);

		// Three: each before the last has to have one.
		const three = (middle: string[]) => () =>
			generate(
				["a", "b", "c"].map((name) => ({
					pattern: "/",
					page: `(${name})/(home).page.tsx`,
				})),
				{
					"(a)/(home).page.tsx": ["default", "serverLoad"],
					"(b)/(home).page.tsx": middle,
					"(c)/(home).page.tsx": ["default"],
				},
			);
		expect(three(["default", "serverLoad"])).not.toThrow();
		expect(three(["default"])).toThrow(
			/^\(b\)\/\(home\)\.page\.tsx and \(c\)\/\(home\)\.page\.tsx are pages at the same path/,
		);
	});

	it("refuses a layout that is under different layouts", () => {
		expect(() =>
			generate(
				[
					{ pattern: "/a", page: "a.page.tsx", layouts: ["x.tsx", "y.tsx"] },
					{ pattern: "/b", page: "b.page.tsx", layouts: ["y.tsx"] },
				],
				{
					"a.page.tsx": ["default"],
					"b.page.tsx": ["default"],
					"x.tsx": ["default"],
					"y.tsx": ["default"],
				},
			),
		).toThrow(/y\.tsx is a layout under no layout for b\.page\.tsx/);
	});

	describe("with what plugins have beside pages", () => {
		const ROUTES = [
			{
				pattern: "/admin",
				page: "src/routes/admin/(admin).page.tsx",
				layouts: ["src/routes/admin/layout.tsx"],
				renderer: PREACT,
				plugin: "test",
			},
			{
				pattern: "/app",
				page: "src/routes/app.page.tsx",
				layouts: [],
				mode: "client" as const,
				renderer: PREACT,
				plugin: "test",
			},
		];
		const EXPORTS: Record<string, string[]> = {
			"src/routes/admin/layout.tsx": ["default", "serverHooks"],
			"src/routes/admin/(admin).page.tsx": ["default"],
			"src/routes/app.page.tsx": ["default"],
		};
		const exportsOf = (module: string) => new Set(EXPORTS[module]);
		const NONE = {
			serverHooks: [],
			serverRoutes: [],
			serverRender: [],
			clientHooks: [],
			serverServices: [],
			clientServices: [],
		};

		it("begins the outermost chain with the hooks, in the order of the plugins, and gives it to every level and every server function", () => {
			const code = generateRoutes(
				ROUTES,
				exportsOf,
				OPTIONS,
				[
					{
						kind: "mutation",
						file: "src/save.ts",
						name: "save",
						id: "s1",
					} as never,
				],
				[],
				{
					...NONE,
					serverHooks: [
						// A file by its whole path, and a package as it is.
						{ module: "/app/src/plugins/auth.ts", export: "default" },
						{ module: "@test/plugin/hooks", export: "hooks" },
					],
				},
			);

			expect(code).toContain(
				[
					`import hooks0 from "./plugins/auth.ts";`,
					`import { hooks as hooks1 } from "@test/plugin/hooks";`,
				].join("\n"),
			);
			expect(code).toContain(
				[
					`// It begins with the hooks that the plugins have for every page.`,
					`const base = chain().use(hooks0).use(hooks1);`,
					`const hl0 = chain<Within<"/admin">>().use(base).use(l0.serverHooks);`,
				].join("\n"),
			);
			// A page without a layout, and a function behind no layout.
			expect(code).toMatch(
				/pattern: "\/app",\n(.*\n)*?\t\t\tchain: base,\n(.*\n)*?\t\t\tmode: "client",/,
			);
			expect(code).toMatch(/mutations\(\{\n.*\n\t\t\tchain: base,/);
			// The types of a level have what the hooks added.
			expect(code).toContain(`ctx: CtxOf<typeof base> & { params`);
		});

		it("requires of the app what it requires without them", () => {
			const code = generateRoutes(
				ROUTES,
				exportsOf,
				{
					...OPTIONS,
					context: { module: "src/shared.ts", export: "shared" },
				},
				[],
				[],
				{
					...NONE,
					serverHooks: [{ module: "@test/plugin/hooks", export: "default" }],
				},
			);
			expect(code).toContain(`const base = chain<Outside>().use(hooks0);`);
			expect(code).toContain(`export const pages = plugin<Outside>()`);
		});

		it("uses the routes before the pages, and when there are no pages", () => {
			const modules = {
				...NONE,
				serverRoutes: [
					{ module: "@test/images", export: "default" },
					{
						module: "/app/src/plugins/feed.ts",
						export: "feed",
						options: `{"limit":20}`,
					},
				],
			};
			const code = generateRoutes(ROUTES, exportsOf, OPTIONS, [], [], modules);
			expect(code).toContain(
				[
					`import routes0 from "@test/images";`,
					`import { feed as routes1Of } from "./plugins/feed.ts";`,
					`const routes1 = routes1Of({"limit":20});`,
				].join("\n"),
			);
			expect(code).toContain(
				[
					`export const pages = plugin()`,
					`\t.use(routes0)`,
					`\t.use(routes1)`,
					`\t.use(reserved())`,
				].join("\n"),
			);
			// Routes are no hooks: the levels' chains are as without them.
			expect(code).toContain(`const base = chain();`);
			expect(code).not.toContain(`chain: base`);

			expect(generateRoutes([], exportsOf, OPTIONS, [], [], modules)).toContain(
				`export const pages = plugin()\n\t.use(routes0)\n\t.use(routes1);`,
			);
		});

		it("gives the functions for a document to the pages that the server renders", () => {
			const code = generateRoutes(ROUTES, exportsOf, OPTIONS, [], [], {
				...NONE,
				serverRender: [
					{ module: "@test/styles", export: "render", options: `"a"` },
					{ module: "@test/cache", export: "default" },
				],
			});
			expect(code).toContain(
				[
					`import { render as render0Of } from "@test/styles";`,
					`import render1 from "@test/cache";`,
					`const render0 = render0Of("a");`,
				].join("\n"),
			);
			expect(code.match(/\t\t\trender: \[render0, render1\],/g)).toHaveLength(
				1,
			);
			expect(code).toMatch(
				/pattern: "\/admin",\n(.*\n)*?\t\t\trender: \[render0, render1\],\n(.*\n)*?\t\t\tpattern: "\/app",/,
			);
		});

		it("has the factories of the services in both files, the plugins' and then the app's, and the types of each side's", () => {
			const modules = {
				...NONE,
				serverServices: [
					{ module: "@test/db", export: "services", options: `{"pool":4}` },
					{ module: "/app/src/services.server.ts", export: "default" },
				],
				clientServices: [
					{ module: "@test/db/browser", export: "services", options: `{}` },
					{ module: "/app/src/services.client.ts", export: "default" },
				],
			};
			const exports = (module: string) =>
				new Set([
					...(EXPORTS[module] ?? []),
					...(module === "src/routes/admin/layout.tsx"
						? ["serverBeforeLoad", "clientBeforeLoad", "serverLoad"]
						: []),
					...(module === "src/routes/admin/(admin).page.tsx"
						? ["load"]
						: ["clientLoad"]),
				]);
			const code = generateRoutes(
				ROUTES,
				exports,
				OPTIONS,
				[
					{
						kind: "query",
						file: "src/find.ts",
						name: "find",
						id: "f1",
					} as never,
				],
				[],
				modules,
			);
			expect(code).toContain(
				[
					`import { services as services0Of } from "@test/db";`,
					`import services1 from "./services.server.ts";`,
					`const services0 = services0Of({"pool":4});`,
					`import type { services as clientServices0 } from "@test/db/browser";`,
					`import type clientServices1 from "./services.client.ts";`,
				].join("\n"),
			);
			expect(code).toContain(`const services = [services0, services1];`);
			// Every page and every group of server functions is given them.
			expect(code.match(/^\t\t\tservices,$/gm)).toHaveLength(3);
			expect(code).toMatch(/queries\(\{\n(.*\n)*?\t\t\tservices,\n\t\t\}\),/);

			// A function of the server has the server's, one of the browser
			// the browser's, and one of both sides those that both have.
			expect(code).toContain(
				[
					`export type ServerServices = MergedServices<[ReturnType<typeof services0>, ReturnType<typeof services1>]>;`,
					``,
					`/** The browser's services, which the browser's functions have. */`,
					// One with options is a function that returns the factory.
					`export type ClientServices = MergedServices<[ReturnType<ReturnType<typeof clientServices0>>, ReturnType<typeof clientServices1>]>;`,
				].join("\n"),
			);
			expect(code).toContain(
				`export type Services = SharedServices<ServerServices, ClientServices>;`,
			);
			expect(code).toContain(
				`serverBeforeLoad: ServerBeforeLoadContext<PathParams<"/admin">, Levels["admin/layout"]["ctx"], {}, ServerServices>;`,
			);
			expect(code).toContain(
				`serverLoad: ServerLoadContext<PathParams<"/admin">, Levels["admin/layout"]["ctx"], DataOf<typeof l0.serverBeforeLoad>, ServerServices>;`,
			);
			expect(code).toContain(
				`clientBeforeLoad: ClientBeforeLoadContext<PathParams<"/admin">, {}, ClientServices>;`,
			);
			expect(code).toContain(
				`clientLoad: ClientLoadContext<PathParams<"/app">, {}, {}, ClientServices>;`,
			);
			expect(code).toContain(
				`load: LoadContext<PathParams<"/admin">, Levels["admin/(admin).page"]["ctx"], {}, Services>;`,
			);

			const client = generateClientRoutes(ROUTES, exports, OPTIONS, modules);
			expect(client).toContain(
				[
					`import { browserServices, matcher } from "./lib/client.ts";`,
					`import { services as services0Of } from "@test/db/browser";`,
					`import services1 from "./services.client.ts";`,
					`const services0 = services0Of({});`,
				].join("\n"),
			);
			expect(client).toContain(
				`export const services = browserServices([services0, services1]);`,
			);
			expect(client).not.toContain(`services.server`);

			// One factory alone is its own type, and a side without any has
			// no service.
			const one = generateRoutes(ROUTES, exports, OPTIONS, [], [], {
				...NONE,
				clientServices: modules.clientServices.slice(1),
			});
			expect(one).toContain(`export type ServerServices = {};`);
			expect(one).toContain(
				`export type ClientServices = ReturnType<typeof clientServices0>;`,
			);
			expect(one).not.toContain(`MergedServices`);
			expect(one).not.toContain(`\t\t\tservices,`);

			// A single-page app has the browser's alone, for every function.
			expect(
				generateRoutes(ROUTES, exports, { ...OPTIONS, spa: true }, [], [], {
					...NONE,
					clientServices: modules.clientServices,
				}),
			).toContain(`export type Services = ClientServices;`);

			// An app without services has nothing of them, but what the
			// browser's entry gives to `start()`.
			const without = generateRoutes(ROUTES, exports, OPTIONS, [], [], NONE);
			expect(without).not.toMatch(/services/i);
			expect(generateClientRoutes(ROUTES, exports, OPTIONS)).toContain(
				`export const services = [];`,
			);
		});

		it("exports the hooks for the browser from the browser's file, which has nothing else of a plugin", () => {
			const code = generateClientRoutes(ROUTES, exportsOf, OPTIONS, {
				...NONE,
				serverHooks: [{ module: "@test/server", export: "default" }],
				serverRoutes: [{ module: "@test/server", export: "routes" }],
				serverRender: [{ module: "@test/server", export: "render" }],
				clientHooks: [
					{ module: "/app/src/plugins/cache.client.ts", export: "default" },
					{ module: "@test/styles/browser", export: "hooks", options: `{}` },
				],
			});
			expect(code).toContain(
				[
					`import hooks0 from "./plugins/cache.client.ts";`,
					`import { hooks as hooks1Of } from "@test/styles/browser";`,
					`const hooks1 = hooks1Of({});`,
				].join("\n"),
			);
			expect(code).toContain(
				`export const hooks = pluginHooks([hooks0, hooks1]);`,
			);
			expect(code).toContain(
				`import { matcher, pluginHooks } from "./lib/client.ts";`,
			);
			expect(code).not.toContain(`@test/server`);

			// Always there, for the entry that gives it to `start()`.
			expect(generateClientRoutes(ROUTES, exportsOf, OPTIONS)).toContain(
				`export const hooks = [];`,
			);
		});
	});
});

// Pages with hooks and before-loads at several levels, in `fixture/`. The
// file that is written for them is there too, so the type checker reads it
// with the pages, which take their types from it.
describe("the fixture's routes", () => {
	const DIR = "src/vite/fixture/routes";
	// As an app has it: the renderer is a package.
	const PACKAGE = {
		name: "preact",
		server: "@bartokjs/preact/server",
		browser: "@bartokjs/preact/browser",
	};
	const FIXTURE = {
		root: "/app",
		file: "src/vite/fixture/routes.gen.ts",
		clientFile: "src/vite/fixture/routes.client.gen.ts",
		dir: DIR,
		source: "src/vite/fixture",
		runtime: "../../index.ts",
		clientRuntime: "../../entry-client.ts",
		// Without what a page needs in its document: those are imports that
		// the plugin answers, and no Vite with the plugin runs here.
		clientEntry: false as const,
		// What the fixture's app has before its pages.
		context: { module: "src/vite/fixture/shared.ts", export: "shared" },
	};
	// What a plugin has for the fixture's pages beside pages.
	const PLUGIN = "/app/src/vite/fixture/plugin.ts";
	const MODULES = {
		serverHooks: [{ module: PLUGIN, export: "hooks" }],
		serverRoutes: [{ module: PLUGIN, export: "routes" }],
		serverRender: [
			{ module: PLUGIN, export: "render", options: `{"mark":"plugged"}` },
		],
		clientHooks: [
			{ module: "/app/src/vite/fixture/plugin-browser.ts", export: "default" },
		],
		// The plugin's, and then the app's own.
		serverServices: [
			{ module: PLUGIN, export: "services" },
			{ module: "/app/src/vite/fixture/services-server.ts", export: "default" },
		],
		clientServices: [
			{ module: "/app/src/vite/fixture/plugin-browser.ts", export: "services" },
			{
				module: "/app/src/vite/fixture/services-browser.ts",
				export: "default",
			},
		],
	};

	it("are what the generator writes", async () => {
		const files = await readdir(DIR, { recursive: true });
		const code = generateRoutes(
			routesOf(files.map(normalizePath), DIR).map((route) => ({
				...route,
				layouts: route.layouts ?? [],
				renderer: PACKAGE,
				plugin: "test",
			})),
			(module) => exportsOf(readFileSync(module, "utf8"), module),
			FIXTURE,
			[],
			[],
			MODULES,
		);

		// Written again with `vitest -u`.
		await expect(code).toMatchFileSnapshot("./fixture/routes.gen.ts");

		const client = generateClientRoutes(
			routesOf(files.map(normalizePath), DIR).map((route) => ({
				...route,
				layouts: route.layouts ?? [],
				renderer: PACKAGE,
				plugin: "test",
			})),
			(module) => exportsOf(readFileSync(module, "utf8"), module),
			FIXTURE,
			MODULES,
		);
		await expect(client).toMatchFileSnapshot("./fixture/routes.client.gen.ts");
	});

	const asking = async () => {
		const { pages } = await import("./fixture/routes.gen.ts");
		const { shared } = await import("./fixture/shared.ts");
		const handle = createFetchHandler(
			bartok().use(shared).use(pages).createHandler(),
		);
		return (path: string, headers?: Record<string, string>) =>
			handle(new Request("http://localhost" + path, { headers }));
	};

	it("have what the app has before them in the context of every level, and require it of the app", async () => {
		const ask = await asking();
		const rest = await ask("/nowhere", { "x-tenant": "acme" });
		expect(rest.status).toBe(404);
		expect(rest.headers.get("x-for-tenant")).toBe("acme");

		const { pages } = await import("./fixture/routes.gen.ts");
		// @ts-expect-error The app has nothing of what the pages require.
		bartok().use(pages);
	});

	it("render a page inside its layouts", async () => {
		const ask = await asking();

		const home = await ask("/");
		expect(home.status).toBe(200);
		expect(await home.text()).toContain(
			`<div id="root" data-title="Fixture"><main>home</main></div>`,
		);

		// The before-load of the folder, then the hooks and the before-load
		// of the folder inside it, which reads what the first one gave.
		const org = await ask("/admin/acme", { "x-user": "ada" });
		expect(org.status).toBe(200);
		expect(await org.text()).toContain(
			`<div id="root" data-title="Org acme"><section id="org">ACME<main>ACME of ada in eu, 0</main></section></div>`,
		);
	});

	it("run a page's own hooks after those of its layouts", async () => {
		const ask = await asking();
		const member = await ask("/admin/acme/members/7", { "x-user": "ada" });
		expect(await member.text()).toContain(
			`<main>acme/7 stamped by ada at fixture</main>`,
		);
	});

	it("stop at a before-load that refuses or redirects", async () => {
		const ask = await asking();

		const denied = await ask("/admin/acme");
		expect(denied.status).toBe(401);
		expect(await denied.text()).toContain(
			`<div id="root" data-title="Fixture"><main id="denied">401 at fixture</main></div>`,
		);

		const gone = await ask("/admin/gone", { "x-user": "ada" });
		expect(gone.status).toBe(302);
		expect(gone.headers.get("location")).toBe("/");
	});

	it("give the data of a page by itself", async () => {
		const ask = await asking();

		const data = await ask("/_app/data/admin/acme/data.json", {
			"x-user": "ada",
		});
		expect(data.status).toBe(200);
		expect(parse(await data.text())).toEqual({
			pages: "dev",
			// The page's place in both files of routes.
			route: 1,
			params: { org: "acme" },
			data: [
				{},
				{},
				{ orgName: "ACME" },
				{ owner: "ada", region: "eu", since: new Date(0) },
			],
			common: { title: "Org acme" },
			// The page's load set it.
			setAt: { title: 3 },
		});

		// A page with nothing of the server has a data route when a layout
		// has hooks, which may answer for it.
		expect((await ask("/_app/data/data.json")).status).toBe(200);
	});

	it("have what a plugin has: its hooks before every level's, its route, and what it writes into a document", async () => {
		const ask = await asking();

		const ping = await ask("/plugin/ping");
		expect(ping.status).toBe(200);
		expect(await ping.text()).toBe("pong");

		// The plugin's function reads what its hooks made of what the app
		// has before the pages.
		const home = await ask("/", { "x-plugged": "1", "x-tenant": "acme" });
		const text = await home.text();
		expect(text).toContain(
			`<meta name="stamped" content="stamped for acme"><meta name="plugged" content="plugged for acme"></head>`,
		);
		expect(text).toContain(
			`<!--part 0--><div id="root"><div data-mark="plugged"><div id="root" data-title="Fixture"><main>home</main></div></div></div>`,
		);

		// The hooks are in the types of every level, from its before-load on.
		expectTypeOf<
			Levels["admin/layout"]["serverBeforeLoad"]["ctx"]["plugged"]
		>().toBeString();
		expectTypeOf<Levels["(home).page"]["ctx"]["plugged"]>().toBeString();
	});

	it("have the services of a request, the plugin's and then the app's own, which replaces the plugin's of the same name", async () => {
		const ask = await asking();
		// The plugin's is made of what its hooks added to the context, and
		// the app's of what the app has before the pages.
		const rest = await ask("/nowhere", { "x-tenant": "acme" });
		expect(rest.headers.get("x-services")).toBe("stamped for acme, acme");

		expectTypeOf<
			Levels["[...rest].page"]["serverLoad"]["services"]["tenant"]
		>().toEqualTypeOf<{ name: string }>();
		expectTypeOf<
			Levels["[...rest].page"]["serverLoad"]["services"]["onServer"]
		>().toEqualTypeOf<true>();
		expectTypeOf<
			Levels["admin/layout"]["serverBeforeLoad"]["services"]["stamp"]
		>().toBeString();
	});

	it("leave the rest of the paths to the last page", async () => {
		const ask = await asking();
		const missing = await ask("/nothing/here");
		expect(missing.status).toBe(404);
		expect(await missing.text()).toContain(
			`<main>nothing at /nothing/here of fixture</main>`,
		);
	});
});

describe("in Vite", () => {
	let root: string;

	const FILES: Record<string, string> = {
		"src/routes/layout.tsx": `export default function Layout() {}\n`,
		"src/routes/(home).page.tsx": `export default function Home() {}\n`,
		"src/routes/users/[id].page.tsx": [
			`export function serverLoad() {}`,
			`export const renderOptions = { stream: false };`,
			`export default function User() {}`,
		].join("\n"),
		"src/extra/about.tsx": `export default function About() {}\n`,
	};

	const generated = () => readFile(join(root, "src/routes.gen.ts"), "utf8");

	// Waits for the file to be what is expected of it.
	async function eventually(check: (code: string) => boolean) {
		const until = Date.now() + 10_000;
		for (;;) {
			const code = await generated();
			if (check(code)) return code;
			if (Date.now() > until) {
				throw new Error("The file did not change in time:\n" + code);
			}

			await new Promise((resolve) => setTimeout(resolve, 50));
		}
	}

	beforeAll(async () => {
		// The folder as Vite will name it, where the temporary one is a link.
		root = await realpath(await mkdtemp(join(tmpdir(), "playground-routes-")));
		for (const [name, content] of Object.entries(FILES)) {
			await mkdir(dirname(join(root, name)), { recursive: true });
			await writeFile(join(root, name), content);
		}
	});

	afterAll(async () => {
		await rm(root, { recursive: true, force: true });
	});

	it("writes the file from every plugin's pages, and tells each of them all", async () => {
		const heard: ResolvedRoute[][] = [];
		const extra: Plugin = {
			name: "extra-pages",
			api: {
				bartokPages: {
					routes: () => [{ pattern: "/about", page: "src/extra/about.tsx" }],
					routesResolved: (all: ResolvedRoute[]) => void heard.push(all),
				},
			},
		};

		await resolveConfig(
			{
				root,
				configFile: false,
				logLevel: "silent",
				plugins: [renderer(), extra, fsRoutes(), routes()],
			},
			"build",
		);

		const code = await generated();
		expect(code).toContain(`import * as l0 from "./routes/layout.tsx";`);
		expect(code).toContain(`page: () => import("./extra/about.tsx"),`);
		expect(code).toContain(`pattern: "/users/{id}",`);
		expect(code).toContain(`\t"users/[id].page": {`);
		// From outside the folder of pages.
		expect(code).toContain(`\t"src/extra/about": {`);

		expect(heard).toHaveLength(1);
		expect(
			heard[0]!.map((route) => [route.plugin, route.pattern, route.layouts]),
		).toEqual([
			["extra-pages", "/about", []],
			["bartok-pages:fs-routes", "/", ["src/routes/layout.tsx"]],
			["bartok-pages:fs-routes", "/users/{id}", ["src/routes/layout.tsx"]],
		]);
	});

	it("leaves a whole file when two servers write it at once", async () => {
		// As when Vite starts a server for a changed config while the one
		// that it is closing still writes: here the two have other pages, so
		// their files are of two lengths.
		const extra: Plugin = {
			name: "extra-pages",
			api: {
				bartokPages: {
					routes: () => [{ pattern: "/about", page: "src/extra/about.tsx" }],
				},
			},
		};
		const resolve = (plugins: Plugin[]) =>
			resolveConfig(
				{
					root,
					configFile: false,
					logLevel: "silent",
					plugins: [renderer(), ...plugins, fsRoutes(), routes()],
				},
				"build",
			);

		await resolve([]);
		const short = await generated();
		await resolve([extra]);
		const long = await generated();
		expect(long.length).toBeGreaterThan(short.length);

		for (let round = 0; round < 20; round++) {
			// Neither's file, so that both write.
			await writeFile(join(root, "src/routes.gen.ts"), "");
			await Promise.all([resolve([extra]), resolve([])]);
			const code = await generated();
			expect(code === short || code === long, code).toBe(true);
		}

		// What a file was written as before it took the file's place.
		expect(
			(await readdir(join(root, "src"))).filter((name) =>
				name.endsWith(".tmp"),
			),
		).toEqual([]);
	});

	it("writes what the plugins have beside pages into both files, in the order of the plugins", async () => {
		const first: Plugin = {
			name: "first-plugin",
			api: {
				bartokPages: {
					// A file of the plugin's own, by its whole path.
					serverHooks: join(root, "plugins/first/hooks.ts"),
					serverRender: {
						module: "@test/first/render",
						export: "render",
						options: { nonce: true, names: ["a"] },
					},
					clientHooks: { module: "@test/first/browser", options: null },
				} satisfies PagesApi,
			},
		};
		const second: Plugin = {
			name: "second-plugin",
			api: {
				bartokPages: {
					serverHooks: { module: "@test/second", export: "hooks" },
					serverRoutes: { module: "@test/second", export: "routes" },
					clientHooks: "@test/second/browser",
				} satisfies PagesApi,
			},
		};

		await resolveConfig(
			{
				root,
				configFile: false,
				logLevel: "silent",
				plugins: [renderer(), first, fsRoutes(), second, routes()],
			},
			"build",
		);

		const code = await generated();
		expect(code).toContain(
			[
				`import hooks0 from "../plugins/first/hooks.ts";`,
				`import { hooks as hooks1 } from "@test/second";`,
				`import { routes as routes0 } from "@test/second";`,
				`import { render as render0Of } from "@test/first/render";`,
				`const render0 = render0Of({"nonce":true,"names":["a"]});`,
			].join("\n"),
		);
		expect(code).toContain(`const base = chain().use(hooks0).use(hooks1);`);
		expect(code).toContain(
			`export const pages = plugin()\n\t.use(routes0)\n\t.use(reserved())`,
		);
		expect(code.match(/\t\t\trender: \[render0\],/g)).toHaveLength(2);

		const client = await readFile(
			join(root, "src/routes.client.gen.ts"),
			"utf8",
		);
		expect(client).toContain(
			[
				`import hooks0Of from "@test/first/browser";`,
				`import hooks1 from "@test/second/browser";`,
				`const hooks0 = hooks0Of(null);`,
			].join("\n"),
		);
		expect(client).toContain(
			`export const hooks = pluginHooks([hooks0, hooks1]);`,
		);
	});

	it("writes the app's own services after the plugins', by the module that each option names", async () => {
		const plugin: Plugin = {
			name: "services-plugin",
			api: {
				bartokPages: {
					serverServices: {
						module: "@test/db",
						export: "services",
						options: { pool: 4 },
					},
					clientServices: "@test/db/browser",
				} satisfies PagesApi,
			},
		};

		await resolveConfig(
			{
				root,
				configFile: false,
				logLevel: "silent",
				plugins: [
					renderer(),
					fsRoutes(),
					plugin,
					routes({
						// A path from Vite's root, and a named export.
						serverServices: "src/services.server.ts",
						clientServices: { module: "src/services.ts", export: "browser" },
					}),
				],
			},
			"build",
		);

		const code = await generated();
		expect(code).toContain(
			[
				`import { services as services0Of } from "@test/db";`,
				`import services1 from "./services.server.ts";`,
				`const services0 = services0Of({"pool":4});`,
				`import type clientServices0 from "@test/db/browser";`,
				`import type { browser as clientServices1 } from "./services.ts";`,
			].join("\n"),
		);
		expect(code).toContain(`const services = [services0, services1];`);

		const client = await readFile(
			join(root, "src/routes.client.gen.ts"),
			"utf8",
		);
		expect(client).toContain(
			[
				`import services0 from "@test/db/browser";`,
				`import { browser as services1 } from "./services.ts";`,
			].join("\n"),
		);
		expect(client).toContain(
			`export const services = browserServices([services0, services1]);`,
		);
	});

	it("refuses options of a plugin's module that are not JSON", async () => {
		await expect(
			resolveConfig(
				{
					root,
					configFile: false,
					logLevel: "silent",
					plugins: [
						renderer(),
						fsRoutes(),
						{
							name: "with-a-function",
							api: {
								bartokPages: {
									serverRender: { module: "@test/render", options: () => {} },
								},
							},
						},
						routes(),
					],
				},
				"build",
			),
		).rejects.toThrow(
			"with-a-function: the options of `serverRender` must be a value that JSON can represent, because they are written into the generated routes",
		);
	});

	describe("the plugins of a renderer, as one", () => {
		const given = (preamble?: string | ((config: unknown) => string)) => ({
			renderer: { ...PREACT, ...(preamble !== undefined && { preamble }) },
			package: "@test/preact",
		});
		const client = () =>
			readFile(join(root, "src/routes.client.gen.ts"), "utf8");

		it("write what the three plugins write, with the pages of files", async () => {
			await resolveConfig(
				{
					root,
					configFile: false,
					logLevel: "silent",
					plugins: [renderer(), fsRoutes(), routes()],
				},
				"build",
			);
			const [server, browser] = [await generated(), await client()];

			const config = await resolveConfig(
				{
					root,
					configFile: false,
					logLevel: "silent",
					plugins: [rendererPlugins(given())],
				},
				"build",
			);
			expect(await generated()).toBe(server);
			expect(await client()).toBe(browser);
			// The renderer's package is a part of what is built for the server.
			expect(config.ssr.noExternal).toEqual(
				expect.arrayContaining(["@test/preact", "@bartokjs/pages"]),
			);
		});

		it("name what the browser imports of the packages for Vite to pre-bundle at the start, when they are installed", () => {
			expect(
				preBundled(
					{
						renderer: { ...PREACT, browser: "@test/preact/browser" },
						package: "@test/preact",
					},
					"/app/node_modules/@bartokjs/pages/dist/vite.js",
				),
			).toEqual([
				"@test/preact",
				"@test/preact/browser",
				"@bartokjs/pages",
				"@bartokjs/pages/client",
			]);

			// A renderer of the app's own files, on this package alone.
			expect(
				preBundled(
					{
						renderer: { ...PREACT, browser: "C:\\app\\src\\browser.ts" },
						package: "@bartokjs/pages",
					},
					"C:\\app\\node_modules\\@bartokjs\\pages\\dist\\vite.js",
				),
			).toEqual(["@bartokjs/pages", "@bartokjs/pages/client"]);

			// Linked packages are the app's source to Vite, as they are here.
			expect(preBundled(given(), "/repo/packages/pages/dist/vite.js")).toEqual(
				[],
			);
		});

		it("pass on who renders a page, and leave the files out when told", async () => {
			await resolveConfig(
				{
					root,
					configFile: false,
					logLevel: "silent",
					plugins: [
						rendererPlugins(given(), {
							mode: (route) =>
								route.pattern === "/users/{id}" ? "none" : undefined,
						}),
					],
				},
				"build",
			);
			expect(await generated()).not.toContain(`pattern: "/users/{id}",`);
			expect(await generated()).toContain(`pattern: "/",`);

			await resolveConfig(
				{
					root,
					configFile: false,
					logLevel: "silent",
					plugins: [
						rendererPlugins(given(), { fsRoutes: false }),
						{
							name: "extra-pages",
							api: {
								bartokPages: {
									routes: () => [
										{ pattern: "/about", page: "src/extra/about.tsx" },
									],
								},
							},
						},
					],
				},
				"build",
			);
			expect(await generated()).toContain(`pattern: "/about",`);
			expect(await generated()).not.toContain(`pattern: "/",`);
		});

		it("ask a preamble that is a function, with Vite's config", async () => {
			const plugins = (preamble: Parameters<typeof given>[0]) => ({
				root,
				configFile: false as const,
				logLevel: "silent" as const,
				plugins: [
					{ name: "ui-library:refresh" },
					rendererPlugins(given(preamble)),
				],
			});

			await resolveConfig(
				plugins((config) =>
					(config as { plugins: Plugin[] }).plugins.some(
						(plugin) => plugin.name === "ui-library:refresh",
					)
						? "@test/ui/preamble"
						: "none",
				),
				"serve",
			);
			expect(await client()).toContain(`import "@test/ui/preamble";`);

			await resolveConfig(plugins(undefined), "serve");
			expect(await client()).not.toContain("preamble");
		});
	});

	describe("what an app with pages would write in its config every time", () => {
		const resolve = (config: InlineConfig = {}) =>
			resolveConfig(
				{
					root,
					configFile: false,
					logLevel: "silent",
					...config,
					plugins: [renderer(), fsRoutes(), routes(), config.plugins],
				},
				"build",
			);

		it("is there where the app wrote nothing of it", async () => {
			const config = await resolve();

			expect(config.appType).toBe("custom");
			expect(config.environments.client!.build.outDir).toBe("dist/client");
			expect(config.environments.ssr!.build.outDir).toBe("dist/server");
			expect(config.environments.client!.build.manifest).toBe(true);
			expect(config.environments.client!.build.assetsDir).toBe("_app/assets");
			expect(config.environments.ssr!.build.assetsDir).toBe("_app/assets");
			expect(config.environments.client!.build.rolldownOptions.input).toEqual({
				"entry.client": "/src/entry.client.tsx",
			});
			// The `public` folder is copied into the client's build alone.
			expect(config.environments.client!.build.copyPublicDir).toBe(true);
			expect(config.environments.ssr!.build.copyPublicDir).toBe(false);
			// The server's build has no input of the browser's.
			expect(
				config.environments.ssr!.build.rolldownOptions.input,
			).toBeUndefined();
		});

		it("has `vite build` build the client and the server, as with `--app`", async () => {
			// What `--app` sets, which makes a builder of every environment.
			expect((await resolve()).builder).toBeDefined();
			// The server alone is still the server alone.
			expect((await resolve({ build: { ssr: true } })).builder).toBeUndefined();

			const served = await resolveConfig(
				{
					root,
					configFile: false,
					logLevel: "silent",
					plugins: [renderer(), fsRoutes(), routes()],
				},
				"serve",
			);
			expect(served.builder).toBeUndefined();
		});

		it("says the command and the environment to the app's code", async () => {
			const built = await resolve();
			expect(built.environments.client!.define).toMatchObject({
				"import.meta.env.COMMAND": '"build"',
				"import.meta.env.ENVIRONMENT": '"client"',
			});
			expect(built.environments.ssr!.define).toMatchObject({
				"import.meta.env.COMMAND": '"build"',
				"import.meta.env.ENVIRONMENT": '"ssr"',
			});

			const served = await resolveConfig(
				{
					root,
					configFile: false,
					logLevel: "silent",
					plugins: [renderer(), fsRoutes(), routes()],
					environments: { edge: {} },
				},
				"serve",
			);
			expect(served.environments.edge!.define).toMatchObject({
				"import.meta.env.COMMAND": '"serve"',
				"import.meta.env.ENVIRONMENT": '"edge"',
			});
		});

		it("says the build to the server alone", async () => {
			const name = "import.meta.env.BARTOK_PAGES_BUILD_ID";
			for (const [command, value] of [
				["build", '"release"'],
				["serve", '"dev"'],
			] as const) {
				const config = await resolveConfig(
					{
						root,
						configFile: false,
						logLevel: "silent",
						plugins: [renderer(), fsRoutes(), routes({ buildId: "release" })],
					},
					command,
				);
				expect(config.environments.ssr!.define).toMatchObject({
					[name]: value,
				});
				expect(config.environments.client!.define).not.toHaveProperty([name]);
			}
		});

		it("says what a slash at the end of a page's path is for", async () => {
			const name = "import.meta.env.BARTOK_PAGES_TRAILING_SLASH";
			for (const [options, value] of [
				[{}, "null"],
				[{ trailingSlash: "redirect" }, '"redirect"'],
			] as const) {
				const config = await resolveConfig(
					{
						root,
						configFile: false,
						logLevel: "silent",
						plugins: [renderer(), fsRoutes(), routes(options)],
					},
					"build",
				);
				for (const environment of ["client", "ssr"]) {
					expect(config.environments[environment]!.define).toMatchObject({
						[name]: value,
					});
				}
			}
		});

		it("is what the app wrote where it wrote something", async () => {
			const config = await resolve({
				appType: "mpa",
				build: { assetsDir: "static" },
				environments: {
					client: {
						build: {
							outDir: "out/browser",
							rolldownOptions: { input: { main: "/src/main.ts" } },
						},
					},
					ssr: { build: { outDir: "out/server", copyPublicDir: true } },
				},
			});

			expect(config.appType).toBe("mpa");
			expect(config.environments.ssr!.build.copyPublicDir).toBe(true);
			expect(config.environments.client!.build.assetsDir).toBe("static");
			expect(config.environments.ssr!.build.assetsDir).toBe("static");
			expect(config.environments.client!.build.outDir).toBe("out/browser");
			expect(config.environments.ssr!.build.outDir).toBe("out/server");
			expect(config.environments.client!.build.rolldownOptions.input).toEqual({
				main: "/src/main.ts",
			});
		});

		it("leaves a folder that the app has for every build", async () => {
			const config = await resolve({ build: { outDir: "out" } });

			expect(config.environments.client!.build.outDir).toBe("out");
			expect(config.environments.ssr!.build.outDir).toBe("out");
		});

		it("has the browser's entry that the options name, and none for pages of the server alone", async () => {
			const withEntry = await resolveConfig(
				{
					root,
					configFile: false,
					logLevel: "silent",
					plugins: [
						renderer(),
						fsRoutes(),
						routes({ clientEntry: "src/browser/start.ts" }),
					],
				},
				"build",
			);
			expect(
				withEntry.environments.client!.build.rolldownOptions.input,
			).toEqual({ start: "/src/browser/start.ts" });

			const without = await resolveConfig(
				{
					root,
					configFile: false,
					logLevel: "silent",
					plugins: [renderer(), fsRoutes(), routes({ clientEntry: false })],
				},
				"build",
			);
			expect(
				without.environments.client!.build.rolldownOptions.input,
			).toBeUndefined();
		});
	});

	it("gives each page the renderer that it names, or the only one there is", async () => {
		const REACT = {
			name: "react",
			server: "@test/react/server",
			browser: "@test/react/browser",
		};
		const build = (plugins: (Plugin | Plugin[])[]) =>
			resolveConfig(
				{ root, configFile: false, logLevel: "silent", plugins },
				"build",
			);

		await expect(build([fsRoutes(), routes()])).rejects.toThrow(
			/^src\/routes\/\S+: no renderer was found\. A UI library's plugin provides one/,
		);
		await expect(
			build([renderer(), renderer(REACT), fsRoutes(), routes()]),
		).rejects.toThrow(
			/there is more than one renderer \("preact", "react"\), so each page must name its renderer/,
		);
		await expect(
			build([renderer(), fsRoutes({ renderer: "solid" }), routes()]),
		).rejects.toThrow(/unknown renderer "solid"\. Available: "preact"/);
		await expect(
			build([renderer(), renderer(), fsRoutes(), routes()]),
		).rejects.toThrow(
			/provides a renderer named "preact", and so does another/,
		);

		// A file is imported from where the written file is.
		const inRoot = { ...PREACT, server: join(root, "lib/preact.server.ts") };
		await build([renderer(inRoot), fsRoutes(), routes()]);
		expect(await generated()).toContain(
			`import { renderer as r0 } from "../lib/preact.server.ts";`,
		);

		await build([
			renderer(),
			renderer(REACT),
			fsRoutes({ renderer: "react" }),
			routes(),
		]);
		const code = await generated();
		expect(code).toContain(
			`import { renderer as r0 } from "@test/react/server";`,
		);
		expect(code).not.toContain("preact");
	});

	it("gives each page the mode that it is said to have, and leaves out a page of none", async () => {
		const seen: Route[] = [];
		const build = (mode: Parameters<typeof fsRoutes>[0] & object) =>
			resolveConfig(
				{
					root,
					configFile: false,
					logLevel: "silent",
					plugins: [renderer(), fsRoutes(mode), routes()],
				},
				"build",
			);

		await build({
			mode(route) {
				seen.push(route);
				if (route.pattern === "/") return "none";
				if (route.pattern === "/users/{id}") {
					return { mode: "client", data: true };
				}
			},
		});

		// What a page is known by when it is asked about.
		expect(seen).toEqual([
			{
				pattern: "/",
				page: "src/routes/(home).page.tsx",
				layouts: ["src/routes/layout.tsx"],
			},
			{
				pattern: "/users/{id}",
				page: "src/routes/users/[id].page.tsx",
				layouts: ["src/routes/layout.tsx"],
			},
		]);

		const code = await generated();
		expect(code).not.toContain("(home).page.tsx");
		expect(code).toContain(
			[
				`\t\t\tassets: [entry, al0, ap0],`,
				`\t\t\tmode: "client",`,
				`\t\t\tload: true,`,
			].join("\n"),
		);

		// The file is given all the same, as no page: a server function is
		// placed by the layouts of the folders, and those are known by it.
		const { api } = fsRoutes({
			mode: (route) => (route.pattern === "/" ? "none" : undefined),
		});
		expect(
			await (api as { bartokPages: PagesApi }).bartokPages.routes!({
				root,
			} as ResolvedConfig),
		).toContainEqual({
			pattern: "/",
			page: "src/routes/(home).page.tsx",
			layouts: ["src/routes/layout.tsx"],
			mode: "none",
		});

		await expect(build({ mode: () => "server" as never })).rejects.toThrow(
			/^src\/routes\/\S+: the mode "server" is not implemented yet\. A page's mode must be "hydrate", "client", or "none"/,
		);
		await expect(build({ mode: () => "spa" as never })).rejects.toThrow(
			/invalid mode "spa"/,
		);
		await expect(
			build({ mode: () => ({ mode: "hydrate", data: true }) }),
		).rejects.toThrow(/`data` only applies to a page whose mode is "client"/);
	});

	it("leaves the components out of the server's module of a level that the browser renders every page of", async () => {
		const files: Record<string, string> = {
			"src/routes/app/layout.tsx": [
				`import { chart } from "only-in-a-browser";`,
				`export const head = { title: "App" };`,
				`export function serverLoad() {}`,
				`export function clientBeforeLoad() { return { chart }; }`,
				`export function Boundary() { return chart; }`,
				`export default function AppLayout() { return chart; }`,
			].join("\n"),
			"src/routes/app/(app).page.tsx": [
				`import { chart } from "only-in-a-browser";`,
				`import { serverForm } from "@bartokjs/pages";`,
				`const save = serverForm(() => "saved");`,
				`export default function App() { return [chart, save]; }`,
			].join("\n"),
			"src/routes/stored.page.tsx": [
				`import { chart } from "only-in-a-browser";`,
				`export function serverLoad() { return { from: "server" }; }`,
				`export function clientLoad() { return { chart }; }`,
				`export default function Stored() { return null; }`,
			].join("\n"),
		};
		for (const [name, content] of Object.entries(files)) {
			await mkdir(dirname(join(root, name)), { recursive: true });
			await writeFile(join(root, name), content);
		}

		const server = await createServer({
			root,
			configFile: false,
			logLevel: "silent",
			appType: "custom",
			server: { middlewareMode: true, ws: false },
			optimizeDeps: { noDiscovery: true },
			plugins: [
				renderer(),
				fsRoutes({
					mode: (route) =>
						route.pattern.startsWith("/app") ? "client" : undefined,
				}),
				routes(),
				{
					name: "only-in-a-browser",
					resolveId: (id) => (id === "only-in-a-browser" ? "\0" + id : null),
					load: (id) =>
						id === "\0only-in-a-browser" ? `export const chart = 1;` : null,
				},
			],
		});

		try {
			const layout = "/src/routes/app/layout.tsx";
			const ssr = await server.environments.ssr.transformRequest(layout);
			expect(ssr?.code).not.toContain("only-in-a-browser");
			expect(ssr?.code).not.toContain("AppLayout");
			expect(ssr?.code).not.toContain("clientBeforeLoad");
			expect(ssr?.code).toContain("serverLoad");
			expect(ssr?.code).toContain("head");
			// That it has a boundary is still said.
			expect(ssr?.code).toMatch(/Boundary = null/);

			const page = await server.environments.ssr.transformRequest(
				"/src/routes/app/(app).page.tsx",
			);
			expect(page?.code).not.toContain("only-in-a-browser");
			expect(page?.code).not.toMatch(/Boundary/);
			// A server form that only the component used is the server's
			// all the same.
			expect(page?.code).toContain(`"saved"`);

			const browser = await server.environments.client.transformRequest(layout);
			expect(browser?.code).toContain("only-in-a-browser");
			expect(browser?.code).toContain("AppLayout");
			expect(browser?.code).toContain("clientBeforeLoad");
			expect(browser?.code).not.toContain("serverLoad");

			// The root layout has a page that the server renders.
			const outer = await server.environments.ssr.transformRequest(
				"/src/routes/layout.tsx",
			);
			expect(outer?.code).toContain("Layout");

			// A load of the browser is the browser's alone, with what only
			// it imported, whoever renders the page.
			const stored = "/src/routes/stored.page.tsx";
			const onServer = await server.environments.ssr.transformRequest(stored);
			expect(onServer?.code).toContain("serverLoad");
			expect(onServer?.code).not.toContain("clientLoad");
			expect(onServer?.code).not.toContain("only-in-a-browser");
			const inBrowser =
				await server.environments.client.transformRequest(stored);
			expect(inBrowser?.code).toContain("clientLoad");
			expect(inBrowser?.code).toContain("only-in-a-browser");
			expect(inBrowser?.code).not.toContain("serverLoad");
		} finally {
			await server.close();
			await rm(join(root, "src/routes/app"), { recursive: true });
			await rm(join(root, "src/routes/stored.page.tsx"));
		}
	});

	it("gives a mutation a route, and the browser what asks it at its path", async () => {
		const files: Record<string, string> = {
			"src/routes/orgs/[org]/layout.tsx": [
				`export function serverBeforeLoad() { return { member: true }; }`,
				`export default function Org() { return null; }`,
			].join("\n"),
			"src/routes/orgs/[org]/(org).page.tsx": [
				`import { Rename } from "./Rename.tsx";`,
				`export default function Page() { return Rename; }`,
			].join("\n"),
			"src/routes/orgs/[org]/Rename.tsx": [
				`import { serverMutation } from "@bartokjs/pages";`,
				`import { secret } from "only-on-the-server";`,
				`const rename = serverMutation(() => "renamed with " + secret);`,
				`export function Rename() { return rename; }`,
			].join("\n"),
		};
		for (const [name, content] of Object.entries(files)) {
			await mkdir(dirname(join(root, name)), { recursive: true });
			await writeFile(join(root, name), content);
		}

		const server = await createServer({
			root,
			configFile: false,
			logLevel: "silent",
			appType: "custom",
			server: { middlewareMode: true, ws: false },
			optimizeDeps: { noDiscovery: true },
			plugins: [
				renderer(),
				fsRoutes(),
				routes(),
				{
					// This app is in a folder of its own, with nothing installed.
					name: "stand-ins",
					resolveId: (id) =>
						id === "only-on-the-server" || id === "@bartokjs/pages/client"
							? "\0" + id
							: null,
					load: (id) =>
						id === "\0only-on-the-server"
							? `export const secret = 1;`
							: id === "\0@bartokjs/pages/client"
								? `export const mutation = () => {};`
								: null,
				},
			],
		});

		try {
			const id = formId(
				"src/routes/orgs/[org]/Rename.tsx",
				"rename",
				"mutation",
			);
			// Behind the folder's layout: after its before-load, under the
			// path that its pages share.
			expect(await generated()).toContain(
				[
					`\t.use(`,
					`\t\tmutations({`,
					`\t\t\tprefix: "/orgs/{org}",`,
					`\t\t\tchain: cl1,`,
					`\t\t\tload: {`,
					`\t\t\t\t// \`rename\` of src/routes/orgs/[org]/Rename.tsx`,
					`\t\t\t\t"${id}": () => import("./routes/orgs/[org]/Rename.tsx"),`,
					`\t\t\t},`,
					`\t\t}),`,
					`\t);`,
				].join("\n"),
			);

			const module = "/src/routes/orgs/[org]/Rename.tsx";
			const ssr = await server.environments.ssr.transformRequest(module);
			expect(ssr?.code).toContain(`"renamed with "`);
			expect(ssr?.code).toContain(`rename.id = "${id}"`);

			// With the one page that it is behind, by its place among the
			// routes: its path has a parameter, which is that page's.
			const browser = await server.environments.client.transformRequest(module);
			expect(browser?.code).toContain(
				`const rename = /* @__PURE__ */ __bartokPagesMutation("${id}", "/orgs/{org}", [1])`,
			);
			expect(browser?.code).toMatch(
				/import \{ mutation as __bartokPagesMutation \} from "[^"]*@bartokjs\/pages\/client"/,
			);
			expect(browser?.code).not.toContain("renamed with");
			expect(browser?.code).not.toContain("only-on-the-server");
			expect(browser?.code).not.toContain("serverMutation");

			await watching(server, join(root, "src/routes"));

			// A page comes before it: the place of its own is another, and
			// the browser's copy of its module is made again with that.
			await writeFile(
				join(root, "src/routes/earlier.page.tsx"),
				`export default function Earlier() { return null; }`,
			);
			await eventually((code) => code.includes("earlier.page.tsx"));
			const shifted = await server.environments.client.transformRequest(module);
			expect(shifted?.code).toContain(
				`const rename = /* @__PURE__ */ __bartokPagesMutation("${id}", "/orgs/{org}", [2])`,
			);

			// The folder's layout goes: the mutation is behind the root's,
			// at another path, and the copy is made again with that. No
			// parameter is above it now, so no page is said.
			await rm(join(root, "src/routes/orgs/[org]/layout.tsx"));
			await eventually((code) => code.includes(`\t\t\tprefix: "/",`));
			const moved = await server.environments.client.transformRequest(module);
			expect(moved?.code).toContain(
				`const rename = /* @__PURE__ */ __bartokPagesMutation("${id}", "/")`,
			);
		} finally {
			await server.close();
			await rm(join(root, "src/routes/orgs"), { recursive: true });
			await rm(join(root, "src/routes/earlier.page.tsx"), { force: true });
		}
	});

	it("gives each side the names alone of a file that is the other's, by its name", async () => {
		const files: Record<string, string> = {
			"src/lib/secret.server.ts": [
				`import { serverQuery } from "@bartokjs/pages";`,
				`import { secret } from "only-on-the-server";`,
				`export const KEY: string = "hunter2" + secret;`,
				`export const length = serverQuery(() => KEY.length);`,
			].join("\n"),
			"src/lib/widget.client.ts": [
				`export const WIDGET = "only-in-a-browser";`,
				`export default function width(): number { return window.innerWidth; }`,
			].join("\n"),
			// One that the app says is no such file, whatever its name.
			"src/lib/both.server.ts": `export const BOTH = "for-both-sides";`,
			// And a package's, whose names mean nothing here.
			"node_modules/a-package/package.json": `{ "name": "a-package", "type": "module" }`,
			"node_modules/a-package/index.server.js": `export const OF_A_PACKAGE = "a-package-is-left-alone";`,
			// A page is not one either: its exports say what is whose.
			"src/routes/named.server.page.tsx": [
				`export function serverLoad() { return {}; }`,
				`export default function Named() { return "a-page-is-left-alone"; }`,
			].join("\n"),
		};
		for (const [name, content] of Object.entries(files)) {
			await mkdir(dirname(join(root, name)), { recursive: true });
			await writeFile(join(root, name), content);
		}

		const server = await createServer({
			root,
			configFile: false,
			logLevel: "silent",
			appType: "custom",
			server: { middlewareMode: true, ws: false },
			optimizeDeps: { noDiscovery: true },
			plugins: [
				renderer(),
				fsRoutes(),
				routes({ serverOnly: { exclude: "src/lib/both.server.ts" } }),
				{
					name: "stand-ins",
					resolveId: (id) =>
						id === "only-on-the-server" || id === "@bartokjs/pages/client"
							? "\0" + id
							: null,
					load: (id) =>
						id === "\0only-on-the-server"
							? `export const secret = 1;`
							: id === "\0@bartokjs/pages/client"
								? `export const query = () => {};`
								: null,
				},
			],
		});

		try {
			const { client, ssr } = server.environments;
			const id = formId("src/lib/secret.server.ts", "length", "query");

			// The server's alone: the server has it as it is, with its query
			// named, and the written routes have the query.
			const secret = "/src/lib/secret.server.ts";
			const onServer = await ssr.transformRequest(secret);
			expect(onServer?.code).toContain("hunter2");
			expect(onServer?.code).toContain(`length.id = "${id}"`);
			expect(await generated()).toContain(
				`"${id}": () => import("./lib/secret.server.ts"),`,
			);

			// The browser has its names: nothing for what is the server's,
			// and what asks the server for the query.
			const inBrowser = await client.transformRequest(secret);
			expect(inBrowser?.code).not.toContain("hunter2");
			expect(inBrowser?.code).not.toContain("only-on-the-server");
			expect(inBrowser?.code).not.toContain("serverQuery");
			expect(inBrowser?.code).toContain(
				`/* @__PURE__ */ __bartokPagesQuery("${id}", "/")`,
			);
			expect(inBrowser?.code).toMatch(
				/export \{ __bartokPagesNothing as KEY, __bartokPagesMade1 as length \}/,
			);

			// The browser's alone, the other way.
			const widget = "/src/lib/widget.client.ts";
			expect((await client.transformRequest(widget))?.code).toContain(
				"only-in-a-browser",
			);
			const widgetOnServer = await ssr.transformRequest(widget);
			expect(widgetOnServer?.code).not.toContain("only-in-a-browser");
			expect(widgetOnServer?.code).not.toContain("innerWidth");
			expect(widgetOnServer?.code).toContain("__bartokPagesNothing");
			expect(widgetOnServer?.code).toContain("WIDGET");
			expect(widgetOnServer?.code).toContain("default");

			// What is left as it is, for both: the file that the app excepts,
			// a package's file, a page.
			for (const [module, text] of [
				["/src/lib/both.server.ts", "for-both-sides"],
				["/node_modules/a-package/index.server.js", "a-package-is-left-alone"],
				["/src/routes/named.server.page.tsx", "a-page-is-left-alone"],
			] as const) {
				expect((await client.transformRequest(module))?.code).toContain(text);
				expect((await ssr.transformRequest(module))?.code).toContain(text);
			}
		} finally {
			await server.close();
			await rm(join(root, "src/lib"), { recursive: true });
			await rm(join(root, "node_modules"), { recursive: true });
			await rm(join(root, "src/routes/named.server.page.tsx"));
		}
	});

	it("writes it again when a page comes, changes or goes, in development", async () => {
		const server = await createServer({
			root,
			configFile: false,
			logLevel: "silent",
			appType: "custom",
			server: { middlewareMode: true, ws: false },
			optimizeDeps: { noDiscovery: true },
			plugins: [renderer(), fsRoutes(), routes()],
		});

		try {
			expect(await generated()).not.toContain("/about");
			// The watcher has to have seen the folder before a file comes.
			await watching(server, join(root, "src/routes"));

			const page = join(root, "src/routes/new.page.tsx");
			await writeFile(page, `export default function New() {}\n`);
			await eventually((code) => code.includes(`pattern: "/new",`));
			// Without anything of the server.
			expect(await generated()).toMatch(
				/new\.page\.tsx"\),\n\t\t\tassets: .*\n\t\t\tdata: false/,
			);

			await changeable();
			await writeFile(
				page,
				`export function serverLoad() {}\nexport default function New() {}\n`,
			);
			await eventually(
				(code) =>
					!/new\.page\.tsx"\),\n\t\t\tassets: .*\n\t\t\tdata: false/.test(code),
			);

			await rm(page);
			await eventually((code) => !code.includes("/new"));
		} finally {
			await server.close();
		}
	});

	it("leaves what is the server's alone out of a level's module for the browser", async () => {
		const server = await createServer({
			root,
			configFile: false,
			logLevel: "silent",
			appType: "custom",
			server: { middlewareMode: true, ws: false },
			optimizeDeps: { noDiscovery: true },
			plugins: [renderer(), fsRoutes(), routes()],
		});

		try {
			const page = "/src/routes/users/[id].page.tsx";
			const browser = await server.environments.client.transformRequest(page);
			expect(browser?.code).toContain("User");
			expect(browser?.code).not.toContain("serverLoad");
			expect(browser?.code).not.toContain("renderOptions");

			const ssr = await server.environments.ssr.transformRequest(page);
			expect(ssr?.code).toContain("serverLoad");
			expect(ssr?.code).toContain("renderOptions");
		} finally {
			await server.close();
		}
	});

	it("tells the browser when a module that the server runs was edited, in development", async () => {
		const server = await createServer({
			root,
			configFile: false,
			logLevel: "silent",
			appType: "custom",
			server: { middlewareMode: true, ws: false },
			optimizeDeps: { noDiscovery: true },
			plugins: [renderer(), fsRoutes(), routes()],
		});
		// What the browser is sent.
		const sent: unknown[] = [];
		const { hot } = server.environments.client;
		hot.send = ((payload: unknown) =>
			void sent.push(payload)) as typeof hot.send;
		const told = () =>
			sent.filter(
				(payload) =>
					(payload as { event?: string }).event ===
					"bartok-pages:server-changed",
			);
		// A module that the server runs, and one that nobody has asked for.
		const used = join(root, "src/used.server-side.ts");
		const unused = join(root, "src/unused.server-side.ts");
		await writeFile(used, `export const answer = 1;\n`);
		await writeFile(unused, `export const answer = 1;\n`);

		try {
			await server.environments.ssr.transformRequest(
				"/src/used.server-side.ts",
			);
			await watching(server, join(root, "src"));

			await writeFile(unused, `export const answer = 2;\n`);
			await writeFile(used, `export const answer = 2;\n`);
			const until = Date.now() + 10_000;
			while (told().length === 0 && Date.now() < until) {
				await new Promise((resolve) => setTimeout(resolve, 20));
			}

			// Once, for the module that the server has, after Vite invalidated
			// it: the server's next answer is made with the edit.
			expect(told()).toEqual([
				{
					type: "custom",
					event: "bartok-pages:server-changed",
					data: { at: expect.any(Number) },
				},
			]);
			// The module graph has a file by its path with forward slashes.
			const [module] =
				server.environments.ssr.moduleGraph.getModulesByFile(
					normalizePath(used),
				) ?? [];
			expect(module?.transformResult).toBeNull();
		} finally {
			await server.close();
			await rm(used, { force: true });
			await rm(unused, { force: true });
		}
	});

	it("takes a page that a plugin compiles as its component alone, and refuses an export that the generated routes depend on", async () => {
		// What a plugin for a format of content does: a component as the
		// default export, and the file's own exports beside it.
		const content: Plugin = {
			name: "content",
			transform(code, id) {
				if (!id.endsWith(".mdx")) return;
				const own = code
					.split("\n")
					.filter((line) => line.startsWith("export "));
				return [...own, `export default function Content() {}`].join("\n");
			},
		};
		const files = {
			"src/routes/docs/layout.mdx": `# Around\n`,
			"src/routes/docs/(docs).page.mdx": `export const frontmatter = {};\n\n# Docs\n`,
			"src/routes/docs/titled.page.mdx": `export const head = { title: "Docs" };\n\n# Titled\n`,
			"src/routes/docs/loaded.layout.mdx": `export function serverLoad() {}\n\n# Loaded\n`,
		};
		await mkdir(join(root, "src/routes/docs"), { recursive: true });
		for (const [name, text] of Object.entries(files)) {
			await writeFile(join(root, name), text);
		}

		const server = await createServer({
			root,
			configFile: false,
			logLevel: "silent",
			appType: "custom",
			server: { middlewareMode: true, ws: false },
			optimizeDeps: { noDiscovery: true },
			plugins: [content, renderer(), fsRoutes(), routes()],
		});

		try {
			const code = await generated();
			expect(code).toContain(`import * as l1 from "./routes/docs/layout.mdx";`);
			expect(code).toContain(
				`page: () => import("./routes/docs/(docs).page.mdx"),`,
			);
			expect(code).toContain(`\t"docs/(docs).page": {`);
			// An app needs no declaration of the format for its types.
			expect(code).not.toMatch(/import type .*\.mdx"/);

			const { client, ssr } = server.environments;
			const page = "/src/routes/docs/(docs).page.mdx";
			expect((await client.transformRequest(page))?.code).toContain("Content");
			expect((await ssr.transformRequest(page))?.code).toContain("Content");
			expect(
				(await ssr.transformRequest("/src/routes/docs/layout.mdx"))?.code,
			).toContain("Content");

			for (const environment of [client, ssr]) {
				// A head is read from the module when a page is rendered, so
				// the generated routes need not know of it.
				expect(
					(
						await environment.transformRequest(
							"/src/routes/docs/titled.page.mdx",
						)
					)?.code,
				).toContain(`title: "Docs"`);
				await expect(
					environment.transformRequest("/src/routes/docs/loaded.layout.mdx"),
				).rejects.toThrow(
					"src/routes/docs/loaded.layout.mdx exports `serverLoad`, but no plugin reported the file's exports, so the generated routes only have its component. A layout that is not a .js, .jsx, .ts, or .tsx file requires a plugin with `api.bartokPages.levelExports` for this export: the plugin for .mdx files, or one of the app's own. Without one, rename the file so that it is not a layout, and export `serverLoad` from a layout file that also exports the component, as in `export { default } from \"./content.mdx\";`",
				);
			}
		} finally {
			await server.close();
		}

		// Without a plugin for the format.
		const bare = await createServer({
			root,
			configFile: false,
			logLevel: "silent",
			appType: "custom",
			server: { middlewareMode: true, ws: false },
			optimizeDeps: { noDiscovery: true },
			plugins: [renderer(), fsRoutes(), routes()],
		});
		try {
			await expect(
				bare.environments.client.transformRequest(
					"/src/routes/docs/(docs).page.mdx",
				),
			).rejects.toThrow(
				/^src\/routes\/docs\/\(docs\)\.page\.mdx was not compiled to JavaScript: [^/]*\. A page that is not a \.js, \.jsx, \.ts, or \.tsx file requires a plugin that compiles it: add the plugin for \.mdx files to the Vite config$/,
			);
		} finally {
			await bare.close();
			await rm(join(root, "src/routes/docs"), { recursive: true });
		}
	});

	it("writes the routes of a page that a plugin compiles by the exports that the plugin reports", async () => {
		// A format of content whose files can export what a page exports,
		// and the plugin that compiles it: what a file will export is known
		// from its text.
		const own = (code: string) =>
			code.split("\n").filter((line) => line.startsWith("export "));
		const asked: string[] = [];
		let reports = (file: string, source: string): string[] | undefined => [
			...exportsOf(own(source).join("\n"), file, "ts"),
		];
		const content: Plugin = {
			name: "content",
			api: {
				bartokPages: {
					levelExports(file, source) {
						asked.push(file);
						return file.endsWith(".mdx") ? reports(file, source) : undefined;
					},
				} satisfies PagesApi,
			},
			transform(code, id) {
				if (!id.endsWith(".mdx")) return;
				return [...own(code), `export default function Content() {}`].join(
					"\n",
				);
			},
		};
		const page = "src/routes/docs/(docs).page.mdx";
		const files = {
			"src/routes/docs/layout.mdx": [
				`export function serverBeforeLoad() { return { reader: "x" }; }`,
				`# Around`,
			].join("\n"),
			[page]: [
				`export const frontmatter = { title: "Docs" };`,
				`export const head = { title: frontmatter.title };`,
				`export function serverLoad() { return { words: 2 }; }`,
				`# Docs`,
			].join("\n"),
			"src/routes/docs/plain.page.mdx": `# Plain\n`,
		};
		await mkdir(join(root, "src/routes/docs"), { recursive: true });
		for (const [name, text] of Object.entries(files)) {
			await writeFile(join(root, name), text);
		}

		const server = await createServer({
			root,
			configFile: false,
			logLevel: "silent",
			appType: "custom",
			server: { middlewareMode: true, ws: false },
			optimizeDeps: { noDiscovery: true },
			plugins: [content, renderer(), fsRoutes(), routes()],
		});

		try {
			// Asked for the files that are no scripts alone.
			expect([...asked].sort()).toEqual(Object.keys(files).sort());

			const code = await generated();
			// The layout's before-load is in the chain, and the page's load in
			// its types: with a load, its module is imported for them.
			expect(code).toMatch(
				/const cl1 = .*\.beforeHandler\(serverBefore\(1, l1\.serverBeforeLoad\)\);/,
			);
			const name =
				/import type \* as (p\d+) from ".\/routes\/docs\/\(docs\)\.page\.mdx";/.exec(
					code,
				)?.[1];
			expect(name).toBeDefined();
			// An app's declaration of the format may not have the export: the
			// page is then typed without its data, and the app's type check
			// does not fail.
			expect(code).toContain(
				`DataOf<(typeof ${name} extends { serverLoad: infer Exported } ? Exported : undefined)>`,
			);
			// Without one, it is not: an app needs no declaration of the
			// format for such a page.
			expect(code).not.toMatch(/import type .*plain\.page\.mdx"/);
			// What is no export of a level is nothing to the routes.
			expect(code).not.toContain("frontmatter");
			// The browser requests the data of a page that has something on
			// the server.
			expect(
				await readFile(join(root, "src/routes.client.gen.ts"), "utf8"),
			).toContain(
				`page: () => import("./routes/docs/(docs).page.mdx"),\n\t\tdata: true,`,
			);

			// What was compiled is as reported, on both sides, and the
			// browser's copy has nothing of the server.
			const { client, ssr } = server.environments;
			expect((await ssr.transformRequest("/" + page))?.code).toContain(
				"words: 2",
			);
			const sent = (await client.transformRequest("/" + page))?.code;
			expect(sent).toContain("Content");
			expect(sent).toContain(`title: frontmatter.title`);
			expect(sent).not.toContain("serverLoad");

			// A plugin that reports fewer than the file has, and one that
			// reports more.
			for (const module of ssr.moduleGraph.getModulesByFile(
				normalizePath(join(root, page)),
			) ?? []) {
				ssr.moduleGraph.invalidateModule(module);
			}

			reports = () => ["head"];
			await expect(ssr.transformRequest("/" + page)).rejects.toThrow(
				'src/routes/docs/(docs).page.mdx exports `serverLoad` after it was compiled, but the `levelExports` of the plugin "content" did not return it for the file. `levelExports` must return every export of a page that the compiled module has',
			);
			reports = () => ["serverLoad", "clientLoad"];
			await expect(ssr.transformRequest("/" + page)).rejects.toThrow(
				'src/routes/docs/(docs).page.mdx has no export `clientLoad` after it was compiled, but the `levelExports` of the plugin "content" returned it for the file. `levelExports` must only return the exports that the compiled module has',
			);
		} finally {
			await server.close();
			await rm(join(root, "src/routes/docs"), { recursive: true });
		}
	});

	it("has a level say which module it is and give its next self, for the browser in development alone", async () => {
		const server = await createServer({
			root,
			configFile: false,
			logLevel: "silent",
			appType: "custom",
			server: { middlewareMode: true, ws: false },
			optimizeDeps: { noDiscovery: true },
			plugins: [renderer(), fsRoutes(), routes()],
		});

		try {
			const layout = await server.environments.client.transformRequest(
				"/src/routes/layout.tsx",
			);
			expect(layout?.code).toContain(
				`export const __bartokPagesModule = "src/routes/layout.tsx";`,
			);
			// By what Vite calls it, as a refresh of components is told.
			expect(layout?.code).toContain(
				`hot.levels.add(${JSON.stringify(join(root, "src/routes/layout.tsx").replaceAll("\\", "/"))});`,
			);
			expect(layout?.code).toMatch(/import\.meta\.hot\.accept\(\(next\) =>/);

			// Not what is no level, and not the server's.
			const other = await server.environments.client.transformRequest(
				"/src/extra/about.tsx",
			);
			expect(other?.code).toContain("About");
			expect(other?.code).not.toContain("__bartokPages");
			const ssr = await server.environments.ssr.transformRequest(
				"/src/routes/layout.tsx",
			);
			expect(ssr?.code).not.toContain("__bartokPages");
		} finally {
			await server.close();
		}
	});

	it("fails a build for an export that is not known, and starts development all the same", async () => {
		const page = join(root, "src/routes/wrong.page.tsx");
		await writeFile(
			page,
			`export function loader() {}\nexport default function Wrong() {}\n`,
		);

		try {
			const before = await generated();
			const inline = {
				root,
				configFile: false as const,
				logLevel: "silent" as const,
				plugins: [renderer(), fsRoutes(), routes()],
			};

			await expect(resolveConfig(inline, "build")).rejects.toThrow(
				"src/routes/wrong.page.tsx: a page cannot export `loader`. Did you mean `serverLoad`?",
			);

			await resolveConfig(
				{ ...inline, plugins: [renderer(), fsRoutes(), routes()] },
				"serve",
			);
			// The file of before is kept.
			expect(await generated()).toBe(before);
		} finally {
			await rm(page);
		}
	});
});
