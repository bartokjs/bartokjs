import { describe, expect, expectTypeOf, test, vi } from "vitest";
import type { RoutesOf } from "./app.ts";
import { createClient, type ClientOptions } from "./client.ts";
import { NO_MATCH, type Handler, type NoMatch } from "./composer.ts";
import { bartok, chain } from "./http.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import { readText } from "./readers.ts";
import { json, text, type SerializedResponse } from "./response.ts";
import { compileRouteMatcher } from "./route-compiler.ts";
import { RouteMatcher } from "./route-matcher.ts";

function request(
	method: string,
	path: string,
	headers: Record<string, string> = {},
): BaseContext {
	return {
		request: {
			method,
			path,
			headers: new Headers(headers),
		} as unknown as BartokRequest,
	};
}

// "200 body", with the `allow` header if there is one.
async function call(
	handler: Handler<BaseContext, SerializedResponse, any>,
	method: string,
	path: string,
	headers?: Record<string, string>,
): Promise<string> {
	const response = await handler(request(method, path, headers));
	const body = typeof response.body === "string" ? ` ${response.body}` : "";
	const allow = response.headers.get("allow");
	return `${response.status}${body}${allow === null ? "" : ` [${allow}]`}`;
}

const role = (ctx: BaseContext) => ctx.request.headers.get("x-role");

describe("a route that declines", () => {
	test("leaves the request to the next route with the same pattern", async () => {
		const handler = bartok()
			.get("/", (ctx) => (role(ctx) === "admin" ? text("admin") : NO_MATCH))
			.get("/", (ctx) => (role(ctx) === "user" ? text("user") : NO_MATCH))
			.get("/", () => text("anyone"))
			.createHandler();

		expect(await call(handler, "GET", "/", { "x-role": "admin" })).toBe(
			"200 admin",
		);
		expect(await call(handler, "GET", "/", { "x-role": "user" })).toBe(
			"200 user",
		);
		expect(await call(handler, "GET", "/")).toBe("200 anyone");
	});

	test("leaves it to a route with a less exact pattern", async () => {
		const handler = bartok()
			.get("/users/me", (ctx) => (role(ctx) ? text("me") : NO_MATCH))
			.get("/users/{id}", (ctx) =>
				/^\d+$/.test(ctx.params.id) ? text(`user ${ctx.params.id}`) : NO_MATCH,
			)
			.get("/users/{name}", (ctx) => text(`named ${ctx.params.name}`))
			.get("{+rest}", (ctx) => text(`rest ${ctx.params.rest}`))
			.createHandler();

		expect(await call(handler, "GET", "/users/me", { "x-role": "x" })).toBe(
			"200 me",
		);
		expect(await call(handler, "GET", "/users/me")).toBe("200 named me");
		expect(await call(handler, "GET", "/users/7")).toBe("200 user 7");
		expect(await call(handler, "GET", "/other")).toBe("200 rest /other");
	});

	test("leaves it to a route for every method", async () => {
		const handler = bartok()
			.get("/a", () => NO_MATCH)
			.all("/a", (ctx) => text(`any ${ctx.request.method}`))
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("200 any GET");
	});

	test("is a 404 when no other route has the path", async () => {
		const handler = bartok()
			.get("/a", () => NO_MATCH)
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("404");
	});

	test("is a 405 when the path only has routes for other methods left", async () => {
		const handler = bartok()
			.get("/a", () => NO_MATCH)
			.post("/a", () => text("posted"))
			.createHandler();
		// Not `GET`: the route that had it is as if it were not there.
		expect(await call(handler, "GET", "/a")).toBe("405 [POST]");
	});

	test("goes to onNoRoute, with the hooks before it", async () => {
		const handler = bartok()
			.decorate("site", "example")
			.get("/a", () => NO_MATCH)
			.onNoRoute((miss, ctx) =>
				text(`${ctx.site} has no ${ctx.request.path}`, { status: miss.status }),
			)
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("404 example has no /a");
	});

	test("can decline as a promise", async () => {
		const handler = bartok()
			.get("/a", async () => NO_MATCH)
			.get("/a", async () => text("second"))
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("200 second");
	});

	test("stays synchronous when nothing returns a promise", () => {
		const handler = bartok()
			.get("/a", () => NO_MATCH)
			.get("/a", () => text("second"))
			.createHandler();
		const response = handler(request("GET", "/a"));
		expect(response).not.toBeInstanceOf(Promise);
		expect((response as SerializedResponse).body).toBe("second");
	});

	test("answers a HEAD through the GET routes that are left", async () => {
		const handler = bartok()
			.head("/a", () => NO_MATCH)
			.get("/a", () => NO_MATCH)
			.get("/a", () => text("second", { headers: { "x-route": "second" } }))
			.createHandler();
		const response = await handler(request("HEAD", "/a"));
		expect(response.status).toBe(200);
		expect(response.headers.get("x-route")).toBe("second");
	});

	test("works the same with the compiled engine", async () => {
		const handler = bartok()
			.get("/users/{id}", (ctx) =>
				ctx.params.id === "7" ? text("seven") : NO_MATCH,
			)
			.get("/users/{name}", (ctx) => text(`named ${ctx.params.name}`))
			.createHandler({ compileMatcher: compileRouteMatcher });
		expect(await call(handler, "GET", "/users/7")).toBe("200 seven");
		expect(await call(handler, "GET", "/users/x%20y")).toBe("200 named x y");
	});
});

