import {
	bartok,
	chain,
	empty,
	errorMap,
	fail,
	json,
	parseJson,
	parseText,
	plugin,
	failsWith,
	responses,
	schema,
	text,
	type BartokRequest,
	type BaseContext,
	type StandardSchema,
} from "bartokjs";
import { Validator } from "@seriousme/openapi-schema-validator";
// Of the core as it is written, as `bartokjs` is here.
import {
	addresses,
	byLanguage,
	localizedRoutes,
} from "../../bartokjs/src/localized-routes/index.ts";
import { parseFormData } from "../../bartokjs/src/multipart/index.ts";
import { serverSentEvents } from "../../bartokjs/src/sse/index.ts";
import { describe as suite, expect, test } from "vitest";
import { z } from "zod";
import {
	describe,
	openapiDocument,
	openapi,
	type OpenApiDocument,
	type OpenApiOptions,
} from "./index.ts";

const info = { title: "Notes", version: "1.0.0" };

const Note = z.object({ id: z.number().int(), title: z.string() });
const NewNote = z.object({ title: z.string().min(1) });
const Problem = z.object({ error: z.string() });

function request(path: string): BaseContext {
	return {
		request: {
			method: "GET",
			path,
			headers: new Headers(),
		} as unknown as BartokRequest,
	};
}

// The document of an app, as `openapiDocument` makes it of the app's routes.
function documentOf(
	app: { use: (hook: any) => { createHandler: () => unknown } },
	options: Partial<OpenApiOptions> = {},
): OpenApiDocument {
	let document: OpenApiDocument | undefined;
	// A hook sees the routes after it, so the app is used in one that has it.
	bartok()
		.onRoutesResolved(({ routes }) => {
			document = openapiDocument(routes, { info, ...options });
		})
		.use(app as never)
		.createHandler();
	return document!;
}

