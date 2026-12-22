import { describe, expect, expectTypeOf, test } from "vitest";
import { defineMeta, NO_MATCH, type Handler } from "./composer.ts";
import { bartok, chain, meta, plugin } from "./http.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import { parseJson } from "./parse-json.ts";
import { json, text, type SerializedResponse } from "./response.ts";
import {
	routeSchemas,
	schema,
	type RouteSchemas,
	type StandardSchema,
} from "./schema.ts";

function request(path: string): BaseContext {
	return {
		request: {
			method: "GET",
			path,
			headers: new Headers(),
		} as unknown as BartokRequest,
	};
}

async function call(
	handler: Handler<BaseContext, SerializedResponse, any>,
	path: string,
): Promise<unknown> {
	const response = await handler(request(path));
	return typeof response.body === "string" ? response.body : response.status;
}

const limit = defineMeta(10);
const label = defineMeta<string>();

describe("an entry of the meta", () => {
	test("is its default where nothing has set it", async () => {
		const handler = bartok()
			.get("/a", (ctx) => text(`${limit.get(ctx)} ${label.get(ctx)}`))
			.createHandler();
		expect(await call(handler, "/a")).toBe("10 undefined");
	});

	test("applies to the routes after the place where it is set", async () => {
		const handler = bartok()
			.get("/before", (ctx) => text(String(limit.get(ctx))))
			.meta(limit, 20)
			.get("/after", (ctx) => text(String(limit.get(ctx))))
			.createHandler();
		expect(await call(handler, "/before")).toBe("10");
		expect(await call(handler, "/after")).toBe("20");
	});

	test("is read by a hook that comes before the route that sets it", async () => {
		const handler = bartok()
			.derive("allowed", (ctx) => limit.get(ctx))
			.get("/a", (ctx) => text(String(ctx.allowed)))
			.get("/b", chain().meta(limit, 50), (ctx) => text(String(ctx.allowed)))
			.createHandler();
		expect(await call(handler, "/a")).toBe("10");
		expect(await call(handler, "/b")).toBe("50");
	});

	test("the last one counts, and a function is given what is there", async () => {
		const options = defineMeta({ ttl: 60, shared: false });
		const handler = bartok()
			.meta(options, (current) => ({ ...current, shared: true }))
			.get("/a", (ctx) => json(options.get(ctx)))
			.get(
				"/b",
				chain()
					.meta(options, (current) => ({ ...current, ttl: 5 }))
					.meta(label, "b")
					.meta(label, (current) => `${current}!`),
				(ctx) => json({ ...options.get(ctx), label: label.get(ctx) }),
			)
			.get("/c", chain().meta(options, { ttl: 1, shared: false }), (ctx) =>
				json(options.get(ctx)),
			)
			.createHandler();

		expect(JSON.parse((await call(handler, "/a")) as string)).toEqual({
			ttl: 60,
			shared: true,
		});
		expect(JSON.parse((await call(handler, "/b")) as string)).toEqual({
			ttl: 5,
			shared: true,
			label: "b!",
		});
		expect(JSON.parse((await call(handler, "/c")) as string)).toEqual({
			ttl: 1,
			shared: false,
		});
		// The default itself is nobody's to change.
		expect(Object.isFrozen(options.default)).toBe(true);
		expect(options.default).toEqual({ ttl: 60, shared: false });
	});

	test("is the object, and a description that it is given is for tools alone", async () => {
		const named = defineMeta(10, "limit");
		const other = defineMeta(1, "limit");
		const handler = bartok()
			.meta(named, 20)
			.get("/a", (ctx) => text(`${named.get(ctx)} ${other.get(ctx)}`))
			.createHandler();
		expect(await call(handler, "/a")).toBe("20 1");

		expect(named.description).toBe("limit");
		expect(limit.description).toBeUndefined();
		expectTypeOf(named.description).toEqualTypeOf<string | undefined>();

		// A description without a default, and a string that is a default.
		const role = defineMeta<string>(undefined, "role");
		expect(role.description).toBe("role");
		expect(role.default).toBeUndefined();
		expectTypeOf(role.get({})).toEqualTypeOf<string | undefined>();
		const greeting = defineMeta("hello");
		expect(greeting.default).toBe("hello");
		expect(greeting.description).toBeUndefined();
		expectTypeOf(greeting.get({})).toEqualTypeOf<string>();
	});

	test("with a function as its value is set with a function that returns it", async () => {
		const format = defineMeta((value: number) => String(value));
		const handler = bartok()
			.get("/a", (ctx) => text(format.get(ctx)(1)))
			.get(
				"/b",
				chain().meta(format, () => (value: number) => `#${value}`),
				(ctx) => text(format.get(ctx)(1)),
			)
			.createHandler();
		expect(await call(handler, "/a")).toBe("1");
		expect(await call(handler, "/b")).toBe("#1");
	});
});

