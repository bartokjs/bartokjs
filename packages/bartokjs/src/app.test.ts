import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, expectTypeOf, test, vi } from "vitest";
import { createNodeListener } from "./adapter-node/index.ts";
import type { RouteDef, RoutesOf } from "./app.ts";
import {
	NO_MATCH,
	rewrite,
	type Handler,
	type ProducedBy,
} from "./composer.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import {
	empty,
	json,
	text,
	type SerializedResponse,
	type TypedResponse,
} from "./response.ts";
import { bartok, chain, plugin, type Chain } from "./http.ts";
import { compileRouteMatcher } from "./route-compiler.ts";

// A context for a request that has a method, a path and headers only.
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

// "200 body", with the headers that were set, if any.
async function call(
	handler: Handler<BaseContext, SerializedResponse, any>,
	method: string,
	path: string,
	headers?: Record<string, string>,
): Promise<string> {
	const response = await handler(request(method, path, headers));
	const body = typeof response.body === "string" ? ` ${response.body}` : "";
	const extra = [...response.headers]
		.filter(([name]) => name !== "content-type")
		.map(([name, value]) => ` [${name}: ${value}]`)
		.join("");
	return `${response.status}${body}${extra}`;
}

describe("routes", () => {
	const handler = bartok()
		.get("/", () => text("home"))
		.get("/users/{id}", (ctx) => text(`user ${ctx.params.id}`))
		.post("/users", () => text("created", { status: 201 }))
		.put("/users/{id}", (ctx) => text(`put ${ctx.params.id}`))
		.patch("/users/{id}", (ctx) => text(`patch ${ctx.params.id}`))
		.delete("/users/{id}", (ctx) => text(`delete ${ctx.params.id}`))
		.route("PURGE", "/cache", () => text("purged"))
		.route("", "/any", (ctx) => text(`any ${ctx.request.method}`))
		.get("/files{+rest}", (ctx) => text(`files ${ctx.params.rest}`))
		.createHandler();

	test.each([
		["GET", "/", "200 home"],
		["GET", "/users/7", "200 user 7"],
		["GET", "/users/caf%C3%A9", "200 user café"],
		["POST", "/users", "201 created"],
		["PUT", "/users/7", "200 put 7"],
		["PATCH", "/users/7", "200 patch 7"],
		["DELETE", "/users/7", "200 delete 7"],
		["PURGE", "/cache", "200 purged"],
		["BREW", "/any", "200 any BREW"],
		["GET", "/files/a/b", "200 files /a/b"],
		["GET", "/users/7/", "200 user 7"],
	])("%s %s", async (method, path, expected) => {
		expect(await call(handler, method, path)).toBe(expected);
	});

	test("a path that no route has is a 404", async () => {
		expect(await call(handler, "GET", "/nope")).toBe("404");
	});

	test("a path with routes for other methods is a 405 that names them", async () => {
		expect(await call(handler, "DELETE", "/users")).toBe("405 [allow: POST]");
		expect(await call(handler, "POST", "/users/7")).toBe(
			"405 [allow: GET, HEAD, PUT, PATCH, DELETE]",
		);
	});

	test("a parameter that cannot be decoded is a 400", async () => {
		expect(await call(handler, "GET", "/users/%FF")).toBe("400");
	});

	test("the context that is passed in is not changed", async () => {
		const ctx = request("GET", "/users/7");
		await handler(ctx);
		expect(Object.keys(ctx)).toEqual(["request"]);
	});

	test.each(["get", "Get", "pOST", "m-search"])(
		"a method in small letters is reported where it is written: %s",
		(method) => {
			expect(() => bartok().route(method, "/a", () => text("x"))).toThrow(
				TypeError,
			);
			expect(() => bartok().route(method, "/a", () => text("x"))).toThrow(
				`Route ${method} /a: HTTP methods are case-sensitive: use "${method.toUpperCase()}"`,
			);
		},
	);

	test.each(["GE T", "GET\r\n", "G/T", "GET,POST", "GÉT", "get it"])(
		"what is no method is reported where it is written: %j",
		(method) => {
			expect(() => bartok().route(method, "/a", () => text("x"))).toThrow(
				`Route ${JSON.stringify(method)} /a: not a valid HTTP method`,
			);
		},
	);

	test("a method that is none of the usual ones is a method", async () => {
		const handler = bartok()
			.route("M-SEARCH", "/a", () => text("searched"))
			.route("PROPFIND", "/a", () => text("found"))
			.route("", "/b", () => text("every"))
			.createHandler();
		expect(await call(handler, "M-SEARCH", "/a")).toBe("200 searched");
		expect(await call(handler, "PROPFIND", "/a")).toBe("200 found");
		expect(await call(handler, "X", "/b")).toBe("200 every");
	});

	test("a malformed pattern is reported where it is written", () => {
		expect(() => bartok().get("/a//b", () => text("x"))).toThrow(
			'Invalid route pattern "/a//b": an empty segment',
		);
	});

	test("of the same route twice, the first one answers", async () => {
		const app = bartok()
			.get("/users/{id}", () => text("a"))
			.get("/users/{name}", () => text("b"));
		expect(await call(app.createHandler(), "GET", "/users/7")).toBe("200 a");
	});

	test("a route written as a statement is still a route", async () => {
		const app = bartok();
		app.get("/a", () => text("a"));
		expect(await call(app.createHandler(), "GET", "/a")).toBe("200 a");
	});

	test("routes that are added after the handler was made are not in it", async () => {
		const app = bartok().get("/a", () => text("a"));
		const before = app.createHandler();
		app.get("/b", () => text("b"));
		expect(await call(before, "GET", "/b")).toBe("404");
		expect(await call(app.createHandler(), "GET", "/b")).toBe("200 b");
	});

	test("with a prepared context", async () => {
		const prepared = bartok()
			.get("/users/{id}", (ctx) => text(`user ${ctx.params.id}`))
			.createHandler({ baseKeys: ["request"] });
		const ctx = prepared.createContext();
		ctx.request = request("GET", "/users/7").request;
		const response = await prepared.run(ctx);
		expect(response.body).toBe("user 7");
	});

	test("with a context prepared by the host", async () => {
		const handler = bartok()
			.get("/users/{id}", (ctx) => text(`user ${ctx.params.id}`))
			.createHandler();
		expect(() => handler.createContext()).toThrow("prepare()");
		handler.prepare(["request"]);
		const ctx = handler.createContext();
		ctx.request = request("GET", "/users/7").request;
		expect((await handler.run(ctx)).body).toBe("user 7");
		expect(await call(handler, "GET", "/users/8")).toBe("200 user 8");
	});

	test("with the compiled matcher", async () => {
		const compiled = bartok()
			.get("/users/{id}", (ctx) => text(`user ${ctx.params.id}`))
			.createHandler({ compileMatcher: compileRouteMatcher });
		expect(await call(compiled, "GET", "/users/7")).toBe("200 user 7");
		expect(await call(compiled, "POST", "/users/7")).toBe(
			"405 [allow: GET, HEAD]",
		);
		expect(await call(compiled, "GET", "/x")).toBe("404");
	});
});