suite("openapiDocument()", () => {
	test("has the document's own fields", () => {
		const document = documentOf(bartok(), {
			servers: [{ url: "https://api.example.com" }],
		});
		expect(document).toEqual({
			openapi: "3.1.0",
			info,
			servers: [{ url: "https://api.example.com" }],
			paths: {},
		});
	});

	test("has an operation for each route, by path and method", () => {
		const document = documentOf(
			bartok()
				.get("/notes", () => text("a"))
				.post("/notes", () => text("b"))
				.delete("/notes/{id}", () => text("c")),
		);
		expect(Object.keys(document.paths)).toEqual(["/notes", "/notes/{id}"]);
		expect(Object.keys(document.paths["/notes"]!)).toEqual(["get", "post"]);
		expect(Object.keys(document.paths["/notes/{id}"]!)).toEqual(["delete"]);
	});

	test("leaves out what OpenAPI has no operation for", () => {
		const document = documentOf(
			bartok()
				.all("/echo", () => text("a"))
				.route("PROPFIND", "/dav", () => text("b"))
				.get("/a", () => text("c")),
		);
		expect(Object.keys(document.paths)).toEqual(["/a"]);
	});

	test("has the parameters of the pattern", () => {
		const document = documentOf(
			bartok()
				.get("/map/{from}-to-{to}", () => text("a"))
				.get("/files{+rest}", () => text("b"))
				.get(
					"/notes/{id}",
					schema({ params: z.object({ id: z.coerce.number().int() }) }),
					() => text("c"),
				),
		);
		expect(document.paths["/map/{from}-to-{to}"]!.get!.parameters).toEqual([
			{ name: "from", in: "path", required: true, schema: { type: "string" } },
			{ name: "to", in: "path", required: true, schema: { type: "string" } },
		]);
		// OpenAPI has no parameter that takes a slash.
		expect(document.paths["/files{rest}"]!.get!.parameters).toEqual([
			{ name: "rest", in: "path", required: true, schema: { type: "string" } },
		]);
		expect(document.paths["/notes/{id}"]!.get!.parameters).toEqual([
			{
				name: "id",
				in: "path",
				required: true,
				schema: expect.objectContaining({ type: "integer" }),
			},
		]);
	});

	test("has a parameter for each key of the query's schema", () => {
		const Page = z.object({
			limit: z.string(),
			tag: z.array(z.string()).optional(),
		});
		const document = documentOf(
			bartok().get("/notes", schema({ query: Page }), () => text("a")),
		);
		expect(document.paths["/notes"]!.get!.parameters).toEqual([
			{
				name: "limit",
				in: "query",
				required: true,
				schema: { type: "string" },
			},
			{
				name: "tag",
				in: "query",
				schema: { type: "array", items: { type: "string" } },
			},
		]);
	});

	test("has the body by the content types of the parser", () => {
		const document = documentOf(
			bartok()
				.post("/notes", parseJson(NewNote), () => text("a"))
				.post("/plain", parseText(), () => text("b"))
				.get("/none", () => text("c")),
		);
		expect(document.paths["/notes"]!.post!.requestBody).toEqual({
			required: true,
			content: {
				"application/json": {
					schema: expect.objectContaining({
						type: "object",
						properties: { title: { type: "string", minLength: 1 } },
						required: ["title"],
					}),
				},
			},
		});
		const plain = document.paths["/plain"]!.post!.requestBody!;
		expect(Object.values(plain.content)).toEqual([{}]);
		expect(document.paths["/none"]!.get!.requestBody).toBeUndefined();
	});

	test("has the responses that were declared", () => {
		const guard = chain()
			.use(responses({ 401: Problem }))
			.beforeHandler(() => undefined);
		const document = documentOf(
			bartok().get(
				"/notes/{id}",
				guard,
				schema({ response: { 200: Note, 404: true } }),
				() => empty({ status: 404 }),
			),
		);
		const declared = document.paths["/notes/{id}"]!.get!.responses!;
		expect(Object.keys(declared)).toEqual(["200", "401", "404"]);
		expect(declared["200"]).toEqual({
			description: "OK",
			content: {
				"application/json": {
					schema: expect.objectContaining({
						type: "object",
						required: ["id", "title"],
					}),
				},
			},
		});
		expect(declared["401"]!.description).toBe("Unauthorized");
		expect(declared["404"]).toEqual({ description: "Not Found" });
		// The dialect is the document's to say.
		expect(
			declared["200"]!.content!["application/json"]!.schema,
		).not.toHaveProperty("$schema");
	});

	test("a status with two schemas has either", () => {
		const Other = z.object({ message: z.string() });
		const document = documentOf(
			bartok()
				.use(responses({ 400: Problem }))
				.get("/a", responses({ 400: Other, 299: true }), () => text("a")),
		);
		const declared = document.paths["/a"]!.get!.responses!;
		expect(declared["400"]!.content!["application/json"]!.schema).toEqual({
			anyOf: [
				expect.objectContaining({ required: ["error"] }),
				expect.objectContaining({ required: ["message"] }),
			],
		});
		expect(declared["299"]).toEqual({ description: "Status 299" });
	});

	test("a response that is declared in full has its content types, headers and description", () => {
		const document = documentOf(
			bartok()
				.use(responses({ 200: { headers: { "x-request-id": true } } }))
				.get(
					"/notes",
					schema({
						response: {
							200: {
								description: "The notes, as JSON or as CSV",
								content: {
									"application/json": z.array(Note),
									"text/csv": z.string(),
								},
								headers: { "x-total-count": z.int() },
							},
							304: { description: "As before" },
						},
					}),
					() => json([]),
				)
				.get(
					"/notes/{id}.pdf",
					responses({ 200: { content: { "application/pdf": true } } }),
					() => text("a"),
				),
		);

		const declared = document.paths["/notes"]!.get!.responses!;
		expect(declared["200"]).toEqual({
			description: "The notes, as JSON or as CSV",
			headers: {
				"x-request-id": { schema: { type: "string" } },
				"x-total-count": {
					schema: expect.objectContaining({ type: "integer" }),
				},
			},
			content: {
				"application/json": {
					schema: expect.objectContaining({ type: "array" }),
				},
				"text/csv": { schema: { type: "string" } },
			},
		});
		expect(declared["304"]).toEqual({ description: "As before" });
		// A body that has no schema, such as a file.
		expect(document.paths["/notes/{id}.pdf"]!.get!.responses!["200"]).toEqual({
			description: "OK",
			headers: { "x-request-id": { schema: { type: "string" } } },
			content: { "application/pdf": {} },
		});
	});

	test("a schema that is declared alone and for JSON in full is there once", () => {
		const document = documentOf(
			bartok()
				.use(responses({ 400: Problem }))
				.get(
					"/a",
					responses({ 400: { content: { "application/json": Problem } } }),
					() => text("a"),
				),
		);
		expect(
			document.paths["/a"]!.get!.responses!["400"]!.content![
				"application/json"
			]!.schema,
		).toEqual(expect.objectContaining({ required: ["error"] }));
	});

	test("a route that declares nothing has no responses", () => {
		const document = documentOf(bartok().get("/a", () => text("a")));
		expect(document.paths["/a"]!.get).toEqual({});
	});

	test("has the words of describe(), the later ones field by field", () => {
		const document = documentOf(
			bartok()
				.use(describe({ tags: ["notes"], summary: "A route" }))
				.get("/a", () => text("a"))
				.get(
					"/b",
					describe({ summary: "B", operationId: "getB", deprecated: true }),
					() => text("b"),
				)
				.get("/c", describe({ hidden: true }), () => text("c")),
		);
		expect(document.paths).toEqual({
			"/a": { get: { tags: ["notes"], summary: "A route" } },
			"/b": {
				get: {
					tags: ["notes"],
					summary: "B",
					operationId: "getB",
					deprecated: true,
				},
			},
		});
	});

	test("an operationId that two operations have is an error", () => {
		const app = bartok()
			.get("/notes", describe({ operationId: "listNotes" }), () => text("a"))
			.use(describe({ operationId: "notes" }))
			.get("/notes/{id}", () => text("b"))
			.post("/notes", () => text("c"));
		expect(() => documentOf(app)).toThrow(
			'POST /notes: the operationId "notes" is also that of GET /notes/{id}. An operationId must be unique in a document',
		);
	});

	test("the operationId of a second route of one method and pattern is not asked for", () => {
		const document = documentOf(
			bartok()
				.get("/a", describe({ operationId: "a" }), () => text("a"))
				.get("/a", describe({ operationId: "a" }), () => text("b"))
				.get("/b", describe({ hidden: true, operationId: "a" }), () =>
					text("c"),
				),
		);
		expect(document.paths["/a"]!.get!.operationId).toBe("a");
	});

	test("two routes of one method and pattern are one operation", () => {
		const document = documentOf(
			bartok()
				.get(
					"/a",
					describe({ summary: "First" }),
					responses({ 200: true }),
					() => text("a"),
				)
				.get(
					"/a",
					describe({ summary: "Second" }),
					responses({ 404: true }),
					() => text("b"),
				),
		);
		expect(document.paths["/a"]!.get).toEqual({
			summary: "First",
			responses: {
				200: { description: "OK" },
				404: { description: "Not Found" },
			},
		});
	});

	test("has the prefix that a route was put under", () => {
		const document = documentOf(
			bartok().use(
				"/api",
				bartok().get("/notes", () => text("a")),
			),
		);
		expect(Object.keys(document.paths)).toEqual(["/api/notes"]);
	});

	test("asks the option first for a schema", () => {
		const own: StandardSchema<{ id: number }> = {
			"~standard": {
				version: 1,
				vendor: "own",
				validate: (value) => ({ value: value as { id: number } }),
			},
		};
		const app = bartok().get("/a", responses({ 200: own, 404: Problem }), () =>
			text("a"),
		);
		const document = documentOf(app, {
			toJsonSchema: (schema) =>
				schema === own ? { type: "object", title: "Own" } : undefined,
		});
		const declared = document.paths["/a"]!.get!.responses!;
		expect(declared["200"]!.content!["application/json"]!.schema).toEqual({
			type: "object",
			title: "Own",
		});
		expect(declared["404"]!.content!["application/json"]!.schema).toEqual(
			expect.objectContaining({ required: ["error"] }),
		);

		// Without it, a schema that says nothing of itself has no schema.
		const without = documentOf(app).paths["/a"]!.get!.responses!;
		expect(without["200"]).toEqual({
			description: "OK",
			content: { "application/json": {} },
		});
	});

	test("writes a schema once, however many routes have it", () => {
		const asked: unknown[] = [];
		const app = bartok()
			.get("/a", responses({ 200: Note, 404: Problem }), () => text("a"))
			.get("/b", responses({ 200: Note, 404: Problem }), () => text("a"));
		const document = documentOf(app, {
			toJsonSchema: (schema) => {
				asked.push(schema);
				return undefined;
			},
		});
		expect(asked).toEqual([Note, Problem]);
		expect(document.paths["/b"]!.get!.responses).toEqual(
			document.paths["/a"]!.get!.responses,
		);
	});

	test("has a form's fields, for both content types of a form", () => {
		const NewLink = z.preprocess(
			(form) => Object.fromEntries(form as FormData),
			z.object({ url: z.url(), icon: z.file().optional() }),
		);
		const fields = {
			type: "object",
			properties: {
				url: { type: "string", format: "uri" },
				icon: { type: "string", format: "binary", contentEncoding: "binary" },
			},
			required: ["url"],
		};
		expect(
			documentOf(
				bartok()
					.post("/links", parseFormData(NewLink), ({ body }) => text(body.url))
					.post("/plain", parseFormData(), () => text("a")),
			).paths,
		).toMatchObject({
			"/links": {
				post: {
					requestBody: {
						content: {
							"multipart/form-data": { schema: fields },
							"application/x-www-form-urlencoded": { schema: fields },
						},
					},
				},
			},
			"/plain": {
				post: {
					requestBody: {
						content: {
							"multipart/form-data": {},
							"application/x-www-form-urlencoded": {},
						},
					},
				},
			},
		});

		// A schema of a `FormData` itself is one that Zod cannot write.
		expect(() =>
			documentOf(
				bartok().post(
					"/links",
					parseFormData(
						z.instanceof(FormData).transform((form) => form.get("url")),
					),
					() => text("a"),
				),
			),
		).toThrow("POST /links: the schema of the body cannot be converted");
	});

	test("an event stream has what its route declares", () => {
		const stream = {
			description: "The links as they are made",
			content: { "text/event-stream": true },
		} as const;
		const document = documentOf(
			bartok()
				.get("/events", responses({ 200: stream }), ({ request }) =>
					serverSentEvents(request),
				)
				.get("/quiet", ({ request }) => serverSentEvents(request)),
		);
		expect(document.paths["/events"]!.get).toEqual({
			responses: {
				"200": {
					description: "The links as they are made",
					content: { "text/event-stream": {} },
				},
			},
		});
		expect(document.paths["/quiet"]!.get).toEqual({});
	});

	test("names the route whose schema cannot be written", () => {
		const app = bartok().get(
			"/notes",
			schema({ query: z.object({ since: z.date() }) }),
			() => text("a"),
		);
		expect(() => documentOf(app)).toThrow(
			"GET /notes: the schema of the query cannot be converted to JSON Schema",
		);
	});
});

