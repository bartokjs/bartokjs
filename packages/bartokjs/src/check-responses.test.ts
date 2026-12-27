import { describe, expect, test } from "vitest";
import {
	checkResponses,
	ResponseMismatchError,
	type ResponseMismatch,
} from "./check-responses.ts";
import { fail } from "./errors.ts";
import { bartok, chain, errorMap } from "./http.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import { empty, json, text } from "./response.ts";
import { failsWith, responses } from "./responses.ts";
import type { StandardSchema } from "./schema.ts";

// A schema for an object of strings by key, which takes an object with
// more keys and returns it without them, as an object of Zod does.
function strings<Key extends string>(
	keys: readonly Key[],
	later = false,
): StandardSchema<Record<Key, string>> {
	return {
		"~standard": {
			version: 1,
			vendor: "test",
			validate(value) {
				const issues: { message: string; path: string[] }[] = [];
				const own = {} as Record<Key, string>;
				for (const key of keys) {
					const field = (value as Record<string, unknown> | null)?.[key];
					if (typeof field === "string") own[key] = field;
					else issues.push({ message: "not a string", path: [key] });
				}
				const result = issues.length > 0 ? { issues } : { value: own };
				return later ? Promise.resolve(result) : result;
			},
		},
	};
}

const Note = strings(["id", "title"]);
const Problem = strings(["code"]);

function request(path: string, method = "GET"): BaseContext {
	return {
		request: {
			method,
			path,
			headers: new Headers(),
		} as unknown as BartokRequest,
	};
}

// Whatever a handler would return, for the routes of a test: none of them
// is held by the types, which have their own tests.
let returned: unknown;
const handler = () => returned as ReturnType<typeof text>;

function served(app: { createHandler: (options: any) => any }) {
	const unhandled: unknown[] = [];
	const handle = app.createHandler({
		onUnhandledError: (error: unknown) => void unhandled.push(error),
	}) as (ctx: BaseContext) => Promise<{ status: number; body: unknown }>;
	return { handle, unhandled };
}

describe("checkResponses()", () => {
	const app = bartok()
		.get("/before", responses({ 200: Note }), handler)
		.use(checkResponses())
		.get(
			"/notes",
			responses({
				200: Note,
				201: { content: { "text/*": true } },
				202: true,
				203: { description: "Whatever" },
			}),
			handler,
		);

	test("sends a response whose body is what was declared, as it is", async () => {
		const { handle, unhandled } = served(app);
		returned = json({ id: "1", title: "a", secret: "b" });
		const response = await handle(request("/notes"));
		expect(response.status).toBe(200);
		expect(response.body).toBe('{"id":"1","title":"a","secret":"b"}');
		expect(unhandled).toEqual([]);
	});

	test("a body that the schema does not take is an unhandled error", async () => {
		const { handle, unhandled } = served(app);
		returned = json({ id: 1 });
		const response = await handle(request("/notes"));
		expect(response.status).toBe(500);

		const error = unhandled[0] as ResponseMismatchError;
		expect(error).toBeInstanceOf(ResponseMismatchError);
		expect(error.message).toBe(
			"GET /notes: the 200 response is not what is declared: id: not a string (and 1 more)",
		);
		expect(error.mismatch).toEqual({
			method: "GET",
			pattern: "/notes",
			status: 200,
			contentType: "application/json",
			issues: [
				{ message: "not a string", path: ["id"] },
				{ message: "not a string", path: ["title"] },
			],
		});
	});

	test("a content type that was not declared is one too", async () => {
		const { handle, unhandled } = served(app);
		returned = text("a note");
		expect((await handle(request("/notes"))).status).toBe(500);
		expect((unhandled[0] as Error).message).toBe(
			"GET /notes: the 200 response has the content type text/plain;charset=UTF-8, which is not declared",
		);

		returned = empty({ status: 200 });
		expect((await handle(request("/notes"))).status).toBe(500);
		expect((unhandled[1] as Error).message).toBe(
			"GET /notes: the 200 response has the content type undefined, which is not declared",
		);
	});

	test("a schema alone is for any type of JSON", async () => {
		const { handle, unhandled } = served(app);
		returned = json(
			{ id: "1", title: "a" },
			{ contentType: "application/vnd.note+json" },
		);
		expect((await handle(request("/notes"))).status).toBe(200);
		expect(unhandled).toEqual([]);
	});

	test("a body that was declared without a schema is any body of its types", async () => {
		const { handle } = served(app);
		returned = text("a,b", { status: 201, contentType: "text/csv" });
		expect((await handle(request("/notes"))).status).toBe(201);
		returned = json({}, { status: 201 });
		expect((await handle(request("/notes"))).status).toBe(500);
	});

	test("checks nothing of a status that was declared without a body, or not at all", async () => {
		const { handle, unhandled } = served(app);
		for (const status of [202, 203, 404]) {
			returned = json({ anything: true }, { status });
			expect((await handle(request("/notes"))).status).toBe(status);
		}
		expect(unhandled).toEqual([]);
	});

	test("checks nothing of the routes before it", async () => {
		const { handle } = served(app);
		returned = json({ id: 1 });
		expect((await handle(request("/before"))).status).toBe(200);
	});
});

