import { describe, expect, expectTypeOf, test } from "vitest";
import type { RoutesOf } from "./app.ts";
import type { Handler } from "./composer.ts";
import {
	type BuiltinErrors,
	type ErrorHandler,
	type ErrorKeys,
	type ErrorName,
	ErrorResponse,
	fail,
} from "./errors.ts";
import { bartok, chain, errorMap, plugin } from "./http.ts";
import { parseJson } from "./parse-json.ts";
import { responses, type Undeclared } from "./responses.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import {
	empty,
	json,
	text,
	type SerializedResponse,
	type TypedResponse,
} from "./response.ts";
import { schema, type StandardSchema } from "./schema.ts";

function request(method: string, path: string, body?: string): BaseContext {
	return {
		request: {
			method,
			path,
			queryString: "",
			headers: new Headers(
				body === undefined ? {} : { "content-type": "application/json" },
			),
			text: () => body ?? "",
		} as unknown as BartokRequest,
	};
}

// "422 text", or "422 error:schemaMismatch" for an error that no map
// answered.
async function call(
	handler: Handler<BaseContext, SerializedResponse, any>,
	method: string,
	path: string,
	body?: string,
): Promise<string> {
	const response = await handler(request(method, path, body));
	if (response instanceof ErrorResponse) {
		return `${response.status} error:${response.error}`;
	}
	return `${response.status} ${response.body as string}`;
}

const evenNumber: StandardSchema<unknown, number> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate: (value) =>
			typeof value === "number" && value % 2 === 0
				? { value }
				: { issues: [{ message: "not an even number" }] },
	},
};

// The typed responses of one route of an app, its statuses, and the body
// type of one status.
type ResponsesOf<App, Pattern extends string> =
	RoutesOf<App> extends infer Route
		? Route extends { pattern: Pattern; response: infer R }
			? R
			: never
		: never;
type Statuses<App, Pattern extends string> =
	ResponsesOf<App, Pattern> extends { status: infer S } ? S : never;
type BodyOf<App, Pattern extends string, Status extends number> =
	ResponsesOf<App, Pattern> extends infer R
		? R extends { status: Status; typedBody: infer Body }
			? Body
			: never
		: never;
// The body of one status as a client has it.
type ClientBodyOf<App, Pattern extends string, Status extends number> =
	ResponsesOf<App, Pattern> extends infer R
		? R extends { status: Status; readonly "~clientBody"?: infer Body }
			? Body
			: never
		: never;

describe("without an error map", () => {
	const app = bartok().post(
		"/even",
		parseJson(),
		schema({ body: evenNumber }),
		(ctx) => text(`even ${ctx.body}`),
	);
	const handler = app.createHandler();

	test("an error is an empty response that says what it is", async () => {
		expect(await call(handler, "POST", "/even", "4")).toBe("200 even 4");
		expect(await call(handler, "POST", "/even", "3")).toBe(
			"422 error:schemaMismatch",
		);
		expect(await call(handler, "POST", "/even", "{")).toBe(
			"400 error:invalidJson",
		);

		const response = await handler(request("POST", "/even", "3"));
		expect(response.body).toBe(null);
		expect((response as BuiltinErrors["schemaMismatch"]).details).toEqual({
			input: "body",
			issues: [{ message: "not an even number" }],
		});
	});

	test("the route's types have the errors as they are", () => {
		expectTypeOf<Statuses<typeof app, "/even">>().toEqualTypeOf<
			200 | 400 | 413 | 415 | 422
		>();
		expectTypeOf<BodyOf<typeof app, "/even", 422>>().toEqualTypeOf<null>();
	});
});

