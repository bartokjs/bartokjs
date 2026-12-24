// Server forms, as the plugin sees them: where they are in a module, what
// the module is for the server and for the browser, and which the app has.
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FORMS_EXPORT as RUNTIME_FORMS_EXPORT } from "../server-form.ts";
import { removeExportsFrom } from "./remove-exports.ts";
import {
	generateRoutes,
	placeOfCall,
	type ResolvedRoute,
	type Route,
} from "./routes.ts";
import {
	findServerForms,
	formId,
	FORMS_EXPORT,
	GONE_EXPORT,
	isPastKeeping,
	isUsedIn,
	nameServerForms,
	serverFormScanner,
	stubServerForms,
} from "./server-forms.ts";

const RUNTIME = "@bartokjs/pages";

const PAGE = [
	`import { serverForm, redirect } from "@bartokjs/pages";`,
	`import { db } from "../db.server.ts";`,
	`import { NewProject } from "../schemas.ts";`,
	`import { Button } from "../Button.tsx";`,
	``,
	`const secret = db.connect();`,
	``,
	`const createProject = serverForm(NewProject, async (ctx, input) => {`,
	`	await secret.insert(input);`,
	`	return redirect("/projects");`,
	`});`,
	``,
	`export const rename = serverForm(async () => {});`,
	``,
	`export default function Page() {`,
	`	return [createProject, rename, NewProject, Button];`,
	`}`,
	``,
].join("\n");

describe("the server forms of a module", () => {
	it("are the consts at its top that the factory makes", () => {
		const found = findServerForms(PAGE, "page.js", RUNTIME);
		expect(found.map((form) => form.name)).toEqual(["createProject", "rename"]);
		expect(PAGE.slice(found[1]!.start, found[1]!.end)).toBe(
			"serverForm(async () => {})",
		);
	});

	it("are found under another name of the factory, and in TypeScript", () => {
		const code = [
			`import { serverForm as form, type ServerForm } from "@bartokjs/pages";`,
			`const add = form(async (ctx: Ctx, data: FormData) => {}) satisfies ServerForm;`,
		].join("\n");
		expect(findServerForms(code, "page.ts", RUNTIME)).toMatchObject([
			{ name: "add" },
		]);
	});

	it("are none where the factory is somebody else's, or only a type", () => {
		expect(
			findServerForms(
				`import { serverForm } from "other";\nconst add = serverForm(() => {});`,
				"page.js",
				RUNTIME,
			),
		).toEqual([]);
		expect(
			findServerForms(
				`import type { serverForm } from "@bartokjs/pages";\nlet x: typeof serverForm;`,
				"page.ts",
				RUNTIME,
			),
		).toEqual([]);
	});

	it.each([
		[
			"inside a function",
			`function Page() { const add = serverForm(() => {}); return add; }`,
		],
		["as a default export", `export default serverForm(() => {});`],
		["inside another call", `const add = wrap(serverForm(() => {}));`],
		[
			"a second time, somewhere",
			`const add = serverForm(() => {});\nlater(() => serverForm(() => {}));`,
		],
	])("refuses one that is made %s", (_name, code) => {
		expect(() =>
			findServerForms(
				`import { serverForm } from "@bartokjs/pages";\n${code}`,
				"src/page.js",
				RUNTIME,
			),
		).toThrow(
			/src\/page\.js: `serverForm\(\)` can only be called as the value of a `const`/,
		);
	});

	it("refuses one that is no const with a name", () => {
		expect(() =>
			findServerForms(
				`import { serverForm } from "@bartokjs/pages";\nlet add = serverForm(() => {});`,
				"src/page.js",
				RUNTIME,
			),
		).toThrow(/a server form must be assigned to a `const` with a name/);
	});
});

