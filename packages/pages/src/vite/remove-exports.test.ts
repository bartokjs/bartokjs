import { describe, expect, it } from "vitest";
import { removeExportsFrom, type ExportSelection } from "./remove-exports.ts";

// What is left of the code, without its empty lines.
function left(
	code: string,
	selection: ExportSelection,
	lang?: "js" | "jsx" | "ts" | "tsx",
): string | undefined {
	return removeExportsFrom(code, "module.js", selection, lang)
		?.code.replace(/\n\s*\n/g, "\n")
		.trim();
}

const lines = (...all: string[]) => all.join("\n");

const PAGE = lines(
	`import { db } from "./db.server";`,
	`import { useState } from "preact/hooks";`,
	``,
	`export async function load() {`,
	`	return db.all();`,
	`}`,
	``,
	`export default function Page() {`,
	`	return useState(0);`,
	`}`,
);

const PAGE_ALONE = lines(
	`import { useState } from "preact/hooks";`,
	`export default function Page() {`,
	`	return useState(0);`,
	`}`,
);

describe("an export that is removed", () => {
	it("goes with the import that only it used", () => {
		expect(left(PAGE, { remove: ["load"] })).toBe(PAGE_ALONE);
	});

	it("is every one but those that are kept, said the other way", () => {
		expect(left(PAGE, { keep: ["default"] })).toBe(PAGE_ALONE);
		expect(left(PAGE, { keep: ["load"] })).toBe(
			lines(
				`import { db } from "./db.server";`,
				`export async function load() {`,
				`	return db.all();`,
				`}`,
			),
		);
	});

	it("is a variable, a class, or a default that is an expression", () => {
		const code = lines(
			`import a from "a";`,
			`import b from "b";`,
			`import c from "c";`,
			`import d from "d";`,
			`export const one = () => a, two = b;`,
			`export class Three { c = c; }`,
			`export default [d];`,
			`export const four = 4;`,
		);
		expect(left(code, { keep: ["four"] })).toBe(`export const four = 4;`);
		expect(left(code, { remove: ["one", "default"] })).toBe(
			lines(
				`import b from "b";`,
				`import c from "c";`,
				`export const two = b;`,
				`export class Three { c = c; }`,
				`export const four = 4;`,
			),
		);
	});

	it("is a default without a name", () => {
		expect(
			left(`export default async function () {}\nexport const a = 1;`, {
				remove: ["default"],
			}),
		).toBe(`export const a = 1;`);
		expect(
			left(`export default class {}\nexport const a = 1;`, { keep: ["a"] }),
		).toBe(`export const a = 1;`);
	});

	it("is a name in a list, by the name that it is exported under", () => {
		const code = lines(
			`import { x } from "x";`,
			`const a = x, b = 2;`,
			`const c = 3;`,
			`export { a, b as second, c as "third one", c as default };`,
		);
		expect(left(code, { remove: ["a", "third one"] })).toBe(
			lines(
				`const b = 2;`,
				`const c = 3;`,
				`export { b as second, c as default };`,
			),
		);
		expect(left(code, { remove: ["b"] })).toBeUndefined();
		expect(left(code, { keep: [] })).toBe("");
	});

	it("is a name in a list that comes from another module", () => {
		const code = lines(
			`export { load, meta as info } from "./page.server";`,
			`export { default } from "./Page";`,
			`export * as api from "./api";`,
		);
		expect(left(code, { remove: ["load"] })).toBe(
			lines(
				`export { meta as info } from "./page.server";`,
				`export { default } from "./Page";`,
				`export * as api from "./api";`,
			),
		);
		expect(left(code, { remove: ["load", "info", "api"] })).toBe(
			`export { default } from "./Page";`,
		);
	});

	it("is not `export *`, which has no names, unless names are kept", () => {
		const code = lines(`export * from "./all";`, `export const a = 1;`);
		expect(left(code, { remove: ["a"] })).toBe(`export * from "./all";`);
		expect(left(code, { keep: ["a"] })).toBe(`export const a = 1;`);
	});

	it("leaves the module as it is when there is none of that name", () => {
		expect(left(PAGE, { remove: ["action"] })).toBeUndefined();
		expect(left(PAGE, { keep: ["load", "default"] })).toBeUndefined();
		expect(left(`const a = 1;`, { keep: [] })).toBeUndefined();
	});
});

