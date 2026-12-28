import { afterEach, describe, expect, test } from "vitest";
import {
	hot,
	hotCode,
	hotExportsOf,
	HOT_EXPORTS,
	HOT_MODULE,
	HOT_SERVER_EVENT,
	sameExport,
} from "./hot.ts";

afterEach(() => {
	delete (globalThis as { __bartokPagesHot?: unknown }).__bartokPagesHot;
});

describe("an edited level, in development", () => {
	test("what the plugin adds says which module it is, and gives its next self to who listens", () => {
		const code = hotCode("src/routes/layout.tsx", "/app/src/routes/layout.tsx");
		// As a module of the browser has it from Vite.
		const accepted: ((next: unknown) => void)[] = [];
		const heard: Record<string, (data?: any) => void> = {};
		const run = new Function(
			"meta",
			code
				.replace(`export const ${HOT_MODULE} =`, "meta.module =")
				.replaceAll("import.meta", "meta"),
		) as (meta: object) => void;
		const meta = {
			module: undefined as string | undefined,
			hot: {
				accept: (callback: (next: unknown) => void) => accepted.push(callback),
				on: (event: string, callback: (data?: any) => void) => {
					heard[event] = callback;
				},
			},
		};
		run(meta);

		expect(meta.module).toBe("src/routes/layout.tsx");
		expect([...hot().levels]).toEqual(["/app/src/routes/layout.tsx"]);

		// Nobody listens yet, and Vite gives nothing for a module that failed.
		accepted[0]!({ common: {} });
		const given: unknown[] = [];
		hot().changed = (next) => void given.push(next);
		accepted[0]!(undefined);
		accepted[0]!({ common: { a: 1 } });
		expect(given).toEqual([{ common: { a: 1 } }]);

		// Whatever was edited, who listens is told that it is in the document.
		heard["vite:afterUpdate"]!();
		let updates = 0;
		hot().updated = () => void updates++;
		heard["vite:afterUpdate"]!();
		expect(updates).toBe(1);

		// So is an edit of a module that the server runs, with its time.
		heard[HOT_SERVER_EVENT]!({ at: 5 });
		const edits: number[] = [];
		hot().serverChanged = (at) => void edits.push(at);
		heard[HOT_SERVER_EVENT]!({ at: 7 });
		expect(edits).toEqual([7]);

		// Without Vite's development server it is the export alone.
		run({});
	});

	test("a refresh of components is told what not to judge a level by, and nothing of another module", () => {
		hot().levels.add("/app/src/routes/layout.tsx");

		expect(hotExportsOf("/app/src/routes/layout.tsx")).toEqual([
			...HOT_EXPORTS,
			HOT_MODULE,
		]);
		expect(hotExportsOf("/app/src/components/Nav.tsx")).toEqual([]);
	});

	test("two values of an export are the same when they are written the same", () => {
		expect(sameExport({ a: 1, b: ["x"] }, { a: 1, b: ["x"] })).toBe(true);
		expect(sameExport({ a: 1 }, { a: 2 })).toBe(false);
		expect(sameExport(undefined, undefined)).toBe(true);
		expect(sameExport(undefined, {})).toBe(false);

		const one = (x: number) => x + 1;
		const same = eval(String(one)) as typeof one;
		expect(same).not.toBe(one);
		expect(sameExport(one, same)).toBe(true);
		expect(sameExport(one, (x: number) => x + 2)).toBe(false);
		expect(sameExport(one, String(one))).toBe(false);

		// What cannot be written is taken for changed.
		const circle: { self?: unknown } = {};
		circle.self = circle;
		expect(sameExport(circle, { self: {} })).toBe(false);
	});
});