describe("meta() by itself", () => {
	test("is a chain that sets an entry, for one route or for those after it", async () => {
		const handler = bartok()
			.derive("allowed", (ctx) => limit.get(ctx))
			.get("/a", (ctx) => text(String(ctx.allowed)))
			.get("/b", meta(limit, 50), (ctx) => text(String(ctx.allowed)))
			.use(meta(limit, (current) => current * 3))
			.get("/c", (ctx) => text(String(ctx.allowed)))
			.get(
				"/d",
				meta(limit, (current) => current + 1),
				(ctx) => text(String(ctx.allowed)),
			)
			.createHandler();

		expect(await call(handler, "/a")).toBe("10");
		expect(await call(handler, "/b")).toBe("50");
		expect(await call(handler, "/c")).toBe("30");
		expect(await call(handler, "/d")).toBe("31");
	});

	test("takes what the entry takes, and leaves the type of a chain as it was", () => {
		// @ts-expect-error -- a number is expected
		meta(limit, "many");
		// @ts-expect-error -- so is one from a function
		meta(limit, () => "many");
		meta(label, (current) => {
			expectTypeOf(current).toEqualTypeOf<string | undefined>();
			return current ?? "none";
		});

		expectTypeOf(meta(limit, 20)).toEqualTypeOf(chain());

		const before = bartok().decorate("a", 1);
		expectTypeOf(before.use(meta(limit, 20))).toEqualTypeOf(before);
	});
});

describe("where meta reaches", () => {
	test("a group keeps it to itself, a plugin passes it on", async () => {
		const show = (ctx: object) => text(String(limit.get(ctx)));
		const handler = bartok()
			.useGroup("/group", (group) => group.meta(limit, 20).get("/a", show))
			.get("/after-group", show)
			.use(plugin().meta(limit, 30))
			.get("/after-plugin", show)
			.use("/sub", bartok().meta(limit, 40).get("/a", show))
			.get("/after-app", show)
			.createHandler();

		expect(await call(handler, "/group/a")).toBe("20");
		expect(await call(handler, "/after-group")).toBe("10");
		expect(await call(handler, "/after-plugin")).toBe("30");
		expect(await call(handler, "/sub/a")).toBe("40");
		expect(await call(handler, "/after-app")).toBe("30");
	});

	test("onNoRoute has what was set before it", async () => {
		const handler = bartok()
			.meta(label, "not here")
			.onNoRoute((miss, ctx) =>
				text(label.get(ctx) ?? "", { status: miss.status }),
			)
			.createHandler();
		expect(await call(handler, "/nowhere")).toBe("not here");
	});

	test("every hook of the route, also behind a context that was copied", async () => {
		const seen: unknown[] = [];
		const handler = bartok()
			.meta(limit, 20)
			.derive("user", () => "a")
			.wrap((ctx) => {
				seen.push(limit.get(ctx));
				return { afterHandler: () => void seen.push(limit.get(ctx)) };
			})
			// Defines the key again, which gives the hooks after it a new context.
			.derive("user", () => "b")
			.afterSerialization((_, ctx) => void seen.push(limit.get(ctx)))
			.onCleanup((ctx) => void seen.push(limit.get(ctx)))
			.get("/a", (ctx) => text(String(limit.get(ctx))))
			.createHandler();
		expect(await call(handler, "/a")).toBe("20");
		expect(seen).toEqual([20, 20, 20, 20]);
	});

	test("a chain without routes", async () => {
		const handler = chain()
			.meta(limit, 20)
			.createHandler((ctx) => text(String(limit.get(ctx))));
		expect((await handler(request("/"))).body).toBe("20");
	});

	test("each route of a pattern has its own", async () => {
		const handler = bartok()
			.get("/a", chain().meta(label, "first"), () => NO_MATCH)
			.get("/a", (ctx) => text(String(label.get(ctx))))
			.createHandler();
		expect(await call(handler, "/a")).toBe("undefined");
	});

	test("it is no key of the context", async () => {
		const handler = bartok()
			.meta(limit, 20)
			.get("/a", (ctx) => text(Object.keys(ctx).sort().join()))
			.createHandler();
		expect(await call(handler, "/a")).toBe("params,request,route");
	});
});

