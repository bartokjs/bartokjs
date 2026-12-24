import { resolve } from "node:path";
import { normalizePath } from "vite";
import { describe, expect, it } from "vitest";
import { formId, serverOnlyForBrowser } from "./server-forms.ts";
import { exportedNames, namesAlone, sideFilter } from "./sides.ts";

describe("whether a file is one side's alone", () => {
	// The root as Vite has it on this system: with a drive on Windows, where
	// a pattern is read against it.
	const ROOT = normalizePath(resolve("/app"));
	const serverOnly = (files?: Parameters<typeof sideFilter>[0]) => {
		const filter = sideFilter(files, "**/*.server.*", ROOT, `${ROOT}/src`);
		return (file: string) => filter(file.replace(/^\/app\//, `${ROOT}/`));
	};

	it("is said by its name, for a script of the app's source", () => {
		const filter = serverOnly();
		expect(filter("/app/src/lib/db.server.ts")).toBe(true);
		expect(filter("/app/src/db.server.tsx")).toBe(true);
		expect(filter("/app/src/lib/db.server.mjs")).toBe(true);
		expect(filter("/app/src/lib/db.ts")).toBe(false);
		// A folder is no name of a file: a folder of pages may be `server`.
		expect(filter("/app/src/routes/server/list.ts")).toBe(false);
		// What is no script is left to what makes something of it.
		expect(filter("/app/src/lib/table.server.css")).toBe(false);
		expect(filter("/app/src/lib/data.server.json")).toBe(false);
	});

	it("is never said of a file of a package, or of one outside the source", () => {
		const filter = serverOnly();
		expect(filter("/app/node_modules/pkg/dist/index.server.js")).toBe(false);
		expect(filter("/app/src/node_modules/pkg/index.server.js")).toBe(false);
		// A package that is a link is where it really is.
		expect(filter("/packages/pkg/src/index.server.ts")).toBe(false);
		expect(filter("/app/scripts/seed.server.ts")).toBe(false);
		expect(filter("/app/srcs/db.server.ts")).toBe(false);
	});

	it("has exceptions, other names, and can be turned off", () => {
		const but = serverOnly({ exclude: "src/lib/shared.server.ts" });
		expect(but("/app/src/lib/shared.server.ts")).toBe(false);
		expect(but("/app/src/lib/db.server.ts")).toBe(true);

		const folder = serverOnly({ include: ["**/*.server.*", "src/server/**"] });
		expect(folder("/app/src/server/db.ts")).toBe(true);
		expect(folder("/app/src/lib/db.server.ts")).toBe(true);
		expect(folder("/app/src/lib/db.ts")).toBe(false);
		// Still the source alone, whatever the pattern says.
		expect(
			serverOnly({ include: "**/*.server.*" })(
				"/app/node_modules/pkg/a.server.js",
			),
		).toBe(false);

		expect(serverOnly(false)("/app/src/lib/db.server.ts")).toBe(false);
	});
});

describe("the names that a module exports", () => {
	const names = (code: string) =>
		exportedNames(code, "m.js").map(({ exported, local }) =>
			local === exported ? exported : `${exported}<${local ?? ""}`,
		);

	it("are those of what it declares, lists, and has from elsewhere", () => {
		expect(
			names(
				[
					`import { x } from "./x.js";`,
					`export const a = 1, b = 2;`,
					`export function f() {}`,
					`export class C {}`,
					`const hidden = 3, q = 4;`,
					`export { q, hidden as shown, x as "a-b" };`,
					`export { y, z as w } from "./y.js";`,
					`export * as all from "./z.js";`,
					`export default function main() {}`,
				].join("\n"),
			),
		).toEqual([
			"a",
			"b",
			"f",
			"C",
			"q",
			"shown<hidden",
			"a-b<x",
			"y<",
			"w<",
			"all<",
			"default<main",
		]);
	});

	it("are those of a pattern's variables", () => {
		expect(
			names(`export const { a, b: [c, ...d], e = 1, ...rest } = make();`),
		).toEqual(["a", "c", "d", "e", "rest"]);
	});

	it("say what the default is, where it has a name", () => {
		expect(names(`const a = 1; export default a;`)).toEqual(["default<a"]);
		expect(names(`export default 1 + 1;`)).toEqual(["default<"]);
		expect(names(`export default class {}`)).toEqual(["default<"]);
	});

	it("leave types out, where there still are any", () => {
		expect(
			exportedNames(
				[
					`export type A = string;`,
					`export interface B {}`,
					`export type { C } from "./c.ts";`,
					`export { type D, e } from "./d.ts";`,
					`export const f = 1;`,
				].join("\n"),
				"m.ts",
				"ts",
			).map((name) => name.exported),
		).toEqual(["e", "f"]);
	});

	it("are not known of `export * from`, which is refused", () => {
		expect(() => names(`export * from "./all.js";`)).toThrow(
			"m.js: `export * from` is not allowed in a `.server` or a `.client` file",
		);
	});

	it("say where the syntax is wrong", () => {
		expect(() => names(`export const = 1;`)).toThrow(SyntaxError);
	});
});

describe("a module with the names of another and nothing of it", () => {
	it("has every name as nothing", () => {
		expect(namesAlone(["a", "default", "b-c", "a"], "Why.")).toBe(
			[
				`// Why.`,
				`const __bartokPagesNothing = undefined;`,
				`export { __bartokPagesNothing as a, __bartokPagesNothing as default, __bartokPagesNothing as "b-c" };`,
				``,
			].join("\n"),
		);
	});

	it("has nothing at all for a module without exports", () => {
		expect(namesAlone([], "Why.")).toBe(`// Why.\n`);
	});

	it("runs: an import of any of the names is one of `undefined`", async () => {
		const code = namesAlone(["a", "default", "b-c"], "Why.");
		const made = (await import(
			"data:text/javascript," + encodeURIComponent(code)
		)) as Record<string, unknown>;
		expect(Object.keys(made).sort()).toEqual(["a", "b-c", "default"]);
		expect(Object.values(made)).toEqual([undefined, undefined, undefined]);
	});
});

describe("a module of the server's alone, as the browser has it", () => {
	const FILE = "src/lib/projects.server.ts";
	const forBrowser = (code: string, under?: number[]) =>
		serverOnlyForBrowser(
			code,
			"/app/" + FILE,
			FILE,
			"@bartokjs/pages",
			"js",
			() => ({
				runtime: "@bartokjs/pages/client",
				prefix: "/orgs/{org}",
				...(under && { under }),
			}),
		);

	it("has nothing of it: not what it imports, and not what it says", () => {
		const made = forBrowser(
			[
				`import { connect } from "a-database";`,
				`const db = connect("postgres://user:hunter2@host/db");`,
				`export const KEY = "hunter2";`,
				`export function projectsOf(org) { return db.query(org); }`,
				`export default db;`,
			].join("\n"),
		);

		expect(made).not.toContain("hunter2");
		expect(made).not.toContain("a-database");
		expect(made).not.toContain("import");
		expect(made).toContain(
			`export { __bartokPagesNothing as KEY, __bartokPagesNothing as projectsOf, __bartokPagesNothing as default };`,
		);
	});

	it("has a mutation and a query as what asks the server, and a form as its name", () => {
		const made = forBrowser(
			[
				`import { serverForm, serverMutation, serverQuery } from "@bartokjs/pages";`,
				`import { db } from "./db.server.ts";`,
				`export function projectsOf(org) { return db.query(org); }`,
				`export const list = serverQuery((ctx) => projectsOf(ctx.params.org));`,
				`const add = serverMutation((ctx) => db.add(ctx.params.org));`,
				`export { add as addProject };`,
				`export const signOut = serverForm(() => db.signOut());`,
				// One that is not exported is nobody's to call from elsewhere.
				`const hidden = serverMutation(() => db.drop());`,
			].join("\n"),
			[3, 4],
		);

		expect(made).not.toContain("db");
		expect(made).not.toContain("serverQuery");
		expect(made).not.toContain("hidden");
		expect(made.split("\n")).toEqual([
			`// ${FILE} is the server's alone, as its name says: the browser has its names, and of what it is only what asks the server.`,
			`import { mutation as __bartokPagesMutation, query as __bartokPagesQuery } from "@bartokjs/pages/client";`,
			`const __bartokPagesMade1 = /* @__PURE__ */ __bartokPagesQuery(${JSON.stringify(formId(FILE, "list", "query"))}, "/orgs/{org}", [3,4]);`,
			`const __bartokPagesMade2 = /* @__PURE__ */ __bartokPagesMutation(${JSON.stringify(formId(FILE, "add", "mutation"))}, "/orgs/{org}", [3,4]);`,
			`const __bartokPagesMade3 = { id: ${JSON.stringify(formId(FILE, "signOut", "form"))} };`,
			`const __bartokPagesNothing = undefined;`,
			`export { __bartokPagesNothing as projectsOf, __bartokPagesMade1 as list, __bartokPagesMade2 as addProject, __bartokPagesMade3 as signOut };`,
			``,
		]);
	});

	it("asks for no place where nothing is called", () => {
		expect(
			serverOnlyForBrowser(
				`export const a = 1;`,
				"/app/" + FILE,
				FILE,
				"@bartokjs/pages",
				"js",
				() => {
					throw new Error("asked");
				},
			),
		).toContain("__bartokPagesNothing as a");
	});
});
