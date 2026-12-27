import { describe, expect, expectTypeOf, test } from "vitest";
import type { RoutesOf } from "./app.ts";
import { createClient, type RouteTable } from "./client.ts";
import { NO_MATCH } from "./composer.ts";
import {
	errorFallbackResponses,
	errorResponses,
	routeErrors,
	routeResponses,
	type Declares,
	type RouteResponses,
} from "./declared.ts";
import { fail } from "./errors.ts";
import { bartok, chain, errorMap, plugin } from "./http.ts";
import { csrf } from "./csrf.ts";
import { parseBody } from "./body-parser.ts";
import { parseJson } from "./parse-json.ts";
import { parseText } from "./parse-raw.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import { empty, json, text, type SerializedResponse } from "./response.ts";
import {
	failsWith,
	responses,
	type Documented,
	type Undeclared,
} from "./responses.ts";
import { schema, type StandardSchema } from "./schema.ts";

// A schema that takes everything: nothing here checks a response.
function shape<T>(): StandardSchema<T, T> {
	return {
		"~standard": {
			version: 1,
			vendor: "test",
			validate: (value) => ({ value: value as T }),
		},
	};
}

// A schema alone, as the meta has it.
function asJson(schema: StandardSchema) {
	return { content: { "application/json": schema } };
}

const Problem = shape<{ code: string }>();
const Note = shape<{ id: number }>();

function request(path: string, method = "GET"): BaseContext {
	return {
		request: {
			method,
			path,
			headers: new Headers(),
		} as unknown as BartokRequest,
	};
}

// What was declared for each route, as a tool reads it. The hook has to
// come before the routes that it is to see.
function watched() {
	const seen: Record<string, RouteResponses> = {};
	const errors: Record<string, Readonly<Record<string, RouteResponses>>> = {};
	const hook = plugin().onRoutesResolved(({ routes }) => {
		for (const route of routes) {
			const key = `${route.method} ${route.pattern}`;
			seen[key] = routeResponses.get(route);
			errors[key] = errorResponses.get(route);
		}
	});
	return { seen, errors, hook };
}

let signedIn = false;
declare const untyped: SerializedResponse;

describe("responses(), as a chain", () => {
	test("declares for the routes after it, and for nothing before", () => {
		const { seen, hook } = watched();
		bartok()
			.use(hook)
			.get("/before", () => text("a"))
			.use(responses({ 401: Problem }))
			.get("/after", () => text("b"))
			.createHandler();

		expect(seen["GET /before"]).toEqual({});
		expect(seen["GET /after"]).toEqual({ 401: [asJson(Problem)] });
	});

	test("comes along with the chain that it is in", () => {
		const membersOnly = chain()
			.use(responses({ 401: Problem }))
			.beforeHandler(() =>
				signedIn ? undefined : json({ code: "signed_out" }, { status: 401 }),
			);

		const { seen, hook } = watched();
		bartok()
			.use(hook)
			.get("/open", () => text("a"))
			.get("/one", membersOnly, () => text("b"))
			.useGroup("/members", (group) =>
				group.use(membersOnly).get("/me", () => text("c")),
			)
			.createHandler();

		expect(seen["GET /open"]).toEqual({});
		expect(seen["GET /one"]).toEqual({ 401: [asJson(Problem)] });
		expect(seen["GET /members/me"]).toEqual({ 401: [asJson(Problem)] });
	});

	test("adds to what was declared before, and says nothing twice", () => {
		const Other = shape<{ message: string }>();
		const { seen, hook } = watched();
		bartok()
			.use(hook)
			.use(responses({ 401: Problem, 404: true }))
			.get(
				"/a",
				responses({ 200: Note, 401: Other }),
				responses({ 404: true, 401: Problem }),
				() => json({ id: 1 }),
			)
			.createHandler();

		expect(seen["GET /a"]).toEqual({
			200: [asJson(Note)],
			401: [asJson(Problem), asJson(Other)],
			404: [{}],
		});
	});

	test("refuses what is no status", () => {
		expect(() => responses({ 99: true })).toThrow(
			'Invalid status code "99": a response is declared by a whole number from 100 to 599',
		);
		expect(() => responses({ 600: true })).toThrow(TypeError);
		expect(() => responses({ 200.5: true })).toThrow(TypeError);
		// Only when it runs: the types let a key through that is no number.
		expect(() => responses({ ok: true } as {})).toThrow(TypeError);
	});

	test("checks nothing when the program runs", async () => {
		const handler = bartok()
			.get("/a", responses({ 200: Note }), () => text("not a note"))
			.createHandler();
		expect((await handler(request("/a"))).body).toBe("not a note");
	});
});

