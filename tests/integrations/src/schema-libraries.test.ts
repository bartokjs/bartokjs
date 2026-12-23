// Bartok with the schema libraries that it is meant to be used with: Zod,
// Valibot and ArkType, each through what it has of Standard Schema. What a
// schema does to a request, what the types have of it, the OpenAPI document
// of `@bartokjs/openapi`, and `checkResponses()`. Where the libraries
// differ, a test says how.
import {
	bartok,
	checkResponses,
	json,
	parseJson,
	ResponseMismatchError,
	responses,
	schema,
	text,
	type StandardSchema,
} from "bartokjs";
import { createFetchHandler } from "bartokjs/fetch";
import { openapi, type OpenApiOptions } from "@bartokjs/openapi";
import { toJsonSchema, toStandardJsonSchema } from "@valibot/to-json-schema";
import { type } from "arktype";
import * as v from "valibot";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";

interface Note {
	id: number;
	title: string;
}

// What each library has for the same three things. That its schemas are
// given to these types is the first check: they are Standard Schemas with
// the types that Bartok reads.
interface Library {
	name: string;
	Note: StandardSchema<Note, Note>;
	NewNote: StandardSchema<{ title: string }, { title: string }>;
	Page: StandardSchema<{ limit: string }, { limit: string }>;
	/** What `openapi()` needs to be told for its schemas, if anything. */
	options: Partial<OpenApiOptions>;
	/** Whether a schema of an object returns it without the keys it has not. */
	dropsOtherKeys: boolean;
}

const libraries: Library[] = [
	{
		name: "Zod",
		Note: z.object({ id: z.number(), title: z.string() }),
		NewNote: z.object({ title: z.string().min(1) }),
		Page: z.object({ limit: z.string() }),
		options: {},
		dropsOtherKeys: true,
	},
	{
		name: "Valibot",
		Note: v.object({ id: v.number(), title: v.string() }),
		NewNote: v.object({ title: v.pipe(v.string(), v.minLength(1)) }),
		Page: v.object({ limit: v.string() }),
		// A schema of Valibot does not write itself as JSON Schema.
		options: {
			toJsonSchema: (given) =>
				given["~standard"].vendor === "valibot"
					? toJsonSchema(given as v.GenericSchema, { typeMode: "input" })
					: undefined,
		},
		dropsOtherKeys: true,
	},
	{
		name: "Valibot, made a Standard JSON Schema",
		Note: toStandardJsonSchema(v.object({ id: v.number(), title: v.string() })),
		NewNote: toStandardJsonSchema(
			v.object({ title: v.pipe(v.string(), v.minLength(1)) }),
		),
		Page: toStandardJsonSchema(v.object({ limit: v.string() })),
		options: {},
		dropsOtherKeys: true,
	},
	{
		name: "ArkType",
		Note: type({ id: "number", title: "string" }),
		NewNote: type({ title: "string > 0" }),
		Page: type({ limit: "string" }),
		options: {},
		dropsOtherKeys: false,
	},
];

const info = { title: "Notes", version: "1.0.0" };