describe("the mutations of a module", () => {
	const MODULE = [
		`import { serverForm, serverMutation as mutation } from "@bartokjs/pages";`,
		`import { db } from "../db.server.ts";`,
		`import { Rename } from "../schemas.ts";`,
		``,
		`export const rename = mutation(Rename, (ctx, input) => db.rename(input));`,
		`const add = serverForm(async () => {});`,
		`const signOut = mutation(() => db.signOut());`,
		``,
		`export function Buttons() {`,
		`	return [rename, add, signOut];`,
		`}`,
		``,
	].join("\n");

	it("are found beside its server forms, each as what it is", () => {
		expect(findServerForms(MODULE, "buttons.js", RUNTIME)).toMatchObject([
			{ name: "rename", kind: "mutation" },
			{ name: "add", kind: "form" },
			{ name: "signOut", kind: "mutation" },
		]);
	});

	it("have other names than server forms that are called the same", () => {
		expect(formId("src/a.ts", "save", "mutation")).toMatch(/^[0-9a-f]{10}$/);
		expect(formId("src/a.ts", "save", "mutation")).not.toBe(
			formId("src/a.ts", "save"),
		);
		expect(formId("src/a.ts", "save", "form")).toBe(formId("src/a.ts", "save"));
	});

	it("are refused anywhere but at the top of a module", () => {
		expect(() =>
			findServerForms(
				[
					`import { serverMutation } from "@bartokjs/pages";`,
					`export function make() { return serverMutation(() => {}); }`,
				].join("\n"),
				"page.js",
				RUNTIME,
			),
		).toThrow(
			/`serverMutation\(\)` can only be called as the value of a `const`/,
		);
		expect(() =>
			findServerForms(
				[
					`import { serverMutation } from "@bartokjs/pages";`,
					`export let rename = serverMutation(() => {});`,
				].join("\n"),
				"page.js",
				RUNTIME,
			),
		).toThrow(/a mutation must be assigned to a `const` with a name/);
	});

	it("are named for the server as server forms are", () => {
		const { code } = nameServerForms(
			MODULE,
			"/app/src/buttons.js",
			"src/buttons.js",
			RUNTIME,
		)!;
		const rename = formId("src/buttons.js", "rename", "mutation");
		const add = formId("src/buttons.js", "add");
		const signOut = formId("src/buttons.js", "signOut", "mutation");
		expect(code.slice(MODULE.length)).toBe(
			[
				``,
				`rename.id = "${rename}";`,
				`add.id = "${add}";`,
				`signOut.id = "${signOut}";`,
				`export const ${FORMS_EXPORT} = { "${rename}": rename, "${add}": add, "${signOut}": signOut };`,
				``,
			].join("\n"),
		);
	});

	it("are what asks the server, in what the browser is given", () => {
		const stubbed = stubServerForms(
			MODULE,
			"/app/src/buttons.js",
			"src/buttons.js",
			RUNTIME,
			undefined,
			{
				runtime: "@bartokjs/pages/client",
				prefix: "/orgs/{org}",
				under: [2, 5],
			},
		)!;
		const { code } = removeExportsFrom(stubbed.code, "/app/src/buttons.js", {
			remove: [GONE_EXPORT],
		})!;

		// Nothing of the server is left: the functions, the schema that only
		// one of them used, and what they imported.
		expect(code).toBe(
			[
				``,
				`export const rename = /* @__PURE__ */ __bartokPagesMutation("${formId("src/buttons.js", "rename", "mutation")}", "/orgs/{org}", [2,5]);`,
				`const add = { id: "${formId("src/buttons.js", "add")}" };`,
				`const signOut = /* @__PURE__ */ __bartokPagesMutation("${formId("src/buttons.js", "signOut", "mutation")}", "/orgs/{org}", [2,5]);`,
				``,
				`export function Buttons() {`,
				`	return [rename, add, signOut];`,
				`}`,
				``,
				`import { mutation as __bartokPagesMutation } from "@bartokjs/pages/client";`,
				``,
			].join("\n"),
		);
	});

	it("are queries too, each with what asks for its kind", () => {
		const code = [
			`import { serverMutation, serverQuery } from "@bartokjs/pages";`,
			`import { db } from "../db.server.ts";`,
			`export const search = serverQuery((ctx) => db.search());`,
			`export const save = serverMutation((ctx) => db.save());`,
			`export const count = serverQuery((ctx) => db.count());`,
			``,
		].join("\n");

		expect(findServerForms(code, "data.js", RUNTIME)).toMatchObject([
			{ name: "search", kind: "query" },
			{ name: "save", kind: "mutation" },
			{ name: "count", kind: "query" },
		]);
		expect(formId("src/a.ts", "save", "query")).not.toBe(
			formId("src/a.ts", "save", "mutation"),
		);

		const stubbed = stubServerForms(
			code,
			"/app/src/data.js",
			"src/data.js",
			RUNTIME,
			undefined,
			{ runtime: "@bartokjs/pages/client", prefix: "/" },
		)!;
		const browser = removeExportsFrom(stubbed.code, "/app/src/data.js", {
			remove: [GONE_EXPORT],
		})!;
		expect(browser.code).toBe(
			[
				`export const search = /* @__PURE__ */ __bartokPagesQuery("${formId("src/data.js", "search", "query")}", "/");`,
				`export const save = /* @__PURE__ */ __bartokPagesMutation("${formId("src/data.js", "save", "mutation")}", "/");`,
				`export const count = /* @__PURE__ */ __bartokPagesQuery("${formId("src/data.js", "count", "query")}", "/");`,
				``,
				`import { mutation as __bartokPagesMutation, query as __bartokPagesQuery } from "@bartokjs/pages/client";`,
				``,
			].join("\n"),
		);

		// One kind brings only what asks for it.
		const one = stubServerForms(
			code.replace(/^export const save.*\n/m, ""),
			"/app/src/data.js",
			"src/data.js",
			RUNTIME,
		)!;
		expect(one.code).toContain(
			`import { query as __bartokPagesQuery } from "@bartokjs/pages/client";`,
		);

		expect(() =>
			findServerForms(
				[
					`import { serverQuery } from "@bartokjs/pages";`,
					`export default serverQuery(() => {});`,
				].join("\n"),
				"page.js",
				RUNTIME,
			),
		).toThrow(/`serverQuery\(\)` can only be called as the value of a `const`/);
	});

	it("bring nothing into a module that has server forms alone", () => {
		const { code } = stubServerForms(
			PAGE,
			"/app/src/page.js",
			"src/page.js",
			RUNTIME,
		)!;
		expect(code).not.toContain("__bartokPagesMutation");
	});
});