describe("hooks apply to the routes after them", () => {
	test("a hook covers what follows and nothing before", async () => {
		const handler = bartok()
			.get("/before", (ctx) => text(`before ${"user" in ctx}`))
			.derive("user", () => "alice")
			.get("/after", (ctx) => text(`after ${ctx.user}`))
			.createHandler();
		expect(await call(handler, "GET", "/before")).toBe("200 before false");
		expect(await call(handler, "GET", "/after")).toBe("200 after alice");
	});

	test("a guard in the chain answers for the routes after it", async () => {
		const handler = bartok()
			.get("/open", () => text("open"))
			.beforeHandler((ctx) =>
				ctx.request.headers.get("x-key") === "s3cret"
					? undefined
					: text("no", { status: 401 }),
			)
			.get("/closed", () => text("closed"))
			.createHandler();
		expect(await call(handler, "GET", "/open")).toBe("200 open");
		expect(await call(handler, "GET", "/closed")).toBe("401 no");
		expect(await call(handler, "GET", "/closed", { "x-key": "s3cret" })).toBe(
			"200 closed",
		);
	});

	test("a hook runs only for a request that reaches one of its routes", async () => {
		const seen: string[] = [];
		const handler = bartok()
			.get("/a", () => text("a"))
			.beforeHandler((ctx) => void seen.push(ctx.request.path))
			.get("/b", () => text("b"))
			.createHandler();
		await call(handler, "GET", "/a");
		expect(seen).toEqual([]);
		await call(handler, "GET", "/b");
		// Not for a request that no route answers.
		await call(handler, "GET", "/c");
		await call(handler, "POST", "/b");
		expect(seen).toEqual(["/b"]);
	});
});

describe("a request that no route can answer", () => {
	const hooks: string[] = [];
	const stamped = () =>
		bartok()
			.beforeHandler((ctx) => void hooks.push(ctx.request.path))
			.afterSerialization((response) => {
				response.headers.set("x-app", "1");
			})
			.get("/a", () => text("a"))
			.post("/b", () => text("b"))
			.get("/c/{id}", () => text("c"));

	test("gets an empty response, and no hook runs", async () => {
		hooks.length = 0;
		const handler = stamped().createHandler();
		expect(await call(handler, "GET", "/a")).toBe("200 a [x-app: 1]");
		expect(await call(handler, "GET", "/x")).toBe("404");
		expect(await call(handler, "GET", "/b")).toBe("405 [allow: POST]");
		expect(await call(handler, "GET", "/c/%FF")).toBe("400");
		expect(hooks).toEqual(["/a"]);
	});

	test("each 405 gets its own list of methods, also when requests overlap", async () => {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const handler = bartok()
			.get("/a", () => text("a"))
			.post("/b", () => text("b"))
			.onNoRoute(async (miss) => {
				await gate;
				return miss.status === 405
					? text(miss.allow.join(), { status: 405 })
					: undefined;
			})
			.createHandler();
		const first = call(handler, "PUT", "/a");
		const second = call(handler, "PUT", "/b");
		release();
		expect(await first).toBe("405 GET,HEAD");
		expect(await second).toBe("405 POST");
	});

	test("an app's createHandler takes no handler", () => {
		const app = bartok().get("/a", () => text("a"));
		expect(() =>
			// @ts-expect-error: that is for a chain
			app.createHandler(() => text("nothing here", { status: 404 })),
		).toThrow(/does not accept a handler/);
	});
});

