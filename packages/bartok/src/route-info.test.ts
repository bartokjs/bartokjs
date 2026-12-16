import { describe, expect, expectTypeOf, test } from "vitest";
import {
	NO_MATCH,
	rewrite,
	type Handler,
	type ResolvedRoute,
} from "./composer.ts";
import { bartok, compose } from "./http.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import { json, text, type SerializedResponse } from "./response.ts";

async function call(
	handler: Handler<BaseContext, SerializedResponse, any>,
	method: string,
	path: string,
): Promise<unknown> {
	const request = {
		method,
		path,
		headers: new Headers(),
		rewrite(to: string) {
			this.path = to;
		},
	};
	const response = await handler({
		request: request as unknown as BartokRequest,
	});
	return typeof response.body === "string"
		? JSON.parse(response.body)
		: response.status;
}

const show = (ctx: { route: ResolvedRoute }) => json(ctx.route);

describe("ctx.route", () => {
	test("is the route that the request is for", async () => {
		const handler = bartok()
			.get("/notes/{id}", show)
			.post("/notes", show)
			.all("/rest", show)
			.createHandler();

		expect(await call(handler, "GET", "/notes/7")).toEqual({
			method: "GET",
			pattern: "/notes/{id}",
			prefix: "/",
			generated: false,
		});
		expect(await call(handler, "POST", "/notes")).toMatchObject({
			method: "POST",
			pattern: "/notes",
		});
		expect(await call(handler, "PUT", "/rest")).toMatchObject({
			method: "",
			pattern: "/rest",
		});
	});

	test("says what the route was put under", async () => {
		const blog = bartok()
			.get("/", show)
			.useGroup("/drafts", (group) => group.get("/{id}", show));
		const handler = bartok()
			.use("/blog", blog)
			.use("/api", bartok().use("/v1", blog))
			.useGroup((group) => group.get("/plain", show))
			.createHandler();

		expect(await call(handler, "GET", "/blog")).toMatchObject({
			pattern: "/blog",
			prefix: "/blog",
		});
		expect(await call(handler, "GET", "/blog/drafts/3")).toMatchObject({
			pattern: "/blog/drafts/{id}",
			prefix: "/blog/drafts",
		});
		expect(await call(handler, "GET", "/api/v1/drafts/3")).toMatchObject({
			pattern: "/api/v1/drafts/{id}",
			prefix: "/api/v1/drafts",
		});
		expect(await call(handler, "GET", "/plain")).toMatchObject({
			prefix: "/",
		});
	});

	test("is one object for every request to the route, and cannot be changed", async () => {
		const seen: ResolvedRoute[] = [];
		const handler = bartok()
			.get("/a", (ctx) => {
				seen.push(ctx.route);
				return text("{}");
			})
			.createHandler();
		await call(handler, "GET", "/a");
		await call(handler, "GET", "/a");
		expect(seen[0]).toBe(seen[1]);
		expect(Object.isFrozen(seen[0])).toBe(true);
	});

	test("is there for the hooks before the route, and not where there is no route", async () => {
		const seen: unknown[] = [];
		// With the request, as a type whose keys are all optional is not taken
		// to be met by a context that has none of them.
		const tracing = compose<
			BaseContext & { route?: ResolvedRoute }
		>().beforeHandler((ctx) => void seen.push(ctx.route?.pattern));
		const handler = bartok()
			.use(tracing)
			.derive("user", () => "a")
			.beforeHandler(() => undefined)
			// Defines the key again, which gives the hooks after it a new context.
			.derive("user", () => "b")
			.get("/a/{id}", show)
			.onNoRoute((_, ctx) =>
				json({ route: (ctx as { route?: unknown }).route ?? null }),
			)
			.createHandler();

		expect(await call(handler, "GET", "/a/1")).toMatchObject({
			pattern: "/a/{id}",
		});
		expect(await call(handler, "GET", "/nowhere")).toEqual({ route: null });
		expect(seen).toEqual(["/a/{id}", undefined]);
	});

	test("is that of the route that a request goes on to", async () => {
		const handler = bartok()
			.get("/a/{id}", () => NO_MATCH)
			.get("/a{+rest}", show)
			.get("/old", () => rewrite("/new"))
			.get("/new", show)
			.createHandler();
		expect(await call(handler, "GET", "/a/1")).toMatchObject({
			pattern: "/a{+rest}",
		});
		expect(await call(handler, "GET", "/old")).toMatchObject({
			pattern: "/new",
		});
	});

	test("of a route that a hook added says so", async () => {
		const handler = bartok()
			.use(
				"/api",
				bartok()
					.onRoutesResolved(({ routes, prefix, add }) => {
						expect(routes.map((route) => route.prefix)).toEqual(["/api"]);
						add("GET", `${prefix}/made`, (ctx) => json(ctx.route));
					})
					.get("/a", show),
			)
			.createHandler();
		expect(await call(handler, "GET", "/api/made")).toEqual({
			method: "GET",
			pattern: "/api/made",
			prefix: "/",
			generated: true,
		});
	});

	test("is typed for a handler and for a chain that asks for it", () => {
		bartok()
			.beforeHandler((ctx) => {
				// A hook of the app also runs where there is no route.
				// @ts-expect-error -- so it is not there for it
				void ctx.route;
			})
			.get(
				"/a",
				compose<{ route: ResolvedRoute }>().derive(
					"name",
					(ctx) => ctx.route.pattern,
				),
				(ctx) => {
					expectTypeOf(ctx.route).toEqualTypeOf<ResolvedRoute>();
					expectTypeOf(ctx.name).toEqualTypeOf<string>();
					return text("ok");
				},
			)
			.onRoutesResolved(({ add }) => {
				add("GET", "/b", (ctx) => {
					expectTypeOf(ctx.route).toEqualTypeOf<ResolvedRoute>();
					return text("ok");
				});
			});
	});
});
