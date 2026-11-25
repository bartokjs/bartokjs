import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, expectTypeOf, test } from "vitest";
import { createNodeListener } from "./adapter-node/index.ts";
import type { RouteDef, RoutesOf } from "./app.ts";
import type { Handler, ProducedBy } from "./composer.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import {
	json,
	text,
	type SerializedResponse,
	type TypedResponse,
} from "./response.ts";
import { bartok, compose, plugin } from "./http.ts";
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
	const handler = bartok<BaseContext>()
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
			"405 [allow: GET, PUT, PATCH, DELETE]",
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

	test("a malformed pattern is reported where it is written", () => {
		expect(() => bartok().get("/a//b", () => text("x"))).toThrow(
			'Invalid route pattern "/a//b": an empty segment',
		);
	});

	test("the same route twice is reported when the handler is made", () => {
		const app = bartok<BaseContext>()
			.get("/users/{id}", () => text("a"))
			.get("/users/{name}", () => text("b"));
		expect(() => app.createHandler()).toThrow(
			"Route GET /users/{name} is already registered",
		);
	});

	test("a route written as a statement is still a route", async () => {
		const app = bartok<BaseContext>();
		app.get("/a", () => text("a"));
		expect(await call(app.createHandler(), "GET", "/a")).toBe("200 a");
	});

	test("routes that are added after the handler was made are not in it", async () => {
		const app = bartok<BaseContext>().get("/a", () => text("a"));
		const before = app.createHandler();
		app.get("/b", () => text("b"));
		expect(await call(before, "GET", "/b")).toBe("404");
		expect(await call(app.createHandler(), "GET", "/b")).toBe("200 b");
	});

	test("with a prepared context", async () => {
		const prepared = bartok<BaseContext>()
			.get("/users/{id}", (ctx) => text(`user ${ctx.params.id}`))
			.createHandler({ baseKeys: ["request"] });
		const ctx = prepared.createContext();
		ctx.request = request("GET", "/users/7").request;
		const response = await prepared.run(ctx);
		expect(response.body).toBe("user 7");
	});

	test("with the compiled matcher", async () => {
		const compiled = bartok<BaseContext>()
			.get("/users/{id}", (ctx) => text(`user ${ctx.params.id}`))
			.createHandler({ compileMatcher: compileRouteMatcher });
		expect(await call(compiled, "GET", "/users/7")).toBe("200 user 7");
		expect(await call(compiled, "POST", "/users/7")).toBe("405 [allow: GET]");
		expect(await call(compiled, "GET", "/x")).toBe("404");
	});
});

describe("hooks apply to the routes after them", () => {
	test("a hook covers what follows and nothing before", async () => {
		const handler = bartok<BaseContext>()
			.get("/before", (ctx) => text(`before ${"user" in ctx}`))
			.derive("user", () => "alice")
			.get("/after", (ctx) => text(`after ${ctx.user}`))
			.createHandler();
		expect(await call(handler, "GET", "/before")).toBe("200 before false");
		expect(await call(handler, "GET", "/after")).toBe("200 after alice");
	});

	test("a guard in the chain answers for the routes after it", async () => {
		const handler = bartok<BaseContext>()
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
		const handler = bartok<BaseContext>()
			.get("/a", () => text("a"))
			.beforeHandler((ctx) => void seen.push(ctx.request.path))
			.get("/b", () => text("b"))
			.createHandler(() => text("nothing here", { status: 404 }));
		await call(handler, "GET", "/a");
		expect(seen).toEqual([]);
		await call(handler, "GET", "/b");
		// A request that no route has runs in all of the chain's hooks.
		await call(handler, "GET", "/c");
		expect(seen).toEqual(["/b", "/c"]);
	});
});