describe("onNoRoute", () => {
	const routes = () =>
		bartok()
			.get("/a", () => text("a"))
			.post("/b", () => text("b"))
			.put("/b", () => text("b"))
			.get("/c/{id}", () => text("c"));

	test("is told why no route answers", async () => {
		const handler = routes()
			.onNoRoute((miss, ctx) => {
				expectTypeOf(miss.status).toEqualTypeOf<400 | 404 | 405>();
				if (miss.status === 405) {
					expectTypeOf(miss.allow).toEqualTypeOf<readonly string[]>();
					return text(
						`${ctx.request.method} is not one of ${miss.allow.join(", ")}`,
						{
							status: 405,
						},
					);
				}
				// @ts-expect-error: only a 405 has methods
				void miss.allow;
				return text(`${miss.status} for ${ctx.request.path}`, {
					status: miss.status,
				});
			})
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("200 a");
		expect(await call(handler, "GET", "/x")).toBe("404 404 for /x");
		expect(await call(handler, "GET", "/b")).toBe(
			"405 GET is not one of POST, PUT",
		);
		expect(await call(handler, "GET", "/c/%FF")).toBe("400 400 for /c/%FF");
	});

	test("runs inside the hooks before it, and not those after", async () => {
		const handler = bartok()
			.decorate("site", "example")
			.afterHandler((response) => {
				response.headers.set("x-before", "1");
			})
			.onNoRoute((_miss, ctx) => {
				// @ts-expect-error: added after this
				void ctx.later;
				return text(`${ctx.site} ${"later" in ctx}`, { status: 404 });
			})
			.decorate("later", true)
			.afterHandler((response) => {
				response.headers.set("x-after", "1");
			})
			.get("/a", () => text("a"))
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe(
			"200 a [x-after: 1] [x-before: 1]",
		);
		expect(await call(handler, "GET", "/x")).toBe(
			"404 example false [x-before: 1]",
		);
	});

	test("a guard before it answers first", async () => {
		const handler = bartok()
			.beforeHandler((ctx) =>
				ctx.request.headers.get("x-user")
					? undefined
					: text("log in", { status: 401 }),
			)
			.get("/a", () => text("a"))
			.onNoRoute(() => text("nothing here", { status: 404 }))
			.createHandler();
		expect(await call(handler, "GET", "/x")).toBe("401 log in");
		expect(await call(handler, "GET", "/x", { "x-user": "bob" })).toBe(
			"404 nothing here",
		);
	});

	test("a handler that returns nothing leaves it to the empty response", async () => {
		for (const wait of [false, true]) {
			const handler = routes()
				.afterSerialization((response) => {
					response.headers.set("x-app", "1");
				})
				.onNoRoute((miss) => {
					const answer =
						miss.status === 404 ? text("lost", { status: 404 }) : undefined;
					return wait ? Promise.resolve(answer) : answer;
				})
				.createHandler();
			expect(await call(handler, "GET", "/x")).toBe("404 lost [x-app: 1]");
			// Still inside the hooks before it.
			expect(await call(handler, "GET", "/b")).toBe(
				"405 [allow: POST, PUT] [x-app: 1]",
			);
			expect(await call(handler, "GET", "/c/%FF")).toBe("400 [x-app: 1]");
		}
	});

	test("without a handler it is for the hooks alone", async () => {
		const handler = routes()
			.afterSerialization((response) => {
				response.headers.set("x-app", "1");
			})
			.onNoRoute()
			.createHandler();
		expect(await call(handler, "GET", "/x")).toBe("404 [x-app: 1]");
		expect(await call(handler, "GET", "/b")).toBe(
			"405 [allow: POST, PUT] [x-app: 1]",
		);
		expect(await call(handler, "GET", "/c/%FF")).toBe("400 [x-app: 1]");
		// Two for one place are reported, with a handler or without.
		expect(() => routes().onNoRoute().onNoRoute().createHandler()).toThrow();
	});

	test("a handler that gives an object with a then is waited for", async () => {
		// What a library may give in place of a promise.
		const later = <T>(value: T): Promise<T> =>
			({
				then(resolve: (value: T) => void) {
					resolve(value);
				},
			}) as unknown as Promise<T>;

		const handler = routes()
			.onNoRoute((miss) =>
				later(miss.status === 404 ? text("lost", { status: 404 }) : undefined),
			)
			.createHandler();

		expect(await call(handler, "GET", "/x")).toBe("404 lost");
		// One that resolves to nothing leaves it to the empty response.
		expect(await call(handler, "GET", "/b")).toBe("405 [allow: POST, PUT]");
	});

	test("an error that it throws is handled like any other", async () => {
		const handler = routes()
			.onError(() => text("caught", { status: 500 }))
			.onNoRoute(() => {
				throw new Error("broken");
			})
			.createHandler();
		expect(await call(handler, "GET", "/x")).toBe("500 caught");
	});

	test("answers where its app answers", async () => {
		const api = bartok()
			.decorate("part", "api")
			.get("/users", () => text("users"))
			.onNoRoute((miss, ctx) =>
				text(`${ctx.part}: ${miss.status}`, { status: miss.status }),
			);
		const admin = bartok()
			.get("/log", () => text("log"))
			.onNoRoute(() => text("admin: nothing", { status: 404 }));

		const handler = bartok()
			.get("/", () => text("home"))
			.use("/api", api)
			.use("/api/admin", admin)
			.createHandler();

		expect(await call(handler, "GET", "/api/users")).toBe("200 users");
		expect(await call(handler, "GET", "/api/nope")).toBe("404 api: 404");
		expect(await call(handler, "POST", "/api/users")).toBe("405 api: 405");
		expect(await call(handler, "GET", "/api")).toBe("404 api: 404");
		expect(await call(handler, "GET", "/api/")).toBe("404 api: 404");
		// The longest prefix.
		expect(await call(handler, "GET", "/api/admin/x")).toBe(
			"404 admin: nothing",
		);
		// Whole segments, and nothing outside.
		expect(await call(handler, "GET", "/apiary")).toBe("404");
		expect(await call(handler, "GET", "/other")).toBe("404");
		expect(await call(handler, "POST", "/")).toBe("405 [allow: GET, HEAD]");
	});

	test("an app used without a prefix answers for everything, and so does a plugin", async () => {
		const errors = bartok().onNoRoute(() =>
			text("from the app", { status: 404 }),
		);
		expect(await call(bartok().use(errors).createHandler(), "GET", "/x")).toBe(
			"404 from the app",
		);
		expect(
			await call(bartok().use("/", errors).createHandler(), "GET", "/x"),
		).toBe("404 from the app");

		const feature = plugin().onNoRoute(() =>
			text("from the plugin", { status: 404 }),
		);
		expect(await call(bartok().use(feature).createHandler(), "GET", "/x")).toBe(
			"404 from the plugin",
		);
	});

	test("the hooks of the app that uses it, from before the use, apply", async () => {
		const api = bartok().onNoRoute(() => text("lost", { status: 404 }));
		const handler = bartok()
			.afterSerialization((response) => {
				response.headers.set("x-outer", "1");
			})
			.use("/api", api)
			.afterSerialization((response) => {
				response.headers.set("x-late", "1");
			})
			.createHandler();
		expect(await call(handler, "GET", "/api/x")).toBe("404 lost [x-outer: 1]");
	});

	test("in a group, with and without a prefix", async () => {
		const handler = bartok()
			.useGroup("/admin", (admin) =>
				admin
					.decorate("role", "admin")
					.get("/log", () => text("log"))
					.onNoRoute((_miss, ctx) => text(`no ${ctx.role}`, { status: 404 })),
			)
			.createHandler();
		expect(await call(handler, "GET", "/admin/x")).toBe("404 no admin");
		expect(await call(handler, "GET", "/x")).toBe("404");

		const whole = bartok()
			.useGroup((group) =>
				group.onNoRoute(() => text("grouped", { status: 404 })),
			)
			.createHandler();
		expect(await call(whole, "GET", "/x")).toBe("404 grouped");
	});

	test("two for the same place are reported when the handler is made", () => {
		const nothing = () => text("nothing", { status: 404 });
		expect(() =>
			bartok().onNoRoute(nothing).onNoRoute(nothing).createHandler(),
		).toThrow("onNoRoute() was called twice");

		const api = bartok().onNoRoute(nothing);
		expect(() =>
			bartok().use("/api", api).use("/api", api).createHandler(),
		).toThrow('onNoRoute() was called twice for the prefix "/api"');
		// Not the same place.
		bartok()
			.onNoRoute(nothing)
			.use("/api", api)
			.use("/v2", api)
			.createHandler();

		// Also with another place of the same length between the two.
		expect(() =>
			bartok().use("/a", api).use("/b", api).use("/a", api).createHandler(),
		).toThrow('onNoRoute() was called twice for the prefix "/a"');
	});

	test("a copy has it too, and the handler is taken as the chain is then", async () => {
		const app = bartok().onNoRoute(() => text("lost", { status: 404 }));
		expect(await call(app.fork().createHandler(), "GET", "/x")).toBe(
			"404 lost",
		);

		const plain = bartok().get("/a", () => text("a"));
		const handler = plain.createHandler();
		plain.onNoRoute(() => text("late", { status: 404 }));
		expect(await call(handler, "GET", "/x")).toBe("404");
	});

	test("with the compiled matcher and a prepared context", async () => {
		const handler = routes()
			.onNoRoute((miss) => text(String(miss.status), { status: miss.status }))
			.createHandler({
				baseKeys: ["request"],
				compileMatcher: compileRouteMatcher,
			});
		const ctx = handler.createContext();
		ctx.request = request("DELETE", "/b").request;
		expect((await handler.run(ctx)).body).toBe("405");
	});
});

