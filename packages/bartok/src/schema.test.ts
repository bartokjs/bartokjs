import { describe, expect, expectTypeOf, test } from "vitest";
import type { RoutesOf } from "./app.ts";
import { ErrorResponse } from "./errors.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import type { SerializedResponse } from "./response.ts";
import { json } from "./response.ts";
import { bartok, compose } from "./http.ts";
import { schema, type SchemaIssue, type StandardSchema } from "./schema.ts";

// A schema from a function that returns the value or a message.
function make<Input, Output>(
	validate: (value: unknown) => Output | string,
	async = false,
): StandardSchema<Input, Output> {
	return {
		"~standard": {
			version: 1,
			vendor: "test",
			validate(value) {
				const result = validate(value);
				const settled =
					typeof result === "string"
						? { issues: [{ message: result, path: ["somewhere"] }] }
						: { value: result };
				return async ? Promise.resolve(settled) : settled;
			},
		},
	};
}

const numberObject = (async = false) =>
	make<{ n: number }, { n: number }>((value) => {
		const n = (value as { n?: unknown } | null)?.n;
		return typeof n === "number" ? { n } : "expected { n: number }";
	}, async);

// "?page=2" gives { page: 2 }.
const pageQuery = make<string, { page: number }>((value) => {
	const page = Number(new URLSearchParams(value as string).get("page") ?? "1");
	return Number.isInteger(page) && page > 0 ? { page } : "page is not valid";
});

const numericId = make<{ id: string }, { id: number }>((value) => {
	const id = Number((value as { id: string }).id);
	return Number.isInteger(id) ? { id } : "id is not a number";
});

function request(path: string, queryString = ""): BaseContext {
	return {
		request: { method: "POST", path, queryString } as unknown as BartokRequest,
	};
}

// The status of what a handler answers, and its JSON body, or for an error
// what is known about it.
async function answer(
	response: PromiseLike<SerializedResponse> | SerializedResponse,
): Promise<[number, unknown]> {
	const result = await response;
	if (result instanceof ErrorResponse) return [result.status, result.details];
	return [result.status, JSON.parse(result.body as string)];
}