describe("what only a removed export used", () => {
	it("goes with it, through whatever is between them", () => {
		const code = lines(
			`import { connect } from "db";`,
			`import { format } from "./format";`,
			`const db = connect();`,
			`const table = "notes";`,
			`class Notes { all() { return db.from(table); } }`,
			`function rows() { return new Notes().all(); }`,
			`export const load = () => rows().map(format);`,
			`export const title = "Notes";`,
		);
		expect(left(code, { remove: ["load"] })).toBe(
			`export const title = "Notes";`,
		);
	});

	it("goes also when the parts use one another", () => {
		const code = lines(
			`import { limit } from "./limit";`,
			`function even(n) { return n === 0 || odd(n - 1); }`,
			`function odd(n) { return n !== 0 && even(n - 1); }`,
			`function again(n) { return n > limit ? n : again(n + 1); }`,
			`export const load = () => even(again(0));`,
			`export const a = 1;`,
		);
		expect(left(code, { remove: ["load"] })).toBe(`export const a = 1;`);
	});

	it("stays when something else uses it too", () => {
		const code = lines(
			`import { a, b as c, d } from "x";`,
			`import whole, * as all from "y";`,
			`import other, { e } from "z" with { type: "json" };`,
			`const shared = a + 1;`,
			`export const load = () => [shared, c, all, other, d];`,
			`export const page = () => [shared, whole, e, d];`,
		);
		expect(left(code, { remove: ["load"] })).toBe(
			lines(
				`import { a, d } from "x";`,
				`import whole from "y";`,
				`import { e } from "z" with { type: "json" };`,
				`const shared = a + 1;`,
				`export const page = () => [shared, whole, e, d];`,
			),
		);
	});

	it("stays when a statement at the top uses it", () => {
		const code = lines(
			`import { register } from "./registry";`,
			`const cache = new Map();`,
			`register(cache);`,
			`export const load = () => cache;`,
		);
		expect(left(code, { remove: ["load"] })).toBe(
			lines(
				`import { register } from "./registry";`,
				`const cache = new Map();`,
				`register(cache);`,
			),
		);
	});

	it("is told from another of its name in a function", () => {
		const code = lines(
			`import { db } from "./db.server";`,
			`import { log } from "./log";`,
			`export const load = () => db;`,
			`export function Page(log) {`,
			`	const db = 1;`,
			`	return [db, log, (db) => db];`,
			`}`,
		);
		expect(left(code, { remove: ["load"] })).toBe(
			lines(
				`import { log } from "./log";`,
				`export function Page(log) {`,
				`	const db = 1;`,
				`	return [db, log, (db) => db];`,
				`}`,
			),
		);

		// And the other way round: the name inside does not keep it.
		expect(left(code, { remove: ["Page"] })).toBe(
			lines(
				`import { db } from "./db.server";`,
				`import { log } from "./log";`,
				`export const load = () => db;`,
			),
		);
	});

	it("is a variable that the export wrote to", () => {
		const code = lines(
			`let count = 0;`,
			`export function load() { count++; }`,
			`export const a = 1;`,
		);
		expect(left(code, { remove: ["load"] })).toBe(`export const a = 1;`);
	});
});

describe("what stays", () => {
	it("is what nothing used before, as it was", () => {
		const code = lines(
			`import "./page.css";`,
			`import { unused } from "./unused";`,
			`const started = performance.now();`,
			`function nobody() {}`,
			`export const load = 1;`,
		);
		expect(left(code, { remove: ["load"] })).toBe(
			lines(
				`import "./page.css";`,
				`import { unused } from "./unused";`,
				`const started = performance.now();`,
				`function nobody() {}`,
			),
		);
	});

	it("is what is still used, without its export", () => {
		const code = lines(
			`export function load() { return 1; }`,
			`export const limit = 10, size = limit * 2;`,
			`export default function Page() { return [load, size]; }`,
			`export const again = Page;`,
		);
		expect(left(code, { remove: ["load", "limit"] })).toBe(
			lines(
				`function load() { return 1; }`,
				`const limit = 10;`,
				`export const size = limit * 2;`,
				`export default function Page() { return [load, size]; }`,
				`export const again = Page;`,
			),
		);
		expect(left(code, { keep: ["again"] })).toBe(
			lines(
				`function load() { return 1; }`,
				`const limit = 10, size = limit * 2;`,
				`function Page() { return [load, size]; }`,
				`export const again = Page;`,
			),
		);
	});
});