describe("HEAD", () => {
	const seen: string[] = [];
	const app = bartok()
		.beforeHandler((ctx) => void seen.push(ctx.request.method))
		.get("/users/{id}", (ctx) =>
			text(`${ctx.request.method} user ${ctx.params.id}`),
		)
		.get("/report", () => text("the report"))
		.head("/report", () => empty({ status: 200, headers: { "x-rows": "12" } }))
		.post("/posts", () => text("posted"))
		.options("/posts", () =>
			empty({ status: 200, headers: { allow: "POST" } }),
		);
	const handler = app.createHandler();

	test("is answered by the GET route, inside its hooks, as a HEAD", async () => {
		seen.length = 0;
		// Taking the body out is the adapter's part.
		expect(await call(handler, "HEAD", "/users/7")).toBe("200 HEAD user 7");
		expect(await call(handler, "GET", "/users/7")).toBe("200 GET user 7");
		expect(seen).toEqual(["HEAD", "GET"]);
	});

	test("a route of its own takes it", async () => {
		expect(await call(handler, "HEAD", "/report")).toBe("200 [x-rows: 12]");
		expect(await call(handler, "GET", "/report")).toBe("200 the report");
	});

	test("is a 405 where the path has no GET, and is named where it has one", async () => {
		expect(await call(handler, "HEAD", "/posts")).toBe(
			"405 [allow: POST, OPTIONS]",
		);
		expect(await call(handler, "PUT", "/users/7")).toBe(
			"405 [allow: GET, HEAD]",
		);
	});

	test("head and options are routes like the others", async () => {
		expect(await call(handler, "OPTIONS", "/posts")).toBe("200 [allow: POST]");
		// The types have the routes that were written, and no more.
		expectTypeOf<RoutesOf<typeof app>["method"]>().toEqualTypeOf<
			"GET" | "HEAD" | "POST" | "OPTIONS"
		>();
		expectTypeOf<
			Extract<RoutesOf<typeof app>, { method: "HEAD" }>["pattern"]
		>().toEqualTypeOf<"/report">();
	});

	test("of the same HEAD route twice, the first one answers", async () => {
		const handler = bartok()
			.get("/a", () => text("a"))
			.head("/a", () => text("", { headers: { "x-route": "first" } }))
			.head("/a", () => text("", { headers: { "x-route": "second" } }))
			.createHandler();
		const response = await handler(request("HEAD", "/a"));
		expect(response.headers.get("x-route")).toBe("first");
	});
});

describe("all", () => {
	test("is a route for every method", async () => {
		const app = bartok()
			.get("/a", () => text("get a"))
			.all("/a", (ctx) => text(`${ctx.request.method} a`))
			.all("/files{+rest}", (ctx) => text(`files ${ctx.params.rest}`));
		const handler = app.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("200 get a");
		expect(await call(handler, "BREW", "/a")).toBe("200 BREW a");
		expect(await call(handler, "DELETE", "/files/x")).toBe("200 files /x");
		expectTypeOf<
			Extract<RoutesOf<typeof app>, { pattern: "/files{+rest}" }>["method"]
		>().toEqualTypeOf<"">();
	});

	test("as a catch-all, it takes the requests with a wrong method too", async () => {
		const handler = bartok()
			.get("/a", () => text("a"))
			.all("{+rest}", (ctx) =>
				text(`nothing at ${ctx.params.rest}`, { status: 404 }),
			)
			.createHandler();
		expect(await call(handler, "GET", "/x")).toBe("404 nothing at /x");
		// Where onNoRoute would be told of a 405.
		expect(await call(handler, "POST", "/a")).toBe("404 nothing at /a");
	});
});

describe("using an app", () => {
	const posts = bartok()
		.get("/posts", () => text("list"))
		.derive("user", (ctx) => ctx.request.headers.get("x-user"))
		.beforeHandler((ctx) =>
			ctx.user ? undefined : text("log in", { status: 401 }),
		)
		.post("/posts", (ctx) => text(`created by ${ctx.user}`, { status: 201 }));

	test("adds its routes, with its hooks", async () => {
		const handler = bartok().use(posts).createHandler();
		expect(await call(handler, "GET", "/posts")).toBe("200 list");
		expect(await call(handler, "POST", "/posts")).toBe("401 log in");
		expect(await call(handler, "POST", "/posts", { "x-user": "bob" })).toBe(
			"201 created by bob",
		);
	});

	test("its hooks do not reach the routes of the app that uses it", async () => {
		const app = bartok()
			.use(posts)
			.get("/after", (ctx) => {
				// @ts-expect-error: the app's keys stay inside it
				void ctx.user;
				return text(`after ${"user" in ctx}`);
			});
		// Without a user: the guard of `posts` does not run here.
		expect(await call(app.createHandler(), "GET", "/after")).toBe(
			"200 after false",
		);
	});

	test("the hooks before the use apply to its routes, the ones after do not", async () => {
		const handler = bartok()
			.afterSerialization((response) => {
				response.headers.set("x-before", "1");
			})
			.use(posts)
			.afterSerialization((response) => {
				response.headers.set("x-after", "1");
			})
			.get("/own", () => text("own"))
			.createHandler();
		expect(await call(handler, "GET", "/posts")).toBe("200 list [x-before: 1]");
		expect(await call(handler, "GET", "/own")).toBe(
			"200 own [x-after: 1] [x-before: 1]",
		);
	});

	test("the app is taken as it is at the time", async () => {
		const sub = bartok().get("/a", () => text("a"));
		const app = bartok().use(sub);
		sub.get("/b", () => text("b"));
		expect(await call(app.createHandler(), "GET", "/b")).toBe("404");
	});

	test("an app can be tested on its own", async () => {
		expect(await call(posts.createHandler(), "GET", "/posts")).toBe("200 list");
	});

	test("what the app requires has to be there", () => {
		const needsUser = bartok<{ user: string }>().get("/me", (ctx) =>
			text(ctx.user),
		);
		// @ts-expect-error: nothing provides `user`
		bartok().use(needsUser);
		bartok()
			.derive("user", () => "alice")
			.use(needsUser);
	});
});