function post(path: string, body: unknown): Request {
	return new Request(`http://localhost${path}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

describe.each(libraries)("$name", (library) => {
	const { Note, NewNote, Page } = library;

	// What the route for a note answers with, which a test sets.
	let answered: unknown = { id: 1, title: "a" };
	const unhandled: unknown[] = [];
	const routes = bartok()
		.use(openapi({ info, ...library.options }))
		.post(
			"/notes",
			parseJson(NewNote),
			schema({ response: { 201: Note } }),
			(ctx) => json({ id: 1, title: ctx.body.title }, { status: 201 }),
		)
		.get("/notes", schema({ query: Page }), (ctx) => text(ctx.query.limit))
		.get("/notes/{id}", responses({ 200: Note }), () => json(answered));

	const handle = createFetchHandler(routes.createHandler());
	const checked = (options?: Parameters<typeof checkResponses>[0]) =>
		createFetchHandler(
			bartok()
				.use(checkResponses(options))
				.use(routes)
				.createHandler({
					onUnhandledError: (error) => void unhandled.push(error),
				}),
		);

	it("a body that the schema takes reaches the handler, and another is a 422", async () => {
		const created = await handle(post("/notes", { title: "Milk" }));
		expect(created.status).toBe(201);
		expect(await created.json()).toEqual({ id: 1, title: "Milk" });

		expect((await handle(post("/notes", { title: "" }))).status).toBe(422);
		expect((await handle(post("/notes", { name: "Milk" }))).status).toBe(422);
	});

	it("a query that the schema takes reaches the handler, and another is a 422", async () => {
		const listed = await handle(new Request("http://localhost/notes?limit=5"));
		expect(await listed.text()).toBe("5");
		expect((await handle(new Request("http://localhost/notes"))).status).toBe(
			422,
		);
	});

	it("the document has the body, the query and the response", async () => {
		const response = await handle(new Request("http://localhost/openapi.json"));
		const document = (await response.json()) as {
			paths: Record<string, Record<string, any>>;
		};

		const create = document.paths["/notes"]!.post;
		expect(create.requestBody.content["application/json"].schema).toMatchObject(
			{
				type: "object",
				properties: { title: { type: "string", minLength: 1 } },
				required: ["title"],
			},
		);
		expect(
			create.responses["201"].content["application/json"].schema,
		).toMatchObject({
			type: "object",
			properties: { id: { type: "number" }, title: { type: "string" } },
			required: ["id", "title"],
		});
		expect(document.paths["/notes"]!.get.parameters).toEqual([
			{
				name: "limit",
				in: "query",
				required: true,
				schema: { type: "string" },
			},
		]);
	});

	it("checkResponses() takes a body that fits, and another is an unhandled error", async () => {
		const handleChecked = checked();
		answered = { id: 1, title: "a" };
		expect(
			(await handleChecked(new Request("http://localhost/notes/1"))).status,
		).toBe(200);

		unhandled.length = 0;
		answered = { id: 1, title: 2 };
		expect(
			(await handleChecked(new Request("http://localhost/notes/1"))).status,
		).toBe(500);
		const error = unhandled[0] as ResponseMismatchError;
		expect(error).toBeInstanceOf(ResponseMismatchError);
		// Every library says where: the message starts with the key.
		expect(error.message).toContain(
			"GET /notes/{id}: the 200 response is not what is declared: title: ",
		);
	});

	it("sendOutput sends what the library returns for a key that the schema has not", async () => {
		answered = { id: 1, title: "a", secret: "b" };
		const asItIs = await checked()(new Request("http://localhost/notes/1"));
		expect(await asItIs.json()).toEqual(answered);

		const output = await checked({ sendOutput: true })(
			new Request("http://localhost/notes/1"),
		);
		expect(await output.json()).toEqual(
			library.dropsOtherKeys ? { id: 1, title: "a" } : answered,
		);
	});
});

describe("what the types have of a schema", () => {
	it("of Zod", () => {
		const NewNote = z.object({
			title: z.string(),
			pinned: z.boolean().default(false),
		});
		bartok()
			.post("/notes", parseJson(NewNote), (ctx) => {
				expectTypeOf(ctx.body).toEqualTypeOf<{
					title: string;
					pinned: boolean;
				}>();
				return text("a");
			})
			.get(
				"/notes",
				schema({ response: { 200: z.object({ id: z.number() }) } }),
				// @ts-expect-error: `id` is a number
				() => json({ id: "1" }),
			);
	});

	it("of Valibot", () => {
		const NewNote = v.object({
			title: v.string(),
			pinned: v.optional(v.boolean(), false),
		});
		bartok()
			.post("/notes", parseJson(NewNote), (ctx) => {
				expectTypeOf(ctx.body).toEqualTypeOf<{
					title: string;
					pinned: boolean;
				}>();
				return text("a");
			})
			.get(
				"/notes",
				schema({ response: { 200: v.object({ id: v.number() }) } }),
				// @ts-expect-error: `id` is a number
				() => json({ id: "1" }),
			);
	});

	it("of ArkType", () => {
		const NewNote = type({ title: "string", pinned: "boolean = false" });
		bartok()
			.post("/notes", parseJson(NewNote), (ctx) => {
				expectTypeOf(ctx.body.title).toEqualTypeOf<string>();
				expectTypeOf(ctx.body.pinned).toEqualTypeOf<boolean>();
				return text("a");
			})
			.get(
				"/notes",
				schema({ response: { 200: type({ id: "number" }) } }),
				// @ts-expect-error: `id` is a number
				() => json({ id: "1" }),
			);
	});
});

describe("what differs between the libraries", () => {
	const documentOf = async (app: {
		createHandler: () => any;
	}): Promise<{
		components?: { schemas?: Record<string, unknown> };
		paths: any;
	}> => {
		const response = await createFetchHandler(app.createHandler())(
			new Request("http://localhost/openapi.json"),
		);
		return (await response.json()) as never;
	};

	it("Zod names a schema by an id, which becomes a component", async () => {
		const Tag = z.object({ name: z.string() }).meta({ id: "Tag" });
		const document = await documentOf(
			bartok()
				.use(openapi({ info }))
				.get("/tags", responses({ 200: z.array(Tag) }), () => json([])),
		);
		expect(Object.keys(document.components!.schemas!)).toEqual(["Tag"]);
	});

	it("Valibot names schemas where it is asked for JSON Schema, in the option", async () => {
		const Tag = v.object({ name: v.string() });
		const Tags = v.array(Tag);
		const document = await documentOf(
			bartok()
				.use(
					openapi({
						info,
						toJsonSchema: (given) =>
							toJsonSchema(given as v.GenericSchema, {
								typeMode: "input",
								definitions: { Tag },
							}),
					}),
				)
				.get("/tags", responses({ 200: Tags }), () => json([])),
		);
		expect(document.components!.schemas).toEqual({
			Tag: {
				type: "object",
				properties: { name: { type: "string" } },
				required: ["name"],
			},
		});
		expect(
			document.paths["/tags"].get.responses["200"].content["application/json"]
				.schema,
		).toEqual({ type: "array", items: { $ref: "#/components/schemas/Tag" } });
	});

	it("ArkType writes a type of a scope in place, so it is no component", async () => {
		const types = type.module({
			Tag: { name: "string" },
			Tags: "Tag[]",
		});
		const document = await documentOf(
			bartok()
				.use(openapi({ info }))
				.get("/tags", responses({ 200: types.Tags }), () => json([])),
		);
		expect(document.components).toBeUndefined();
		expect(
			document.paths["/tags"].get.responses["200"].content["application/json"]
				.schema.items,
		).toMatchObject({ type: "object", required: ["name"] });
	});

	it("ArkType drops the other keys of an object that is told to", async () => {
		const Note = type({ "+": "delete", id: "number" });
		const handle = createFetchHandler(
			bartok()
				.use(checkResponses({ sendOutput: true }))
				.get("/notes/1", responses({ 200: Note }), () =>
					json({ id: 1, secret: "b" }),
				)
				.createHandler(),
		);
		const response = await handle(new Request("http://localhost/notes/1"));
		expect(await response.json()).toEqual({ id: 1 });
	});

	it("a date has no JSON Schema: Zod and Valibot refuse it, and ArkType writes a schema of anything", async () => {
		const failing = (
			at: StandardSchema,
			options: Partial<OpenApiOptions> = {},
		) =>
			documentOf(
				bartok()
					.use(openapi({ info, ...options }))
					.get("/a", responses({ 200: at }), () => text("a")),
			);

		await expect(failing(z.object({ at: z.date() }))).rejects.toThrow(
			"GET /a: the schema of the 200 cannot be converted to JSON Schema",
		);
		await expect(
			failing(toStandardJsonSchema(v.object({ at: v.date() }))),
		).rejects.toThrow(
			"GET /a: the schema of the 200 cannot be converted to JSON Schema",
		);

		const document = await failing(type({ at: "Date" }));
		expect(
			document.paths["/a"].get.responses["200"].content["application/json"]
				.schema.properties.at,
		).toEqual({});
	});
});