describe("responses(), with a function", () => {
	test("returns the function that it was given", () => {
		const fn = () => undefined;
		expect(responses({ 401: true }, fn)).toBe(fn);
	});

	test("declares where the function is put, whatever hook it is", () => {
		const { seen, hook } = watched();
		bartok()
			.use(hook)
			.get("/none", () => text("a"))
			.beforeHandler(
				responses({ 401: true }, () =>
					signedIn ? undefined : empty({ status: 401 }),
				),
			)
			.get("/before", () => text("b"))
			.derive(
				"user",
				responses({ 403: true }, () =>
					signedIn ? { id: 1 } : empty({ status: 403 }),
				),
			)
			.get("/derive", () => text("c"))
			.onError(
				responses({ 409: Problem }, (error) =>
					error instanceof RangeError
						? json({ code: "taken" }, { status: 409 })
						: undefined,
				),
			)
			.get("/error", () => text("d"))
			.afterHandler(
				responses({ 304: true }, () =>
					signedIn ? empty({ status: 304 }) : undefined,
				),
			)
			.get("/after", () => text("e"))
			.use(
				responses({ 429: true }, async (_ctx: BaseContext, next) =>
					signedIn ? await next() : empty({ status: 429 }),
				),
			)
			.get("/middleware", () => text("f"))
			.createHandler();

		expect(seen["GET /none"]).toEqual({});
		expect(seen["GET /before"]).toEqual({ 401: [{}] });
		expect(seen["GET /derive"]).toEqual({ 401: [{}], 403: [{}] });
		expect(Object.keys(seen["GET /error"]!)).toEqual(["401", "403", "409"]);
		expect(Object.keys(seen["GET /after"]!)).toEqual([
			"304",
			"401",
			"403",
			"409",
		]);
		expect(Object.keys(seen["GET /middleware"]!)).toEqual([
			"304",
			"401",
			"403",
			"409",
			"429",
		]);
	});

	test("the hook runs as it would without", async () => {
		signedIn = false;
		const handler = bartok()
			.beforeHandler(
				responses({ 401: true }, () =>
					signedIn ? undefined : empty({ status: 401 }),
				),
			)
			.get("/a", () => text("in"))
			.createHandler();
		expect((await handler(request("/a"))).status).toBe(401);
		signedIn = true;
		expect((await handler(request("/a"))).body).toBe("in");
		signedIn = false;
	});

	test("a function that is declared twice has both", () => {
		// Each declaration holds the function, so both have what it answers.
		const fn = responses(
			{ 401: true, 403: true, 404: Problem },
			responses({ 401: true, 403: true }, () =>
				signedIn ? undefined : empty({ status: signedIn ? 401 : 403 }),
			),
		);
		const { seen, hook } = watched();
		bartok()
			.use(hook)
			.beforeHandler(fn)
			.get("/a", () => text("a"))
			.createHandler();
		expect(seen["GET /a"]).toEqual({
			401: [{}],
			403: [{}],
			404: [asJson(Problem)],
		});
	});

	test("the parameters are those of the place where it is given", () => {
		chain<BaseContext & { tenant: string }>().beforeHandler(
			responses({ 401: true }, (ctx) => {
				expectTypeOf(ctx.tenant).toEqualTypeOf<string>();
				return signedIn ? undefined : empty({ status: 401 });
			}),
		);

		// A middleware too, in a chain and in an app: `use()` also takes a
		// chain, and the function is still typed as a middleware.
		chain<BaseContext & { tenant: string }>().use(
			responses({ 429: true }, async (ctx, next) => {
				expectTypeOf(ctx.tenant).toEqualTypeOf<string>();
				return signedIn ? await next() : empty({ status: 429 });
			}),
		);
		bartok()
			.derive("tenant", () => "a")
			.use(
				responses({ 429: true }, async (ctx, next) => {
					expectTypeOf(ctx.tenant).toEqualTypeOf<string>();
					return signedIn ? await next() : empty({ status: 429 });
				}),
			);

		errorMap({
			schemaMismatch: responses({ 422: Problem }, ({ input, issues }) => {
				expectTypeOf(input).toEqualTypeOf<"body" | "query" | "params">();
				return json({ code: `${input}:${issues.length}` }, { status: 422 });
			}),
		});
	});

	test("what the function returns is held to the declaration", () => {
		// Another status.
		chain().beforeHandler(
			// @ts-expect-error: a 403 where a 401 is declared
			responses({ 401: Problem }, () =>
				signedIn ? undefined : empty({ status: 403 }),
			),
		);
		// A body that the schema does not take.
		chain().beforeHandler(
			// @ts-expect-error: `code` is a string
			responses({ 401: Problem }, () =>
				signedIn ? undefined : json({ code: 1 }, { status: 401 }),
			),
		);
		// `true` is the status alone: with a body or without one.
		chain().beforeHandler(
			responses({ 401: true }, () =>
				signedIn ? undefined : json({ code: "x" }, { status: 401 }),
			),
		);
		// What is no typed response is not held: a value, nothing at all.
		chain().derive(
			"user",
			responses({ 401: true }, () =>
				signedIn ? { id: 1 } : empty({ status: 401 }),
			),
		);
	});
});