describe("using a plugin", () => {
	const auth = plugin()
		.derive("user", (ctx) => ctx.request.headers.get("x-user") ?? "nobody")
		.get("/whoami", (ctx) => text(ctx.user))
		.afterSerialization((response) => {
			response.headers.set("x-auth", "1");
		});

	test("is like writing its calls in place", async () => {
		const handler = bartok()
			.get("/before", () => text("before"))
			.use(auth)
			.get("/after", (ctx) => text(`after ${ctx.user}`))
			.createHandler();
		// Its hooks go on for what follows, and not for what came before.
		expect(await call(handler, "GET", "/before")).toBe("200 before");
		expect(await call(handler, "GET", "/after", { "x-user": "bob" })).toBe(
			"200 after bob [x-auth: 1]",
		);
		// Its route has the hooks that came before it inside the plugin.
		expect(await call(handler, "GET", "/whoami", { "x-user": "bob" })).toBe(
			"200 bob",
		);
	});

	test("the hooks before the use apply to its routes too", async () => {
		const handler = bartok()
			.afterSerialization((response) => {
				response.headers.set("x-app", "1");
			})
			.use(auth)
			.createHandler();
		expect(await call(handler, "GET", "/whoami")).toBe("200 nobody [x-app: 1]");
	});

	test("a chain gives its hooks", async () => {
		const isBot = chain().derive("isBot", (ctx) =>
			ctx.request.headers.has("x-bot"),
		);
		const handler = bartok()
			.use(isBot)
			.get("/", (ctx) => text(ctx.isBot ? "bot" : "human"))
			.createHandler();
		expect(await call(handler, "GET", "/", { "x-bot": "1" })).toBe("200 bot");
	});

	test("an app or a chain with a narrower context is one with a wider context", () => {
		// An app's `use()` takes a chain with the context of its place. It
		// reads that context from `this`: named in the parameter, it would
		// make the first two no longer assignable.
		const wide = bartok().derive("n", () => 1 as number);
		const narrow: typeof wide = bartok().derive("n", () => 1 as const);
		void narrow;

		const wideChain = chain().derive("n", () => 1 as number);
		const narrowChain: typeof wideChain = chain().derive("n", () => 1 as const);
		void narrowChain;
	});

	test("a plugin used by a plugin is still written in place", async () => {
		const outer = plugin().use(auth).decorate("site", "example");
		const handler = bartok()
			.use(outer)
			.get("/", (ctx) => text(`${ctx.site} ${ctx.user}`))
			.createHandler();
		expect(await call(handler, "GET", "/")).toBe(
			"200 example nobody [x-auth: 1]",
		);
		expect(await call(handler, "GET", "/whoami")).toBe("200 nobody");
	});
});

describe("useGroup", () => {
	test("its routes are added, and its hooks stay with them", async () => {
		const app = bartok()
			.decorate("site", "example")
			.useGroup((admin) =>
				admin
					.derive("role", () => "admin" as const)
					.get("/admin", (ctx) => text(`${ctx.site} ${ctx.role}`)),
			)
			.get("/", (ctx) => {
				// @ts-expect-error: the group's keys stay inside it
				void ctx.role;
				return text(`${ctx.site} ${"role" in ctx}`);
			});
		const handler = app.createHandler();
		expect(await call(handler, "GET", "/admin")).toBe("200 example admin");
		expect(await call(handler, "GET", "/")).toBe("200 example false");
	});
});

describe("under a prefix", () => {
	const users = bartok()
		.get("/", () => text("list"))
		.get("/{id}", (ctx) => text(`user ${ctx.params.id}`))
		.get("/{id}/files{+rest}", (ctx) =>
			text(`files of ${ctx.params.id}: ${ctx.params.rest}`),
		);

	test("the routes of an app are put under it", async () => {
		const handler = bartok().use("/users", users).createHandler();
		expect(await call(handler, "GET", "/users")).toBe("200 list");
		expect(await call(handler, "GET", "/users/")).toBe("200 list");
		expect(await call(handler, "GET", "/users/7")).toBe("200 user 7");
		expect(await call(handler, "GET", "/users/7/files/a/b")).toBe(
			"200 files of 7: /a/b",
		);
		// Not where they were.
		expect(await call(handler, "GET", "/7")).toBe("404");
		expect(await call(handler, "GET", "/")).toBe("404");
	});

	test("prefixes add up, and the app that is used is not changed", async () => {
		const api = bartok().use("/users", users);
		const handler = bartok().use("/api/v1", api).createHandler();
		expect(await call(handler, "GET", "/api/v1/users/7")).toBe("200 user 7");
		// The same app twice, in two places.
		const twice = bartok()
			.use("/a", users)
			.use("/b", users)
			.use(users)
			.createHandler();
		expect(await call(twice, "GET", "/a/7")).toBe("200 user 7");
		expect(await call(twice, "GET", "/b/7")).toBe("200 user 7");
		expect(await call(twice, "GET", "/7")).toBe("200 user 7");
		expect(await call(users.createHandler(), "GET", "/7")).toBe("200 user 7");
	});

	test("a route for the rest of the path comes right after the prefix", async () => {
		const files = bartok().get("{+rest}", (ctx) =>
			text(`[${ctx.params.rest}]`),
		);
		const handler = bartok().use("/files", files).createHandler();
		expect(await call(handler, "GET", "/files")).toBe("200 []");
		expect(await call(handler, "GET", "/files/a/b")).toBe("200 [/a/b]");
		// The rest of the path is whole segments, so the prefix is too.
		expect(await call(handler, "GET", "/filesystem")).toBe("404");
		expect(await call(handler, "GET", "/other")).toBe("404");
	});

	test("the prefix / adds nothing", async () => {
		const handler = bartok().use("/", users).createHandler();
		expect(await call(handler, "GET", "/")).toBe("200 list");
		expect(await call(handler, "GET", "/7")).toBe("200 user 7");
	});

	test("the hooks before the use apply, and the app keeps its own", async () => {
		const guarded = bartok()
			.beforeHandler((ctx) =>
				ctx.request.headers.get("x-user")
					? undefined
					: text("log in", { status: 401 }),
			)
			.get("/secret", () => text("secret"));
		const handler = bartok()
			.afterHandler((response) => {
				response.headers.set("x-outer", "yes");
			})
			.use("/inside", guarded)
			.get("/open", () => text("open"))
			.createHandler();
		expect(await call(handler, "GET", "/inside/secret")).toBe(
			"401 log in [x-outer: yes]",
		);
		expect(
			await call(handler, "GET", "/inside/secret", { "x-user": "bob" }),
		).toBe("200 secret [x-outer: yes]");
		expect(await call(handler, "GET", "/open")).toBe("200 open [x-outer: yes]");
	});

	test("a plugin cannot be used under one: its hooks go on for routes of any path", async () => {
		const feature = plugin()
			.decorate("feature", "on")
			.get("/status", (ctx) => text(`feature ${ctx.feature}`));
		expect(() =>
			// @ts-expect-error: a prefix is for an app
			bartok().use("/feature", feature),
		).toThrow(
			'Only an app can be used under the prefix "/feature": a plugin\'s hooks apply to the routes after it',
		);

		// In an app of its own it can, and its hooks stay there.
		const handler = bartok()
			.use("/feature", bartok().use(feature))
			.get("/after", (ctx) =>
				// @ts-expect-error: the plugin's key is the inner app's
				text(`after ${ctx.feature}`),
			)
			.createHandler();
		expect(await call(handler, "GET", "/feature/status")).toBe(
			"200 feature on",
		);
		expect(await call(handler, "GET", "/after")).toBe("200 after undefined");
		expect(await call(handler, "GET", "/status")).toBe("404");
	});

	test("a group can have one", async () => {
		const handler = bartok()
			.decorate("site", "example")
			.useGroup("/admin", (admin) =>
				admin
					.derive("role", () => "admin" as const)
					.get("/", (ctx) => text(`${ctx.site} ${ctx.role}`))
					.get("/users/{id}", (ctx) => text(`admin of ${ctx.params.id}`)),
			)
			.get("/users/{id}", (ctx) => text(`user ${ctx.params.id}`))
			.createHandler();
		expect(await call(handler, "GET", "/admin")).toBe("200 example admin");
		expect(await call(handler, "GET", "/admin/users/7")).toBe("200 admin of 7");
		expect(await call(handler, "GET", "/users/7")).toBe("200 user 7");
	});

	test("an app can be used in the same place twice", () => {
		const app = bartok().use("/users", users).use("/users", users);
		expect(() => app.createHandler()).not.toThrow();
	});

	test.each([
		["/users/", /Invalid route pattern "\/users\/"/],
		["users", /Invalid route pattern "users"/],
		["", /Invalid route pattern ""/],
		["/a//b", /Invalid route pattern/],
		[
			"/orgs/{org}",
			/Invalid prefix "\/orgs\/\{org\}": a prefix cannot have parameters/,
		],
		[
			"/files{+rest}",
			/Invalid prefix "\/files\{\+rest\}": a prefix cannot have parameters/,
		],
	])("the prefix %j is turned away where it is written", (prefix, message) => {
		expect(() => bartok().use(prefix, users)).toThrow(message);
		expect(() => bartok().useGroup(prefix, (group) => group)).toThrow(message);
	});

	test("an app cannot be used in itself, and a copy of it can", async () => {
		const app = bartok().get("/a", () => text("a"));
		expect(() => app.use("/v2", app)).toThrow(/cannot be used in itself/);
		expect(() => app.use(app)).toThrow(/cannot be used in itself/);

		const handler = app.use("/v2", app.fork()).createHandler();
		expect(await call(handler, "GET", "/a")).toBe("200 a");
		expect(await call(handler, "GET", "/v2/a")).toBe("200 a");
	});

	test("a chain without routes cannot be used under one", () => {
		const built = chain().decorate("a", 1);
		expect(() =>
			// @ts-expect-error: a prefix is for routes, and a chain has none
			bartok().use("/api", built),
		).toThrow(/Only an app can be used under the prefix "\/api"/);
	});

	test("what the app requires still has to be there", () => {
		const needsDb = bartok<BaseContext & { db: string }>().get("/", (ctx) =>
			text(ctx.db),
		);
		// @ts-expect-error: nothing provides `db`
		bartok().use("/data", needsDb);
		bartok().decorate("db", "main").use("/data", needsDb);
	});
});