suite("schemas that have a name", () => {
	const Tag = z.object({ name: z.string() }).meta({ id: "Tag" });
	const Post = z
		.object({ id: z.number().int(), tags: z.array(Tag) })
		.meta({ id: "Post", description: "A post" });

	test("are components, each once, and are referenced", () => {
		const document = documentOf(
			bartok()
				.get("/posts", schema({ response: { 200: z.array(Post) } }), () =>
					json([]),
				)
				.post(
					"/posts",
					parseJson(Post),
					schema({ response: { 201: Post } }),
					() => json({ id: 1, tags: [] }, { status: 201 }),
				)
				.get("/tags", schema({ response: { 200: z.array(Tag) } }), () =>
					json([]),
				),
		);

		expect(document.components).toEqual({
			schemas: {
				Post: {
					type: "object",
					description: "A post",
					properties: {
						id: expect.objectContaining({ type: "integer" }),
						tags: {
							type: "array",
							items: { $ref: "#/components/schemas/Tag" },
						},
					},
					required: ["id", "tags"],
				},
				Tag: {
					type: "object",
					properties: { name: { type: "string" } },
					required: ["name"],
				},
			},
		});

		const list = document.paths["/posts"]!.get!.responses!["200"]!;
		expect(list.content!["application/json"]!.schema).toEqual({
			type: "array",
			items: { $ref: "#/components/schemas/Post" },
		});
		const created = document.paths["/posts"]!.post!;
		expect(created.requestBody!.content["application/json"]!.schema).toEqual({
			$ref: "#/components/schemas/Post",
		});
		expect(
			created.responses!["201"]!.content!["application/json"]!.schema,
		).toEqual({ $ref: "#/components/schemas/Post" });
	});

	test("a document without one has no components", () => {
		const document = documentOf(
			bartok().get("/notes", schema({ response: { 200: Note } }), () =>
				json({ id: 1, title: "a" }),
			),
		);
		expect(document).not.toHaveProperty("components");
	});

	test("describe the parameters and the query as others do", () => {
		const Id = z.object({ id: z.uuid() }).meta({ id: "PostId" });
		const Page = z
			.object({ limit: z.string(), after: z.string().optional() })
			.meta({ id: "Page" });
		const document = documentOf(
			bartok().get("/posts/{id}", schema({ params: Id, query: Page }), () =>
				text("a"),
			),
		);
		expect(document.paths["/posts/{id}"]!.get!.parameters).toEqual([
			{
				name: "id",
				in: "path",
				required: true,
				schema: expect.objectContaining({ type: "string", format: "uuid" }),
			},
			{
				name: "limit",
				in: "query",
				required: true,
				schema: { type: "string" },
			},
			{ name: "after", in: "query", schema: { type: "string" } },
		]);
	});

	test("a schema that contains itself is a component by its name", () => {
		const Folder: z.ZodType = z
			.object({
				name: z.string(),
				get folders() {
					return z.array(Folder);
				},
			})
			.meta({ id: "Folder" });
		const document = documentOf(
			bartok().get("/folders", schema({ response: { 200: Folder } }), () =>
				json({ name: "a", folders: [] }),
			),
		);
		expect(document.components!.schemas!.Folder).toEqual({
			type: "object",
			properties: {
				name: { type: "string" },
				folders: {
					type: "array",
					items: { $ref: "#/components/schemas/Folder" },
				},
			},
			required: ["name", "folders"],
		});
	});

	test("a schema that contains itself and has no name is an error", () => {
		const Folder: z.ZodType = z.object({
			name: z.string(),
			get folders() {
				return z.array(Folder);
			},
		});
		const app = bartok().get(
			"/folders",
			schema({ response: { 200: Folder } }),
			() => json({ name: "a", folders: [] }),
		);
		expect(() => documentOf(app)).toThrow(
			'GET /folders: the schema of the 200 has the reference "#", which is not valid inside an OpenAPI document',
		);
	});

	test("two schemas of one name that differ are an error", () => {
		const One = z.object({ a: z.string() }).meta({ id: "Twice" });
		const Other = z.object({ b: z.string() }).meta({ id: "Twice" });
		const app = bartok()
			.get("/one", schema({ response: { 200: One } }), () => json({ a: "" }))
			.post("/other", parseJson(Other), () => text("a"));
		expect(() => documentOf(app)).toThrow(
			'POST /other: the schema of the body has a schema named "Twice" that differs from the "Twice" of GET /one (the 200)',
		);
	});

	test("a name that OpenAPI has no component for is an error", () => {
		const Spaced = z.object({ a: z.string() }).meta({ id: "A note" });
		const app = bartok().get("/a", schema({ response: { 200: Spaced } }), () =>
			json({ a: "" }),
		);
		expect(() => documentOf(app)).toThrow(
			'GET /a: the schema of the 200 has a schema named "A note"',
		);
	});

	test("the definitions that the option returns are components too", () => {
		const own: StandardSchema<{ default: string }> = {
			"~standard": {
				version: 1,
				vendor: "own",
				validate: (value) => ({ value: value as { default: string } }),
			},
		};
		const written = {
			type: "object",
			properties: {
				// A property by the name of a keyword.
				default: { $ref: "#/definitions/Word" },
			},
			default: { $ref: "#/definitions/Word" },
			definitions: { Word: { type: "string" } },
		};
		const document = documentOf(
			bartok().get("/a", responses({ 200: own }), () => text("a")),
			{ toJsonSchema: (schema) => (schema === own ? written : undefined) },
		);
		expect(document.components).toEqual({
			schemas: { Word: { type: "string" } },
		});
		expect(
			document.paths["/a"]!.get!.responses!["200"]!.content![
				"application/json"
			]!.schema,
		).toEqual({
			type: "object",
			properties: { default: { $ref: "#/components/schemas/Word" } },
			// A value, and no reference.
			default: { $ref: "#/definitions/Word" },
		});
		// The option's own object is as it was.
		expect(written.definitions).toEqual({ Word: { type: "string" } });
	});
});

