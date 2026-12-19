import { describe, expect, test } from "vitest";
import { bartok, text } from "./index.ts";
import { createFetchHandler } from "./adapter-fetch/index.ts";
import {
	compileRouteMatcher,
	writeRouteMatcher,
	writtenRouteMatcher,
} from "./route-compiler.ts";
import { RouteMatcher, type FindResult } from "./route-matcher.ts";

// What a written module exports, without the module: its one import is
// given, and what it exports is returned. (A file that imported the
// compiler by itself would have a second copy of it here.)
function load(
	module: string,
): <T>(
	matcher: RouteMatcher<T>,
) => (method: string, path: string) => FindResult<T> {
	const body = module
		.replace(/^import \{ writtenRouteMatcher \} from .*;$/m, "")
		.replace("export default ", "return ");
	expect(body).not.toContain("import ");
	return new Function("writtenRouteMatcher", body)(
		writtenRouteMatcher,
	) as ReturnType<typeof load>;
}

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
				// The same route twice is the first one.
				matcher.add(method, pattern, `${method} ${pattern}`);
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

	test("the same result from a module that was written", () => {
		let found = 0;
		for (let round = 0; round < 100; round++) {
			const matcher = new RouteMatcher<string>();
			for (let n = 0; n < 14; n++) {
				const method = pick(["GET", "GET", "POST", "PUT", ""]);
				const pattern = randomPattern();
				matcher.add(method, pattern, `${method} ${pattern}`);
			}
			const find = load(writeRouteMatcher(matcher))(matcher);
			for (let n = 0; n < 60; n++) {
				const method = pick(["GET", "POST", "PUT", "DELETE"]);
				const path = randomPath();
				const expected = matcher.find(method, path);
				expect(find(method, path), `${method} ${path}`).toEqual(expected);
				if (expected.found) found++;
			}
		}
		expect(found).toBeGreaterThan(50);
	});
});

describe("writeRouteMatcher", () => {
	const some = () => {
		const matcher = new RouteMatcher<number>();
		matcher.add("GET", "/", 0);
		matcher.add("GET", "/users/{id}", 1);
		matcher.add("POST", "/users", 2);
		matcher.add("GET", "/files{+rest}.json", 3);
		return matcher;
	};

	test("writes a module that imports its other half and exports what a handler takes", () => {
		const module = writeRouteMatcher(some());
		const lines = module.split("\n");
		expect(lines.slice(0, 4)).toEqual([
			"// Written by `writeRouteMatcher()` of Bartok, from the routes of the app.",
			"// Do not edit: it is written again when a route changes.",
			"/* eslint-disable */",
			"// @ts-nocheck The finder below is generated JavaScript.",
		]);
		expect(lines[4]).toBe(
			'import { writtenRouteMatcher } from "bartokjs/compiler";',
		);
		expect(module).toContain("export default writtenRouteMatcher(");
		expect(module.endsWith(");\n")).toBe(true);
		// The same routes are the same text.
		expect(writeRouteMatcher(some())).toBe(module);

		expect(writeRouteMatcher(some(), { runtime: "../compiler.js" })).toContain(
			'import { writtenRouteMatcher } from "../compiler.js";',
		);
	});

	test("the module has none of the routes' data, which is the matcher's own", () => {
		const data = { handler: () => "x" };
		const matcher = new RouteMatcher<typeof data>();
		matcher.add("GET", "/a", data);
		matcher.add("GET", "/b/{id}", data);

		const find = load(writeRouteMatcher(matcher))(matcher);
		const a = find("GET", "/a");
		const b = find("GET", "/b/1");
		expect(a.found && a.data).toBe(data);
		expect(b.found && b.data).toBe(data);
		// The one result of a route without parameters, as the matcher has
		// it.
		expect(a).toBe(matcher.find("GET", "/a"));
		expect(Object.isFrozen(a)).toBe(true);
	});

	test("what it wrote is not taken for other routes", () => {
		const written = load(writeRouteMatcher(some()));
		expect(written(some())("GET", "/users/7")).toEqual({
			found: true,
			data: 1,
			params: { id: "7" },
		});

		const more = some();
		more.add("GET", "/more", 4);
		expect(() => written(more)).toThrow(
			"The routes are not the ones that this matcher was written for",
		);

		// The same patterns, as other routes: which is which is a part of
		// what was written.
		const other = new RouteMatcher<number>();
		other.add("GET", "/", 0);
		other.add("GET", "/users/{id}", 2);
		other.add("POST", "/users", 1);
		other.add("GET", "/files{+rest}.json", 3);
		expect(() => written(other)).toThrow("write it again");

		// And another method.
		const put = new RouteMatcher<number>();
		put.add("GET", "/", 0);
		put.add("GET", "/users/{id}", 1);
		put.add("PUT", "/users", 2);
		put.add("GET", "/files{+rest}.json", 3);
		expect(() => written(put)).toThrow("write it again");
	});

	test("keeps how large a function may get", () => {
		const matcher = new RouteMatcher<number>();
		for (let i = 0; i < 12; i++) matcher.add("GET", `/section${i}/{id}`, i);

		const whole = writeRouteMatcher(matcher);
		const split = writeRouteMatcher(matcher, { functionSize: 300 });
		expect(split).not.toBe(whole);
		expect(split).toContain('{"functionSize":300}');
		expect(split).toContain("function n0(");
		expect(whole).not.toContain("function n0(");

		const find = load(split)(matcher);
		expect(find("GET", "/section11/x")).toEqual({
			found: true,
			data: 11,
			params: { id: "x" },
		});
	});

	test("writes the routes of an app, with those that a plugin adds when the handler is made", async () => {
		const make = () =>
			bartok()
				.onRoutesResolved((routes) => {
					routes.add("GET", "/added", () => text("added"));
				})
				.get("/", () => text("home"))
				.get("/users/{id}", (ctx) => text(`user ${ctx.params.id}`));

		const written = load(writeRouteMatcher(make()));
		const handle = createFetchHandler(
			make().createHandler({ compileMatcher: written }),
		);
		const ask = async (path: string, method = "GET") => {
			const response = await handle(
				new Request("http://localhost" + path, { method }),
			);
			return [response.status, await response.text()];
		};

		expect(await ask("/")).toEqual([200, "home"]);
		expect(await ask("/users/7")).toEqual([200, "user 7"]);
		expect(await ask("/added")).toEqual([200, "added"]);
		expect((await ask("/nowhere"))[0]).toBe(404);
		expect((await ask("/", "POST"))[0]).toBe(405);

		// An app with one route more is told when its handler is made.
		expect(() =>
			make()
				.get("/new", () => text("new"))
				.createHandler({ compileMatcher: written }),
		).toThrow("The routes are not the ones that this matcher was written for");
	});
});