describe("errorMap", () => {
	const errors = errorMap({
		schemaMismatch: ({ input, issues }) =>
			json({ where: input, problems: issues.length }, { status: 422 }),
		invalidJson: () => text("that is not JSON", { status: 400 }),
	});

	const app = bartok()
		.use(errors)
		.post("/even", parseJson(), schema({ body: evenNumber }), (ctx) =>
			text(`even ${ctx.body}`),
		);
	const handler = app.createHandler();

	test("says what the errors look like", async () => {
		expect(await call(handler, "POST", "/even", "3")).toBe(
			'422 {"where":"body","problems":1}',
		);
		expect(await call(handler, "POST", "/even", "{")).toBe(
			"400 that is not JSON",
		);
	});

	test("an error without an entry stays as it is", async () => {
		const typed = request("POST", "/even", "3");
		(typed.request.headers as Headers).set("content-type", "text/plain");
		const response = await handler(typed);
		expect(response.status).toBe(415);
		expect(response).toBeInstanceOf(ErrorResponse);
	});

	test("the route's types are those of what the entries return", () => {
		expectTypeOf<Statuses<typeof app, "/even">>().toEqualTypeOf<
			200 | 400 | 413 | 415 | 422
		>();
		expectTypeOf<BodyOf<typeof app, "/even", 422>>().toEqualTypeOf<{
			where: "body" | "query" | "params";
			problems: number;
		}>();
		expectTypeOf<BodyOf<typeof app, "/even", 400>>().toEqualTypeOf<string>();
		// No entry for these two.
		expectTypeOf<BodyOf<typeof app, "/even", 413>>().toEqualTypeOf<null>();
		expectTypeOf<BodyOf<typeof app, "/even", 415>>().toEqualTypeOf<null>();
	});

	test("an entry's details have the type of the error", () => {
		errorMap({
			payloadTooLarge: (details) => {
				expectTypeOf(details).toEqualTypeOf<{
					maxSize: number;
					limit?: string;
				}>();
				return text("too large", { status: 413 });
			},
			// @ts-expect-error: an entry is a function that returns a response
			invalidJson: "nope",
		});
	});

	test("an entry's status and content type are what it says, or the defaults", async () => {
		// The place of an entry expects a response of any status and type,
		// which is not to be what a response without either has.
		const said = bartok()
			.use(
				errorMap({
					invalidJson: () => json({ why: "not JSON" }),
					schemaMismatch: () => text("no", { status: 422 }),
					payloadTooLarge: async () =>
						json(
							{ title: "Too large" },
							{ status: 413, contentType: "application/problem+json" },
						),
				}),
			)
			.post("/a", parseJson(evenNumber), () => empty());
		type Of<Status extends number> = Extract<
			ResponsesOf<typeof said, "/a">,
			{ status: Status }
		>["contentType"];

		expectTypeOf<Statuses<typeof said, "/a">>().toEqualTypeOf<
			200 | 204 | 413 | 415 | 422
		>();
		expectTypeOf<Of<200>>().toEqualTypeOf<"application/json">();
		expectTypeOf<Of<422>>().toEqualTypeOf<"text/plain;charset=UTF-8">();
		expectTypeOf<Of<413>>().toEqualTypeOf<"application/problem+json">();
		expect(await call(said.createHandler(), "POST", "/a", "{")).toBe(
			'200 {"why":"not JSON"}',
		);
	});

	test("an entry may be asynchronous, and may return any response", async () => {
		const asynchronous = bartok()
			.use(
				errorMap({
					invalidJson: () => Promise.resolve(text("later", { status: 400 })),
					schemaMismatch: () => new Response("plain", { status: 422 }),
				}),
			)
			.post("/a", parseJson(evenNumber), () => text("a"));
		const h = asynchronous.createHandler();
		expect(await call(h, "POST", "/a", "{")).toBe("400 later");
		expect((await h(request("POST", "/a", "3"))).status).toBe(422);
		// A response without a type is not among the route's typed responses.
		expectTypeOf<Statuses<typeof asynchronous, "/a">>().toEqualTypeOf<
			200 | 400 | 413 | 415
		>();
	});
});