suite("security and tags", () => {
	const securitySchemes = {
		bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
		key: { type: "apiKey", name: "x-api-key", in: "header" },
	} as const;

	test("a route has what the chain before it says, and its own in its place", () => {
		const signedIn = chain()
			.use(describe({ security: [{ bearer: [] }, { key: [] }] }))
			.use(responses({ 401: true }))
			.beforeHandler(() => undefined);
		const document = documentOf(
			bartok()
				.get("/public", () => text("a"))
				.use(signedIn)
				.get("/me", () => text("b"))
				.get("/health", describe({ security: [] }), () => text("c")),
			{ securitySchemes },
		);

		expect(document.components).toEqual({ securitySchemes });
		expect(document.paths["/public"]!.get).not.toHaveProperty("security");
		expect(document.paths["/me"]!.get!.security).toEqual([
			{ bearer: [] },
			{ key: [] },
		]);
		expect(document.paths["/health"]!.get!.security).toEqual([]);
	});

	test("a scheme that the options do not have is an error", () => {
		const app = bartok().get(
			"/me",
			describe({ security: [{ session: [] }] }),
			() => text("a"),
		);
		expect(() => documentOf(app, { securitySchemes })).toThrow(
			'GET /me: "session" is not in the securitySchemes option',
		);
		expect(() => documentOf(app)).toThrow(
			'GET /me: "session" is not in the securitySchemes option',
		);
	});

	test("the document has the tags of the options", () => {
		const tags = [
			{ name: "notes", description: "Everything about notes" },
			{ name: "users" },
		];
		const document = documentOf(
			bartok().get("/notes", describe({ tags: ["notes"] }), () => text("a")),
			{ tags },
		);
		expect(document.tags).toEqual(tags);
		expect(document.paths["/notes"]!.get!.tags).toEqual(["notes"]);
	});
});

