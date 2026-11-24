import { describe, expect, test } from "vitest";
import { BartokHeaders, type ResponseHeaders } from "./headers.ts";

type Step = (headers: ResponseHeaders) => void;

// Everything that can be observed through the shared interface.
function observe(headers: ResponseHeaders) {
	const seen: string[] = [];
	headers.forEach((value, name) => seen.push(`${name}: ${value}`));

	return {
		entries: [...headers.entries()],
		iterated: [...headers],
		keys: [...headers.keys()],
		values: [...headers.values()],
		forEach: seen,
		cookies: headers.getSetCookie(),
		lookups: ["accept", "Accept", "set-cookie", "x-a", "X-B", "missing"].map(
			(name) => [name, headers.get(name), headers.has(name)],
		),
	};
}

describe("behaves like a Fetch Headers", () => {
	const cases: [string, Step[]][] = [
		["empty", []],
		["set", [(h) => h.set("X-A", "1")]],
		[
			"set twice replaces",
			[(h) => h.set("x-a", "1"), (h) => h.set("X-A", "2")],
		],
		[
			"append joins values",
			[
				(h) => h.append("accept", "text/html"),
				(h) => h.append("Accept", "*/*"),
			],
		],
		[
			"append after set",
			[(h) => h.set("x-a", "1"), (h) => h.append("x-a", "2")],
		],
		[
			"set after append",
			[
				(h) => h.append("x-a", "1"),
				(h) => h.append("x-a", "2"),
				(h) => h.set("x-a", "3"),
			],
		],
		[
			"cookies stay apart",
			[
				(h) => h.append("Set-Cookie", "a=1"),
				(h) => h.append("set-cookie", "b=2; Path=/"),
				(h) => h.append("set-cookie", "c=3"),
			],
		],
		[
			"set replaces every cookie",
			[
				(h) => h.append("set-cookie", "a=1"),
				(h) => h.append("set-cookie", "b=2"),
				(h) => h.set("set-cookie", "c=3"),
			],
		],
		[
			"delete",
			[
				(h) => h.set("x-a", "1"),
				(h) => h.set("x-b", "2"),
				(h) => h.delete("X-A"),
			],
		],
		[
			"delete removes every cookie",
			[
				(h) => h.append("set-cookie", "a=1"),
				(h) => h.set("x-a", "1"),
				(h) => h.append("set-cookie", "b=2"),
				(h) => h.delete("Set-Cookie"),
			],
		],
		["delete of a missing header", [(h) => h.delete("x-a")]],
		[
			"iterates in the order of the names",
			[
				(h) => h.set("x-b", "2"),
				(h) => h.append("set-cookie", "z=1"),
				(h) => h.set("accept", "*/*"),
				(h) => h.append("set-cookie", "a=2"),
				(h) => h.set("x-a", "1"),
			],
		],
		[
			"a value that equals a name",
			[(h) => h.set("x-b", "x-a"), (h) => h.set("accept", "missing")],
		],
	];

	test.each(cases)("%s", (_name, steps) => {
		const ours = new BartokHeaders();
		const theirs = new Headers();
		for (const step of steps) {
			step(ours);
			step(theirs);
		}

		expect(observe(ours)).toEqual(observe(theirs));
	});

	test.each([
		["a record", { "X-A": "1", accept: "*/*" }],
		[
			"pairs, with a repeated name and cookies",
			[
				["x-a", "1"],
				["X-A", "2"],
				["set-cookie", "a=1"],
				["set-cookie", "b=2"],
			] as [string, string][],
		],
	])("created from %s", (_name, init) => {
		expect(observe(new BartokHeaders(init))).toEqual(
			observe(new Headers(init)),
		);
	});

	test("created from another set of headers", () => {
		const source = new Headers({ "x-a": "1" });
		source.append("set-cookie", "a=1");
		source.append("set-cookie", "b=2");

		const fromFetch = new BartokHeaders(source);
		expect(observe(fromFetch)).toEqual(observe(source));
		expect(observe(new BartokHeaders(fromFetch))).toEqual(observe(source));
	});
});

describe("where it differs", () => {
	test("names and values are not checked when they are set", () => {
		const headers = new BartokHeaders();
		headers.set("bad name", "line\nbreak");
		expect(headers.get("bad name")).toBe("line\nbreak");
		expect(() => new Headers().set("bad name", "x")).toThrow();
	});
});

describe("for adapters", () => {
	test("flat holds lower-case names and values in the order they were added", () => {
		const headers = new BartokHeaders();
		headers.set("X-B", "2");
		headers.append("Set-Cookie", "a=1");
		headers.set("Accept", "*/*");
		headers.append("set-cookie", "b=2");
		expect(headers.flat).toEqual([
			"x-b",
			"2",
			"set-cookie",
			"a=1",
			"accept",
			"*/*",
			"set-cookie",
			"b=2",
		]);
	});
});