describe("where an error map applies", () => {
	const shout = errorMap({
		schemaMismatch: () => text("NO", { status: 422 }),
	});
	const whisper = errorMap({
		schemaMismatch: () => json({ no: true }, { status: 422 }),
	});
	const even = schema({ body: evenNumber });

	test("to what comes after it, not before", async () => {
		const app = bartok()
			.decorate("body", 3 as unknown)
			.post("/before", even, () => text("ok"))
			.use(shout)
			.post("/after", even, () => text("ok"));
		const handler = app.createHandler();
		expect(await call(handler, "POST", "/before")).toBe(
			"422 error:schemaMismatch",
		);
		expect(await call(handler, "POST", "/after")).toBe("422 NO");
		expectTypeOf<BodyOf<typeof app, "/before", 422>>().toEqualTypeOf<null>();
		expectTypeOf<BodyOf<typeof app, "/after", 422>>().toEqualTypeOf<string>();
	});

	test("a check in the chain is answered by the map before it, also when a map follows", async () => {
		const app = bartok()
			.decorate("body", 3 as unknown)
			.use(even)
			.use(shout)
			.post("/a", () => text("ok"));
		const handler = app.createHandler();
		// The check ran before the map was there.
		expect(await call(handler, "POST", "/a")).toBe("422 error:schemaMismatch");
		expectTypeOf<BodyOf<typeof app, "/a", 422>>().toEqualTypeOf<null>();
	});

	test("a group can answer one error differently and keeps the rest", async () => {
		const app = bartok()
			.decorate("body", 3 as unknown)
			.use(shout)
			.use(errorMap({ invalidJson: () => text("BAD", { status: 400 }) }))
			.useGroup((group) =>
				group.use(whisper).post("/quiet", even, () => text("ok")),
			)
			.post("/loud", even, () => text("ok"));
		const handler = app.createHandler();
		expect(await call(handler, "POST", "/quiet")).toBe('422 {"no":true}');
		expect(await call(handler, "POST", "/loud")).toBe("422 NO");
		expectTypeOf<BodyOf<typeof app, "/quiet", 422>>().toEqualTypeOf<{
			no: boolean;
		}>();
		expectTypeOf<BodyOf<typeof app, "/loud", 422>>().toEqualTypeOf<string>();
	});

	test("an app that is used gets the map of the app that uses it, unless it has its own", async () => {
		const plain = bartok<{ body: unknown }>().post("/plain", even, () =>
			text("ok"),
		);
		const own = bartok<{ body: unknown }>()
			.use(whisper)
			.post("/own", even, () => text("ok"));
		// On its own, the first has no map.
		expectTypeOf<BodyOf<typeof plain, "/plain", 422>>().toEqualTypeOf<null>();

		const app = bartok()
			.decorate("body", 3 as unknown)
			.use(shout)
			.use(plain)
			.use(own);
		const handler = app.createHandler();
		expect(await call(handler, "POST", "/plain")).toBe("422 NO");
		expect(await call(handler, "POST", "/own")).toBe('422 {"no":true}');
		expectTypeOf<BodyOf<typeof app, "/plain", 422>>().toEqualTypeOf<string>();
		expectTypeOf<BodyOf<typeof app, "/own", 422>>().toEqualTypeOf<{
			no: boolean;
		}>();
	});

	test("a plugin can bring a map along", async () => {
		const errors = plugin().use(shout);
		const app = bartok()
			.decorate("body", 3 as unknown)
			.use(errors)
			.post("/a", even, () => text("ok"));
		expect(await call(app.createHandler(), "POST", "/a")).toBe("422 NO");
		expectTypeOf<BodyOf<typeof app, "/a", 422>>().toEqualTypeOf<string>();
	});

	test("a map can be given to one route", async () => {
		const app = bartok()
			.decorate("body", 3 as unknown)
			.post("/a", shout, even, () => text("ok"))
			.post("/b", even, shout, () => text("ok"))
			.post("/c", even, () => text("ok"));
		const handler = app.createHandler();
		expect(await call(handler, "POST", "/a")).toBe("422 NO");
		// In the second route the check comes before the map.
		expect(await call(handler, "POST", "/b")).toBe("422 error:schemaMismatch");
		expect(await call(handler, "POST", "/c")).toBe("422 error:schemaMismatch");
		expectTypeOf<BodyOf<typeof app, "/a", 422>>().toEqualTypeOf<string>();
		expectTypeOf<BodyOf<typeof app, "/b", 422>>().toEqualTypeOf<null>();
		expectTypeOf<BodyOf<typeof app, "/c", 422>>().toEqualTypeOf<null>();
	});

	test("in a chain, and in the handler it is finished with", async () => {
		const built = chain()
			.decorate("body", 3 as unknown)
			.use(shout)
			.use(even);
		const handler = built.createHandler(() => text("ok"));
		expect(await call(handler, "POST", "/")).toBe("422 NO");

		const app = bartok().post("/a", built, () => text("ok"));
		void app;
		expectTypeOf<BodyOf<typeof app, "/a", 422>>().toEqualTypeOf<string>();
	});

	test("not to what the router answers when no route does", async () => {
		// No hook runs for such a request, so no map is there, whatever its
		// entries are called.
		const handler = bartok()
			.use(
				errorMap({
					routeNotFound: () => text("lost", { status: 404 }),
					methodNotAllowed: () => text("no", { status: 405 }),
				}),
			)
			.get("/a", () => text("a"))
			.createHandler();
		const missing = await handler(request("GET", "/b"));
		expect([missing.status, missing.body]).toEqual([404, null]);
		expect(missing).not.toBeInstanceOf(ErrorResponse);
		expect((await handler(request("POST", "/a"))).status).toBe(405);
	});

	test("onNoRoute can answer through the map, with names of the app's own", async () => {
		const handler = bartok()
			.use(
				errorMap({
					nothingHere: (_: undefined, ctx) =>
						text(`nothing at ${ctx.request.path}`, { status: 404 }),
				}),
			)
			.get("/a", () => text("a"))
			.onNoRoute((miss, ctx) =>
				miss.status === 404 ? fail(ctx, "nothingHere", 404) : undefined,
			)
			.createHandler();
		expect(await call(handler, "GET", "/b")).toBe("404 nothing at /b");
		expect((await handler(request("POST", "/a"))).status).toBe(405);
	});
});

