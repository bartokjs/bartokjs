import { describe, expect, test } from "vitest";
import { compileRouteMatcher } from "./route-compiler.ts";
import { RouteMatcher, type FindResult } from "./route-matcher.ts";
import { parsePattern } from "./route-pattern.ts";

// Both variants of the engine have to pass every test in this file.
interface Subject {
	add(method: string, pattern: string, data: string): void;
	find(method: string, path: string): FindResult<string>;
}

// A matcher that is compiled again before the first lookup after a change.
function compiled(functionSize?: number): Subject {
	const matcher = new RouteMatcher<string>();
	let find: Subject["find"] | undefined;
	return {
		add(method, pattern, data) {
			matcher.add(method, pattern, data);
			find = undefined;
		},
		find(method, path) {
			find ??= compileRouteMatcher(matcher, { functionSize });
			return find(method, path);
		},
	};
}

const variants: [name: string, create: () => Subject][] = [
	["plain", () => new RouteMatcher<string>()],
	["compiled", () => compiled()],
	// Everything that can be moved into a function of its own is.
	["compiled into small functions", () => compiled(0)],
];

describe.each(variants)("%s", (_, create) => {
	// A matcher whose data is the route itself, as "METHOD pattern".
	function matcher(...routes: string[]): Subject {
		const result = create();
		for (const route of routes) {
			const space = route.indexOf(" ");
			result.add(route.slice(0, space), route.slice(space + 1), route);
		}
		return result;
	}

	// "GET /users/{id} id=7", or the status of a miss.
	function find(m: Subject, method: string, path: string): string {
		const result = m.find(method, path);
		if (!result.found) {
			return result.allow
				? `${result.status} ${result.allow.join(",")}`
				: String(result.status);
		}
		const params = Object.entries(result.params)
			.map(([name, value]) => ` ${name}=${value}`)
			.join("");
		return result.data + params;
	}

	describe("literal routes", () => {
		const m = matcher(
			"GET /",
			"GET /login",
			"GET /api/articles",
			"GET /api/articles/feed",
			"GET /api/tags",
			"GET /api/user",
			"GET /api/users",
		);

		test.each([
			["/", "GET /"],
			["/login", "GET /login"],
			["/api/articles", "GET /api/articles"],
			["/api/articles/feed", "GET /api/articles/feed"],
			["/api/user", "GET /api/user"],
			["/api/users", "GET /api/users"],
			["/api", "404"],
			["/api/", "404"],
			["/api/article", "404"],
			["/api/articles/fee", "404"],
			["/api/articles/feeds", "404"],
			["/logi", "404"],
			["/LOGIN", "404"],
			["/x", "404"],
		])("%s", (path, expected) => {
			expect(find(m, "GET", path)).toBe(expected);
		});

		test("a route can be added after a lookup", () => {
			const late = matcher("GET /a");
			expect(find(late, "GET", "/ab")).toBe("404");
			late.add("GET", "/ab", "GET /ab");
			expect(find(late, "GET", "/ab")).toBe("GET /ab");
			expect(find(late, "GET", "/a")).toBe("GET /a");
		});
	});

	describe("parameters", () => {
		const m = matcher(
			"GET /users/{id}",
			"GET /users/{id}/posts/{postId}",
			"GET /users/@{name}",
			"GET /pages/{name}.html",
			"GET /map/{lat}-{lng}",
			"GET /v{major}.{minor}/docs",
		);

		test.each([
			["/users/7", "GET /users/{id} id=7"],
			["/users/7/posts/12", "GET /users/{id}/posts/{postId} id=7 postId=12"],
			["/users/@alice", "GET /users/@{name} name=alice"],
			["/pages/about.html", "GET /pages/{name}.html name=about"],
			["/map/38.7-9.1", "GET /map/{lat}-{lng} lat=38.7 lng=9.1"],
			["/v2.11/docs", "GET /v{major}.{minor}/docs major=2 minor=11"],
		])("%s", (path, expected) => {
			expect(find(m, "GET", path)).toBe(expected);
		});

		test("a parameter needs at least one character", () => {
			expect(find(m, "GET", "/users/")).toBe("404");
			expect(find(m, "GET", "/users//posts/1")).toBe("404");
			expect(find(m, "GET", "/users/@")).toBe("GET /users/{id} id=@");
			expect(find(m, "GET", "/pages/.html")).toBe("404");
			expect(find(m, "GET", "/map/-9.1")).toBe("404");
			expect(find(m, "GET", "/map/38.7-")).toBe("404");
			expect(find(m, "GET", "/v.1/docs")).toBe("404");
		});

		test("a parameter does not cross a slash", () => {
			expect(find(m, "GET", "/users/7/8")).toBe("404");
			expect(find(m, "GET", "/pages/a/b.html")).toBe("404");
			expect(find(m, "GET", "/map/1/2-3")).toBe("404");
		});

		test("text between two parameters is taken where it occurs first", () => {
			expect(find(m, "GET", "/map/x-y-z")).toBe(
				"GET /map/{lat}-{lng} lat=x lng=y-z",
			);
			expect(find(m, "GET", "/map/--x")).toBe(
				"GET /map/{lat}-{lng} lat=- lng=x",
			);
			expect(find(m, "GET", "/v1.2.3/docs")).toBe(
				"GET /v{major}.{minor}/docs major=1 minor=2.3",
			);
		});

		test("text after the last parameter is taken at the end of the segment", () => {
			expect(find(m, "GET", "/pages/a.html.html")).toBe(
				"GET /pages/{name}.html name=a.html",
			);
			expect(find(m, "GET", "/pages/a.htm")).toBe("404");
			expect(find(m, "GET", "/pages/a.html/x")).toBe("404");
		});

		test("the names belong to the route, not to the place in the path", () => {
			const two = matcher("GET /users/{id}", "POST /users/{name}");
			expect(find(two, "GET", "/users/7")).toBe("GET /users/{id} id=7");
			expect(find(two, "POST", "/users/7")).toBe("POST /users/{name} name=7");
		});

		test("a route without parameters gets an object that cannot be changed", () => {
			const result = matcher("GET /a").find("GET", "/a");
			expect(result.found && Object.isFrozen(result.params)).toBe(true);
		});
	});

	describe("decoding", () => {
		const m = matcher(
			"GET /users/{name}",
			"GET /files/{a}-{b}",
			"GET /raw{+rest}",
			"GET /mixed/{id}{+rest}",
		);

		test.each([
			["/users/caf%C3%A9", "GET /users/{name} name=café"],
			["/users/a%2Fb", "GET /users/{name} name=a/b"],
			["/users/50%25", "GET /users/{name} name=50%"],
			["/users/a%40b", "GET /users/{name} name=a@b"],
			["/users/%252F", "GET /users/{name} name=%2F"],
			["/files/a%2Db-c", "GET /files/{a}-{b} a=a-b b=c"],
		])("%s", (path, expected) => {
			expect(find(m, "GET", path)).toBe(expected);
		});

		test("the rest of the path is not decoded", () => {
			expect(find(m, "GET", "/raw/a%2Fb/caf%C3%A9")).toBe(
				"GET /raw{+rest} rest=/a%2Fb/caf%C3%A9",
			);
			expect(find(m, "GET", "/mixed/a%2Fb/c%2Fd")).toBe(
				"GET /mixed/{id}{+rest} id=a/b rest=/c%2Fd",
			);
			expect(find(m, "GET", "/raw/%FF")).toBe("GET /raw{+rest} rest=/%FF");
		});

		test("a parameter that is not UTF-8 is a 400", () => {
			expect(find(m, "GET", "/users/%FF")).toBe("400");
			expect(find(m, "GET", "/users/%C3")).toBe("400");
			expect(find(m, "GET", "/mixed/%FF/x")).toBe("400");
		});
	});

	describe("the rest of the path", () => {
		const m = matcher(
			"GET /api{+rest}",
			"GET /api/users",
			"GET /files/{id}{+path}",
		);

		test.each([
			["/api", "GET /api{+rest} rest="],
			["/api/", "GET /api{+rest} rest=/"],
			["/api//", "GET /api{+rest} rest=//"],
			["/api/x", "GET /api{+rest} rest=/x"],
			["/api/x/y/", "GET /api{+rest} rest=/x/y/"],
			["/api//x", "GET /api{+rest} rest=//x"],
			["/api/users", "GET /api/users"],
			["/api/users/", "GET /api/users"],
			["/api/users/7", "GET /api{+rest} rest=/users/7"],
			["/api/user", "GET /api{+rest} rest=/user"],
			["/apix", "404"],
			["/ap", "404"],
			["/files/7", "GET /files/{id}{+path} id=7 path="],
			["/files/7/", "GET /files/{id}{+path} id=7 path=/"],
			["/files/7/a/b", "GET /files/{id}{+path} id=7 path=/a/b"],
			["/files", "404"],
		])("%s", (path, expected) => {
			expect(find(m, "GET", path)).toBe(expected);
		});

		test("alone, it matches every path", () => {
			const all = matcher("GET /", "GET /a/{b}", " {+rest}");
			expect(find(all, "GET", "/")).toBe("GET /");
			expect(find(all, "GET", "/a/1")).toBe("GET /a/{b} b=1");
			expect(find(all, "GET", "/a")).toBe(" {+rest} rest=/a");
			expect(find(all, "GET", "/a/1/2")).toBe(" {+rest} rest=/a/1/2");
			expect(find(all, "POST", "/")).toBe(" {+rest} rest=/");
			expect(find(all, "GET", "//")).toBe("GET /");
		});

		test("the nearest one wins", () => {
			const nested = matcher("GET {+a}", "GET /x{+b}", "GET /x/y{+c}");
			expect(find(nested, "GET", "/x/y/z")).toBe("GET /x/y{+c} c=/z");
			expect(find(nested, "GET", "/x/z")).toBe("GET /x{+b} b=/z");
			expect(find(nested, "GET", "/z")).toBe("GET {+a} a=/z");
		});
	});

	describe("text after the rest of the path", () => {
		const m = matcher(
			"GET /files{+path}.json",
			"GET /files{+path}",
			"GET /docs{+page}/edit",
			"GET /docs/new/edit",
			"GET /docs/{id}",
			"GET /u/{id}{+rest}.json",
			"GET /u/{id}{+rest}/raw",
			"GET {+rest}/data.json",
		);

		test.each([
			["/files/a.json", "GET /files{+path}.json path=/a"],
			["/files/a/b.json", "GET /files{+path}.json path=/a/b"],
			// Nothing, as a `{+name}` at the end takes nothing.
			["/files.json", "GET /files{+path}.json path="],
			["/files/.json", "GET /files{+path}.json path=/"],
			["/files//a.json", "GET /files{+path}.json path=//a"],
			// Slashes at the end are no part of the text.
			["/files/a.json/", "GET /files{+path}.json path=/a"],
			["/files/a.json//", "GET /files{+path}.json path=/a"],
			// It is given as it is.
			["/files/a%2Fb/c%20d.json", "GET /files{+path}.json path=/a%2Fb/c%20d"],
			["/files/a.txt", "GET /files{+path} path=/a.txt"],
			["/files/a.jsonx", "GET /files{+path} path=/a.jsonx"],
			["/files", "GET /files{+path} path="],
			// What is taken starts a segment.
			["/filesx.json", "404"],
			["/docs/a/b/edit", "GET /docs{+page}/edit page=/a/b"],
			["/docs/edit/edit", "GET /docs{+page}/edit page=/edit"],
			// Literal text first, then a parameter.
			["/docs/new/edit", "GET /docs/new/edit"],
			["/docs/7", "GET /docs/{id} id=7"],
			["/docs/edit", "GET /docs/{id} id=edit"],
			["/docs/a/b", "404"],
			["/docs/a/bedit", "404"],
			["/docsedit", "404"],
			["/docs", "404"],
			// A parameter before it has taken its segment whole.
			["/u/7/a.json", "GET /u/{id}{+rest}.json id=7 rest=/a"],
			["/u/7.json", "404"],
			["/u/7/raw", "GET /u/{id}{+rest}/raw id=7 rest="],
			["/u/7/a/b/raw", "GET /u/{id}{+rest}/raw id=7 rest=/a/b"],
			["/u/a%2Fb/c%2Fd/raw", "GET /u/{id}{+rest}/raw id=a/b rest=/c%2Fd"],
			["/u/%FF/raw", "400"],
			["/u/7", "404"],
			["/data.json", "GET {+rest}/data.json rest="],
			["/x/y/data.json", "GET {+rest}/data.json rest=/x/y"],
			["/x/data.jso", "404"],
		])("%s", (path, expected) => {
			expect(find(m, "GET", path)).toBe(expected);
		});

		test("the longest text is tried first, and the one without any last", () => {
			const several = matcher(
				"GET /a{+r}",
				"GET /a{+r}.json",
				"GET /a{+r}/c.json",
				"GET /a{+r}/b/c.json",
				"GET /a/b{+r}",
			);
			expect(find(several, "GET", "/a/x/b/c.json")).toBe(
				"GET /a{+r}/b/c.json r=/x",
			);
			expect(find(several, "GET", "/a/x/c.json")).toBe(
				"GET /a{+r}/c.json r=/x",
			);
			expect(find(several, "GET", "/a/c.json")).toBe("GET /a{+r}/c.json r=");
			expect(find(several, "GET", "/a/x.json")).toBe("GET /a{+r}.json r=/x");
			expect(find(several, "GET", "/a/x.js")).toBe("GET /a{+r} r=/x.js");
			// More of the path before the token wins over text after it.
			expect(find(several, "GET", "/a/b/c.json")).toBe(
				"GET /a/b{+r} r=/c.json",
			);
		});

		test("the text does not start inside a percent-escape", () => {
			const hex = matcher("GET /x{+r}0", "GET /y{+r}A", "GET /z{+r}%20");
			expect(find(hex, "GET", "/x/a0")).toBe("GET /x{+r}0 r=/a");
			expect(find(hex, "GET", "/x/a%20")).toBe("404");
			expect(find(hex, "GET", "/x/a%00")).toBe("404");
			expect(find(hex, "GET", "/x/%200")).toBe("GET /x{+r}0 r=/%20");
			expect(find(hex, "GET", "/y/a%2A")).toBe("404");
			expect(find(hex, "GET", "/y/a%AA")).toBe("404");
			expect(find(hex, "GET", "/y/aA")).toBe("GET /y{+r}A r=/a");
			expect(find(hex, "GET", "/z/a%20")).toBe("GET /z{+r}%20 r=/a");
			expect(find(hex, "GET", "/z/a%2520")).toBe("404");
		});

		test("the methods of a 405 are those of the routes that the path ends as", () => {
			const methods = matcher(
				"POST /a{+r}.json",
				"PUT /a{+r}.xml",
				"DELETE /a{+r}",
				"GET /b{+r}.json",
			);
			expect(find(methods, "GET", "/a/x.json")).toBe("405 POST,DELETE");
			expect(find(methods, "GET", "/a/x.xml")).toBe("405 PUT,DELETE");
			expect(find(methods, "GET", "/a/x")).toBe("405 DELETE");
			expect(find(methods, "POST", "/b/x.json")).toBe("405 GET,HEAD");
			expect(find(methods, "HEAD", "/b/x.json")).toBe("GET /b{+r}.json r=/x");
			expect(find(methods, "POST", "/b/x")).toBe("404");
		});

		test("the same pattern in other names is the same route", () => {
			const twice = matcher("GET /a{+r}.json", "GET /a{+r}.xml");
			twice.add("GET", "/a{+other}.json", "second");
			expect(find(twice, "GET", "/a/x.json")).toBe("GET /a{+r}.json r=/x");
			expect(find(twice, "GET", "/a/x.xml")).toBe("GET /a{+r}.xml r=/x");
		});
	});

	describe("precedence", () => {
		test("literal text, then parameters with more literal text, then the rest", () => {
			const m = matcher(
				"GET {+rest}",
				"GET /files/{name}",
				"GET /files/{name}.html",
				"GET /files/{a}-{b}.html",
				"GET /files/index.html",
				"GET /files/in{x}",
			);
			expect(find(m, "GET", "/files/index.html")).toBe("GET /files/index.html");
			expect(find(m, "GET", "/files/inbox")).toBe("GET /files/in{x} x=box");
			expect(find(m, "GET", "/files/index.htm")).toBe(
				"GET /files/in{x} x=dex.htm",
			);
			expect(find(m, "GET", "/files/a-b.html")).toBe(
				"GET /files/{a}-{b}.html a=a b=b",
			);
			expect(find(m, "GET", "/files/ab.html")).toBe(
				"GET /files/{name}.html name=ab",
			);
			expect(find(m, "GET", "/files/ab.txt")).toBe(
				"GET /files/{name} name=ab.txt",
			);
			expect(find(m, "GET", "/files/a/b")).toBe("GET {+rest} rest=/files/a/b");
		});

		test("the order in which routes are added does not matter", () => {
			const routes = [
				"GET /files/index.html",
				"GET /files/{name}.html",
				"GET /files/{name}",
				"GET /files{+rest}",
			];
			for (const order of [routes, [...routes].reverse()]) {
				const m = matcher(...order);
				expect(find(m, "GET", "/files/index.html")).toBe(
					"GET /files/index.html",
				);
				expect(find(m, "GET", "/files/a.html")).toBe(
					"GET /files/{name}.html name=a",
				);
				expect(find(m, "GET", "/files/a")).toBe("GET /files/{name} name=a");
				expect(find(m, "GET", "/files/a/b")).toBe(
					"GET /files{+rest} rest=/a/b",
				);
			}
		});

		test("a later segment can send the search back to a less specific route", () => {
			const m = matcher(
				"GET /users/me/settings",
				"GET /users/{id}/posts",
				"GET /{a}/{b}/{c}",
			);
			expect(find(m, "GET", "/users/me/settings")).toBe(
				"GET /users/me/settings",
			);
			expect(find(m, "GET", "/users/me/posts")).toBe(
				"GET /users/{id}/posts id=me",
			);
			expect(find(m, "GET", "/users/me/other")).toBe(
				"GET /{a}/{b}/{c} a=users b=me c=other",
			);
		});

		test("values of a route that failed further on are dropped", () => {
			const m = matcher("GET /{a}-{b}/x", "GET /{c}/y");
			expect(find(m, "GET", "/1-2/y")).toBe("GET /{c}/y c=1-2");
		});
	});

	describe("methods", () => {
		const m = matcher(
			"GET /users",
			"POST /users",
			"GET /users/me",
			"GET /users/{id}",
			"DELETE /users/{id}",
			"POST /users/{name}",
			" /any",
			"PUT /any",
			"GET /api{+rest}",
		);

		test("a path that no route has is a 404", () => {
			expect(find(m, "GET", "/nope")).toBe("404");
			expect(find(m, "PATCH", "/nope")).toBe("404");
		});

		test("a path with routes for other methods is a 405 that names them", () => {
			expect(find(m, "PUT", "/users")).toBe("405 GET,HEAD,POST");
			expect(find(m, "PATCH", "/users/7")).toBe("405 GET,HEAD,DELETE,POST");
			expect(find(m, "POST", "/api/x")).toBe("405 GET,HEAD");
		});

		test("the next best route is tried before giving up", () => {
			expect(find(m, "POST", "/users/me")).toBe("POST /users/{name} name=me");
			expect(find(m, "DELETE", "/users/me")).toBe("DELETE /users/{id} id=me");
			expect(find(m, "PATCH", "/users/me")).toBe("405 GET,HEAD,DELETE,POST");
		});

		test("what one lookup found out does not reach the next", () => {
			// This lookup passes a route without the method before it succeeds.
			expect(find(m, "POST", "/users/me")).toBe("POST /users/{name} name=me");
			expect(find(m, "POST", "/nope")).toBe("404");
			expect(find(m, "PATCH", "/users/me")).toBe("405 GET,HEAD,DELETE,POST");
			expect(find(m, "PATCH", "/nope")).toBe("404");
			// A second matcher shares nothing with the first.
			expect(find(matcher("GET /a"), "GET", "/b")).toBe("404");
		});

		test("a route for every method, and a route for one method beside it", () => {
			expect(find(m, "GET", "/any")).toBe(" /any");
			expect(find(m, "BREW", "/any")).toBe(" /any");
			expect(find(m, "PUT", "/any")).toBe("PUT /any");
		});

		test("a HEAD finds the GET route of its path", () => {
			expect(find(m, "HEAD", "/users")).toBe("GET /users");
			expect(find(m, "HEAD", "/users/me")).toBe("GET /users/me");
			expect(find(m, "HEAD", "/users/7")).toBe("GET /users/{id} id=7");
			expect(find(m, "HEAD", "/api/x/y")).toBe("GET /api{+rest} rest=/x/y");
			expect(find(m, "HEAD", "/nope")).toBe("404");
			// A route for every method, where no GET is.
			expect(find(m, "HEAD", "/any")).toBe(" /any");
		});

		test("a HEAD route of its own comes first, whichever was added first", () => {
			for (const routes of [
				["GET /a", "HEAD /a", " /a"],
				["HEAD /a", " /a", "GET /a"],
			]) {
				const own = matcher(...routes);
				expect(find(own, "HEAD", "/a")).toBe("HEAD /a");
				expect(find(own, "GET", "/a")).toBe("GET /a");
				expect(find(own, "POST", "/a")).toBe(" /a");
			}
		});

		test("for a HEAD, the GET route comes before a route for every method", () => {
			const both = matcher(" /a", "GET /a", " {+rest}", "GET /users/{id}");
			expect(find(both, "HEAD", "/a")).toBe("GET /a");
			// The path decides first: not the catch-all.
			expect(find(both, "HEAD", "/users/7")).toBe("GET /users/{id} id=7");
			expect(find(both, "HEAD", "/other")).toBe(" {+rest} rest=/other");
		});

		test("a HEAD is a 405 where the path has routes but no GET", () => {
			const posts = matcher("POST /posts", "PUT /posts");
			expect(find(posts, "HEAD", "/posts")).toBe("405 POST,PUT");
		});

		test("methods are case-sensitive", () => {
			expect(find(m, "get", "/users")).toBe("405 GET,HEAD,POST");
		});

		test("of the same method and pattern twice, the first one is found", () => {
			const twice = matcher(
				"GET /users",
				"GET /users/{id}",
				"GET /api{+rest}",
				" /any",
				"HEAD /users",
			);
			twice.add("GET", "/users", "second");
			twice.add("GET", "/users/{other}", "second");
			twice.add("GET", "/api{+other}", "second");
			twice.add("", "/any", "second");
			twice.add("HEAD", "/users", "second");
			expect(find(twice, "GET", "/users")).toBe("GET /users");
			expect(find(twice, "GET", "/users/7")).toBe("GET /users/{id} id=7");
			expect(find(twice, "GET", "/api/x")).toBe("GET /api{+rest} rest=/x");
			expect(find(twice, "POST", "/any")).toBe(" /any");
			expect(find(twice, "HEAD", "/users")).toBe("HEAD /users");
			expect(find(twice, "POST", "/users")).toBe("405 GET,HEAD");
		});

		test("a malformed pattern is an error", () => {
			expect(() => m.add("GET", "/a//b", "x")).toThrow("an empty segment");
		});
	});

	describe("slashes at the end", () => {
		const m = matcher("GET /", "GET /a", "GET /a/{b}", "GET /a/{b}/c");

		test.each([
			["/", "GET /"],
			["//", "GET /"],
			["/a/", "GET /a"],
			["/a///", "GET /a"],
			["/a/1/", "GET /a/{b} b=1"],
			["/a/1//", "GET /a/{b} b=1"],
			["/a/1/c/", "GET /a/{b}/c b=1"],
			["/a//1", "404"],
			["//a", "404"],
		])("%s", (path, expected) => {
			expect(find(m, "GET", path)).toBe(expected);
		});
	});

	describe("literal text in other spellings", () => {
		test("a pattern matches the canonical form of a request path", () => {
			const m = matcher("GET /café/{id}", "GET /a[1]");
			expect(find(m, "GET", "/caf%C3%A9/7")).toBe("GET /café/{id} id=7");
			expect(find(m, "GET", "/a%5B1%5D")).toBe("GET /a[1]");
		});
	});

	// A digit or a capital from A to F is also what a percent-escape is
	// written with: the `2` of `%20` is no `2`.
	describe("literal text is not found inside a percent-escape", () => {
		const m = matcher(
			"GET /convert/{from}2{to}",
			"GET /img/{name}A",
			"GET /img/{anything}",
			"GET /pair/{a}20{b}",
			"GET /space/{a}%20{b}",
			"GET /three/{a}0{b}C{c}E",
		);

		test.each([
			["/convert/png2jpg", "GET /convert/{from}2{to} from=png to=jpg"],
			[
				"/convert/new%20york2boston",
				"GET /convert/{from}2{to} from=new york to=boston",
			],
			["/convert/a%2Bb2c", "GET /convert/{from}2{to} from=a+b to=c"],
			["/convert/x2y%20z", "GET /convert/{from}2{to} from=x to=y z"],
			["/convert/%2B2%2B", "GET /convert/{from}2{to} from=+ to=+"],
			["/convert/a2%22", 'GET /convert/{from}2{to} from=a to="'],
			// The only `2` is in an escape, as its first or its second digit.
			["/convert/a%20b", "404"],
			["/convert/a%22", "404"],
			["/convert/a%C2%A2b", "404"],
			["/img/xA", "GET /img/{name}A name=x"],
			["/img/x%2AA", "GET /img/{name}A name=x*"],
			["/img/x%2A", "GET /img/{anything} anything=x*"],
			["/img/x%CA", "400"],
			["/img/%C3%8A", "GET /img/{anything} anything=Ê"],
			["/pair/a%2020b", "GET /pair/{a}20{b} a=a  b=b"],
			["/pair/a20%20", "GET /pair/{a}20{b} a=a b= "],
			["/pair/a%20b", "404"],
			// Text that is an escape itself is found where the escape is.
			["/space/a%20b", "GET /space/{a}%20{b} a=a b=b"],
			["/space/a%2520b", "404"],
			["/space/%20%20%20", "GET /space/{a}%20{b} a=  b= "],
			["/three/%C3%8A0%0C%CE%9ECxE", "GET /three/{a}0{b}C{c}E a=Ê b=\fΞ c=x"],
			["/three/a0bCc%CE%9E", "404"],
		])("%s", (path, expected) => {
			expect(find(m, "GET", path)).toBe(expected);
		});
	});

	describe("shared text", () => {
		test("routes that share the start of their text stay apart", () => {
			const m = matcher(
				"GET /team",
				"GET /teams",
				"GET /teapot",
				"GET /te",
				"GET /tea/{kind}",
				"GET /teams/{id}",
				"GET /t{x}",
			);
			expect(find(m, "GET", "/team")).toBe("GET /team");
			expect(find(m, "GET", "/teams")).toBe("GET /teams");
			expect(find(m, "GET", "/teapot")).toBe("GET /teapot");
			expect(find(m, "GET", "/te")).toBe("GET /te");
			expect(find(m, "GET", "/tea/green")).toBe("GET /tea/{kind} kind=green");
			expect(find(m, "GET", "/teams/7")).toBe("GET /teams/{id} id=7");
			expect(find(m, "GET", "/tea")).toBe("GET /t{x} x=ea");
			expect(find(m, "GET", "/teamster")).toBe("GET /t{x} x=eamster");
			expect(find(m, "GET", "/t")).toBe("404");
		});
	});

	// Every pattern is also turned into a regular expression, by the rules as
	// they are written down, and the matcher has to agree with it.
	describe("against regular expressions", () => {
		// A value: at least one character, where an escape is one.
		const VALUE = "((?:%[0-9A-F]{2}|[^/%])+?)";

		function toRegExp(pattern: string): RegExp {
			const parsed = parsePattern(pattern);
			const escape = (text: string) =>
				text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
			let source = "^";
			for (const part of parsed.parts) {
				if (typeof part === "string") {
					source += escape(part);
				} else {
					source += VALUE;
					for (const text of part.inner) source += escape(text) + VALUE;
					source += escape(part.suffix) + "(?=/|$)";
				}
			}
			// What a `{+name}` takes is whole: no half of an escape.
			source += !parsed.rest
				? "/*$"
				: parsed.suffix === ""
					? "((?:/.*)?)$"
					: `((?:/(?:%[0-9A-F]{2}|[^%])*)?)${escape(parsed.suffix)}/*$`;
			return new RegExp(source);
		}

		let seed = 7;
		const random = (n: number) => {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			// The low bits repeat in short cycles; the high ones do not.
			return Math.floor((seed / 4294967296) * n);
		};
		const pick = <V>(list: readonly V[]): V => list[random(list.length)]!;

		const words = [
			"a",
			"b",
			"ab",
			"x",
			"a-b",
			"a.b",
			"-",
			".",
			// What a literal that is a hex digit can be mistaken in.
			"2",
			"A",
			"%20",
			"%2A",
			"x%2A",
			"%C3%8A",
		];
		function randomPattern(): string {
			let pattern = "";
			let names = 0;
			for (let segments = 1 + random(3); segments > 0; segments--) {
				pattern += "/";
				if (random(3) === 0) {
					pattern += pick(["a", "b", "ab", "x"]);
					continue;
				}
				if (random(2) === 0) pattern += pick(["a", "x", "@"]);
				pattern += `{p${names++}}`;
				while (random(3) === 0)
					pattern += pick(["-", ".", "a", "2", "A"]) + `{p${names++}}`;
				if (random(3) === 0) pattern += pick(["-", ".x", "b", "2", "A"]);
			}
			if (random(4) === 0) {
				pattern += "{+rest}";
				if (random(2) === 0) {
					pattern += pick([".x", "/a", "/a.b", "b", "2", "A", "/x%2A"]);
				}
			}
			return pattern;
		}
		function randomPath(): string {
			let path = "";
			for (let segments = 1 + random(4); segments > 0; segments--) {
				path +=
					"/" +
					(random(8) === 0
						? ""
						: pick(words) + pick(["", ...words]) + pick(["", "", ...words]));
			}
			return path;
		}
		// What the matcher gives for what the expression found.
		const decoded = (groups: string[]) =>
			groups.map((group, i) =>
				// The rest of a path is given as it is.
				i === groups.length - 1 && group.startsWith("/")
					? group
					: decodeURIComponent(group),
			);

		test("one route at a time", () => {
			let matches = 0;
			for (let round = 0; round < 400; round++) {
				const pattern = randomPattern();
				const m = matcher("GET " + pattern);
				const re = toRegExp(pattern);
				const names = parsePattern(pattern).names;
				for (let n = 0; n < 40; n++) {
					const path = randomPath();
					const expected = re.exec(path);
					const result = m.find("GET", path);
					expect(result.found, `${pattern} on ${path}`).toBe(expected !== null);
					if (result.found && expected) {
						matches++;
						expect(names.map((name) => result.params[name])).toEqual(
							decoded(expected.slice(1)),
						);
					}
				}
			}
			// The test is worth nothing if hardly anything matches.
			expect(matches).toBeGreaterThan(200);
		});

		test("many routes: a route is found when one matches, and it is one that matches", () => {
			for (let round = 0; round < 150; round++) {
				const patterns = new Map<string, RegExp>();
				const m = create();
				for (let n = 0; n < 12; n++) {
					const pattern = randomPattern();
					// The same route in other names is the first one, and both
					// match what either does.
					m.add("GET", pattern, pattern);
					patterns.set(pattern, toRegExp(pattern));
				}
				for (let n = 0; n < 40; n++) {
					const path = randomPath();
					const result = m.find("GET", path);
					const candidates = [...patterns].filter(([, re]) => re.test(path));
					expect(result.found, `${[...patterns.keys()]} on ${path}`).toBe(
						candidates.length > 0,
					);
					if (result.found) {
						const expected = patterns.get(result.data)!.exec(path)!;
						const names = parsePattern(result.data).names;
						expect(names.map((name) => result.params[name])).toEqual(
							decoded(expected.slice(1)),
						);
					}
				}
			}
		});
	});
});