suite("the errors of a route", () => {
	test("an error that no map answers is its own status, without a body", () => {
		const document = documentOf(
			bartok()
				.post("/notes", parseJson(NewNote), responses({ 201: Note }), () =>
					text("a"),
				)
				.get("/notes/{id}", failsWith({ noteNotFound: 404 }), (ctx) =>
					fail(ctx, "noteNotFound", 404),
				),
		);
		expect(document.paths["/notes"]!.post!.responses).toEqual({
			201: expect.objectContaining({ description: "Created" }),
			400: { description: "Bad Request" },
			413: { description: "Content Too Large" },
			415: { description: "Unsupported Media Type" },
			422: { description: "Unprocessable Content" },
		});
		expect(document.paths["/notes/{id}"]!.get!.responses).toEqual({
			404: { description: "Not Found" },
		});
	});

	test("an error that an entry declares is what the entry declares, where a route fails with it", () => {
		const errors = errorMap({
			// Another status than the error's own.
			schemaMismatch: responses({ 400: Problem }, () =>
				json({ error: "invalid" }, { status: 400 }),
			),
			noteNotFound: responses({ 404: Problem }, () =>
				json({ error: "no_note" }, { status: 404 }),
			),
		});
		const document = documentOf(
			bartok()
				.use(errors)
				.get("/notes", schema({ query: z.object({ q: z.string() }) }), () =>
					text("a"),
				)
				.get("/notes/{id}", failsWith({ noteNotFound: 404 }), (ctx) =>
					fail(ctx, "noteNotFound", 404),
				)
				.get("/none", () => text("c")),
		);
		const problem = {
			"application/json": {
				schema: expect.objectContaining({ required: ["error"] }),
			},
		};
		expect(document.paths["/notes"]!.get!.responses).toEqual({
			400: { description: "Bad Request", content: problem },
		});
		expect(document.paths["/notes/{id}"]!.get!.responses).toEqual({
			404: { description: "Not Found", content: problem },
		});
		// A route that fails with neither has neither.
		expect(document.paths["/none"]!.get).toEqual({});
	});

	test("an error without an entry is what the fallback declares for its status", () => {
		const errors = errorMap(
			{
				noteNotFound: responses({ 404: true }, () => empty({ status: 404 })),
			},
			responses({ 422: Problem }, ({ name, status }) =>
				json({ error: name }, { status }),
			),
		);
		const document = documentOf(
			bartok()
				.use(errors)
				.get("/notes", schema({ query: z.object({ q: z.string() }) }), () =>
					text("a"),
				)
				.get("/notes/{id}", failsWith({ noteNotFound: 404 }), (ctx) =>
					fail(ctx, "noteNotFound", 404),
				)
				.get("/gone", failsWith({ noteGone: 410 }), (ctx) =>
					fail(ctx, "noteGone", 410),
				),
		);
		expect(document.paths["/notes"]!.get!.responses).toEqual({
			422: {
				description: "Unprocessable Content",
				content: {
					"application/json": {
						schema: expect.objectContaining({ required: ["error"] }),
					},
				},
			},
		});
		// An entry is asked before the fallback.
		expect(document.paths["/notes/{id}"]!.get!.responses).toEqual({
			404: { description: "Not Found" },
		});
		// A status that the fallback declares nothing for.
		expect(document.paths["/gone"]!.get!.responses).toEqual({
			410: { description: "Gone" },
		});
	});

	test("a status that is declared twice is there once", () => {
		const document = documentOf(
			bartok().get(
				"/a",
				responses({ 404: true }),
				failsWith({ noteNotFound: 404 }),
				(ctx) => fail(ctx, "noteNotFound", 404),
			),
		);
		expect(document.paths["/a"]!.get!.responses).toEqual({
			404: { description: "Not Found" },
		});
	});
});