describe("the option `keepUntil`", () => {
	const kept = (options: string, call = "serverMutation(schema, () => {}") =>
		findServerForms(
			[
				`import { serverForm, serverMutation, serverQuery } from "@bartokjs/pages";`,
				`export const old = ${call}, ${options});`,
			].join("\n"),
			"src/old.ts",
			"@bartokjs/pages",
		).map((made) => made.keepUntil);

	it("is read from the call of every kind, with a schema or without", () => {
		const options = `{ keepUntil: "2027-01-31" }`;
		for (const call of [
			"serverForm(() => {}",
			"serverForm(schema, () => {}",
			"serverMutation(() => {}",
			"serverMutation(schema, () => {}",
			"serverQuery(() => {}",
			"serverQuery(schema, () => {}",
		]) {
			expect(kept(options, call)).toEqual(["2027-01-31"]);
		}
		expect(kept(`{ "keepUntil": ("2028-02-29" as const) }`)).toEqual([
			"2028-02-29",
		]);
		expect(kept(`{ keepValues: true }`, "serverForm(() => {}")).toEqual([
			undefined,
		]);
		// An object is no option where it is the schema.
		expect(kept(`() => {}`, `serverMutation({ keepUntil: "never" }`)).toEqual([
			undefined,
		]);
	});

	it.each([
		`"2027-02-30"`,
		`"2027-13-01"`,
		`"31.01.2027"`,
		`"2027-01-31T10:00:00Z"`,
		`""`,
		`true`,
		`DATE`,
		"`2027-01-31`",
	])("refuses %s", (value) => {
		expect(() => kept(`{ keepUntil: ${value} }`)).toThrow(
			'src/old.ts: `keepUntil` of `old` must be a date, written as a string literal: "YYYY-MM-DD"',
		);
	});

	it("is past when its day is over in UTC", () => {
		const made = {
			file: "src/old.ts",
			name: "old",
			kind: "mutation",
			id: "x",
		} as const;
		const past = (now: string, keepUntil?: string) =>
			isPastKeeping(
				{ ...made, ...(keepUntil && { keepUntil }) },
				Date.parse(now),
			);
		expect(past("2027-01-31T23:59:59.999Z", "2027-01-31")).toBe(false);
		expect(past("2027-02-01T00:00:00Z", "2027-01-31")).toBe(true);
		expect(past("2027-02-01T00:00:00Z")).toBe(false);
	});
});

describe("the option `id`", () => {
	const RUNTIME = "@bartokjs/pages";
	const code = (options: string) =>
		[
			`import { serverForm, serverMutation } from "${RUNTIME}";`,
			`export const save = serverMutation(() => {}, ${options});`,
			`export const send = serverForm(() => {}, { id: "send-it", keepValues: true });`,
		].join("\n");

	it("is the function's name on both sides, in the place of the hash", () => {
		const given = code(`{ id: "save_2" }`);
		const server = nameServerForms(given, "a.ts", "src/a.ts", RUNTIME)!.code;
		expect(server).toContain(`save.id = "save_2";`);
		expect(server).toContain(
			`export const ${FORMS_EXPORT} = { "save_2": save, "send-it": send };`,
		);

		const browser = stubServerForms(given, "a.ts", "src/a.ts", RUNTIME)!.code;
		expect(browser).toContain(`__bartokPagesMutation("save_2", "/")`);
		expect(browser).toContain(`send = { id: "send-it" }`);
	});

	it.each([`""`, `"a b"`, `"a/b"`, `"é"`, `ID`, `1`, "`a`"])(
		"refuses %s",
		(value) => {
			expect(() =>
				findServerForms(code(`{ id: ${value} }`), "src/a.ts", RUNTIME),
			).toThrow(
				'src/a.ts: `id` of `save` must be letters, digits, "-", and "_", written as a string literal',
			);
		},
	);

	it("is found in the browser's code where it is a string, and a hash anywhere", () => {
		const hash = { id: formId("src/a.ts", "save", "mutation") };
		expect(isUsedIn([`x("/_action=${hash.id}")`], hash)).toBe(true);

		const own = { id: "save", named: true } as const;
		expect(isUsedIn([`a.save(); const save = 1; "save it"`], own)).toBe(false);
		for (const quote of [`"`, `'`, "`"]) {
			expect(isUsedIn(["", `m(${quote}save${quote},"/")`], own)).toBe(true);
		}
	});
});