describe("plugins for one route", () => {
	const user = chain().derive(
		"user",
		(ctx) => ctx.request.headers.get("x-user") ?? "nobody",
	);
	const loggedIn = chain<{ user: string }>().beforeHandler((ctx) =>
		ctx.user === "nobody" ? text("log in", { status: 401 }) : undefined,
	);
	const shout = chain<{ user: string }>().derive("user", (ctx) => ({
		name: ctx.user.toUpperCase(),
	}));

	test("apply to that route and to no other", async () => {
		const handler = bartok()
			.get("/me", user, (ctx) => text(`me ${ctx.user}`))
			.get("/other", (ctx) => {
				// @ts-expect-error: the plugin was given to the other route
				void ctx.user;
				return text(`other ${"user" in ctx}`);
			})
			.createHandler();
		expect(await call(handler, "GET", "/me", { "x-user": "bob" })).toBe(
			"200 me bob",
		);
		expect(await call(handler, "GET", "/other")).toBe("200 other false");
	});

	test("several run in the order given, each on what the ones before it added", async () => {
		const handler = bartok()
			.get("/me", user, loggedIn, shout, (ctx) => {
				expectTypeOf(ctx.user).toEqualTypeOf<{ name: string }>();
				return text(`me ${ctx.user.name}`);
			})
			.createHandler();
		expect(await call(handler, "GET", "/me", { "x-user": "bob" })).toBe(
			"200 me BOB",
		);
		expect(await call(handler, "GET", "/me")).toBe("401 log in");
	});

	test("come after the hooks of the chain", async () => {
		const order: string[] = [];
		const handler = bartok()
			.beforeHandler(() => void order.push("chain"))
			.get(
				"/a",
				chain().beforeHandler(() => void order.push("first")),
				chain().beforeHandler(() => void order.push("second")),
				() => {
					order.push("handler");
					return text("a");
				},
			)
			.createHandler();
		await call(handler, "GET", "/a");
		expect(order).toEqual(["chain", "first", "second", "handler"]);
	});

	test("can use the parameters of the pattern", async () => {
		const numericId = chain<{ params: { id: string } }>().derive("id", (ctx) =>
			/^\d+$/.test(ctx.params.id)
				? Number(ctx.params.id)
				: text("not a number", { status: 400 }),
		);
		const handler = bartok()
			.get("/items/{id}", numericId, (ctx) => {
				expectTypeOf(ctx.id).toEqualTypeOf<number>();
				return text(`item ${ctx.id + 1}`);
			})
			.createHandler();
		expect(await call(handler, "GET", "/items/41")).toBe("200 item 42");
		expect(await call(handler, "GET", "/items/x")).toBe("400 not a number");
	});

	test("work with route() too", async () => {
		const handler = bartok()
			.route("PURGE", "/cache", user, (ctx) => text(`purged by ${ctx.user}`))
			.createHandler();
		expect(await call(handler, "PURGE", "/cache")).toBe("200 purged by nobody");
	});

	test("what a plugin can answer is one of the route's responses", () => {
		const app = bartok().get("/me", user, loggedIn, () => text("me"));
		void app;
		expectTypeOf<RoutesOf<typeof app>["response"]["status"]>().toEqualTypeOf<
			200 | 401
		>();
	});

	test("a plugin's requirements have to be met at its place", () => {
		// @ts-expect-error: nothing provides `user`
		bartok().get("/me", loggedIn, () => text("me"));
		// @ts-expect-error: `user` comes too late
		bartok().get("/me", loggedIn, user, () => text("me"));
		// The chain can provide it as well.
		bartok()
			.decorate("user", "alice")
			.get("/me", loggedIn, () => text("me"));
		bartok().get(
			"/items",
			chain<{ params: { id: string } }>(),
			// @ts-expect-error: the pattern has no `id`
			() => text("x"),
		);
	});

	test("only a chain without routes can be given to a route", () => {
		const sub = bartok().get("/sub", () => text("sub"));
		expect(() =>
			// @ts-expect-error: an app has routes of its own
			bartok().get("/a", sub, () => text("a")),
		).toThrow(
			"Route GET /a: a chain that is passed to a route cannot have routes of its own",
		);
	});
});