suite("the document", () => {
	test("is one by OpenAPI's own schema", async () => {
		const errors = errorMap({
			schemaMismatch: responses({ 422: Problem }, () =>
				json({ error: "invalid" }, { status: 422 }),
			),
		});
		const document = documentOf(
			bartok()
				.use(errors)
				.use(describe({ tags: ["notes"] }))
				.get(
					"/notes",
					schema({
						query: z.object({
							limit: z.string().optional(),
							tag: z.array(z.string()).optional(),
						}),
						response: { 200: z.array(Note) },
					}),
					() => json([]),
				)
				.post(
					"/notes",
					describe({ summary: "A new note", operationId: "createNote" }),
					parseJson(NewNote),
					schema({ response: { 201: Note } }),
					() => json({ id: 1, title: "a" }, { status: 201 }),
				)
				.get(
					"/notes/{id}",
					failsWith({ noteNotFound: 404 }),
					schema({
						params: z.object({ id: z.coerce.number().int() }),
						response: { 200: Note },
					}),
					(ctx) => fail(ctx, "noteNotFound", 404),
				)
				.delete(
					"/notes/{id}",
					describe({ security: [{ bearer: [] }] }),
					responses({ 204: true }),
					() => empty(),
				)
				.get(
					"/notes.csv",
					responses({
						200: {
							description: "The notes, as CSV",
							content: { "text/csv": z.string(), "application/pdf": true },
							headers: { "x-total-count": z.int(), etag: true },
						},
					}),
					() => text("a"),
				)
				.get(
					"/authors",
					schema({
						response: {
							200: z.array(
								z.object({ name: z.string() }).meta({ id: "Author" }),
							),
						},
					}),
					() => json([]),
				)
				.put("/files{+rest}", parseText(), () => text("a"))
				// A route that says nothing at all.
				.get("/plain", () => text("b")),
			{
				servers: [{ url: "https://api.example.com" }],
				tags: [{ name: "notes", description: "Notes" }],
				securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
			},
		);

		const validator = new Validator();
		const result = await validator.validate(
			// As a client reads it.
			JSON.parse(JSON.stringify(document)) as Record<string, unknown>,
		);
		expect(result.errors).toBeUndefined();
		expect(result.valid).toBe(true);
		expect(Object.keys(document.components!.schemas!)).toEqual(["Author"]);
		expect(validator.version).toBe("3.1");
	});
});