describe("the name of a server form", () => {
	it("is made of the module and the variable, and says neither", () => {
		const id = formId("src/routes/projects.page.tsx", "createProject");
		expect(id).toMatch(/^[0-9a-f]{10}$/);
		expect(formId("src/routes/projects.page.tsx", "createProject")).toBe(id);
		expect(formId("src/routes/projects.page.tsx", "rename")).not.toBe(id);
		expect(formId("src/routes/other.page.tsx", "createProject")).not.toBe(id);
	});
});

describe("a module with server forms, for the server", () => {
	it("has each of them named, and exports them by their names", () => {
		const { code } = nameServerForms(
			PAGE,
			"/app/src/page.js",
			"src/page.js",
			RUNTIME,
		)!;
		const create = formId("src/page.js", "createProject");
		const rename = formId("src/page.js", "rename");
		expect(code.startsWith(PAGE)).toBe(true);
		expect(code.slice(PAGE.length)).toBe(
			[
				``,
				`createProject.id = "${create}";`,
				`rename.id = "${rename}";`,
				`export const ${FORMS_EXPORT} = { "${create}": createProject, "${rename}": rename };`,
				``,
			].join("\n"),
		);
	});

	it("is the export that the runtime reads", () => {
		expect(FORMS_EXPORT).toBe(RUNTIME_FORMS_EXPORT);
	});

	it("is left alone without any", () => {
		expect(
			nameServerForms(`export const a = 1;`, "/app/a.js", "a.js", RUNTIME),
		).toBeUndefined();
	});
});

describe("a module with server forms, for the browser", () => {
	it("has their names, and nothing of what only they used", () => {
		const stubbed = stubServerForms(
			PAGE,
			"/app/src/page.js",
			"src/page.js",
			RUNTIME,
		)!;
		const { code } = removeExportsFrom(stubbed.code, "/app/src/page.js", {
			remove: [GONE_EXPORT],
		})!;

		expect(code).toBe(
			[
				`import { NewProject } from "../schemas.ts";`,
				`import { Button } from "../Button.tsx";`,
				``,
				``,
				`const createProject = { id: "${formId("src/page.js", "createProject")}" };`,
				``,
				`export const rename = { id: "${formId("src/page.js", "rename")}" };`,
				``,
				`export default function Page() {`,
				`	return [createProject, rename, NewProject, Button];`,
				`}`,
				``,
				``,
			].join("\n"),
		);
	});
});