describe("an entry of an error map that declares", () => {
	test("is in the meta by the name of its error", () => {
		const { seen, errors, hook } = watched();
		bartok()
			.use(hook)
			.get("/before", () => text("a"))
			.use(
				errorMap({
					schemaMismatch: responses({ 422: Problem }, () =>
						json({ code: "invalid" }, { status: 422 }),
					),
					invalidJson: () => empty({ status: 400 }),
				}),
			)
			.get("/after", () => text("b"))
			.createHandler();

		expect(errors["GET /before"]).toEqual({});
		expect(errors["GET /after"]).toEqual({
			schemaMismatch: { 422: [asJson(Problem)] },
		});
		// It says nothing of what the routes answer: a route that cannot
		// fail with the error does not answer with it.
		expect(seen["GET /after"]).toEqual({});
	});

	test("a name that is given again has what the later entry declares", () => {
		const Other = shape<{ message: string }>();
		const { errors, hook } = watched();
		bartok()
			.use(hook)
			.use(
				errorMap({
					schemaMismatch: responses({ 422: Problem }, () =>
						json({ code: "invalid" }, { status: 422 }),
					),
					invalidJson: responses({ 400: true }, () => empty({ status: 400 })),
				}),
			)
			.get("/first", () => text("a"))
			.use(
				errorMap({
					schemaMismatch: () => empty({ status: 400 }),
					invalidJson: responses({ 400: Other }, () =>
						json({ message: "Not JSON" }, { status: 400 }),
					),
				}),
			)
			.get("/second", () => text("b"))
			.createHandler();

		expect(errors["GET /first"]).toEqual({
			schemaMismatch: { 422: [asJson(Problem)] },
			invalidJson: { 400: [{}] },
		});
		expect(errors["GET /second"]).toEqual({
			invalidJson: { 400: [asJson(Other)] },
		});
	});

	test("a map that declares nothing sets no meta", () => {
		const { errors, hook } = watched();
		bartok()
			.use(hook)
			.use(errorMap({ invalidJson: () => empty({ status: 400 }) }))
			.get("/a", () => text("a"))
			.createHandler();
		expect(errors["GET /a"]).toBe(errorResponses.default);
	});

	test("the entry answers as it would without", async () => {
		const handler = bartok()
			.use(
				errorMap({
					invalidJson: responses({ 400: Problem }, () =>
						json({ code: "not_json" }, { status: 400 }),
					),
				}),
			)
			.get("/a", (ctx) => fail(ctx, "invalidJson", 400))
			.createHandler();
		const response = await handler(request("/a"));
		expect(response.status).toBe(400);
		expect(response.body).toBe('{"code":"not_json"}');
	});
});

describe("a fallback of an error map that declares", () => {
	const every = responses({ 400: Problem, 422: Problem }, ({ name, status }) =>
		json({ code: name }, { status }),
	);

	test("is in a meta of its own, by status", () => {
		const fallbacks: Record<string, RouteResponses | undefined> = {};
		const { errors, hook } = watched();
		bartok()
			.use(hook)
			.use(
				plugin().onRoutesResolved(({ routes }) => {
					for (const route of routes) {
						fallbacks[route.pattern] = errorFallbackResponses.get(route);
					}
				}),
			)
			.get("/before", () => text("a"))
			.use(errorMap({ invalidJson: () => empty({ status: 400 }) }, every))
			.get("/after", () => text("b"))
			// One that declares nothing, in a map that declares.
			.use(
				errorMap(
					{
						invalidJson: responses({ 400: true }, () => empty({ status: 400 })),
					},
					({ status }) => empty({ status }),
				),
			)
			.get("/last", () => text("c"))
			.createHandler();

		expect(fallbacks).toEqual({
			"/before": undefined,
			"/after": { 400: [asJson(Problem)], 422: [asJson(Problem)] },
			"/last": undefined,
		});
		expect(errors["GET /after"]).toEqual({});
	});

	test("a response of any status is held to every declared one", () => {
		// The body is what both statuses take.
		errorMap({}, every);
		errorMap(
			{},
			// @ts-expect-error: `code` is a string for a 422
			responses({ 400: true, 422: Problem }, ({ status }) =>
				json({ code: 1 }, { status }),
			),
		);
		// A status of its own is held to the declaration as any other.
		errorMap(
			{},
			// @ts-expect-error: a 409 where none is declared
			responses({ 400: Problem }, () => json({ code: "x" }, { status: 409 })),
		);
	});

	test("Undeclared has what it declares for the errors of each status", () => {
		const app = bartok()
			.use(errorMap({}, every))
			.post(
				"/notes",
				parseJson(Note),
				schema({ response: { 201: Note } }),
				(ctx) => json(ctx.body, { status: 201 }),
			)
			.get("/notes/{id}", failsWith({ noteGone: 410 }), (ctx) =>
				fail(ctx, "noteGone", 410),
			)
			.get("/unsaid", (ctx) => fail(ctx, "noteLost", 400));
		expectTypeOf<Undeclared<typeof app>>().toEqualTypeOf<{
			// The 400 and the 422 of the parser are declared.
			"POST /notes": 413 | 415;
			// The fallback declares no 410.
			"GET /notes/{id}": 410;
			// A declared status of an error that the route did not say.
			"GET /unsaid": 400;
		}>();
	});
});