describe("a request that no route can answer", () => {
	const stamped = () =>
		bartok<BaseContext>()
			.afterSerialization((response) => {
				response.headers.set("x-app", "1");
			})
			.get("/a", () => text("a"))
			.post("/b", () => text("b"))
			.get("/c/{id}", () => text("c"));

	test("runs in the hooks of the chain", async () => {
		const handler = stamped().createHandler();
		expect(await call(handler, "GET", "/a")).toBe("200 a [x-app: 1]");
		expect(await call(handler, "GET", "/x")).toBe("404 [x-app: 1]");
		expect(await call(handler, "GET", "/b")).toBe(
			"405 [allow: POST] [x-app: 1]",
		);
		expect(await call(handler, "GET", "/c/%FF")).toBe("400 [x-app: 1]");
	});

	test("also in the hooks that were added after the routes", async () => {
		const handler = bartok<BaseContext>()
			.get("/a", () => text("a"))
			.afterSerialization((response) => {
				response.headers.set("x-late", "1");
			})
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("200 a");
		expect(await call(handler, "GET", "/x")).toBe("404 [x-late: 1]");
	});

	test("a handler of its own answers when no route has the path", async () => {
		const handler = stamped()
			.derive("site", () => "example")
			.createHandler((ctx) =>
				text(`${ctx.site} has no ${ctx.request.path}`, { status: 404 }),
			);
		expect(await call(handler, "GET", "/x")).toBe(
			"404 example has no /x [x-app: 1]",
		);
		expect(await call(handler, "GET", "/b")).toBe(
			"405 [allow: POST] [x-app: 1]",
		);
		expect(await call(handler, "GET", "/a")).toBe("200 a [x-app: 1]");
	});

	test("each 405 gets its own list of methods, also when requests overlap", async () => {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const handler = bartok<BaseContext>()
			.beforeHandler(() => gate)
			.get("/a", () => text("a"))
			.post("/b", () => text("b"))
			.createHandler();
		const first = call(handler, "PUT", "/a");
		const second = call(handler, "PUT", "/b");
		release();
		expect(await first).toBe("405 [allow: GET]");
		expect(await second).toBe("405 [allow: POST]");
	});
});

describe("using an app", () => {
	const posts = bartok<BaseContext>()
		.get("/posts", () => text("list"))
		.derive("user", (ctx) => ctx.request.headers.get("x-user"))
		.beforeHandler((ctx) =>
			ctx.user ? undefined : text("log in", { status: 401 }),
		)
		.post("/posts", (ctx) => text(`created by ${ctx.user}`, { status: 201 }));

	test("adds its routes, with its hooks", async () => {
		const handler = bartok<BaseContext>().use(posts).createHandler();
		expect(await call(handler, "GET", "/posts")).toBe("200 list");
		expect(await call(handler, "POST", "/posts")).toBe("401 log in");
		expect(await call(handler, "POST", "/posts", { "x-user": "bob" })).toBe(
			"201 created by bob",
		);
	});

	test("its hooks do not reach the routes of the app that uses it", async () => {
		const app = bartok<BaseContext>()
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
		const handler = bartok<BaseContext>()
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
		const sub = bartok<BaseContext>().get("/a", () => text("a"));
		const app = bartok<BaseContext>().use(sub);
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
		bartok<BaseContext>().use(needsUser);
		bartok<BaseContext>()
			.derive("user", () => "alice")
			.use(needsUser);
	});
});