describe("the server forms of an app", () => {
	let root: string;
	const write = async (name: string, content: string) => {
		await mkdir(dirname(join(root, name)), { recursive: true });
		await writeFile(join(root, name), content);
	};
	const FORM = (name: string) =>
		`import { serverForm } from "@bartokjs/pages";\nconst ${name} = serverForm(() => {});\n`;

	beforeAll(async () => {
		root = await realpath(await mkdtemp(join(tmpdir(), "pages-forms-")));
		await write("src/routes/(home).page.tsx", FORM("subscribe"));
		await write("src/components/SignOut.tsx", FORM("signOut"));
		await write("src/components/Plain.tsx", `export const a = 1;\n`);
		await write("src/node_modules/pkg/index.js", FORM("hidden"));
		await write("src/types.d.ts", FORM("declared"));
		await write("other/Outside.tsx", FORM("outside"));
	});

	afterAll(async () => {
		await rm(root, { recursive: true, force: true });
	});

	it("are those of the modules in the folder, in the order of their paths", () => {
		const { scan } = serverFormScanner(root, "src", RUNTIME);
		expect(scan()).toEqual([
			{
				file: "src/components/SignOut.tsx",
				name: "signOut",
				kind: "form",
				id: formId("src/components/SignOut.tsx", "signOut"),
			},
			{
				file: "src/routes/(home).page.tsx",
				name: "subscribe",
				kind: "form",
				id: formId("src/routes/(home).page.tsx", "subscribe"),
			},
		]);
	});

	it("are known to be others when a module has others", async () => {
		const scanner = serverFormScanner(root, "src", RUNTIME);
		scanner.scan();

		expect(scanner.stale("src/components/SignOut.tsx")).toBe(false);
		expect(scanner.stale("src/components/Plain.tsx")).toBe(false);
		expect(scanner.stale("other/Outside.tsx")).toBe(false);

		await write("src/components/Plain.tsx", FORM("added"));
		expect(scanner.stale("src/components/Plain.tsx")).toBe(true);
		// A server form that is a mutation now is another, of the same name.
		await write(
			"src/components/Plain.tsx",
			`import { serverMutation } from "@bartokjs/pages";\nconst added = serverMutation(() => {});\n`,
		);
		expect(scanner.stale("src/components/Plain.tsx")).toBe(true);
		scanner.scan();
		expect(scanner.stale("src/components/Plain.tsx")).toBe(false);
		await write("src/components/Plain.tsx", `const half = serverForm(`);
		expect(scanner.stale("src/components/Plain.tsx")).toBe(false);
		await write("src/components/Plain.tsx", `export const a = 1;\n`);

		expect(scanner.stale("src/components/Gone.tsx")).toBe(false);
	});

	it("are refused when two have the same `id`, of any kind and in any module", async () => {
		const made = (name: string, kind: string, id: string) =>
			`import { ${kind} } from "@bartokjs/pages";\nexport const ${name} = ${kind}(() => {}, { id: "${id}" });\n`;
		const { scan } = serverFormScanner(root, "src", RUNTIME);

		await write("src/one.ts", made("save", "serverMutation", "save-it"));
		await write("src/two.ts", made("keep", "serverQuery", "save-it"));
		expect(scan).toThrow(
			"`save` of src/one.ts and `keep` of src/two.ts would have the same ID on the server (save-it): give one of them another `id`",
		);

		// One that is the hash of another, too.
		await write(
			"src/two.ts",
			made("keep", "serverForm", formId("src/one.ts", "save", "mutation")),
		);
		await write("src/one.ts", made("save", "serverMutation", "save-it"));
		expect(scan).not.toThrow();
		await write(
			"src/one.ts",
			`import { serverMutation } from "@bartokjs/pages";\nexport const save = serverMutation(() => {});\n`,
		);
		expect(scan).toThrow(/would have the same ID .* another `id`$/);

		await write(
			"src/two.ts",
			made("a", "serverForm", "same") + made("b", "serverForm", "same"),
		);
		await write("src/one.ts", `export {};\n`);
		expect(scan).toThrow(
			"`a` of src/two.ts and `b` of src/two.ts would have the same ID",
		);

		await rm(join(root, "src/one.ts"));
		await rm(join(root, "src/two.ts"));
	});
});