describe("who can decline", () => {
	const second = (ctx: { request: BartokRequest }) =>
		text(`second ${ctx.request.path}`);

	test.each([
		["beforeHandler", chain().beforeHandler(() => NO_MATCH)],
		[
			"beforeHandler, as a promise",
			chain().beforeHandler(async () => NO_MATCH),
		],
		["derive", chain().derive("user", () => NO_MATCH)],
		["derive, as a promise", chain().derive("user", async () => NO_MATCH)],
		["wrap", chain().wrap(() => NO_MATCH)],
		["wrap, as a promise", chain().wrap(async () => NO_MATCH)],
		["wrapDerive", chain().wrapDerive("user", () => NO_MATCH)],
		[
			"wrapDerive, as a promise",
			chain().wrapDerive("user", async () => NO_MATCH),
		],
	])("%s, as a hook of one route", async (_, hooks) => {
		const reached = vi.fn();
		const handler = bartok()
			.get("/a", hooks, () => {
				reached();
				return text("first");
			})
			.get("/a", second)
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("200 second /a");
		expect(reached).not.toHaveBeenCalled();
	});

	test("refine and wrapRefine", async () => {
		const handler = bartok()
			.decorate("user", "x" as string | undefined)
			.get(
				"/a",
				chain<BaseContext & { user: string | undefined }>().refine(
					"user",
					() => NO_MATCH,
				),
				() => text("first"),
			)
			.get(
				"/a",
				chain<BaseContext & { user: string | undefined }>().wrapRefine(
					"user",
					async () => NO_MATCH,
				),
				() => text("second"),
			)
			.get("/a", () => text("third"))
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("200 third");
	});

	test("a hook of the chain declines for every route after it", async () => {
		const handler = bartok()
			.get("/open", () => text("open"))
			.useGroup("/", (admin) =>
				admin
					.beforeHandler((ctx) =>
						role(ctx) === "admin" ? undefined : NO_MATCH,
					)
					.get("/", () => text("dashboard"))
					.get("/users", () => text("users")),
			)
			.get("/", () => text("landing"))
			.createHandler();

		expect(await call(handler, "GET", "/", { "x-role": "admin" })).toBe(
			"200 dashboard",
		);
		expect(await call(handler, "GET", "/")).toBe("200 landing");
		expect(await call(handler, "GET", "/users")).toBe("404");
		expect(await call(handler, "GET", "/open")).toBe("200 open");
	});

	test("a hook of the chain that declines for onNoRoute too leaves the plain answer", async () => {
		const handler = bartok()
			.beforeHandler(() => NO_MATCH)
			.get("/a", () => text("a"))
			.onNoRoute(() => text("custom", { status: 404 }))
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("404");
		expect(await call(handler, "GET", "/nowhere")).toBe("404");
	});

	test("a chain without routes cannot: it is an error", async () => {
		const onUnhandledError = vi.fn();
		const handler = chain().createHandler(
			// @ts-expect-error -- a handler of a chain cannot decline
			() => NO_MATCH,
			{ onUnhandledError },
		);
		const response = await handler(request("GET", "/"));
		expect(response.status).toBe(500);
		expect(onUnhandledError).toHaveBeenCalledOnce();
		expect(String(onUnhandledError.mock.calls[0]![0])).toContain(
			"NO_MATCH was returned where there are no other routes to try",
		);
	});
});

