import { describe, expect, expectTypeOf, test } from "vitest";
import { parsePattern, type PathParams } from "./route-pattern.ts";

describe("PathParams", () => {
	test("a pattern without tokens has no parameters", () => {
		expectTypeOf<PathParams<"/">>().toEqualTypeOf<{}>();
		expectTypeOf<PathParams<"/api/articles/feed">>().toEqualTypeOf<{}>();
	});

	test("a token that fills its segment", () => {
		expectTypeOf<PathParams<"/users/{id}">>().toEqualTypeOf<{ id: string }>();
		expectTypeOf<
			PathParams<"/api/articles/{slug}/comments/{id}">
		>().toEqualTypeOf<{ slug: string; id: string }>();
	});

	test("tokens with literal text around them", () => {
		expectTypeOf<PathParams<"/users/@{name}">>().toEqualTypeOf<{
			name: string;
		}>();
		expectTypeOf<PathParams<"/pages/{name}.html">>().toEqualTypeOf<{
			name: string;
		}>();
	});

	test("several tokens in one segment", () => {
		expectTypeOf<PathParams<"/map/{lat}-{lng}">>().toEqualTypeOf<{
			lat: string;
			lng: string;
		}>();
		expectTypeOf<
			PathParams<"/r/{id}/items/{itemId}-{revision}.json">
		>().toEqualTypeOf<{ id: string; itemId: string; revision: string }>();
	});

	test("the rest of the path", () => {
		expectTypeOf<PathParams<"/api{+rest}">>().toEqualTypeOf<{
			rest: string;
		}>();
		expectTypeOf<PathParams<"{+rest}">>().toEqualTypeOf<{ rest: string }>();
		expectTypeOf<PathParams<"/users/{id}/files{+path}">>().toEqualTypeOf<{
			id: string;
			path: string;
		}>();
	});

	test("the parameters can be read and nothing else", () => {
		const params = {} as PathParams<"/users/{id}/files{+path}">;
		expectTypeOf(params.id).toBeString();
		expectTypeOf(params.path).toBeString();
		// @ts-expect-error: no such parameter
		void params.nope;
	});

	test("a pattern that is only known to be a string", () => {
		expectTypeOf<PathParams<string>>().toEqualTypeOf<Record<string, string>>();
	});
});