describe("types", () => {
	test("an entry gives its type, with undefined when it has no default", () => {
		const ctx = {};
		expectTypeOf(limit.get(ctx)).toEqualTypeOf<number>();
		expectTypeOf(label.get(ctx)).toEqualTypeOf<string | undefined>();
	});

	test("a value of another type is refused", () => {
		chain()
			// @ts-expect-error -- a number is expected
			.meta(limit, "many")
			// @ts-expect-error -- so is one from a function
			.meta(limit, () => "many")
			.meta(limit, (current) => {
				expectTypeOf(current).toEqualTypeOf<number>();
				return current + 1;
			})
			.meta(label, (current) => {
				expectTypeOf(current).toEqualTypeOf<string | undefined>();
				return current ?? "none";
			});
	});

	test("setting meta leaves the type of the chain as it was", () => {
		const before = bartok().decorate("a", 1);
		const after = before.meta(limit, 20);
		expectTypeOf(after).toEqualTypeOf(before);
	});
});

describe("the schemas of a route", () => {
	const accept = <T>(): StandardSchema<T, T> => ({
		"~standard": {
			version: 1,
			vendor: "test",
			validate: (value) => ({ value: value as T }),
		},
	});
	const Body = accept<{ title: string }>();
	const Other = accept<{ name: string }>();
	const Query = accept<{ page: string }>();
	const Params = accept<{ id: string }>();

	const name = (value: unknown) =>
		["Body", "Other", "Query", "Params"][
			[Body, Other, Query, Params].indexOf(value as typeof Body)
		] ?? "none";

	// Which slots a route has, and which content types its parser takes,
	// each with its schema.
	const seen = (ctx: object) => {
		const { bodyTypes = {}, ...slots } = routeSchemas.get(ctx);
		return text(
			Object.entries({ ...slots, ...bodyTypes })
				.map(([key, value]) => `${key}:${name(value)}`)
				.sort()
				.join(),
		);
	};

	test("are what schema() and parseJson() check with, and what the parser takes", async () => {
		const handler = bartok()
			.get("/none", seen)
			.get("/users/{id}", schema({ query: Query, params: Params }), seen)
			.post("/parsed", parseJson(Body), seen)
			.post("/options", parseJson({ schema: Body, maxSize: 10 }), seen)
			.post("/unchecked", parseJson(), seen)
			.post("/both", parseJson(), schema({ body: Other, query: Query }), seen)
			.createHandler();

		const post = async (path: string) => {
			const ctx = request(path);
			Object.assign(ctx.request, {
				method: "POST",
				queryString: "",
				headers: new Headers({ "content-type": "application/json" }),
				text: () => "{}",
			});
			return (await handler(ctx)).body;
		};

		expect(await call(handler, "/none")).toBe("");
		const get = request("/users/7");
		Object.assign(get.request, { queryString: "" });
		expect((await handler(get)).body).toBe("params:Params,query:Query");
		expect(await post("/parsed")).toBe("application/json:Body");
		expect(await post("/options")).toBe("application/json:Body");
		// A parser without a schema says what it takes all the same.
		expect(await post("/unchecked")).toBe("application/json:none");
		expect(await post("/both")).toBe(
			"application/json:none,body:Other,query:Query",
		);
	});

	test("the type of the entry has the slots, and the content types of the body", () => {
		expectTypeOf(routeSchemas.get({})).toEqualTypeOf<RouteSchemas>();
	});
});