describe("fork", () => {
	test("is an independent copy, routes included", async () => {
		const original = bartok().get("/a", () => text("a"));
		const copy = original.fork().get("/b", () => text("b"));
		original.get("/c", () => text("c"));

		expect(await call(copy.createHandler(), "GET", "/a")).toBe("200 a");
		expect(await call(copy.createHandler(), "GET", "/b")).toBe("200 b");
		expect(await call(copy.createHandler(), "GET", "/c")).toBe("404");
		expect(await call(original.createHandler(), "GET", "/b")).toBe("404");
	});
});

// The app that the user demoed for the earlier design, in Bartok's terms.
describe("bots and humans", () => {
	const isBot = chain().derive("isBot", (ctx) =>
		/bot/i.test(ctx.request.headers.get("user-agent") ?? ""),
	);

	const humans = bartok<BaseContext & { isBot: boolean }>()
		.beforeHandler((ctx) => {
			if (ctx.isBot) return text("Bots are not allowed", { status: 403 });
		})
		.get("/private", () => text("This is a secret page for humans only"));

	const app = bartok()
		.use(isBot)
		.use(humans)
		.useGroup((bots) =>
			bots
				.beforeHandler((ctx) => {
					if (!ctx.isBot) {
						return text("Humans are not allowed", { status: 403 });
					}
				})
				.get("/bot-info", () => text("This is a secret page for bots only")),
		)
		.get("/{id}", (ctx) =>
			ctx.isBot
				? text("Hello bot")
				: text(`Hello human, your id is ${ctx.params.id}`),
		);

	const handler = app.createHandler();
	const bot = { "user-agent": "Examplebot/1.0" };

	test.each([
		["/private", undefined, "200 This is a secret page for humans only"],
		["/private", bot, "403 Bots are not allowed"],
		["/bot-info", bot, "200 This is a secret page for bots only"],
		["/bot-info", undefined, "403 Humans are not allowed"],
		["/42", undefined, "200 Hello human, your id is 42"],
		["/42", bot, "200 Hello bot"],
	])("%s", async (path, headers, expected) => {
		expect(await call(handler, "GET", path, headers)).toBe(expected);
	});
});

describe("types", () => {
	test("a handler sees the chain's keys and the parameters of its pattern", () => {
		bartok()
			.derive("user", () => ({ name: "alice" }))
			.get("/users/{id}/files{+rest}", (ctx) => {
				expectTypeOf(ctx.params).toEqualTypeOf<{ id: string; rest: string }>();
				expectTypeOf(ctx.user).toEqualTypeOf<{ name: string }>();
				expectTypeOf(ctx.request).toEqualTypeOf<BartokRequest>();
				return text("x");
			})
			.get("/plain", (ctx) => {
				expectTypeOf(ctx.params).toEqualTypeOf<{}>();
				return text("x");
			});
	});

	test("the routes are collected, each with every response it can give", () => {
		const app = bartok()
			.get("/a", () => text("a"))
			.beforeHandler(() =>
				Math.random() > 2 ? text("no", { status: 401 }) : undefined,
			)
			.post("/b/{id}", () => json({ ok: true }, { status: 201 }));

		void app;

		type Routes = RoutesOf<typeof app>;
		type Text<Status extends number> = TypedResponse<
			string,
			Status,
			"text/plain;charset=UTF-8",
			string
		>;
		expectTypeOf<Routes>().toEqualTypeOf<
			| RouteDef<"GET", "/a", Text<200>>
			| RouteDef<
					"POST",
					"/b/{id}",
					| Text<401>
					| TypedResponse<
							{ ok: boolean },
							201,
							"application/json",
							{ ok: boolean }
					  >
			  >
		>();
	});

	test("the routes of what is used come along, under the hooks so far", () => {
		const sub = bartok().get("/sub", () => text("sub"));
		const feature = plugin().get("/feature", () => text("f"));
		const app = bartok()
			.beforeHandler(() =>
				Math.random() > 2 ? text("no", { status: 401 }) : undefined,
			)
			.use(sub)
			.use(feature)
			.useGroup((group) => group.get("/group", () => text("g")));

		void app;

		type Statuses<Pattern extends string> = Extract<
			RoutesOf<typeof app>,
			{ pattern: Pattern }
		>["response"]["status"];
		expectTypeOf<RoutesOf<typeof app>["pattern"]>().toEqualTypeOf<
			"/sub" | "/feature" | "/group"
		>();
		expectTypeOf<Statuses<"/sub">>().toEqualTypeOf<200 | 401>();
		expectTypeOf<Statuses<"/feature">>().toEqualTypeOf<200 | 401>();
		expectTypeOf<Statuses<"/group">>().toEqualTypeOf<200 | 401>();
	});

	test("a prefix is part of the patterns of the routes that come in", () => {
		const users = bartok()
			.get("/", () => text("list"))
			.get("/{id}", (ctx) => text(ctx.params.id))
			.post("{+rest}", () => text("rest", { status: 201 }));
		const feature = plugin().get("/status", () => text("on"));
		const app = bartok()
			.beforeHandler(() =>
				Math.random() > 2 ? text("no", { status: 401 }) : undefined,
			)
			.use("/api", bartok().use("/users", users))
			.use("/", users)
			.use("/feature", bartok().use(feature))
			.useGroup("/admin", (admin) =>
				admin.get("/", () => text("admin")).get("/log", () => text("log")),
			);

		void app;

		type Routes = RoutesOf<typeof app>;
		expectTypeOf<Routes["pattern"]>().toEqualTypeOf<
			| "/api/users"
			| "/api/users/{id}"
			| "/api/users{+rest}"
			| "/"
			| "/{id}"
			| "{+rest}"
			| "/feature/status"
			| "/admin"
			| "/admin/log"
		>();
		// The method and the responses stay with the route, under the hooks
		// of the app that uses it.
		type Under<Pattern extends string> = Extract<Routes, { pattern: Pattern }>;
		expectTypeOf<
			Under<"/api/users{+rest}">["method"]
		>().toEqualTypeOf<"POST">();
		expectTypeOf<
			Under<"/api/users{+rest}">["response"]["status"]
		>().toEqualTypeOf<201 | 401>();
		expectTypeOf<Under<"/admin/log">["response"]["status"]>().toEqualTypeOf<
			200 | 401
		>();
	});

	test("a plugin's keys go on in the chain, an app's do not", () => {
		const provides = plugin().decorate("a", 1);
		const sealed = bartok().decorate("b", 2);
		bartok()
			.use(provides)
			.use(sealed)
			.get("/", (ctx) => {
				expectTypeOf(ctx.a).toEqualTypeOf<number>();
				expectTypeOf(ctx).not.toHaveProperty("b");
				return text("x");
			});
	});

	test("a chain has no routes", () => {
		// @ts-expect-error: hooks only
		void chain().get;
	});

	test("a chain, a plugin or an app of another copy of the package is refused by name", async () => {
		// As where a development server reloaded half of the modules: the
		// private fields of one copy's class are not the other's.
		vi.resetModules();
		const other = await import("./http.ts");
		expect(other.chain).not.toBe(chain);
		const copies = /two copies of bartokjs are loaded/;

		const theirs = other.chain().derive("n", () => 1);
		expect(() => chain().use(theirs as never)).toThrow(copies);
		expect(() => plugin().use(theirs as never)).toThrow(copies);
		expect(() => bartok().use(theirs as never)).toThrow(copies);
		expect(() => bartok().use(other.plugin() as never)).toThrow(copies);
		expect(() => bartok().get("/", theirs as never, () => text("x"))).toThrow(
			copies,
		);
	});

	test("a chain uses neither an app nor a plugin", () => {
		const lost = /cannot use an app or a plugin: its routes would be lost/;
		const app = bartok().get("/a", () => text("a"));
		const routes = plugin().get("/b", () => text("b"));
		const hooks = plugin().derive("n", () => 1);
		// @ts-expect-error: an app has routes of its own
		expect(() => chain().use(app)).toThrow(lost);
		// @ts-expect-error: and so has a plugin
		expect(() => chain().use(routes)).toThrow(lost);
		// @ts-expect-error: one without routes is still one that could have
		expect(() => chain().use(hooks)).toThrow(lost);

		// What a plugin without routes does, a chain does too,
		// and both go into an app.
		const built = chain().use(chain().derive("n", () => 1));
		bartok()
			.use(built)
			.use(hooks)
			.get("/", (ctx) => {
				expectTypeOf(ctx.n).toEqualTypeOf<number>();
				return text("x");
			});
	});

	test("the handler knows what the routes can give", () => {
		const handler = bartok()
			.get("/a", () => text("a"))
			.get("/b", () => json(1, { status: 201 }))
			.createHandler();
		void handler;
		expectTypeOf<ProducedBy<typeof handler>["status"]>().toEqualTypeOf<
			200 | 201
		>();
	});
});