describe("schema({ response })", () => {
	test("declares, beside what the route checks", () => {
		const { seen, hook } = watched();
		bartok()
			.use(hook)
			.get(
				"/notes/{id}",
				schema({ response: { 200: Note, 404: true } }),
				(ctx) =>
					ctx.params.id === "1" ? json({ id: 1 }) : empty({ status: 404 }),
			)
			.createHandler();
		expect(seen["GET /notes/{id}"]).toEqual({ 200: [asJson(Note)], 404: [{}] });
	});

	test("checks nothing when the program runs", async () => {
		const loose = { id: "one" } as unknown as { id: number };
		const handler = bartok()
			.get("/a", schema({ response: { 200: Note } }), () => json(loose))
			.createHandler();
		expect((await handler(request("/a"))).body).toBe('{"id":"one"}');
	});

	test("holds the handler to it", () => {
		const said = schema({ response: { 200: Note, 404: true } });
		bartok()
			// What the schema has, from a handler that waits.
			.get("/a/{id}", said, async (ctx) =>
				ctx.params.id === "1" ? json({ id: 1 }) : empty({ status: 404 }),
			)
			// A handler can still decline.
			.get("/b", said, () => (signedIn ? json({ id: 1 }) : NO_MATCH))
			// And fail by name: what is answered then is the error map's.
			.get("/b2", said, (ctx) =>
				signedIn ? json({ id: 1 }) : fail(ctx, "noteNotFound", 410),
			)
			// @ts-expect-error: a field of another type
			.get("/c", said, () => json({ id: "1" }))
			// @ts-expect-error: a status that the schema does not have
			.get("/d", said, () => json({ id: 1 }, { status: 201 }))
			// @ts-expect-error: a field that is missing
			.get("/e", said, () => json({}))
			// `true` is the status alone, so a body of any kind goes with it.
			.get("/f", said, () => json({ id: 1 }, { status: 404 }))
			// @ts-expect-error: a response without a type
			.get("/g", said, () => untyped);
	});

	test("the one nearest to the route holds its handler", () => {
		bartok()
			.use(schema({ response: { 200: Note } }))
			.get("/a", () => json({ id: 1 }))
			// @ts-expect-error: the app's says 200
			.get("/b", () => empty({ status: 204 }))
			.get("/c", schema({ response: { 204: true } }), () =>
				empty({ status: 204 }),
			);
	});

	test("by itself it refuses nothing, and with a part of the request it does", () => {
		const alone = bartok().get("/a", schema({ response: { 200: Note } }), () =>
			json({ id: 1 }),
		);
		void alone;
		type Alone = RouteTable<typeof alone>["GET /a"]["status"];
		expectTypeOf<Alone>().toEqualTypeOf<200>();

		const both = bartok().get(
			"/a",
			schema({ query: shape<{ q: string }>(), response: { 200: Note } }),
			() => json({ id: 1 }),
		);
		void both;
		type Both = RouteTable<typeof both>["GET /a"]["status"];
		expectTypeOf<Both>().toEqualTypeOf<200 | 422>();
	});
});