describe("an error map's fallback", () => {
	const errors = errorMap(
		{
			schemaMismatch: ({ issues }) =>
				json({ problems: issues.length }, { status: 422 }),
		},
		({ name, status }) => json({ error: name }, { status }),
	);

	const app = bartok()
		.use(errors)
		.post("/even", parseJson(), schema({ body: evenNumber }), (ctx) =>
			text(`even ${ctx.body}`),
		)
		.get("/kettle", (ctx) => fail(ctx, "kettle", 418, { hot: true }));
	const handler = app.createHandler();

	test("answers for every error that has no entry", async () => {
		expect(await call(handler, "POST", "/even", "{")).toBe(
			'400 {"error":"invalidJson"}',
		);
		expect(await call(handler, "GET", "/kettle")).toBe(
			'418 {"error":"kettle"}',
		);
		// An entry answers for its own name.
		expect(await call(handler, "POST", "/even", "3")).toBe(
			'422 {"problems":1}',
		);
	});

	test("is given what fail() was called with, and the context", async () => {
		const seen: unknown[] = [];
		const made = bartok()
			.use(
				errorMap({}, (error, ctx) => {
					expectTypeOf(error.name).toEqualTypeOf<ErrorName>();
					expectTypeOf(error.name).toExtend<string>();
					expectTypeOf(error.status).toEqualTypeOf<number>();
					expectTypeOf(error.details).toEqualTypeOf<unknown>();
					seen.push(error, ctx.request.path);
					return text("no", { status: error.status, headers: error.headers });
				}),
			)
			.get("/a", (ctx) =>
				fail(ctx, "slow", 503, { ms: 5 }, { "retry-after": "60" }),
			)
			.get("/b", (ctx) => fail(ctx, "gone", 410))
			.createHandler();

		const response = await made(request("GET", "/a"));
		expect(response.status).toBe(503);
		expect(response.headers.get("retry-after")).toBe("60");
		expect((await made(request("GET", "/b"))).status).toBe(410);
		expect(seen).toEqual([
			{
				name: "slow",
				status: 503,
				details: { ms: 5 },
				headers: { "retry-after": "60" },
			},
			"/a",
			{ name: "gone", status: 410, details: undefined, headers: undefined },
			"/b",
		]);
	});

	test("the route's types have its response with each error's status", () => {
		expectTypeOf<Statuses<typeof app, "/even">>().toEqualTypeOf<
			200 | 400 | 413 | 415 | 422
		>();
		expectTypeOf<BodyOf<typeof app, "/even", 422>>().toEqualTypeOf<{
			problems: number;
		}>();
		expectTypeOf<Statuses<typeof app, "/kettle">>().toEqualTypeOf<418>();
	});

	test("the route's types have each error's name where the fallback put the name", () => {
		// For a client, which is where the name is read.
		expectTypeOf<ClientBodyOf<typeof app, "/even", 400>>().toEqualTypeOf<{
			error: "invalidJson";
		}>();
		expectTypeOf<ClientBodyOf<typeof app, "/even", 413>>().toEqualTypeOf<{
			error: "payloadTooLarge";
		}>();
		expectTypeOf<ClientBodyOf<typeof app, "/even", 422>>().toEqualTypeOf<{
			problems: number;
		}>();
		expectTypeOf<ClientBodyOf<typeof app, "/kettle", 418>>().toEqualTypeOf<{
			error: "kettle";
		}>();
		// The server's own body is as the fallback returned it.
		expectTypeOf<BodyOf<typeof app, "/even", 413>>().toEqualTypeOf<{
			error: ErrorName;
		}>();

		// Deeper in the body, in an array, and beside other values.
		const nested = bartok()
			.use(
				errorMap({}, ({ name, status }) =>
					json(
						{
							errors: [{ code: name, at: new Date() }],
							problem: { type: name, status, tags: ["a", name] as const },
							either: status < 500 ? name : null,
						},
						{ status },
					),
				),
			)
			.get("/kettle", (ctx) => fail(ctx, "kettle", 418));
		expectTypeOf<ClientBodyOf<typeof nested, "/kettle", 418>>().toEqualTypeOf<{
			errors: { code: "kettle"; at: string }[];
			problem: {
				type: "kettle";
				status: number;
				tags: readonly ["a", "kettle"];
			};
			either: "kettle" | null;
		}>();

		// A string that is made of the name is a string.
		const made = bartok()
			.use(
				errorMap({}, ({ name, status }) =>
					json({ error: name.toUpperCase(), code: `E_${name}` }, { status }),
				),
			)
			.get("/kettle", (ctx) => fail(ctx, "kettle", 418));
		expectTypeOf<ClientBodyOf<typeof made, "/kettle", 418>>().toEqualTypeOf<{
			error: string;
			code: string;
		}>();

		// The name compares with a string, and is one wherever one is taken.
		errorMap({}, (error) => {
			const known: Record<string, string> = { kettle: "teapot" };
			const code: string = known[error.name] ?? error.name;
			return error.name === "kettle"
				? text(code, { status: 418 })
				: empty({ status: error.status });
		});
	});

	test("a status of its own is the response's, in the types too", async () => {
		const flat = bartok()
			.use(
				errorMap({}, (error) =>
					error.status < 500
						? json({ error: error.name }, { status: 400 })
						: new Response("down", { status: error.status }),
				),
			)
			.post("/even", parseJson(evenNumber), () => empty());
		expect(await call(flat.createHandler(), "POST", "/even", "3")).toBe(
			'400 {"error":"schemaMismatch"}',
		);
		// A response without a type is not among the route's typed responses.
		expectTypeOf<Statuses<typeof flat, "/even">>().toEqualTypeOf<204 | 400>();
	});

	test("an entry of any map answers before the fallback of any", async () => {
		const made = bartok()
			.use(errorMap({ kettle: () => text("a kettle", { status: 418 }) }))
			.use(errorMap({}, ({ status }) => text("outer", { status })))
			.get("/kettle", (ctx) => fail(ctx, "kettle", 400))
			.useGroup((group) =>
				group
					.use(errorMap({}, ({ status }) => text("inner", { status })))
					.get("/inner", (ctx) => fail(ctx, "pot", 400)),
			)
			.get("/outer", (ctx) => fail(ctx, "pot", 400))
			.createHandler();
		expect(await call(made, "GET", "/kettle")).toBe("418 a kettle");
		// A fallback that is given again replaces the one before it.
		expect(await call(made, "GET", "/inner")).toBe("400 inner");
		expect(await call(made, "GET", "/outer")).toBe("400 outer");
	});

	test("a map without one has no key for it", () => {
		bartok()
			.use(errorMap({ invalidJson: () => empty({ status: 400 }) }))
			.get("/", (ctx) => {
				expectTypeOf(ctx).toHaveProperty("~error:invalidJson");
				expectTypeOf(ctx).not.toHaveProperty("~errorFallback");
				return empty();
			});
	});

	test("a declared fallback is declared for the errors of each status", () => {
		const declared = bartok()
			.use(
				errorMap(
					{},
					responses({ 400: true, 422: true }, ({ name, status }) =>
						json({ error: name }, { status }),
					),
				),
			)
			.post("/even", parseJson(evenNumber), () => empty());
		// 413 and 415 are what the fallback answers with and does not declare.
		expectTypeOf<Undeclared<typeof declared>>().toEqualTypeOf<{
			"POST /even": 204 | 413 | 415;
		}>();
	});
});