describe("schema", () => {
	test("a schema that answers with an object with a then is waited for", async () => {
		const thenable: StandardSchema<{ n: number }, { n: number }> = {
			"~standard": {
				version: 1,
				vendor: "test",
				validate: (value) =>
					({
						then(resolve: (result: unknown) => void) {
							resolve({ value });
						},
					}) as never,
			},
		};

		const response = bartok()
			.decorate("body", { n: 21 } as unknown)
			.post("/", schema({ body: thenable }), (ctx) =>
				json({ doubled: ctx.body.n * 2 }),
			)
			.createHandler()(request("/"));

		expect(await answer(response)).toEqual([200, { doubled: 42 }]);
	});

	test("body: the checked value replaces what the parser gave", async () => {
		const handler = (body: unknown, async = false) =>
			bartok()
				.decorate("body", body)
				.post("/", schema({ body: numberObject(async) }), (ctx) => {
					expectTypeOf(ctx.body).toEqualTypeOf<{ n: number }>();
					return json({ doubled: ctx.body.n * 2 });
				})
				.createHandler()(request("/"));

		expect(await answer(handler({ n: 21, extra: true }))).toEqual([
			200,
			{ doubled: 42 },
		]);
		expect(await answer(handler({ n: 21 }, true))).toEqual([
			200,
			{ doubled: 42 },
		]);
		expect(await answer(handler({ n: "no" }))).toEqual([
			422,
			{
				input: "body",
				issues: [{ message: "expected { n: number }", path: ["somewhere"] }],
			},
		]);
		expect((await answer(handler(undefined, true)))[0]).toBe(422);
	});

	test("query: the schema gets the raw string and gives the query", async () => {
		const handler = bartok()
			.route("", "/", schema({ query: pageQuery }), (ctx) => {
				expectTypeOf(ctx.query).toEqualTypeOf<{ page: number }>();
				return json(ctx.query);
			})
			.createHandler();

		expect(await answer(handler(request("/", "?page=3")))).toEqual([
			200,
			{ page: 3 },
		]);
		expect(await answer(handler(request("/")))).toEqual([200, { page: 1 }]);
		expect(await answer(handler(request("/", "?page=x")))).toEqual([
			422,
			{
				input: "query",
				issues: [{ message: "page is not valid", path: ["somewhere"] }],
			},
		]);
	});

	test("params: the checked value replaces the route's strings", async () => {
		const handler = bartok()
			.route("", "/items/{id}", schema({ params: numericId }), (ctx) => {
				expectTypeOf(ctx.params).toEqualTypeOf<{ id: number }>();
				return json({ next: ctx.params.id + 1 });
			})
			.createHandler();

		expect(await answer(handler(request("/items/41")))).toEqual([
			200,
			{ next: 42 },
		]);
		expect((await answer(handler(request("/items/x")))) as unknown).toEqual([
			422,
			{
				input: "params",
				issues: [{ message: "id is not a number", path: ["somewhere"] }],
			},
		]);
	});

	test("all three at once, and the first that fails answers", async () => {
		const handler = bartok()
			.decorate("body", { n: 1 } as unknown)
			.route(
				"",
				"/items/{id}",
				schema({ params: numericId, query: pageQuery, body: numberObject() }),
				(ctx) =>
					json({ id: ctx.params.id, page: ctx.query.page, n: ctx.body.n }),
			)
			.createHandler();

		expect(await answer(handler(request("/items/7", "?page=2")))).toEqual([
			200,
			{ id: 7, page: 2, n: 1 },
		]);
		expect(
			(
				(await answer(handler(request("/items/x", "?page=x"))))[1] as {
					input: string;
				}
			).input,
		).toBe("params");
		expect(
			(
				(await answer(handler(request("/items/7", "?page=x"))))[1] as {
					input: string;
				}
			).input,
		).toBe("query");
	});

	test("the handler does not run when a part does not fit", async () => {
		let ran = false;
		const handler = bartok()
			.route("", "/", schema({ query: pageQuery }), () => {
				ran = true;
				return json(1);
			})
			.createHandler();
		await handler(request("/", "?page=0"));
		expect(ran).toBe(false);
	});

	test("without slots it does nothing", async () => {
		const handler = bartok()
			.route("", "/", schema({}), () => json("ok"))
			.createHandler();
		expect(await answer(handler(request("/")))).toEqual([200, "ok"]);
	});

	test("in a chain, for the routes after it", async () => {
		const handler = bartok()
			.use(schema({ query: pageQuery }))
			.get("/a", (ctx) => json(ctx.query.page))
			.createHandler();
		const ctx = request("/a", "?page=5");
		(ctx.request as { method: string }).method = "GET";
		expect(await answer(handler(ctx))).toEqual([200, 5]);
	});
});

describe("schema types", () => {
	test("the 422 is one of the route's responses", () => {
		const app = bartok().get("/", schema({ query: pageQuery }), () =>
			json("ok"),
		);
		void app;
		type Responses = RoutesOf<typeof app>["response"];
		expectTypeOf<Responses["status"]>().toEqualTypeOf<200 | 422>();
		expectTypeOf<
			Extract<Responses, { status: 422 }>["details"]["issues"]
		>().toEqualTypeOf<readonly SchemaIssue[]>();
	});

	test("the body slot needs a body in the context", () => {
		bartok().post(
			"/",
			schema({ body: numberObject() }),
			// @ts-expect-error: nothing has provided `body`
			() => json(1),
		);
		bartok().post(
			"/",
			compose().decorate("body", 1 as unknown),
			schema({ body: numberObject() }),
			() => json(1),
		);
	});

	test("the params slot needs a route", () => {
		// @ts-expect-error: a chain has no `params`
		bartok().use(schema({ params: numericId }));
		bartok().get("/a/{id}", schema({ params: numericId }), () => json(1));
	});

	test("a slot that is not given changes nothing", () => {
		bartok().get("/items/{id}", schema({ query: pageQuery }), (ctx) => {
			expectTypeOf(ctx.params).toEqualTypeOf<{ id: string }>();
			// @ts-expect-error: no body slot, no body
			void ctx.body;
			return json(1);
		});
	});
});