describe("what a route that declined leaves behind", () => {
	test("none of its return path runs", async () => {
		const seen: string[] = [];
		const handler = bartok()
			.get(
				"/a",
				chain()
					.wrap(() => ({
						afterHandler: () => void seen.push("wrap afterHandler"),
						afterSerialization: () => void seen.push("wrap afterSerialization"),
						onError: () => void seen.push("wrap onError"),
					}))
					.afterHandler(() => void seen.push("afterHandler"))
					.afterSerialization(() => void seen.push("afterSerialization"))
					.onError(() => void seen.push("onError")),
				() => NO_MATCH,
			)
			.get(
				"/a",
				chain().afterHandler(() => void seen.push("second afterHandler")),
				() => text("second"),
			)
			.createHandler();

		expect(await call(handler, "GET", "/a")).toBe("200 second");
		expect(seen).toEqual(["second afterHandler"]);
	});

	test("the next route starts with a context of its own", async () => {
		const handler = bartok()
			.get(
				"/users/{id}",
				chain().derive("user", () => "from the first"),
				() => NO_MATCH,
			)
			.get("/users/{name}", (ctx) =>
				json({ keys: Object.keys(ctx).sort(), params: ctx.params }),
			)
			.createHandler();
		const response = await handler(request("GET", "/users/7"));
		expect(JSON.parse(response.body as string)).toEqual({
			keys: ["params", "request", "route"],
			params: { name: "7" },
		});
	});

	test("a hook that both routes have runs for each", async () => {
		const loaded = vi.fn(() => "session");
		const handler = bartok()
			.derive("session", loaded)
			.get("/a", () => NO_MATCH)
			.get("/a", (ctx) => text(ctx.session))
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("200 session");
		expect(loaded).toHaveBeenCalledTimes(2);
	});

	test("an error after a decline is the second route's", async () => {
		const onUnhandledError = vi.fn();
		const handler = bartok()
			.get("/a", () => NO_MATCH)
			.get(
				"/a",
				chain().onError(() => text("caught", { status: 500 })),
				() => {
					throw new Error("broken");
				},
			)
			.createHandler({ onUnhandledError });
		expect(await call(handler, "GET", "/a")).toBe("500 caught");
		expect(onUnhandledError).not.toHaveBeenCalled();
	});
});

describe("rejectDuplicateRoutes", () => {
	test("makes a route that is added twice an error", () => {
		const app = bartok()
			.get("/a", () => text("first"))
			.get("/a", () => text("second"));
		expect(() => app.createHandler({ rejectDuplicateRoutes: true })).toThrow(
			new TypeError("Route GET /a is already registered"),
		);
		// Without it the second one waits for the first to decline.
		expect(() => app.createHandler()).not.toThrow();
	});

	test("the names of the parameters do not count", () => {
		const app = bartok()
			.all("/users/{id}", () => text("first"))
			.all("/users/{name}", () => text("second"));
		expect(() => app.createHandler({ rejectDuplicateRoutes: true })).toThrow(
			new TypeError(
				"Route (every method) /users/{name} is already registered as /users/{id}",
			),
		);
	});

	test("a plugin that is used twice is reported", () => {
		const routes = bartok().get("/a", () => text("a"));
		const app = bartok().use(routes).use(routes);
		expect(() => app.createHandler({ rejectDuplicateRoutes: true })).toThrow(
			"Route GET /a is already registered",
		);
	});

	test("routes that only share a path are fine", () => {
		const app = bartok()
			.get("/a", () => text("get"))
			.head("/a", () => text(""))
			.post("/a", () => text("post"))
			.all("/a", () => text("any"))
			.get("/{b}", () => text("b"));
		expect(() =>
			app.createHandler({ rejectDuplicateRoutes: true }),
		).not.toThrow();
	});
});

