// Server forms, as the plugin sees them: where they are in a module, what
// the module is for the server and for the browser, and which the app has.
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FORMS_EXPORT as RUNTIME_FORMS_EXPORT } from "../server-form.ts";
import { removeExportsFrom } from "./remove-exports.ts";
import { generateRoutes, type ResolvedRoute } from "./routes.ts";
import {
	findServerForms,
	formId,
	FORMS_EXPORT,
	GONE_EXPORT,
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
		).toThrow(/src\/page\.js: `serverForm\(\)` makes the value of a `const`/);
	});

	it("refuses one that is no const with a name", () => {
		expect(() =>
			findServerForms(
				`import { serverForm } from "@bartokjs/pages";\nlet add = serverForm(() => {});`,
				"src/page.js",
				RUNTIME,
			),
		).toThrow(/a server form is the value of a `const` with a name/);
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
				id: formId("src/components/SignOut.tsx", "signOut"),
			},
			{
				file: "src/routes/(home).page.tsx",
				name: "subscribe",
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
		await write("src/components/Plain.tsx", `const half = serverForm(`);
		expect(scanner.stale("src/components/Plain.tsx")).toBe(false);
		await write("src/components/Plain.tsx", `export const a = 1;\n`);

		expect(scanner.stale("src/components/Gone.tsx")).toBe(false);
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
	});
});