describe("the written routes of an app with server forms", () => {
	const PREACT = {
		name: "preact",
		server: "/app/src/lib/preact/server.ts",
		browser: "/app/src/lib/preact/browser.ts",
	};
	const OPTIONS = {
		root: "/app",
		file: "src/routes.gen.ts",
		clientFile: "src/routes.client.gen.ts",
		dir: "src/routes",
		source: "src",
		runtime: "@bartokjs/pages",
		clientRuntime: "@bartokjs/pages/client",
		clientEntry: false as const,
	};
	const route = (
		pattern: string,
		page: string,
		layouts: string[],
	): ResolvedRoute => ({
		pattern,
		page,
		layouts,
		renderer: PREACT,
		plugin: "test",
	});
	const form = (file: string, name: string) => ({
		file,
		name,
		kind: "form" as const,
		id: formId(file, name),
	});

	it("give each page the ones that it is under the layouts of", () => {
		const signOut = form("src/components/SignOut.tsx", "signOut");
		const invite = form("src/routes/admin/Invite.tsx", "invite");
		const remove = form("src/routes/admin/users.page.tsx", "remove");
		const lone = form("src/routes/blog/Comment.tsx", "comment");

		const code = generateRoutes(
			[
				route("/", "src/routes/(home).page.tsx", ["src/routes/layout.tsx"]),
				route("/admin/users", "src/routes/admin/users.page.tsx", [
					"src/routes/layout.tsx",
					"src/routes/admin/layout.tsx",
				]),
				route("/admin/teams", "src/routes/admin/teams.page.tsx", [
					"src/routes/layout.tsx",
					"src/routes/admin/layout.tsx",
				]),
			],
			() => new Set(["default"]),
			OPTIONS,
			[signOut, invite, remove, lone],
		);

		// Outside the folder of the pages, and in a folder without a layout
		// of its own: under the root layout, as every page is.
		const everywhere = [
			`\t\t// \`signOut\` of src/components/SignOut.tsx`,
			`\t\t"${signOut.id}": () => import("./components/SignOut.tsx"),`,
		];
		const lonely = [
			`\t\t// \`comment\` of src/routes/blog/Comment.tsx`,
			`\t\t"${lone.id}": () => import("./routes/blog/Comment.tsx"),`,
		];
		const admin = [
			`\t\t// \`invite\` of src/routes/admin/Invite.tsx`,
			`\t\t"${invite.id}": () => import("./routes/admin/Invite.tsx"),`,
		];
		// Each runs behind the layouts above its module: the root's alone
		// (1), or the folder's too (2). A page's own has no number: it runs
		// behind everything that the page is.
		expect(code).toContain(
			[
				`const f0 = forms(`,
				`\t{`,
				...everywhere,
				...lonely,
				`\t},`,
				`\t{ "${signOut.id}": 1, "${lone.id}": 1 },`,
				`);`,
				// Teams comes before users: the order of the routes.
				`const f1 = forms(`,
				`\t{`,
				...everywhere,
				...admin,
				...lonely,
				`\t},`,
				`\t{ "${signOut.id}": 1, "${invite.id}": 2, "${lone.id}": 1 },`,
				`);`,
				// A page's own are that page's alone.
				`const f2 = forms(`,
				`\t{`,
				...everywhere,
				...admin,
				`\t\t// \`remove\` of src/routes/admin/users.page.tsx`,
				`\t\t"${remove.id}": () => import("./routes/admin/users.page.tsx"),`,
				...lonely,
				`\t},`,
				`\t{ "${signOut.id}": 1, "${invite.id}": 2, "${lone.id}": 1 },`,
				`);`,
			].join("\n"),
		);
		expect(code).toMatch(/pattern: "\/",[^}]*forms: f0,/);
		expect(code).toMatch(/pattern: "\/admin\/teams",[^}]*forms: f1,/);
		expect(code).toMatch(/pattern: "\/admin\/users",[^}]*forms: f2,/);
		expect(code).toMatch(/import \{\n\tforms,\n\tpage,/);
	});

	it("say nothing of them without any", () => {
		const code = generateRoutes(
			[route("/", "src/routes/(home).page.tsx", [])],
			() => new Set(["default"]),
			OPTIONS,
		);
		expect(code).not.toContain("forms");
		expect(code).not.toContain("mutations");
		expect(code).toContain(`/** The pages' routes, for the server. */`);
	});

	describe("and with mutations", () => {
		const mutation = (file: string, name: string) => ({
			file,
			name,
			kind: "mutation" as const,
			id: formId(file, name, "mutation"),
		});
		const ROUTES = [
			route("/", "src/routes/(home).page.tsx", ["src/routes/layout.tsx"]),
			route("/orgs/{org}", "src/routes/orgs/[org]/(org).page.tsx", [
				"src/routes/layout.tsx",
				"src/routes/orgs/[org]/layout.tsx",
			]),
			route(
				"/orgs/{org}/teams/{team}",
				"src/routes/orgs/[org]/teams/[team].page.tsx",
				["src/routes/layout.tsx", "src/routes/orgs/[org]/layout.tsx"],
			),
			route("/docs{+rest}", "src/routes/docs/[...rest].page.tsx", [
				"src/routes/layout.tsx",
			]),
			route("/plain", "src/routes/bare/plain.page.tsx", []),
		];
		const EXPORTS: Record<string, string[]> = {
			"src/routes/layout.tsx": ["default", "serverHooks"],
			"src/routes/orgs/[org]/layout.tsx": ["default", "serverBeforeLoad"],
			"src/routes/orgs/[org]/teams/[team].page.tsx": ["default", "serverHooks"],
		};
		const exportsOf = (module: string) =>
			new Set(EXPORTS[module] ?? ["default"]);

		it("say where each is: under the path of the layouts above it", () => {
			const at = (file: string) => placeOfCall(file, ROUTES, "src/routes");

			// Outside the folder of the pages: as one of that folder itself.
			expect(at("src/components/SignOut.tsx")).toEqual({
				layout: "src/routes/layout.tsx",
				prefix: "/",
			});
			// The innermost layout above it, with the path that its pages
			// share. That has a parameter, so the pages behind the layout
			// are said, each by its place among the routes as they are
			// ordered: the two of the folder.
			expect(at("src/routes/orgs/[org]/teams/Rename.tsx")).toEqual({
				layout: "src/routes/orgs/[org]/layout.tsx",
				prefix: "/orgs/{org}",
				under: [2, 3],
			});
			expect(at("src/routes/orgs/[org]/layout.tsx")).toEqual({
				layout: "src/routes/orgs/[org]/layout.tsx",
				prefix: "/orgs/{org}",
				under: [2, 3],
			});
			// A page's own: at the page's path, the rest of it too, and
			// behind that page alone.
			expect(at("src/routes/docs/[...rest].page.tsx")).toEqual({
				page: "src/routes/docs/[...rest].page.tsx",
				prefix: "/docs{+rest}",
				under: [1],
			});
			expect(at("src/routes/orgs/[org]/teams/[team].page.tsx")).toEqual({
				page: "src/routes/orgs/[org]/teams/[team].page.tsx",
				prefix: "/orgs/{org}/teams/{team}",
				under: [3],
			});
			// No layout above it, in an app where no page is without one...
			expect(placeOfCall("src/a.ts", [ROUTES[4]!], "src/routes")).toEqual({
				prefix: "/",
			});
		});

		it("give none to a file that is no page, or that is under a layout without a page", () => {
			const LEFT_OUT: Route[] = [
				{
					pattern: "/dev",
					page: "src/routes/dev/(dev).page.tsx",
					layouts: ["src/routes/layout.tsx", "src/routes/dev/layout.tsx"],
					mode: "none",
				},
				{
					pattern: "/orgs/{org}/debug",
					page: "src/routes/orgs/[org]/debug.page.tsx",
					layouts: [
						"src/routes/layout.tsx",
						"src/routes/orgs/[org]/layout.tsx",
					],
					mode: "none",
				},
			];
			const at = (file: string) =>
				placeOfCall(file, ROUTES, "src/routes", LEFT_OUT);

			// The file itself, and what is under the layout that it alone
			// had: not the root's layout, which other pages still have.
			expect(at("src/routes/dev/(dev).page.tsx")).toEqual({
				prefix: "/",
				gone: "src/routes/dev/(dev).page.tsx",
			});
			expect(at("src/routes/dev/tools/Reset.tsx")).toEqual({
				prefix: "/",
				gone: "src/routes/dev/layout.tsx",
			});
			expect(at("src/routes/dev/layout.tsx")).toEqual({
				prefix: "/",
				gone: "src/routes/dev/layout.tsx",
			});
			// A file of a folder whose layout other pages have: the file
			// alone, and what is beside it is where it was.
			expect(at("src/routes/orgs/[org]/debug.page.tsx")).toEqual({
				prefix: "/",
				gone: "src/routes/orgs/[org]/debug.page.tsx",
			});
			expect(at("src/routes/orgs/[org]/Invite.tsx")).toEqual({
				layout: "src/routes/orgs/[org]/layout.tsx",
				prefix: "/orgs/{org}",
				under: [2, 3],
			});
			expect(at("src/components/SignOut.tsx")).toEqual({
				layout: "src/routes/layout.tsx",
				prefix: "/",
			});

			const signOut = mutation("src/components/SignOut.tsx", "signOut");
			const send = form("src/components/Contact.tsx", "send");
			const reset = form("src/routes/dev/(dev).page.tsx", "reset");
			const seed = form("src/routes/dev/tools/Seed.tsx", "seed");
			const wipe = mutation("src/routes/dev/tools/Reset.tsx", "wipe");
			const code = generateRoutes(
				ROUTES,
				exportsOf,
				OPTIONS,
				[signOut, send, reset, seed, wipe],
				LEFT_OUT,
			);
			expect(code).toContain(signOut.id);
			expect(code).toContain(send.id);
			// Neither behind the root's layout, where they would be without
			// the files that are no pages.
			expect(code).not.toContain(reset.id);
			expect(code).not.toContain(seed.id);
			expect(code).not.toContain(wipe.id);
			expect(code).not.toContain("routes/dev/");
		});

		it("give each a route behind the chain of those layouts", () => {
			const signOut = mutation("src/components/SignOut.tsx", "signOut");
			const invite = mutation("src/routes/orgs/[org]/Invite.tsx", "invite");
			const rename = mutation(
				"src/routes/orgs/[org]/teams/Rename.tsx",
				"rename",
			);
			const leave = mutation(
				"src/routes/orgs/[org]/teams/[team].page.tsx",
				"leave",
			);
			const edit = mutation("src/routes/docs/[...rest].page.tsx", "edit");
			const send = form("src/components/Contact.tsx", "send");

			const code = generateRoutes(ROUTES, exportsOf, OPTIONS, [
				send,
				signOut,
				edit,
				invite,
				rename,
				leave,
			]);

			expect(code).toContain(
				[
					// Behind the root layout, which has hooks.
					`\t.use(`,
					`\t\tmutations({`,
					`\t\t\tprefix: "/",`,
					`\t\t\tchain: hl0,`,
					`\t\t\tload: {`,
					`\t\t\t\t// \`signOut\` of src/components/SignOut.tsx`,
					`\t\t\t\t"${signOut.id}": () => import("./components/SignOut.tsx"),`,
					`\t\t\t},`,
					`\t\t}),`,
					`\t)`,
					// A page's own, behind what the page is: here the root
					// layout too, at the page's own path.
					`\t.use(`,
					`\t\tmutations({`,
					`\t\t\tprefix: "/docs{+rest}",`,
					`\t\t\tchain: hl0,`,
					`\t\t\tload: {`,
					`\t\t\t\t// \`edit\` of src/routes/docs/[...rest].page.tsx`,
					`\t\t\t\t"${edit.id}": () => import("./routes/docs/[...rest].page.tsx"),`,
					`\t\t\t},`,
					`\t\t}),`,
					`\t)`,
					// Those of a folder and of a folder inside it without a
					// layout of its own, together: after the before-load.
					`\t.use(`,
					`\t\tmutations({`,
					`\t\t\tprefix: "/orgs/{org}",`,
					`\t\t\tchain: cl1,`,
					`\t\t\tload: {`,
					`\t\t\t\t// \`invite\` of src/routes/orgs/[org]/Invite.tsx`,
					`\t\t\t\t"${invite.id}": () => import("./routes/orgs/[org]/Invite.tsx"),`,
					`\t\t\t\t// \`rename\` of src/routes/orgs/[org]/teams/Rename.tsx`,
					`\t\t\t\t"${rename.id}": () => import("./routes/orgs/[org]/teams/Rename.tsx"),`,
					`\t\t\t},`,
					`\t\t}),`,
					`\t)`,
					// A page with hooks of its own: behind those as well.
					`\t.use(`,
					`\t\tmutations({`,
					`\t\t\tprefix: "/orgs/{org}/teams/{team}",`,
					`\t\t\tchain: hp3,`,
					`\t\t\tload: {`,
					`\t\t\t\t// \`leave\` of src/routes/orgs/[org]/teams/[team].page.tsx`,
					`\t\t\t\t"${leave.id}": () => import("./routes/orgs/[org]/teams/[team].page.tsx"),`,
					`\t\t\t},`,
					`\t\t}),`,
					`\t);`,
				].join("\n"),
			);
			expect(code).toMatch(
				/\tfurther,\n\tmutations,\n\tpage,|\tforms,\n\tmutations,\n\tpage,/,
			);
			expect(code).toContain(
				` * The pages' routes, for the server, and the routes of the server functions`,
			);
			// A mutation is in no page's table of forms.
			expect(code).toContain(`"${send.id}": () => import`);
			expect(code).not.toMatch(new RegExp(`"${signOut.id}": \\d`));
		});

		it("give a query a route of its own kind, behind the same", () => {
			const query = (file: string, name: string) => ({
				file,
				name,
				kind: "query" as const,
				id: formId(file, name, "query"),
			});
			const search = query("src/routes/orgs/[org]/Search.tsx", "search");
			const count = query("src/routes/orgs/[org]/Search.tsx", "count");
			const invite = mutation("src/routes/orgs/[org]/Invite.tsx", "invite");

			const code = generateRoutes(ROUTES, exportsOf, OPTIONS, [
				invite,
				count,
				search,
			]);
			expect(code).toContain(
				[
					`\t.use(`,
					`\t\tmutations({`,
					`\t\t\tprefix: "/orgs/{org}",`,
					`\t\t\tchain: cl1,`,
					`\t\t\tload: {`,
					`\t\t\t\t// \`invite\` of src/routes/orgs/[org]/Invite.tsx`,
					`\t\t\t\t"${invite.id}": () => import("./routes/orgs/[org]/Invite.tsx"),`,
					`\t\t\t},`,
					`\t\t}),`,
					`\t)`,
					`\t.use(`,
					`\t\tqueries({`,
					`\t\t\tprefix: "/orgs/{org}",`,
					`\t\t\tchain: cl1,`,
					`\t\t\tload: {`,
					`\t\t\t\t// \`count\` of src/routes/orgs/[org]/Search.tsx`,
					`\t\t\t\t"${count.id}": () => import("./routes/orgs/[org]/Search.tsx"),`,
					`\t\t\t\t// \`search\` of src/routes/orgs/[org]/Search.tsx`,
					`\t\t\t\t"${search.id}": () => import("./routes/orgs/[org]/Search.tsx"),`,
					`\t\t\t},`,
					`\t\t}),`,
					`\t);`,
				].join("\n"),
			);
			expect(code).toMatch(/\tmutations,\n\tpage,\n\tqueries,\n/);
		});

		it("take a query in the module of a page whose path has a rest", () => {
			const file = "src/routes/docs/[...rest].page.tsx";
			expect(
				generateRoutes(ROUTES, exportsOf, OPTIONS, [
					{ file, name: "search", kind: "query", id: "0123456789" },
				]),
			).toContain(`prefix: "/docs{+rest}",`);
		});

		it("give one behind no layout a route without a chain", () => {
			const signOut = mutation("src/SignOut.tsx", "signOut");
			const code = generateRoutes([ROUTES[4]!], exportsOf, OPTIONS, [signOut]);

			expect(code).toContain(
				[
					`\t.use(`,
					`\t\tmutations({`,
					`\t\t\tprefix: "/",`,
					`\t\t\tload: {`,
					`\t\t\t\t// \`signOut\` of src/SignOut.tsx`,
					`\t\t\t\t"${signOut.id}": () => import("./SignOut.tsx"),`,
					`\t\t\t},`,
					`\t\t}),`,
					`\t);`,
				].join("\n"),
			);
		});
	});
});