describe("a response that is declared in full", () => {
	const Csv = shape<string>();

	test("is in the meta as it was declared", () => {
		const full = {
			description: "The notes, as JSON or as CSV",
			content: { "application/json": Note, "text/csv": Csv },
			headers: { "x-total-count": true },
		} as const;
		const { seen, hook } = watched();
		bartok()
			.use(hook)
			.get(
				"/notes",
				responses({ 200: full, 304: { description: "As before" } }),
				() => json({ id: 1 }),
			)
			.createHandler();

		expect(seen["GET /notes"]).toEqual({
			200: [full],
			304: [{ description: "As before" }],
		});
		expect(seen["GET /notes"]![200]![0]).toBe(full);
	});

	test("refuses a media type with parameters, and what is none", () => {
		expect(() =>
			responses({ 200: { content: { "text/plain;charset=utf-8": Csv } } }),
		).toThrow(
			'Invalid media type "text/plain;charset=utf-8" for the status 200: a body is declared by its media type without parameters, such as "application/json"',
		);
		expect(() => responses({ 200: { content: { json: Note } } })).toThrow(
			TypeError,
		);
		expect(() =>
			responses({ 200: { content: { "image/*": true, "*/*": true } } }),
		).not.toThrow();
	});

	test("holds the handler to the content type and to its body", () => {
		const declared = schema({
			response: {
				200: { content: { "application/json": Note, "text/csv": Csv } },
				202: { content: { "text/*": true } },
				304: { description: "As before" },
			},
		});

		bartok()
			.get("/a", declared, () => json({ id: 1 }))
			.get("/b", declared, () => text("1", { contentType: "text/csv" }))
			// The parameters of a content type are not asked for.
			.get("/c", declared, () =>
				text("1", { contentType: "text/csv;charset=UTF-8" }),
			)
			.get("/d", declared, () => text("anything", { status: 202 }))
			.get("/e", declared, () => empty({ status: 304 }))
			.get("/f", declared, () => text("as before", { status: 304 }))
			// @ts-expect-error: plain text where JSON or CSV is declared
			.get("/g", declared, () => text("1"))
			// @ts-expect-error: the body of the JSON is not a note
			.get("/h", declared, () => json({ id: "1" }))
			// @ts-expect-error: JSON where a text type is declared
			.get("/i", declared, () => json({ id: 1 }, { status: 202 }));
	});

	test("a schema alone is for JSON", () => {
		const declared = schema({ response: { 200: Csv, 201: Note } });

		bartok()
			.get("/a", declared, () => json("a"))
			.get("/b", declared, () =>
				json(
					{ id: 1 },
					{ status: 201, contentType: "application/problem+json" },
				),
			)
			// @ts-expect-error: text where JSON is declared
			.get("/c", declared, () => text("a"));
	});

	test("a function is held to it as a handler is", () => {
		responses({ 200: { content: { "text/csv": Csv } } }, () =>
			text("1", { contentType: "text/csv" }),
		);
		const unfit = responses({ 200: { content: { "text/csv": Csv } } }, () =>
			text("1"),
		);
		// @ts-expect-error: the function answers with what was not declared
		chain().beforeHandler(unfit);
	});

	test("Undeclared has its status as declared", () => {
		const app = bartok().get(
			"/a",
			schema({ response: { 200: { content: { "text/csv": Csv } } } }),
			() => text("1", { contentType: "text/csv" }),
		);
		expectTypeOf<Undeclared<typeof app>>().toEqualTypeOf<{}>();
		expectTypeOf<Documented<typeof app>>().toEqualTypeOf<true>();
		expect(app).toBeDefined();
	});
});