suite("aliases", () => {
	// The routes of an API again under /v2, one with words of its own.
	const v2 = plugin().onRoutesResolved(({ routes, alias, add }) => {
		for (const route of routes) {
			alias(route, "/v2" + route.pattern, {
				...(route.pattern === "/notes" && {
					use: describe({ operationId: "listNotesV2" }),
				}),
			});
		}
		add("GET", "/v2/added", () => text("a"));
	});
	const api = (app: any) =>
		app
			.get(
				"/notes/{id}",
				describe({ operationId: "getNote", summary: "A note" }),
				schema({ response: { 200: Note } }),
				() => json({ id: 1, title: "a" }),
			)
			.get("/notes", describe({ operationId: "listNotes" }), () => json([]))
			.get("/hidden", describe({ hidden: true }), () => text("a"));
	const pathsOf = async (app: { createHandler: () => any }) => {
		const response = await app.createHandler()(request("/openapi.json"));
		return (JSON.parse(response.body as string) as OpenApiDocument).paths;
	};

	test("openapi() before the hook that adds them has each as an operation at its own path", async () => {
		const paths = await pathsOf(api(bartok().use(openapi({ info })).use(v2)));

		// Not the route that the hook added, and not the alias of a hidden one.
		expect(Object.keys(paths)).toEqual([
			"/notes/{id}",
			"/notes",
			"/v2/notes/{id}",
			"/v2/notes",
		]);
		// What the route declares, without the route's ID.
		expect(paths["/v2/notes/{id}"]!.get).toEqual({
			...paths["/notes/{id}"]!.get,
			operationId: undefined,
		});
		expect(paths["/notes/{id}"]!.get!.operationId).toBe("getNote");
		expect(paths["/v2/notes/{id}"]!.get!.summary).toBe("A note");
		// An ID of the alias's own stays.
		expect(paths["/v2/notes"]!.get!.operationId).toBe("listNotesV2");
	});

	test("openapi() after that hook has the routes alone", async () => {
		const paths = await pathsOf(api(bartok().use(v2).use(openapi({ info }))));
		expect(Object.keys(paths)).toEqual(["/notes/{id}", "/notes"]);
	});

	test("two aliases with one ID of their own are an error", () => {
		const twice = plugin().onRoutesResolved(({ routes, alias }) => {
			for (const route of routes) {
				for (const prefix of ["/v2", "/v3"]) {
					alias(route, prefix + route.pattern, {
						use: describe({ operationId: "again" }),
					});
				}
			}
		});
		expect(() =>
			bartok()
				.use(openapi({ info }))
				.use(twice)
				.get("/notes", () => json([]))
				.createHandler(),
		).toThrow(
			'GET /v3/notes: the operationId "again" is also that of GET /v2/notes',
		);
	});

	test("the addresses of localizedRoutes() are paths, each with the parameters that it has", async () => {
		const site = addresses(
			byLanguage({
				languages: {
					en: { prefix: "/" },
					es: { paths: { "/products/{id}": "/productos/{id}" } },
				},
				auto: "/auto",
			}),
		);
		const paths = await pathsOf(
			bartok()
				.use(openapi({ info }))
				.use(localizedRoutes(site))
				.get(
					"/{lang}/products/{id}",
					describe({ operationId: "getProduct" }),
					() => json({}),
				),
		);

		// And not the path that redirects to a language.
		expect(Object.keys(paths)).toEqual([
			"/{lang}/products/{id}",
			"/products/{id}",
			"/es/productos/{id}",
		]);
		const names = (path: string) =>
			paths[path]!.get!.parameters!.map((parameter) => parameter.name);
		expect(names("/{lang}/products/{id}")).toEqual(["lang", "id"]);
		expect(names("/es/productos/{id}")).toEqual(["id"]);
		expect(paths["/es/productos/{id}"]!.get!.operationId).toBeUndefined();
	});

	test("the addresses alone, each with words of its own, through `use` of localizedRoutes()", async () => {
		const site = addresses(
			byLanguage({
				languages: {
					en: { prefix: "/" },
					es: { paths: { "/products/{id}": "/productos/{id}" } },
				},
			}),
		);
		const summaries: Record<string, string> = {
			en: "A product",
			es: "Un producto",
		};
		const paths = await pathsOf(
			bartok()
				.use(openapi({ info }))
				.use(
					localizedRoutes(site, {
						use: (address, route) =>
							describe({
								hidden: false,
								summary: summaries[address.language!]!,
								operationId: `${address.language}:${route.method} ${route.pattern}`,
							}),
					}),
				)
				.get(
					"/{lang}/products/{id}",
					describe({ hidden: true, tags: ["products"] }),
					() => json({}),
				),
		);

		expect(Object.keys(paths)).toEqual([
			"/products/{id}",
			"/es/productos/{id}",
		]);
		expect(paths["/es/productos/{id}"]!.get).toMatchObject({
			summary: "Un producto",
			operationId: "es:GET /{lang}/products/{id}",
			// What the route says and the address does not.
			tags: ["products"],
		});
		expect(paths["/products/{id}"]!.get!.summary).toBe("A product");
	});
});