describe("types", () => {
	test("a route's responses do not have it", () => {
		const app = bartok()
			.get("/a", (ctx) => (role(ctx) ? json({ admin: true }) : NO_MATCH))
			.get("/a", () => text("anyone"));
		void app;

		type Response = RoutesOf<typeof app>["response"];
		expectTypeOf<Response["typedBody"]>().toEqualTypeOf<
			string | { admin: boolean }
		>();
		expectTypeOf<Extract<Response, NoMatch>>().toBeNever();

		const promised = bartok().get("/a", async (ctx) =>
			role(ctx) ? json({ admin: true }) : NO_MATCH,
		);
		void promised;
		expectTypeOf<
			RoutesOf<typeof promised>["response"]["typedBody"]
		>().toEqualTypeOf<{ admin: boolean }>();
	});

	test("a client gets the responses of every route of the pattern", () => {
		const api = bartok()
			.get("/", (ctx) => (role(ctx) ? json({ admin: true }) : NO_MATCH))
			.get("/", () => text("anyone", { status: 203 }))
			.get("/same", () => json({ a: 1 }))
			.get("/same", () => text("b"));
		void api;
		const options = {
			baseUrl: "http://localhost",
			readers: { "text/plain": readText },
		} satisfies ClientOptions;
		const client = createClient<typeof api, typeof options>(options);

		async function calls() {
			const root = await client.get("/");
			if (root.status === 200) {
				expectTypeOf(root.body).toEqualTypeOf<{ admin: boolean }>();
			} else if (root.status === 203) {
				expectTypeOf(root.body).toEqualTypeOf<string>();
			} else {
				// What neither route declares, and no more.
				expectTypeOf(root.body).toEqualTypeOf<unknown>();
				expectTypeOf(root.status).not.toExtend<200 | 203>();
			}

			// The same status from both: the content type tells them apart.
			const same = await client.get("/same");
			if (same.status === 200) {
				expectTypeOf(same.body).toEqualTypeOf<string | { a: number }>();
				if (same.contentType === "application/json") {
					expectTypeOf(same.body).toEqualTypeOf<{ a: number }>();
				}
			}
		}
		void calls;
	});

	test("a key that a hook derives does not have it", () => {
		bartok()
			.derive("user", (ctx) => role(ctx) ?? NO_MATCH)
			.refine("user", (ctx) =>
				ctx.user === "admin" ? ("admin" as const) : NO_MATCH,
			)
			.get("/a", (ctx) => {
				expectTypeOf(ctx.user).toEqualTypeOf<"admin">();
				return text(ctx.user);
			});
	});

	test("where there is no going on, it is refused", () => {
		bartok()
			// @ts-expect-error -- the response is there: nothing can decline now
			.afterHandler(() => NO_MATCH)
			// @ts-expect-error -- nor after an error
			.onError(() => NO_MATCH)
			// @ts-expect-error -- and onNoRoute is the end of the line
			.onNoRoute(() => NO_MATCH);
	});
});