describe("Undeclared and Documented", () => {
	const membersOnly = chain()
		.use(responses({ 401: Problem }))
		.beforeHandler(() =>
			signedIn ? undefined : json({ code: "signed_out" }, { status: 401 }),
		);
	const quietGuard = chain().beforeHandler(() =>
		signedIn ? undefined : empty({ status: 403 }),
	);
	const said = schema({ response: { 200: Note, 404: true } });

	test("an app whose guards and routes declare is documented", () => {
		const app = bartok()
			.use(membersOnly)
			.get("/notes/{id}", said, (ctx) =>
				ctx.params.id === "1" ? json({ id: 1 }) : empty({ status: 404 }),
			);
		expectTypeOf<Undeclared<typeof app>>().toEqualTypeOf<{}>();
		void app;
		const documented: Documented<typeof app> = true;
		expect(documented).toBe(true);
	});

	test("a declaring function is not called by its name", () => {
		// Given to nothing, it wrote no declaration: a call of it would
		// have the declaration in the types of what called it, and nowhere
		// else.
		const noNote = responses({ 404: Problem }, (id: string) =>
			json({ code: `no note ${id}` }, { status: 404 }),
		);
		const guard = responses({ 401: Problem }, () =>
			signedIn ? undefined : json({ code: "signed_out" }, { status: 401 }),
		);
		const { seen, hook } = watched();
		const app = bartok()
			.use(hook)
			.get("/called/{id}", responses({ 200: true }), (ctx) =>
				ctx.params.id === "1"
					? json({ id: 1 })
					: // @ts-expect-error A handler calls it.
						noNote(ctx.params.id),
			)
			// @ts-expect-error Another hook's function calls it.
			.beforeHandler(() => guard())
			.get("/guarded", responses({ 200: true }), () => empty({ status: 200 }));
		app.createHandler();
		expect(Object.keys(seen["GET /called/{id}"]!)).toEqual(["200"]);
		expect(Object.keys(seen["GET /guarded"]!)).toEqual(["200"]);

		// Given to the hook, it declares.
		const given = bartok()
			.use(hook)
			.beforeHandler(guard)
			.get("/given", responses({ 200: true }), () => empty({ status: 200 }));
		given.createHandler();
		expect(Object.keys(seen["GET /given"]!)).toEqual(["200", "401"]);
		expectTypeOf<Undeclared<typeof given>>().toEqualTypeOf<{}>();
	});

	test("a declaring function that is called all the same declares nothing for a handler's route", () => {
		const noNote = responses({ 404: Problem }, (id: string) =>
			json({ code: `no note ${id}` }, { status: 404 }),
		);
		const app = bartok().get("/called/{id}", responses({ 200: true }), (ctx) =>
			ctx.params.id === "1"
				? json({ id: 1 })
				: noNote.call(undefined as never, ctx.params.id),
		);
		expectTypeOf<Undeclared<typeof app>>().toEqualTypeOf<{
			"GET /called/{id}": 404;
		}>();
		// The client has the response all the same.
		type Called = RouteTable<typeof app>["GET /called/{id}"]["status"];
		expectTypeOf<Called>().toEqualTypeOf<200 | 404>();
		expect(app).toBeDefined();
	});

	test("a declaring function cannot be a route's handler", () => {
		expect(() =>
			bartok().get(
				"/a",
				responses({ 200: Note }, () => json({ id: 1 })),
			),
		).toThrow(
			"Route GET /a: a function that declares its responses or its errors cannot be the handler",
		);
		expect(() =>
			bartok().get(
				"/a",
				failsWith({ gone: 410 }, (ctx: BaseContext) => fail(ctx, "gone", 410)),
			),
		).toThrow(TypeError);
	});

	test("a guard that declares nothing is missing from the routes behind it", () => {
		const app = bartok()
			.get("/open", responses({ 200: true }), () => empty({ status: 200 }))
			.use(quietGuard)
			.get("/a", schema({ response: { 200: Note } }), () => json({ id: 1 }))
			.post("/b", schema({ response: { 201: Note } }), () =>
				json({ id: 1 }, { status: 201 }),
			);
		expectTypeOf<Undeclared<typeof app>>().toEqualTypeOf<{
			"GET /a": 403;
			"POST /b": 403;
		}>();
		void app;
		// @ts-expect-error: the 403 of the guard
		const documented: Documented<typeof app> = true;
		void documented;
	});

	test("a route that declares nothing is missing all of its own", () => {
		const app = bartok().get("/a/{id}", (ctx) =>
			ctx.params.id === "1" ? json({ id: 1 }) : empty({ status: 404 }),
		);
		void app;
		expectTypeOf<Undeclared<typeof app>>().toEqualTypeOf<{
			"GET /a/{id}": 200 | 404;
		}>();
	});

	test("the status of an error that no error map answers is not missing, and its name is", () => {
		const app = bartok()
			// What a parser failsWith, it says by itself.
			.post("/a", parseJson(), responses({ 200: true }), () =>
				empty({ status: 200 }),
			)
			.get("/b", responses({ 200: true }), (ctx) =>
				signedIn ? empty({ status: 200 }) : fail(ctx, "gone", 410),
			)
			.get("/c", responses({ 200: true }), failsWith({ gone: 410 }), (ctx) =>
				signedIn ? empty({ status: 200 }) : fail(ctx, "gone", 410),
			);
		expectTypeOf<Undeclared<typeof app>>().toEqualTypeOf<{
			"GET /b": "gone";
		}>();
		void app;
	});

	test("an error that a map answers is missing where a route fails with it, unless the entry declares", () => {
		const quiet = errorMap({
			invalidJson: () => json({ code: "not_json" }, { status: 400 }),
		});
		const declaring = errorMap({
			invalidJson: responses({ 400: Problem }, () =>
				json({ code: "not_json" }, { status: 400 }),
			),
		});
		const routes = bartok()
			.post("/parsed", parseJson(), responses({ 200: true }), () =>
				empty({ status: 200 }),
			)
			.get("/plain", responses({ 200: true }), () => empty({ status: 200 }));

		const without = bartok().use(quiet).use(routes);
		void without;
		expectTypeOf<Undeclared<typeof without>>().toEqualTypeOf<{
			"POST /parsed": 400;
		}>();

		const withIt = bartok().use(declaring).use(routes);
		void withIt;
		expectTypeOf<Undeclared<typeof withIt>>().toEqualTypeOf<{}>();
	});

	test("under a prefix and in an app that is used, the declarations come along", () => {
		const inner = bartok()
			.use(membersOnly)
			.get("/me", schema({ response: { 200: Note } }), () => json({ id: 1 }));
		const app = bartok()
			.use(quietGuard)
			.use("/api", inner)
			.useGroup("/group", (group) =>
				group
					.use(responses({ 403: true }))
					.get("/x", () => empty({ status: 204 })),
			);
		expectTypeOf<Undeclared<typeof app>>().toEqualTypeOf<{
			"GET /api/me": 403;
			"GET /group/x": 204;
		}>();
		void app;
	});

	test("a typed client sees the responses and no declaration", async () => {
		const app = bartok()
			.use(membersOnly)
			.get("/notes/{id}", said, (ctx) =>
				ctx.params.id === "1" ? json({ id: 1 }) : empty({ status: 404 }),
			);
		type Table = RouteTable<typeof app>;
		void app;
		expectTypeOf<Table["GET /notes/{id}"]["status"]>().toEqualTypeOf<
			200 | 401 | 404
		>();
		expectTypeOf<
			Table["GET /notes/{id}"]["declared"]["status"]
		>().toEqualTypeOf<200 | 401 | 404>();

		const client = createClient<Table>({
			baseUrl: "http://test",
			fetch: () =>
				Promise.resolve(
					new Response('{"id":1}', {
						headers: { "content-type": "application/json" },
					}),
				),
		});
		const result = await client.get("/notes/{id}", { params: { id: "1" } });
		if (result.status === 200) {
			expectTypeOf(result.body).toEqualTypeOf<{ id: number }>();
			expect(result.body).toEqual({ id: 1 });
		} else {
			expect.unreachable();
		}
	});

	test("a chain's type has what it declares", () => {
		type Produced<C> = C extends import("./composer.ts").Composer<
			any,
			any,
			any,
			any,
			infer P,
			any
		>
			? P
			: never;
		expectTypeOf<
			Extract<Produced<typeof membersOnly>, Declares<any>>
		>().toEqualTypeOf<Declares<401>>();
	});
});