suite("openapi()", () => {
	test("answers with the document of the routes after it", async () => {
		const handler = bartok()
			.get("/before", () => text("a"))
			.use(openapi({ info }))
			.get("/notes/{id}", schema({ response: { 200: Note } }), () =>
				json({ id: 1, title: "a" }),
			)
			.createHandler();

		const response = await handler(request("/openapi.json"));
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("application/json");
		const document = JSON.parse(response.body as string) as OpenApiDocument;
		expect(document.openapi).toBe("3.1.0");
		// Not the route before it, and not its own.
		expect(Object.keys(document.paths)).toEqual(["/notes/{id}"]);
	});

	test("answers at another path, under the prefix of where it is", async () => {
		const handler = bartok()
			.use(
				"/api",
				bartok()
					.use(openapi({ info, path: "/docs.json" }))
					.get("/a", () => text("a")),
			)
			.createHandler();
		expect((await handler(request("/api/docs.json"))).status).toBe(200);
		expect((await handler(request("/openapi.json"))).status).toBe(404);
	});

	test("a chain for the document's route is for that route alone", async () => {
		let staff = false;
		const staffOnly = chain().beforeHandler(() =>
			staff ? undefined : empty({ status: 401 }),
		);
		const handler = bartok()
			.use(openapi({ info, use: staffOnly }))
			.get("/a", () => text("a"))
			.createHandler();

		expect((await handler(request("/openapi.json"))).status).toBe(401);
		expect((await handler(request("/a"))).status).toBe(200);

		staff = true;
		const response = await handler(request("/openapi.json"));
		expect(response.status).toBe(200);
		const document = JSON.parse(response.body as string) as OpenApiDocument;
		expect(Object.keys(document.paths)).toEqual(["/a"]);
	});

	test("what the chain requires of the context, openapi() requires", () => {
		const forUser = chain<BaseContext & { user: string }>().beforeHandler(
			(ctx) => (ctx.user === "staff" ? undefined : empty({ status: 403 })),
		);
		const described = openapi({ info, use: forUser });

		bartok().decorate("user", "staff").use(described);
		// @ts-expect-error: the app has no `user`
		bartok().use(described);
	});

	test("adds no route when it is told not to", async () => {
		const handler = bartok()
			.use(openapi({ info, path: false }))
			.get("/a", () => text("a"))
			.createHandler();
		expect((await handler(request("/openapi.json"))).status).toBe(404);
	});
});
