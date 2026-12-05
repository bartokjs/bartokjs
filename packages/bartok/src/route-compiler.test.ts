import { describe, expect, test } from "vitest";
import { compileRouteMatcher } from "./route-compiler.ts";
import { RouteMatcher } from "./route-matcher.ts";

// What both variants have to do is tested in route-matcher.test.ts, which
// runs every test on both. Here is what is special to the compiled one.

describe("compileRouteMatcher", () => {
	test("the function is a picture of the routes when it was made", () => {
		const matcher = new RouteMatcher<string>();
		matcher.add("GET", "/a", "a");
		const find = compileRouteMatcher(matcher);
		matcher.add("GET", "/b", "b");

		expect(find("GET", "/a")).toEqual({ found: true, data: "a", params: {} });
		expect(find("GET", "/b").found).toBe(false);
		expect(compileRouteMatcher(matcher)("GET", "/b").found).toBe(true);
	});

	test("a matcher without routes", () => {
		const find = compileRouteMatcher(new RouteMatcher<string>());
		expect(find("GET", "/")).toEqual({
			found: false,
			status: 404,
			allow: undefined,
		});
	});

	test("the data of a route is handed over as it is", () => {
		const data = { handler: () => "x" };
		const matcher = new RouteMatcher<typeof data>();
		matcher.add("GET", "/a", data);
		matcher.add("GET", "/b/{id}", data);
		const find = compileRouteMatcher(matcher);
		const a = find("GET", "/a");
		const b = find("GET", "/b/1");
		expect(a.found && a.data).toBe(data);
		expect(b.found && b.data).toBe(data);
	});

	test("the list of allowed methods of a 405 is a new one every time", () => {
		const matcher = new RouteMatcher<string>();
		matcher.add("GET", "/a", "a");
		const find = compileRouteMatcher(matcher);
		const first = find("POST", "/a");
		if (!first.found) first.allow!.push("BREW");
		expect(find("POST", "/a")).toEqual({
			found: false,
			status: 405,
			allow: ["GET", "HEAD"],
		});
	});

	test("text from the routes cannot break out of the generated code", () => {
		const matcher = new RouteMatcher<string>();
		const method = '");throw new Error("method");("';
		matcher.add(method, "/a", "odd method");
		// What ends a string or a line in JavaScript, and what a template
		// would run. A pattern cannot have a backslash or a line break (they
		// are refused when it is added), and a method can have anything.
		const worse =
			"\\\n\r\u2028${(globalThis as { broken?: boolean }).broken = true}`\\";
		matcher.add(worse, "/worse", "worse method");
		// `${x}` is a `$` and a parameter here: a pattern has no brace of
		// its own.
		matcher.add("GET", '/it\'s/"quoted"/${x}`y`', "odd text");
		matcher.add("GET", "/b/{a}'x'{b}", "odd text between");
		const find = compileRouteMatcher(matcher);

		expect(find(method, "/a")).toMatchObject({ data: "odd method" });
		expect(find("GET", "/a")).toMatchObject({ status: 405, allow: [method] });
		expect(find(worse, "/worse")).toMatchObject({ data: "worse method" });
		expect(find("GET", "/worse")).toEqual(matcher.find("GET", "/worse"));
		expect(find("GET", "/worse")).toMatchObject({
			status: 405,
			allow: [worse],
		});
		expect((globalThis as { broken?: boolean }).broken).toBeUndefined();
		expect(find("GET", "/it's/%22quoted%22/$%7Bx%7D%60y%60")).toMatchObject({
			data: "odd text",
			params: { x: "{x}" },
		});
		expect(find("GET", "/b/1'x'2")).toMatchObject({
			data: "odd text between",
			params: { a: "1", b: "2" },
		});
	});
});

// The plain variant is the definition. Random routes with several methods,
// and paths that also have slashes at the end and bad encodings.
describe("against the plain variant", () => {
	let seed = 99;
	const random = (n: number) => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		// The low bits repeat in short cycles; the high ones do not.
		return Math.floor((seed / 4294967296) * n);
	};
	const pick = <V>(list: readonly V[]): V => list[random(list.length)]!;

	function randomPattern(): string {
		let pattern = "";
		let names = 0;
		for (let segments = 1 + random(3); segments > 0; segments--) {
			pattern += "/";
			if (random(3) === 0) {
				pattern += pick(["a", "b", "ab", "x", "users", "user"]);
				continue;
			}
			if (random(2) === 0) pattern += pick(["a", "x", "@"]);
			pattern += `{p${names++}}`;
			while (random(3) === 0)
				pattern += pick(["-", ".", "a", "2", "A"]) + `{p${names++}}`;
			if (random(3) === 0) pattern += pick(["-", ".x", "b", "2", "A"]);
		}
		if (random(4) === 0) pattern += "{+rest}";
		return random(12) === 0 ? "{+rest}" : pattern;
	}

	const pieces = [
		"a",
		"b",
		"ab",
		"x",
		"a-b",
		"a.b",
		"-",
		".",
		"users",
		"user",
		// What a literal that is a hex digit can be mistaken in.
		"2",
		"A",
		"%20",
		"x%2A",
	];
	const odd = ["%41", "%2F", "%FF", "%C3%A9", "@x", ""];
	function randomPath(): string {
		let path = "";
		for (let segments = 1 + random(4); segments > 0; segments--) {
			path +=
				"/" +
				(random(6) === 0 ? pick(odd) : pick(pieces) + pick(["", ...pieces]));
		}
		while (random(5) === 0) path += "/";
		return path;
	}

	test("the same result for every request", () => {
		const statuses = new Map<number, number>();
		for (let round = 0; round < 300; round++) {
			const matcher = new RouteMatcher<string>();
			for (let n = 0; n < 14; n++) {
				const method = pick(["GET", "GET", "POST", "PUT", ""]);
				const pattern = randomPattern();
				try {
					matcher.add(method, pattern, `${method} ${pattern}`);
				} catch {
					// The same route twice.
				}
			}
			const find = compileRouteMatcher(matcher);
			for (let n = 0; n < 60; n++) {
				const method = pick(["GET", "POST", "PUT", "DELETE"]);
				const path = randomPath();
				const expected = matcher.find(method, path);
				expect(find(method, path), `${method} ${path}`).toEqual(expected);
				const status = expected.found ? 200 : expected.status;
				statuses.set(status, (statuses.get(status) ?? 0) + 1);
			}
		}
		// Every kind of result has to occur often enough to mean something.
		for (const status of [200, 400, 404, 405]) {
			expect(statuses.get(status) ?? 0, String(status)).toBeGreaterThan(50);
		}
	});
});