describe("findNext", () => {
	function matcher(...routes: string[]): RouteMatcher<string> {
		const result = new RouteMatcher<string>();
		for (const route of routes) {
			const space = route.indexOf(" ");
			result.add(route.slice(0, space), route.slice(space + 1), route);
		}
		return result;
	}

	// Every route that answers, in the order in which a request would get
	// them, and then the miss.
	function all(
		m: RouteMatcher<string>,
		method: string,
		path: string,
	): string[] {
		const declined = new Set<string>();
		const seen: string[] = [];
		for (;;) {
			const result = m.findNext(method, path, declined);
			if (!result.found) {
				seen.push(
					result.allow
						? `${result.status} ${result.allow.join(",")}`
						: String(result.status),
				);
				return seen;
			}
			const params = Object.entries(result.params)
				.map(([name, value]) => ` ${name}=${value}`)
				.join("");
			seen.push(result.data + params);
			declined.add(result.data);
		}
	}

	test("gives the routes of one pattern in the order they were added", () => {
		const m = matcher("GET /a", "POST /a", "GET /a", "GET /a");
		m.add("GET", "/a", "third");
		expect(all(m, "GET", "/a").slice(0, 2)).toEqual(["GET /a", "third"]);
	});

	test("goes from the most exact pattern to the least", () => {
		const m = matcher(
			" {+rest}",
			"GET /users/{id}",
			"GET /users/me",
			"GET /users/{name}.json",
			"GET /users{+rest}",
			" /users/me",
		);
		expect(all(m, "GET", "/users/me")).toEqual([
			"GET /users/me",
			" /users/me",
			"GET /users/{id} id=me",
			"GET /users{+rest} rest=/me",
			" {+rest} rest=/users/me",
			"404",
		]);
		expect(all(m, "GET", "/users/a.json")).toEqual([
			"GET /users/{name}.json name=a",
			"GET /users/{id} id=a.json",
			"GET /users{+rest} rest=/a.json",
			" {+rest} rest=/users/a.json",
			"404",
		]);
	});

	test("among routes that take the rest: the longest text after it first", () => {
		const m = matcher(
			"GET /docs{+page}",
			"GET /docs{+page}.json",
			"GET /docs{+page}/data.json",
			"GET /docs/{id}",
			"POST /docs{+page}/data.json",
		);
		m.add("GET", "/docs{+other}/data.json", "second");
		expect(all(m, "GET", "/docs/a/data.json")).toEqual([
			"GET /docs{+page}/data.json page=/a",
			"second other=/a",
			"GET /docs{+page}.json page=/a/data",
			"GET /docs{+page} page=/a/data.json",
			// The route for another method is still there.
			"405 POST",
		]);
		expect(all(m, "GET", "/docs/data.json")).toEqual([
			"GET /docs/{id} id=data.json",
			"GET /docs{+page}/data.json page=",
			"second other=",
			"GET /docs{+page}.json page=/data",
			"GET /docs{+page} page=/data.json",
			"405 POST",
		]);
		expect(all(m, "POST", "/docs/a/data.json")).toEqual([
			"POST /docs{+page}/data.json page=/a",
			"405 GET,HEAD",
		]);
	});

	test("a method whose routes are all left out is not in a 405", () => {
		const m = matcher("GET /a", "POST /a", "PUT /a");
		expect(all(m, "GET", "/a")).toEqual(["GET /a", "405 POST,PUT"]);
		expect(all(m, "HEAD", "/a")).toEqual(["GET /a", "405 POST,PUT"]);
	});

	test("for a HEAD: its own routes, then the GET routes, then every method", () => {
		const m = matcher(" /a", "GET /a", "HEAD /a");
		m.add("GET", "/a", "GET second");
		m.add("HEAD", "/a", "HEAD second");
		expect(all(m, "HEAD", "/a")).toEqual([
			"HEAD /a",
			"HEAD second",
			"GET /a",
			"GET second",
			" /a",
			"404",
		]);
	});

	test("a parameter that cannot be decoded is still a 400", () => {
		const m = matcher("GET /users/{id}", "GET /users/{name}");
		expect(
			m.findNext("GET", "/users/%ff", new Set(["GET /users/{id}"])),
		).toEqual({
			found: false,
			status: 400,
		});
	});

	// `findNext` has a lookup of its own, apart from the one of `find`. With
	// nothing left out, the two must agree on everything.
	test("with nothing left out it is find", () => {
		const routes = [
			"GET /",
			"GET /api/articles",
			"POST /api/articles",
			"GET /api/articles/feed",
			"GET /api/articles/{slug}",
			"DELETE /api/articles/{slug}/comments/{id}",
			"GET /map/{lat}-{lng}",
			"GET /map/{lat}-{lng}-{zoom}",
			"GET /users/@{name}",
			"GET /users/{id}",
			"GET /pages/{name}.html",
			" /pages/{name}",
			"GET /files{+path}",
			"POST /files/upload",
			" /any",
			"HEAD /api/articles",
			"GET /a/{b}/c",
			"GET /a/b",
			"GET /convert/{from}2{to}",
			"GET /img/{name}A",
			"GET /img/{anything}",
			"GET /files{+path}.json",
			"PUT /files{+path}/meta",
			"GET /hex{+r}0",
			"GET {+rest}/data.json",
		];
		const m = matcher(...routes);
		const paths = [
			"/",
			"//",
			"/api/articles",
			"/api/articles/",
			"/api/articles/feed",
			"/api/articles/x",
			"/api/articles/x/comments/7",
			"/api/articles/x/comments",
			"/map/1-2",
			"/map/1-2-3",
			"/map/1",
			"/map/-2",
			"/users/@a",
			"/users/a",
			"/users/",
			"/users",
			"/pages/a.html",
			"/pages/a",
			"/pages/.html",
			"/files",
			"/files/",
			"/files/a/b",
			"/files/upload",
			"/filesystem",
			"/any",
			"/a/b",
			"/a/b/c",
			"/a/x/c/",
			"/api/articles/caf%C3%A9",
			"/api/articles/%ff",
			"/nothing/here",
			"/convert/png2jpg",
			"/convert/new%20york2boston",
			"/convert/a%20b",
			"/convert/a%22",
			"/img/xA",
			"/img/x%2A",
			"/img/x%2AA",
			"/files.json",
			"/files/a/b.json",
			"/files/a/b.json/",
			"/files/a/meta",
			"/files/meta",
			"/filesx.json",
			"/hex/a0",
			"/hex/a%20",
			"/hex/%200",
			"/data.json",
			"/x/y/data.json",
			"/api/articles/data.json",
		];
		const none = new Set<string>();
		for (const method of ["GET", "HEAD", "POST", "DELETE", "PATCH"]) {
			for (const path of paths) {
				expect(m.findNext(method, path, none), `${method} ${path}`).toEqual(
					m.find(method, path),
				);
			}
		}
	});
});