describe("using a plugin", () => {
	const auth = plugin<BaseContext>()
		.derive("user", (ctx) => ctx.request.headers.get("x-user") ?? "nobody")
		.get("/whoami", (ctx) => text(ctx.user))
		.afterSerialization((response) => {
			response.headers.set("x-auth", "1");
		});

	test("is like writing its calls in place", async () => {
		const handler = bartok<BaseContext>()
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
		const handler = bartok<BaseContext>()
			.afterSerialization((response) => {
				response.headers.set("x-app", "1");
			})
			.use(auth)
			.createHandler();
		expect(await call(handler, "GET", "/whoami")).toBe("200 nobody [x-app: 1]");
	});

	test("a chain from compose gives its hooks", async () => {
		const isBot = compose<BaseContext>().derive("isBot", (ctx) =>
			ctx.request.headers.has("x-bot"),
		);
		const handler = bartok<BaseContext>()
			.use(isBot)
			.get("/", (ctx) => text(ctx.isBot ? "bot" : "human"))
			.createHandler();
		expect(await call(handler, "GET", "/", { "x-bot": "1" })).toBe("200 bot");
	});

	test("a plugin used by a plugin is still written in place", async () => {
		const outer = plugin<BaseContext>().use(auth).decorate("site", "example");
		const handler = bartok<BaseContext>()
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
		const app = bartok<BaseContext>()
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

describe("plugins for one route", () => {
	const user = compose<BaseContext>().derive(
		"user",
		(ctx) => ctx.request.headers.get("x-user") ?? "nobody",
	);
	const loggedIn = compose<{ user: string }>().beforeHandler((ctx) =>
		ctx.user === "nobody" ? text("log in", { status: 401 }) : undefined,
	);
	const shout = compose<{ user: string }>().derive("user", (ctx) => ({
		name: ctx.user.toUpperCase(),
	}));

	test("apply to that route and to no other", async () => {
		const handler = bartok<BaseContext>()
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
		const handler = bartok<BaseContext>()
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
		const handler = bartok<BaseContext>()
			.beforeHandler(() => void order.push("chain"))
			.get(
				"/a",
				compose().beforeHandler(() => void order.push("first")),
				compose().beforeHandler(() => void order.push("second")),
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
		const numericId = compose<{ params: { id: string } }>().derive(
			"id",
			(ctx) =>
				/^\d+$/.test(ctx.params.id)
					? Number(ctx.params.id)
					: text("not a number", { status: 400 }),
		);
		const handler = bartok<BaseContext>()
			.get("/items/{id}", numericId, (ctx) => {
				expectTypeOf(ctx.id).toEqualTypeOf<number>();
				return text(`item ${ctx.id + 1}`);
			})
			.createHandler();
		expect(await call(handler, "GET", "/items/41")).toBe("200 item 42");
		expect(await call(handler, "GET", "/items/x")).toBe("400 not a number");
	});

	test("work with route() too", async () => {
		const handler = bartok<BaseContext>()
			.route("PURGE", "/cache", user, (ctx) => text(`purged by ${ctx.user}`))
			.createHandler();
		expect(await call(handler, "PURGE", "/cache")).toBe("200 purged by nobody");
	});

	test("what a plugin can answer is one of the route's responses", () => {
		const app = bartok<BaseContext>().get("/me", user, loggedIn, () =>
			text("me"),
		);
		void app;
		expectTypeOf<RoutesOf<typeof app>["response"]["status"]>().toEqualTypeOf<
			200 | 401
		>();
	});

	test("a plugin's requirements have to be met at its place", () => {
		// @ts-expect-error: nothing provides `user`
		bartok<BaseContext>().get("/me", loggedIn, () => text("me"));
		// @ts-expect-error: `user` comes too late
		bartok<BaseContext>().get("/me", loggedIn, user, () => text("me"));
		// The chain can provide it as well.
		bartok<BaseContext>()
			.decorate("user", "alice")
			.get("/me", loggedIn, () => text("me"));
		bartok<BaseContext>().get(
			"/items",
			compose<{ params: { id: string } }>(),
			// @ts-expect-error: the pattern has no `id`
			() => text("x"),
		);
	});

	test("only a chain without routes can be given to a route", () => {
		const sub = bartok<BaseContext>().get("/sub", () => text("sub"));
		expect(() =>
			// @ts-expect-error: an app has routes of its own
			bartok<BaseContext>().get("/a", sub, () => text("a")),
		).toThrow(
			"Route GET /a: only a chain without routes can be given to one route",
		);
	});
});

describe("fork", () => {
	test("is an independent copy, routes included", async () => {
		const original = bartok<BaseContext>().get("/a", () => text("a"));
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
	const isBot = compose<BaseContext>().derive("isBot", (ctx) =>
		/bot/i.test(ctx.request.headers.get("user-agent") ?? ""),
	);

	const humans = bartok<BaseContext & { isBot: boolean }>()
		.beforeHandler((ctx) => {
			if (ctx.isBot) return text("Bots are not allowed", { status: 403 });
		})
		.get("/private", () => text("This is a secret page for humans only"));

	const app = bartok<BaseContext>()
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
		bartok<BaseContext>()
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
		const app = bartok<BaseContext>()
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
		const sub = bartok<BaseContext>().get("/sub", () => text("sub"));
		const feature = plugin<BaseContext>().get("/feature", () => text("f"));
		const app = bartok<BaseContext>()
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

	test("a plugin's keys go on in the chain, an app's do not", () => {
		const provides = plugin().decorate("a", 1);
		const sealed = bartok().decorate("b", 2);
		bartok<BaseContext>()
			.use(provides)
			.use(sealed)
			.get("/", (ctx) => {
				expectTypeOf(ctx.a).toEqualTypeOf<number>();
				expectTypeOf(ctx).not.toHaveProperty("b");
				return text("x");
			});
	});

	test("a chain from compose has no routes", () => {
		// @ts-expect-error: hooks only
		void compose<BaseContext>().get;
	});

	test("the handler knows what the routes can give", () => {
		const handler = bartok<BaseContext>()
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
		const app = bartok<BaseContext>()
			.get("/users/{id}", (ctx) => json({ id: ctx.params.id }))
			.post("/users", () => text("created", { status: 201 }));
		const server = createServer(
			createNodeListener(app.createHandler({ baseKeys: ["request"] })),
		);
		await new Promise<void>((resolve) => server.listen(0, resolve));
		const origin = `http://localhost:${(server.address() as AddressInfo).port}`;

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