describe("a pattern", () => {
	it("goes when all of its names go", () => {
		const code = lines(
			`import { settings } from "./settings";`,
			`export const { a, b: [c, ...d], ...e } = settings;`,
			`export const f = 1;`,
		);
		expect(left(code, { keep: ["f"] })).toBe(`export const f = 1;`);
		expect(left(code, { remove: ["f"] })).toBe(
			lines(
				`import { settings } from "./settings";`,
				`export const { a, b: [c, ...d], ...e } = settings;`,
			),
		);
	});

	it("is refused when some of its names go and some stay", () => {
		expect(() =>
			left(`export const { a, b } = settings;`, { remove: ["a"] }),
		).toThrow(/`a` cannot be removed without `b`/);
	});
});

describe("comments", () => {
	it("go with the statement that they are over, and not with an import", () => {
		const code = lines(
			`// The page of the notes.`,
			`import { db } from "./db.server";`,
			`import { h } from "preact";`,
			``,
			`const title = "Notes"; // shown at the top`,
			``,
			`/**`,
			` * Reads the notes with the key of the service.`,
			` */`,
			`// eslint-disable-next-line`,
			`export const load = () => db;`,
			``,
			`/** The page. */`,
			`export default () => h("h1", null, title);`,
		);
		expect(left(code, { remove: ["load"] })).toBe(
			lines(
				`// The page of the notes.`,
				`import { h } from "preact";`,
				`const title = "Notes"; // shown at the top`,
				`/** The page. */`,
				`export default () => h("h1", null, title);`,
			),
		);
	});
});

describe("JSX and TypeScript, where they are still there", () => {
	it("a component is a reference to its name", () => {
		const code = lines(
			`import { Layout } from "./Layout";`,
			`import { Meta } from "./Meta";`,
			`import * as ui from "./ui";`,
			`import { db } from "./db.server";`,
			`export const load = () => db;`,
			`export const head = () => <Meta title="Notes" />;`,
			`export default function Page() {`,
			`	return <Layout><ui.Button>Add</ui.Button><p /></Layout>;`,
			`}`,
		);
		expect(left(code, { keep: ["default"] }, "jsx")).toBe(
			lines(
				`import { Layout } from "./Layout";`,
				`import * as ui from "./ui";`,
				`export default function Page() {`,
				`	return <Layout><ui.Button>Add</ui.Button><p /></Layout>;`,
				`}`,
			),
		);
	});

	it("types are left alone", () => {
		const code = lines(
			`import type { Row } from "./db.server";`,
			`import { db, type Db } from "./db.server";`,
			`export type Props = { rows: Row[] };`,
			`export interface More { source: Db }`,
			`export const load = (): Promise<Row[]> => (db as Db).all();`,
			`export default function Page(props: Props) { return props.rows.length; }`,
		);
		expect(left(code, { keep: ["default"] }, "ts")).toBe(
			lines(
				`import type { Row } from "./db.server";`,
				`import { type Db } from "./db.server";`,
				`export type Props = { rows: Row[] };`,
				`export interface More { source: Db }`,
				`export default function Page(props: Props) { return props.rows.length; }`,
			),
		);
	});

	// The analysis does not know types: a name in one counts as a use of
	// what has that name. It errs towards keeping.
	it("a name in a type can keep what has that name", () => {
		const code = lines(
			`import { db } from "./db.server";`,
			`export interface More { db: string }`,
			`export const load = () => db;`,
		);
		expect(left(code, { remove: ["load"] }, "ts")).toBe(
			lines(
				`import { db } from "./db.server";`,
				`export interface More { db: string }`,
			),
		);
	});

	it("an enum that is to go is refused", () => {
		expect(() =>
			left(`export enum Kind { A }`, { remove: ["Kind"] }, "ts"),
		).toThrow(/TypeScript enum or namespace/);
		expect(
			left(
				`export enum Kind { A }\nexport const a = 1;`,
				{ remove: ["a"] },
				"ts",
			),
		).toBe(`export enum Kind { A }`);
	});
});

describe("the result", () => {
	it("has a map that names the module", () => {
		const result = removeExportsFrom(PAGE, "/app/src/page.js", {
			remove: ["load"],
		});
		expect(result?.map.sources).toEqual(["/app/src/page.js"]);
		expect(result?.map.mappings).not.toBe("");
	});

	it("is an error for code that cannot be read", () => {
		expect(() => left(`export const = 1;`, { remove: ["a"] })).toThrow(
			SyntaxError,
		);
	});
});