describe("served by the Node adapter", () => {
	test("end to end", async () => {
		const app = bartok()
			.get("/users/{id}", (ctx) => json({ id: ctx.params.id }))
			.post("/users", () => text("created", { status: 201 }));
		const server = createServer(
			createNodeListener(app.createHandler({ baseKeys: ["request"] })),
		);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

		try {
			const found = await fetch(`${origin}/users/caf%C3%A9?x=1`);
			expect(found.status).toBe(200);
			expect(await found.json()).toEqual({ id: "café" });

			const wrongMethod = await fetch(`${origin}/users`);
			expect(wrongMethod.status).toBe(405);
			expect(wrongMethod.headers.get("allow")).toBe("POST");

			expect((await fetch(`${origin}/nope`)).status).toBe(404);
		} finally {
			await new Promise((resolve) => server.close(resolve));
		}
	});
});

describe("the `onUnhandledError` that a run is given", () => {
	const app = bartok()
		.get("/throws", () => {
			throw new Error("thrown by the route");
		})
		.get("/declines", () => NO_MATCH)
		.get("/{any}", () => {
			throw new Error("thrown by the next route");
		})
		.get("/loop/a", () => rewrite("/loop/b"))
		.get("/loop/b", () => rewrite("/loop/a"))
		.onNoRoute(() => {
			throw new Error("thrown by onNoRoute");
		});

	// What the run reported to the one it was given, for a request.
	async function given(
		path: string,
		options?: { onUnhandledError(error: unknown): void },
	): Promise<string[]> {
		const reports: string[] = [];
		const handler = app.createHandler({ baseKeys: ["request"], ...options });
		const ctx = handler.createContext();
		ctx.request = request("GET", path).request;
		const response = await handler.run(ctx, (error, ctx) => {
			reports.push(`${ctx.request.path}: ${(error as Error).message}`);
		});
		expect(response.status).toBe(500);
		return reports;
	}

	test("is what a route reports to when the handler has none of its own", async () => {
		expect(await given("/throws")).toEqual(["/throws: thrown by the route"]);
	});

	test("also for the route after one that declined", async () => {
		expect(await given("/declines")).toEqual([
			"/declines: thrown by the next route",
		]);
	});

	test("also for what no route takes", async () => {
		expect(await given("/no/such")).toEqual(["/no/such: thrown by onNoRoute"]);
	});

	test("also for a rewrite that fails", async () => {
		// The request of these tests has no `rewrite()`, so the first
		// rewrite is what fails. It is reported where the eleventh would be.
		const reports = await given("/loop/a");
		expect(reports).toHaveLength(1);
		expect(reports[0]).toMatch(/^\/loop\/a: /);
	});

	test("is left alone when the handler has one", async () => {
		const own: unknown[] = [];
		const onUnhandledError = (error: unknown) => {
			own.push(error);
		};
		expect(await given("/throws", { onUnhandledError })).toEqual([]);
		expect(await given("/declines", { onUnhandledError })).toEqual([]);
		expect(await given("/no/such", { onUnhandledError })).toEqual([]);
		expect(own).toHaveLength(3);
		expect(app.createHandler({ onUnhandledError }).onUnhandledError).toBe(
			onUnhandledError,
		);
		expect(app.createHandler().onUnhandledError).toBeUndefined();
	});
});

describe("the type Chain", () => {
	test("is what chain() makes, for a function that says what it returns", () => {
		const made = chain().derive("locale", () => "en");
		expectTypeOf(made).toEqualTypeOf<Chain<{ locale: string }>>();

		// A function with the annotation, as `isolatedDeclarations` wants it.
		function locale(fallback: string): Chain<{ locale: string }> {
			return chain().derive(
				"locale",
				(ctx) => ctx.request.headers.get("accept-language") ?? fallback,
			);
		}
		const app = bartok()
			.use(locale("en"))
			.get("/", (ctx) => text(ctx.locale));
		void app;
	});

	test("says what the chain needs and what it answers with when it has either", () => {
		type WithUser = BaseContext & { user: { role: string } };
		const only = chain<WithUser>().beforeHandler((ctx) => {
			if (ctx.user.role !== "admin") return empty({ status: 403 });
		});

		expectTypeOf(only).toEqualTypeOf<
			Chain<{}, WithUser, TypedResponse<null, 403, undefined, undefined>>
		>();
	});
});