// The errors that were said for each route, as a tool reads them.
function raisedIn(app: {
	use: (hook: any) => { createHandler: () => unknown };
}) {
	const seen: Record<string, Readonly<Record<string, number>>> = {};
	bartok()
		.onRoutesResolved(({ routes }) => {
			for (const route of routes) {
				seen[`${route.method} ${route.pattern}`] = routeErrors.get(route);
			}
		})
		.use(app as never)
		.createHandler();
	return seen;
}

describe("failsWith()", () => {
	test("says the errors of the routes after it, the later status for a name", () => {
		const seen = raisedIn(
			bartok()
				.get("/before", () => text("a"))
				.use(failsWith({ gone: 410, unauthenticated: 401 }))
				.get("/after", () => text("b"))
				.get("/own", failsWith({ gone: 404, noteNotFound: 404 }), () =>
					text("c"),
				),
		);
		expect(seen["GET /before"]).toBe(routeErrors.default);
		expect(seen["GET /after"]).toEqual({ gone: 410, unauthenticated: 401 });
		expect(seen["GET /own"]).toEqual({
			gone: 404,
			unauthenticated: 401,
			noteNotFound: 404,
		});
	});

	test("refuses what is no status", () => {
		expect(() => failsWith({ gone: 99 })).toThrow(
			'Invalid status code 99 for the error "gone": it must be a whole number from 100 to 599',
		);
	});

	test("with a function, says them where the function is put, and the function runs as before", async () => {
		const guard = failsWith({ unauthenticated: 401 }, (ctx: BaseContext) =>
			signedIn ? undefined : fail(ctx, "unauthenticated", 401),
		);
		const app = bartok()
			.get("/open", () => text("open"))
			.get("/in", chain().beforeHandler(guard), () => text("in"));
		expect(raisedIn(app)).toEqual({
			"GET /open": {},
			"GET /in": { unauthenticated: 401 },
		});
		const handler = app.createHandler();
		signedIn = false;
		expect((await handler(request("/in"))).status).toBe(401);
		signedIn = true;
		expect((await handler(request("/in"))).body).toBe("in");
		signedIn = false;
	});

	test("a function can both declare what it fails with and what it answers", () => {
		const guard = responses(
			{ 403: true },
			failsWith({ unauthenticated: 401 }, (ctx: BaseContext) =>
				signedIn ? empty({ status: 403 }) : fail(ctx, "unauthenticated", 401),
			),
		);
		const { seen, hook } = watched();
		const app = bartok()
			.use(hook)
			.get("/in", chain().beforeHandler(guard), () => text("in"));
		expect(raisedIn(app)).toEqual({ "GET /in": { unauthenticated: 401 } });
		expect(seen["GET /in"]).toEqual({ 403: [{}] });
	});

	test("the function is held to what was said", () => {
		chain().beforeHandler(
			// @ts-expect-error: a name that was not said
			failsWith({ unauthenticated: 401 }, (ctx) =>
				signedIn ? undefined : fail(ctx, "forbidden", 403),
			),
		);
		chain().beforeHandler(
			// @ts-expect-error: another status than was said
			failsWith({ unauthenticated: 401 }, (ctx) =>
				signedIn ? undefined : fail(ctx, "unauthenticated", 403),
			),
		);
		// A response that is no error is not its business.
		chain().beforeHandler(
			failsWith({ unauthenticated: 401 }, (ctx) =>
				signedIn ? empty({ status: 204 }) : fail(ctx, "unauthenticated", 401),
			),
		);
	});

	test("what Bartok's own fail with, they declare themselves", () => {
		const seen = raisedIn(
			bartok()
				.post("/json", parseJson(), () => text("a"))
				.post("/checked", parseJson(Note), () => text("b"))
				.post("/text", parseText(), () => text("c"))
				.post("/either", parseBody(parseJson(Note), parseText()), () =>
					text("d"),
				)
				.get("/query", schema({ query: Note }), () => text("e"))
				.get("/answer", schema({ response: { 200: true } }), () =>
					empty({ status: 200 }),
				)
				.use(csrf())
				.get("/guarded", () => text("f")),
		);
		expect(seen).toEqual({
			"POST /json": {
				unsupportedMediaType: 415,
				invalidJson: 400,
				payloadTooLarge: 413,
			},
			"POST /checked": {
				unsupportedMediaType: 415,
				invalidJson: 400,
				payloadTooLarge: 413,
				schemaMismatch: 422,
			},
			"POST /text": { unsupportedMediaType: 415, payloadTooLarge: 413 },
			"POST /either": {
				unsupportedMediaType: 415,
				invalidJson: 400,
				payloadTooLarge: 413,
				schemaMismatch: 422,
			},
			"GET /query": { schemaMismatch: 422 },
			"GET /answer": {},
			"GET /guarded": { crossSiteRequest: 403 },
		});
	});

	test("a route that declares the status itself has nothing to say", () => {
		const said = schema({ response: { 200: Note, 404: true } });
		const handler = (ctx: BaseContext) =>
			signedIn ? json({ id: 1 }) : fail(ctx, "noteNotFound", 404);

		// No error map: the error is its own empty 404.
		const alone = bartok().get("/a", said, handler);
		// An entry that declares, and one that declares nothing.
		const declaring = bartok()
			.use(
				errorMap({
					noteNotFound: responses({ 404: Problem }, () =>
						json({ code: "no_note" }, { status: 404 }),
					),
				}),
			)
			.get("/a", said, handler);
		const quiet = bartok()
			.use(
				errorMap({
					noteNotFound: () => json({ code: "no_note" }, { status: 404 }),
				}),
			)
			.get("/a", said, handler);
		void alone;
		void declaring;
		void quiet;
		expectTypeOf<Undeclared<typeof alone>>().toEqualTypeOf<{}>();
		expectTypeOf<Undeclared<typeof declaring>>().toEqualTypeOf<{}>();
		expectTypeOf<Undeclared<typeof quiet>>().toEqualTypeOf<{}>();

		// Another status than the one that was declared is still missing.
		const other = bartok().get(
			"/a",
			schema({ response: { 200: Note, 410: true } }),
			handler,
		);
		void other;
		expectTypeOf<Undeclared<typeof other>>().toEqualTypeOf<{
			"GET /a": "noteNotFound";
		}>();
	});

	test("Undeclared has what an entry declares for an error that no route said", () => {
		const errors = errorMap({
			noteNotFound: responses({ 404: Problem }, () =>
				json({ code: "no_note" }, { status: 404 }),
			),
			// An entry that declares nothing asks nothing of the routes.
			gone: () => empty({ status: 410 }),
		});
		const app = bartok()
			.use(errors)
			.use(responses({ 200: true, 410: true }))
			.get("/said", failsWith({ noteNotFound: 404 }), (ctx) =>
				signedIn ? empty({ status: 200 }) : fail(ctx, "noteNotFound", 404),
			)
			.get("/unsaid", (ctx) =>
				signedIn ? empty({ status: 200 }) : fail(ctx, "noteNotFound", 404),
			)
			.get("/quiet", (ctx) =>
				signedIn ? empty({ status: 200 }) : fail(ctx, "gone", 410),
			)
			.get("/none", () => empty({ status: 200 }));
		void app;
		// What the entry declared is declared for the routes that say the
		// error, so the other one has a status that nothing declared.
		expectTypeOf<Undeclared<typeof app>>().toEqualTypeOf<{
			"GET /unsaid": 404;
		}>();
		// @ts-expect-error: the one route that did not say
		const documented: Documented<typeof app> = true;
		void documented;
	});

	test("a property of the responses of one status has nothing of a declaration", () => {
		const app = bartok()
			.use(
				errorMap({
					noteNotFound: responses({ 404: Problem }, () =>
						json({ code: "no_note" }, { status: 404 }),
					),
				}),
			)
			.get(
				"/a",
				failsWith({ noteNotFound: 404 }),
				schema({ response: { 200: Note } }),
				(ctx) => (signedIn ? json({ id: 1 }) : fail(ctx, "noteNotFound", 404)),
			);
		void app;
		type R = RoutesOf<typeof app>["response"];
		expectTypeOf<R["status"]>().toEqualTypeOf<200 | 404>();
		expectTypeOf<Extract<R, { status: 404 }>["typedBody"]>().toEqualTypeOf<{
			code: string;
		}>();
		expectTypeOf<
			Extract<R, { status: 404 }>["contentType"]
		>().toEqualTypeOf<"application/json">();
		expectTypeOf<Extract<R, { status: 200 }>["typedBody"]>().toEqualTypeOf<{
			id: number;
		}>();
	});
});