describe("parsePattern", () => {
	test.each([
		["/", ["/"], [], false],
		["/api/articles/feed", ["/api/articles/feed"], [], false],
		["/users/{id}", ["/users/", { inner: [], suffix: "" }], ["id"], false],
		[
			"/users/{id}/posts",
			["/users/", { inner: [], suffix: "" }, "/posts"],
			["id"],
			false,
		],
		[
			"/users/@{name}",
			["/users/@", { inner: [], suffix: "" }],
			["name"],
			false,
		],
		[
			"/pages/{name}.html",
			["/pages/", { inner: [], suffix: ".html" }],
			["name"],
			false,
		],
		[
			"/map/{lat}-{lng}",
			["/map/", { inner: ["-"], suffix: "" }],
			["lat", "lng"],
			false,
		],
		[
			"/r/{id}/items/v{a}-{b}_{c}.json/x",
			[
				"/r/",
				{ inner: [], suffix: "" },
				"/items/v",
				{ inner: ["-", "_"], suffix: ".json" },
				"/x",
			],
			["id", "a", "b", "c"],
			false,
		],
		["/api{+rest}", ["/api"], ["rest"], true],
		["{+rest}", [], ["rest"], true],
		[
			"/users/{id}{+rest}",
			["/users/", { inner: [], suffix: "" }],
			["id", "rest"],
			true,
		],
		[
			"/users/{id}.json{+rest}",
			["/users/", { inner: [], suffix: ".json" }],
			["id", "rest"],
			true,
		],
		// Literal text after the rest.
		["/files{+path}.json", ["/files"], ["path"], true, ".json"],
		["/docs{+page}/edit", ["/docs"], ["page"], true, "/edit"],
		["{+rest}/data.json", [], ["rest"], true, "/data.json"],
		["{+rest}.json", [], ["rest"], true, ".json"],
		["/a{+rest}/b/c..", ["/a"], ["rest"], true, "/b/c.."],
		[
			"/users/{id}{+rest}/raw",
			["/users/", { inner: [], suffix: "" }],
			["id", "rest"],
			true,
			"/raw",
		],
		["/a{+rest}/café", ["/a"], ["rest"], true, "/caf%C3%A9"],
	])("%s", (pattern, parts, names, rest, suffix = "") => {
		expect(parsePattern(pattern)).toEqual({ parts, names, rest, suffix });
	});

	test("literal text is brought to the canonical form of a request path", () => {
		expect(parsePattern("/café").parts).toEqual(["/caf%C3%A9"]);
		expect(parsePattern("/caf%c3%a9").parts).toEqual(["/caf%C3%A9"]);
		expect(parsePattern("/%41%7b%7D").parts).toEqual(["/A%7B%7D"]);
		expect(parsePattern("/100%").parts).toEqual(["/100%25"]);
		expect(parsePattern("/a[1]|b").parts).toEqual(["/a%5B1%5D%7Cb"]);
		expect(parsePattern("/{a}é{b}ü").parts).toEqual([
			"/",
			{ inner: ["%C3%A9"], suffix: "%C3%BC" },
		]);
		expect(parsePattern("/it's/{id}:cancel").parts).toEqual([
			"/it's/",
			{ inner: [], suffix: ":cancel" },
		]);
	});

	test.each([
		["", "must start with /"],
		["users", "must start with /"],
		["x{+rest}", "must start with /"],
		["/users/", "cannot end with a slash"],
		["/users//posts", "empty segment"],
		["/users/{id}/", "cannot end with a slash"],
		["/a/./b", ". or .. segment"],
		["/a/..", ". or .. segment"],
		["/a/%2e%2E/b", ". or .. segment"],
		["/a?x=1", "query string"],
		["/a#b", "not allowed"],
		["/a b", "not allowed"],
		["/a\\b", "not allowed"],
		["/a}b", "a } without a {"],
		["/a{b", "a { without a }"],
		["/{a}{b}", "literal text between"],
		["/{1a}", "not a valid parameter name"],
		["/{}", "not a valid parameter name"],
		["/{a-b}", "not a valid parameter name"],
		["/{a,b}", "not a valid parameter name"],
		["/{id:3}", "not a valid parameter name"],
		["/{id*}", "not a valid parameter name"],
		["/{/rest*}", "not a valid parameter name"],
		["/{__proto__}", '"__proto__" cannot be the name of a parameter'],
		["/a{+__proto__}", '"__proto__" cannot be the name of a parameter'],
		["/{a{b}}", "not a valid parameter name"],
		["/{id}/x/{id}", "used twice"],
		["/{rest}{+rest}", "used twice"],
		["/api{+rest}/{id}", "only literal text can follow {+rest}"],
		["/api{+rest}{id}", "only literal text can follow {+rest}"],
		["/api{+a}/x{+b}", "only literal text can follow {+a}"],
		["/api{+rest}/", "cannot end with a slash"],
		["/api{+rest}//x", "an empty segment"],
		["/api{+rest}/../x", "a . or .. segment"],
		["/api{+rest}/.", "a . or .. segment"],
		["/api{+rest}x}", "a } without a { before it"],
		["/api{+rest}?x", "cannot have a query string"],
		["/api/{+rest}", 'write "/api{+rest}"'],
		["/api/{+rest}.json", 'write "/api{+rest}.json"'],
		[
			"/{+rest}",
			'{+rest} stands for the slash before it too, so the pattern has none there; write "{+rest}"',
		],
		["/api{+}", "not a valid parameter name"],
		// Not "write {+}", which is refused too.
		["/{+}", '"" is not a valid parameter name'],
		["/api/{+1}", '"1" is not a valid parameter name'],
		["//{+rest}", 'write "{+rest}"'],
		["/api//{+rest}", 'write "/api{+rest}"'],
		["/api///{+rest}", 'write "/api{+rest}"'],
	])("rejects %s", (pattern, reason) => {
		expect(() => parsePattern(pattern)).toThrow(TypeError);
		expect(() => parsePattern(pattern)).toThrow(reason);
	});

	test.each([
		"/{+rest}",
		"//{+rest}",
		"/api/{+rest}",
		"/api///{+rest}",
		"/{a}/{+b}",
		"/api/{+rest}/data.json",
	])("what the error for %s says to write is a pattern", (pattern) => {
		let message = "";
		try {
			parsePattern(pattern);
		} catch (error) {
			message = (error as Error).message;
		}
		const written = /; write "(.*)"$/.exec(message)?.[1];
		expect(written).toBeDefined();
		expect(parsePattern(written!).rest).toBe(true);
	});

	test("the error names the pattern", () => {
		expect(() => parsePattern("/a//b")).toThrow(
			'Invalid route pattern "/a//b": an empty segment',
		);
	});
});