describe("what is checked beside a handler's response", () => {
	test("what a hook answers with, against what the hook declares", async () => {
		let body: unknown = { code: "signed_out" };
		const membersOnly = chain()
			.use(responses({ 401: Problem }))
			.beforeHandler(() => json(body, { status: 401 }) as never);
		const { handle } = served(
			bartok()
				.use(checkResponses())
				.get("/me", membersOnly, () => text("me")),
		);

		expect((await handle(request("/me"))).status).toBe(401);
		body = { message: "signed out" };
		expect((await handle(request("/me"))).status).toBe(500);
	});

	test("what an entry of the error map answers with, against what the entry declares", async () => {
		let body: unknown = { code: "gone" };
		const { handle } = served(
			bartok()
				.use(checkResponses())
				.use(
					errorMap({
						noteGone: responses(
							{ 410: Problem },
							() => json(body, { status: 410 }) as never,
						),
					}),
				)
				.get("/notes/{id}", failsWith({ noteGone: 410 }), (ctx) =>
					fail(ctx, "noteGone", 410),
				),
		);

		expect((await handle(request("/notes/1"))).status).toBe(410);
		body = { code: 410 };
		expect((await handle(request("/notes/1"))).status).toBe(500);
	});

	test("what the fallback of the error map answers with, against what it declares for the status", async () => {
		let body: unknown = { code: "gone" };
		const { handle, unhandled } = served(
			bartok()
				.use(checkResponses())
				.use(
					errorMap(
						{},
						responses(
							{ 410: Problem },
							({ status }) => json(body, { status }) as never,
						),
					),
				)
				.get("/notes/{id}", failsWith({ noteGone: 410 }), (ctx) =>
					fail(ctx, "noteGone", 410),
				)
				// A status that the fallback declares nothing for.
				.get(
					"/lost",
					failsWith({ noteLost: 404 }),
					responses({ 404: Problem }),
					(ctx) => fail(ctx, "noteLost", 404),
				),
		);

		expect((await handle(request("/notes/1"))).status).toBe(410);
		body = { code: 410 };
		expect((await handle(request("/lost"))).status).toBe(404);
		expect(unhandled).toEqual([]);
		expect((await handle(request("/notes/1"))).status).toBe(500);
	});

	test("nothing of the status of an error whose entry declares nothing", async () => {
		const { handle, unhandled } = served(
			bartok()
				.use(checkResponses())
				.get(
					"/notes/{id}",
					failsWith({ noteGone: 410 }),
					responses({ 410: Problem }),
					(ctx) => fail(ctx, "noteGone", 410),
				),
		);

		// The error's own response, which is empty.
		expect((await handle(request("/notes/1"))).status).toBe(410);
		expect(unhandled).toEqual([]);
	});

	test("a status with two schemas takes a body that either takes", async () => {
		const { handle, unhandled } = served(
			bartok()
				.use(checkResponses())
				.use(responses({ 400: Problem }))
				.get("/a", responses({ 400: Note }), handler),
		);

		returned = json({ code: "a" }, { status: 400 });
		expect((await handle(request("/a"))).status).toBe(400);
		returned = json({ id: "1", title: "a" }, { status: 400 });
		expect((await handle(request("/a"))).status).toBe(400);

		returned = json({}, { status: 400 });
		expect((await handle(request("/a"))).status).toBe(500);
		expect(
			(unhandled[0] as ResponseMismatchError).mismatch.issues,
		).toHaveLength(3);
	});

	test("a schema that answers later is waited for", async () => {
		const { handle } = served(
			bartok()
				.use(checkResponses({ sendOutput: true }))
				.get("/a", responses({ 200: strings(["id"], true) }), handler),
		);

		returned = json({ id: "1", more: "a" });
		expect((await handle(request("/a"))).body).toBe('{"id":"1"}');
		returned = json({ id: 1 });
		expect((await handle(request("/a"))).status).toBe(500);
	});
});

describe("the options of checkResponses()", () => {
	test("sendOutput sends what the schema returns, for a JSON response", async () => {
		const { handle } = served(
			bartok()
				.use(checkResponses({ sendOutput: true }))
				.get(
					"/notes",
					responses({
						200: {
							content: { "application/json": Note, "text/plain": Note },
						},
					}),
					handler,
				),
		);

		returned = json({ id: "1", title: "a", secret: "b" });
		expect((await handle(request("/notes"))).body).toBe(
			'{"id":"1","title":"a"}',
		);
	});

	test("onMismatch is called in place of throwing, and the response is sent", async () => {
		const seen: [ResponseMismatch, BaseContext][] = [];
		const { handle, unhandled } = served(
			bartok()
				.use(checkResponses({ onMismatch: (...args) => void seen.push(args) }))
				.get("/notes", responses({ 200: Note }), handler),
		);

		returned = json({ id: 1 });
		const ctx = request("/notes");
		const response = await handle(ctx);
		expect(response.status).toBe(200);
		expect(response.body).toBe('{"id":1}');
		expect(unhandled).toEqual([]);
		expect(seen).toHaveLength(1);
		expect(seen[0]![0].issues).toHaveLength(2);
		expect(seen[0]![1].request).toBe(ctx.request);
	});
});