describe("fail", () => {
	const app = bartok()
		.use(
			errorMap({
				articleNotFound: ({ slug }: { slug: string }) =>
					json({ missing: slug }, { status: 404 }),
			}),
		)
		.get("/articles/{slug}", (ctx) =>
			ctx.params.slug === "first"
				? json({ title: "First" })
				: fail(ctx, "articleNotFound", 404, { slug: ctx.params.slug }),
		)
		.get("/users/{name}", (ctx) =>
			ctx.params.name === "alice"
				? json({ name: "alice" })
				: fail(ctx, "userNotFound", 404, undefined),
		);
	const handler = app.createHandler();

	test("an app's own errors go through the map too", async () => {
		expect(await call(handler, "GET", "/articles/first")).toBe(
			'200 {"title":"First"}',
		);
		expect(await call(handler, "GET", "/articles/other")).toBe(
			'404 {"missing":"other"}',
		);
		// No entry: the status that was given, and nothing else.
		expect(await call(handler, "GET", "/users/bob")).toBe(
			"404 error:userNotFound",
		);
	});

	test("the handler's types are resolved too", () => {
		expectTypeOf<BodyOf<typeof app, "/articles/{slug}", 404>>().toEqualTypeOf<{
			missing: string;
		}>();
		expectTypeOf<
			BodyOf<typeof app, "/users/{name}", 404>
		>().toEqualTypeOf<null>();
		expectTypeOf<Statuses<typeof app, "/users/{name}">>().toEqualTypeOf<
			200 | 404
		>();
	});

	test("an error without details leaves them out", () => {
		const response = fail({}, "gone", 410);
		expectTypeOf(response).toEqualTypeOf<
			ErrorResponse<"gone", 410, undefined>
		>();
		expect(response.status).toBe(410);
		expect(response.details).toBeUndefined();

		// The entry of an error map is still asked, and gets no details.
		const seen: unknown[] = [];
		const mapped = fail(
			{
				"~error:gone": (details: unknown) => {
					seen.push(details);
					return text("gone for good", { status: 410 });
				},
			},
			"gone",
			410,
		);
		expect(seen).toEqual([undefined]);
		expect((mapped as unknown as { body: unknown }).body).toBe("gone for good");
	});

	test("the details have to be what the entry in the context takes", () => {
		const mapped = bartok().use(
			errorMap({
				articleNotFound: ({ slug }: { slug: string }) =>
					json({ missing: slug }, { status: 404 }),
				teapot: () => text("a teapot", { status: 418 }),
			}),
		);

		mapped.get("/right", (ctx) =>
			fail(ctx, "articleNotFound", 404, { slug: "a" }),
		);
		mapped.get("/wrong", (ctx) =>
			// @ts-expect-error: the entry takes a slug
			fail(ctx, "articleNotFound", 404, { id: 1 }),
		);
		mapped.get("/wrong-type", (ctx) =>
			// @ts-expect-error: the slug is a string
			fail(ctx, "articleNotFound", 404, { slug: 1 }),
		);
		// @ts-expect-error: the entry takes details
		mapped.get("/none", (ctx) => fail(ctx, "articleNotFound", 404));
		mapped.post("/after-a-parser", parseJson(), (ctx) =>
			// @ts-expect-error: the entry takes a slug
			fail(ctx, "articleNotFound", 404, { id: 1 }),
		);

		// An entry that takes nothing is given anything, or nothing.
		mapped.get("/anything", (ctx) => fail(ctx, "teapot", 418, { hot: true }));
		mapped.get("/nothing", (ctx) => fail(ctx, "teapot", 418));
		mapped.get("/headers", (ctx) =>
			fail(ctx, "teapot", 418, undefined, { "retry-after": "60" }),
		);

		// A name that the context has no entry for is not checked, so a name
		// that is mistyped is not caught.
		mapped.get("/typo", (ctx) => fail(ctx, "articleNotfound", 404, { id: 1 }));
	});

	test("the details of a built-in error are its own, without an entry too", () => {
		fail({}, "payloadTooLarge", 413, { maxSize: 1 });
		fail({}, "payloadTooLarge", 413, { maxSize: 1, limit: "files" });
		// @ts-expect-error: the limit is called maxSize
		fail({}, "payloadTooLarge", 413, { max: 1 });
		// @ts-expect-error: it has details
		fail({}, "payloadTooLarge", 413);
		// One that has none takes none.
		fail({}, "invalidJson", 400);
		// @ts-expect-error: it has no details
		fail({}, "invalidJson", 400, { line: 1 });
	});

	test("a module is checked against the entries that it says it needs", () => {
		type NeedsArticles = BaseContext &
			ErrorKeys<{ articleNotFound: ErrorHandler<{ slug: string }> }>;

		chain<NeedsArticles>().createHandler((ctx) =>
			fail(ctx, "articleNotFound", 404, { slug: "a" }),
		);
		chain<NeedsArticles>().createHandler((ctx) =>
			// @ts-expect-error: the entry takes a slug
			fail(ctx, "articleNotFound", 404, { id: 1 }),
		);

		// One that says nothing is answered by the map of the app that uses
		// it, and is not checked.
		bartok().get("/", (ctx) => fail(ctx, "articleNotFound", 404, { id: 1 }));
	});

	test("the status is the entry's, where there is one", async () => {
		const teapots = bartok()
			.use(errorMap({ teapot: () => text("a teapot", { status: 418 }) }))
			.get("/mapped", (ctx) => fail(ctx, "teapot", 400))
			.get("/plain", (ctx) => fail(ctx, "kettle", 400));
		const made = teapots.createHandler();
		// What fail() is given is what the answer has without an entry.
		expect(await call(made, "GET", "/mapped")).toBe("418 a teapot");
		expect(await call(made, "GET", "/plain")).toBe("400 error:kettle");
		expectTypeOf<Statuses<typeof teapots, "/mapped">>().toEqualTypeOf<418>();
		expectTypeOf<Statuses<typeof teapots, "/plain">>().toEqualTypeOf<400>();
	});

	test("a function of the app's own says a name and its status once", async () => {
		const articleNotFound = (ctx: object, slug: string) =>
			fail(ctx, "articleNotFound", 404, { slug });

		const articles = bartok()
			.use(
				errorMap({
					articleNotFound: ({ slug }: { slug: string }) =>
						json({ missing: slug }, { status: 404 }),
				}),
			)
			.get("/articles/{slug}", (ctx) => articleNotFound(ctx, ctx.params.slug));
		expect(await call(articles.createHandler(), "GET", "/articles/none")).toBe(
			'404 {"missing":"none"}',
		);
		expectTypeOf<
			BodyOf<typeof articles, "/articles/{slug}", 404>
		>().toEqualTypeOf<{ missing: string }>();
	});

	test("an error is a typed response", () => {
		const response = fail({}, "teapot", 418, { short: true });
		expect(response).toBeInstanceOf(ErrorResponse);
		expectTypeOf(response).toExtend<TypedResponse<null, 418>>();
		expect(response.status).toBe(418);
		expect(response.details).toEqual({ short: true });
	});
});
