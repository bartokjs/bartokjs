// The kinds of body that a route can take, and a typed client that sends
// each: the parsers, `parseBody()` for more than one, codecs, and the
// readers of a client. The app is behind a server, so what the client
// writes is what the parsers read.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
	afterAll,
	beforeAll,
	describe,
	expect,
	expectTypeOf,
	test,
} from "vitest";
import { createFetchHandler } from "./adapter-fetch/fetch-handler.ts";
import { createNodeListener } from "./adapter-node/node-listener.ts";
import type { RoutesOf } from "./app.ts";
import { parseBody } from "./body-parser.ts";
import {
	createClient,
	defineCodec,
	jsonCodec,
	type CallOptions,
	type ClientOptions,
	type ClientRequest,
	type ClientRequestInit,
} from "./client.ts";
import { encoded, parseEncoded } from "./encoded.ts";
import { bartok, chain, errorMap, plugin, takes } from "./http.ts";
import { memoryStorage } from "./multipart/memory-storage.ts";
import { parseFormData } from "./multipart/parse-form-data.ts";
import { parseJson } from "./parse-json.ts";
import { parseBytes, parseText } from "./parse-raw.ts";
import { empty, json, text } from "./response.ts";
import { routeSchemas, schema, type StandardSchema } from "./schema.ts";
import type { SentBytes } from "./takes.ts";

interface NewArticle {
	title: string;
	tags?: string[];
}
interface Article {
	title: string;
	tags: string[];
}

// For JSON: an object with a title.
const NewArticle: StandardSchema<NewArticle, Article> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate(value) {
			const given = value as Partial<NewArticle> | undefined;
			return typeof given?.title === "string"
				? { value: { title: given.title, tags: given.tags ?? [] } }
				: { issues: [{ message: "A title is needed", path: ["title"] }] };
		},
	},
};

// For a form: it is given the `FormData`, and gives the same article.
const NewArticleForm: StandardSchema<FormData, Article> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate(value) {
			const form = value as FormData;
			const title = form.get("title");
			if (title === "throw") throw new Error("Thrown on purpose");
			return typeof title === "string" && title
				? { value: { title, tags: form.getAll("tag").map(String) } }
				: { issues: [{ message: "A title is needed", path: ["title"] }] };
		},
	},
};

interface NewEvent {
	name: string;
	at: Date;
}

const NewEvent: StandardSchema<NewEvent, NewEvent> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate(value) {
			const given = value as Partial<NewEvent> | undefined;
			return given?.at instanceof Date && typeof given.name === "string"
				? { value: { name: given.name, at: given.at } }
				: { issues: [{ message: "An event has a name and a date" }] };
		},
	},
};

// A notation that keeps a date a date, and is written as bytes.
const dated = defineCodec({
	contentType: "application/x-dated",
	encode: (value) =>
		new TextEncoder().encode(
			JSON.stringify(value, function (this: Record<string, unknown>, key) {
				const raw = this[key];
				return raw instanceof Date ? { $date: raw.getTime() } : raw;
			}),
		),
	decode: (body) =>
		JSON.parse(new TextDecoder().decode(body), (_key, value: unknown) =>
			value && typeof value === "object" && "$date" in value
				? new Date(value.$date as number)
				: value,
		) as unknown,
});

// One that is written as a text, and only written.
const shouted = defineCodec({
	contentType: "text/x-shouted",
	encode: (value) => String(value).toUpperCase(),
});

const storage = memoryStorage();

const describeForm = (form: FormData) =>
	[...form].map(([name, value]) => [
		name,
		typeof value === "string" ? value : `${value.name} (${value.size})`,
	]);

const api = bartok()
	.use(
		errorMap({
			unsupportedMediaType: ({ accepted }) =>
				json({ accepted }, { status: 415 }),
		}),
	)
	.post("/form", parseFormData(), (ctx) =>
		json({
			type: ctx.request.headers.get("content-type")!.split(";")[0],
			entries: describeForm(ctx.body),
		}),
	)
	.post("/checked-form", parseFormData(NewArticleForm), (ctx) => json(ctx.body))
	.post("/note", parseText(), (ctx) => json({ note: ctx.body }))
	// A webhook: the text as it was sent, which is JSON.
	.post("/hook", parseText({ contentTypes: ["application/json"] }), (ctx) =>
		json({ raw: ctx.body }),
	)
	.put("/hook", parseBytes({ contentTypes: ["application/json"] }), (ctx) =>
		json({ length: ctx.body.length }),
	)
	.post("/texts", parseText({ contentTypes: ["text/*"] }), (ctx) =>
		json({ type: ctx.request.headers.get("content-type"), text: ctx.body }),
	)
	.put("/blob", parseBytes(), (ctx) =>
		json({
			type: ctx.request.headers.get("content-type"),
			bytes: [...ctx.body],
		}),
	)
	.put("/avatar", parseBytes({ contentTypes: ["image/*"] }), (ctx) =>
		json({
			type: ctx.request.headers.get("content-type"),
			size: ctx.body.length,
		}),
	)
	.post(
		"/articles",
		parseBody(
			parseJson(NewArticle),
			parseFormData({ schema: NewArticleForm, storage, files: ["cover"] }),
		),
		(ctx) => {
			expectTypeOf(ctx.body).toEqualTypeOf<Article>();
			return json(
				{
					article: ctx.body,
					as: ctx.request.headers.get("content-type")!.split(";")[0]!,
				},
				{ status: 201 },
			);
		},
	)
	.all(
		"/anything",
		parseBody(parseJson(), parseText(), parseBytes()),
		(ctx) => {
			expectTypeOf(ctx.body).toEqualTypeOf<unknown>();
			// A string can be a text or JSON: the content type says which parser
			// it was.
			const type = ctx.request.headers.get("content-type");
			return json({
				got:
					ctx.body instanceof Uint8Array
						? { bytes: [...ctx.body] }
						: type?.startsWith("text/")
							? { text: ctx.body }
							: { json: ctx.body ?? null },
			});
		},
	)
	.all("/form-first", parseBody(parseFormData(), parseJson()), () => empty())
	.post("/events", parseEncoded(dated, NewEvent), (ctx) => {
		expectTypeOf(ctx.body).toEqualTypeOf<NewEvent>();
		return encoded(
			dated,
			{ event: ctx.body, year: ctx.body.at.getUTCFullYear() },
			{ status: 201 },
		);
	})
	.post("/either", parseBody(parseJson(), parseEncoded(dated)), (ctx) =>
		encoded(dated, { got: ctx.body, at: new Date(86_400_000) }),
	)
	.post("/raw", takes<SentBytes, "image/*">(), async (ctx) =>
		json({ size: (await ctx.request.bytes(0)).length }),
	)
	.post(
		"/checked-either",
		parseBody(parseJson(), parseText()),
		schema({ body: NewArticle }),
		(ctx) => json(ctx.body),
	)
	.get("/shout", () => encoded(shouted, "quiet"))
	.get("/problem", () =>
		json(
			{ title: "Refused", status: 403 },
			{ status: 403, contentType: "application/problem+json" },
		),
	)
	.get("/hello", () => text("Hello"));

type Takes<Method, Pattern> = Extract<
	RoutesOf<typeof api>,
	{ method: Method; pattern: Pattern }
>["takes"];

type Options<Method, Pattern extends string> = CallOptions<
	Pattern,
	Takes<Method, Pattern>
>;

interface FormTypes {
	"multipart/form-data": FormData;
	"application/x-www-form-urlencoded": URLSearchParams;
}

describe("what a route takes, by content type", () => {
	test("a form parser takes a form in either of its two types, with a schema or without", () => {
		expectTypeOf<Takes<"POST", "/form">>().toEqualTypeOf<{ body: FormTypes }>();
		expectTypeOf<Takes<"POST", "/checked-form">>().toEqualTypeOf<{
			body: FormTypes;
		}>();
	});

	test("a text parser takes a string or bytes, and a bytes parser what fetch sends as bytes, as the types that they accept", () => {
		expectTypeOf<Takes<"POST", "/note">>().toEqualTypeOf<{
			body: { "text/plain": string | SentBytes };
		}>();
		expectTypeOf<Takes<"POST", "/texts">>().toEqualTypeOf<{
			body: { "text/*": string | SentBytes };
		}>();
		// A string that is named JSON is a value to the client.
		expectTypeOf<Takes<"POST", "/hook">>().toEqualTypeOf<{
			body: { "application/json": SentBytes };
		}>();
		expectTypeOf<Takes<"PUT", "/blob">>().toEqualTypeOf<{
			body: { "application/octet-stream": SentBytes };
		}>();
		expectTypeOf<Takes<"PUT", "/avatar">>().toEqualTypeOf<{
			body: { "image/*": SentBytes };
		}>();
	});

	test("content types that are not known when the program is checked are any", () => {
		const types: string[] = ["application/json"];
		const app = bartok().post("/", parseJson({ contentTypes: types }), () =>
			empty(),
		);
		void app;

		expectTypeOf<RoutesOf<typeof app>["takes"]>().toEqualTypeOf<{
			body: Record<string, unknown>;
		}>();
	});

	test("a JSON parser that accepts other types takes its schema's input as each", () => {
		const app = bartok().post(
			"/",
			parseJson({
				schema: NewArticle,
				contentTypes: ["application/json", "application/merge-patch+json"],
			}),
			() => empty(),
		);
		void app;

		expectTypeOf<RoutesOf<typeof app>["takes"]>().toEqualTypeOf<{
			body: {
				"application/json": NewArticle;
				"application/merge-patch+json": NewArticle;
			};
		}>();
	});

	test("parseBody takes what each of its parsers takes", () => {
		expectTypeOf<Takes<"POST", "/articles">>().toEqualTypeOf<{
			body: {
				"application/json": NewArticle;
				"multipart/form-data": FormData;
				"application/x-www-form-urlencoded": URLSearchParams;
			};
		}>();
		expectTypeOf<Takes<"", "/anything">>().toEqualTypeOf<{
			body: {
				"application/json": unknown;
				"text/plain": string | SentBytes;
				"application/octet-stream": SentBytes;
			};
		}>();
	});

	test("a codec's parser takes its schema's input as the codec's type", () => {
		expectTypeOf<Takes<"POST", "/events">>().toEqualTypeOf<{
			body: { "application/x-dated": NewEvent };
		}>();
		expectTypeOf<Takes<"POST", "/either">>().toEqualTypeOf<{
			body: { "application/json": unknown; "application/x-dated": unknown };
		}>();
	});

	test("a schema for the body after the parser is what is sent as each of the parser's types", () => {
		expectTypeOf<Takes<"POST", "/checked-either">>().toEqualTypeOf<{
			body: { "application/json": NewArticle; "text/plain": NewArticle };
		}>();
	});

	test("takes() can name a content type, and replaces what a schema said", () => {
		expectTypeOf<Takes<"POST", "/raw">>().toEqualTypeOf<{
			body: { "image/*": SentBytes };
		}>();

		const app = bartok()
			.use(parseJson())
			.use(schema({ body: NewArticle }))
			.post("/", takes<string, "text/plain">(), () => empty());
		void app;

		expectTypeOf<RoutesOf<typeof app>["takes"]>().toEqualTypeOf<{
			body: { "text/plain": string };
		}>();
	});

	test("the body of a handler after parseBody is what any of the parsers gives", () => {
		bartok().post(
			"/",
			parseBody(parseJson(NewArticle), parseFormData(), parseBytes()),
			(ctx) => {
				expectTypeOf(ctx.body).toEqualTypeOf<Article | FormData | Uint8Array>();
				return empty();
			},
		);
	});
});

describe("the body of a call", () => {
	test("JSON, a form and plain bytes need no content type", () => {
		expectTypeOf<Options<"POST", "/form">>().toExtend<
			| { body: FormData; contentType?: "multipart/form-data" }
			| {
					body: URLSearchParams;
					contentType?: "application/x-www-form-urlencoded";
			  }
		>();
		expectTypeOf<{ body: FormData }>().toExtend<Options<"POST", "/form">>();
		expectTypeOf<{ body: URLSearchParams }>().toExtend<
			Options<"POST", "/form">
		>();
		expectTypeOf<{ body: { title: string } }>().not.toExtend<
			Options<"POST", "/form">
		>();
		expectTypeOf<{ body: Uint8Array }>().toExtend<Options<"PUT", "/blob">>();
		expectTypeOf<{ body: Blob }>().toExtend<Options<"PUT", "/blob">>();
	});

	test("a text needs its content type said, since a string alone is sent as JSON", () => {
		expectTypeOf<{ body: string }>().not.toExtend<Options<"POST", "/note">>();
		expectTypeOf<{ body: string; contentType: "text/plain" }>().toExtend<
			Options<"POST", "/note">
		>();
		expectTypeOf<{
			body: string;
			contentType: "text/plain;charset=utf-8";
		}>().toExtend<Options<"POST", "/note">>();
		expectTypeOf<{ body: string; contentType: "text/csv" }>().not.toExtend<
			Options<"POST", "/note">
		>();
	});

	test("a text is sent as bytes too, and as JSON as bytes alone, with the type said", () => {
		expectTypeOf<{ body: Blob; contentType: "text/plain" }>().toExtend<
			Options<"POST", "/note">
		>();
		expectTypeOf<{ body: Uint8Array }>().not.toExtend<
			Options<"POST", "/note">
		>();

		// A string that is named JSON would be written as JSON, in quotes.
		expectTypeOf<{ body: string }>().not.toExtend<Options<"POST", "/hook">>();
		expectTypeOf<{
			body: string;
			contentType: "application/json";
		}>().not.toExtend<Options<"POST", "/hook">>();
		// And bytes without a type are sent as `application/octet-stream`.
		expectTypeOf<{ body: Blob }>().not.toExtend<Options<"POST", "/hook">>();
		expectTypeOf<{ body: Blob; contentType: "application/json" }>().toExtend<
			Options<"POST", "/hook">
		>();
		expectTypeOf<{
			body: Uint8Array;
			contentType: "application/json;charset=utf-8";
		}>().toExtend<Options<"POST", "/hook">>();
		expectTypeOf<{ body: Uint8Array }>().not.toExtend<
			Options<"PUT", "/hook">
		>();
		expectTypeOf<{
			body: Uint8Array;
			contentType: "application/json";
		}>().toExtend<Options<"PUT", "/hook">>();
	});

	test("a family of types needs one of them named", () => {
		expectTypeOf<{ body: string; contentType: "text/csv" }>().toExtend<
			Options<"POST", "/texts">
		>();
		expectTypeOf<{ body: Uint8Array }>().not.toExtend<
			Options<"PUT", "/avatar">
		>();
		expectTypeOf<{ body: Uint8Array; contentType: "image/png" }>().toExtend<
			Options<"PUT", "/avatar">
		>();
		expectTypeOf<{ body: Uint8Array; contentType: "text/png" }>().not.toExtend<
			Options<"PUT", "/avatar">
		>();
	});

	test("a route that takes more than one kind checks each against its own", () => {
		type Either = Options<"POST", "/articles">;

		expectTypeOf<{ body: NewArticle }>().toExtend<Either>();
		expectTypeOf<{ body: FormData }>().toExtend<Either>();
		expectTypeOf<{ body: URLSearchParams }>().toExtend<Either>();
		expectTypeOf<{ body: { tags: string[] } }>().not.toExtend<Either>();
		expectTypeOf<{}>().not.toExtend<Either>();
	});

	test("a codec's type has to be named", () => {
		expectTypeOf<{ body: NewEvent }>().not.toExtend<
			Options<"POST", "/events">
		>();
		expectTypeOf<{
			body: NewEvent;
			contentType: "application/x-dated";
		}>().toExtend<Options<"POST", "/events">>();
	});

	test("a body that can be left out needs no content type either", () => {
		expectTypeOf<{}>().toExtend<Options<"", "/anything">>();
		expectTypeOf<{}>().toExtend<Options<"POST", "/either">>();
		expectTypeOf<{}>().not.toExtend<Options<"POST", "/events">>();
	});

	test("a route without a parser takes neither", () => {
		expectTypeOf<Options<"GET", "/hello">["body"]>().toEqualTypeOf<undefined>();
		expectTypeOf<
			Options<"GET", "/hello">["contentType"]
		>().toEqualTypeOf<undefined>();
	});
});

class ProblemError extends Error {
	status: number;

	constructor(problem: { title: string; status: number }) {
		super(problem.title);
		this.status = problem.status;
	}
}

describe("a client and the bodies of an app", () => {
	let server: Server;
	let baseUrl: string;
	// What the client reads beside JSON has to be in the type of its options.
	const codecs = { codecs: [dated, shouted] } satisfies ClientOptions;
	let client: ReturnType<typeof createClient<typeof api, typeof codecs>>;
	const sent: { url: string; init: ClientRequestInit }[] = [];

	const recording = (url: string, init: ClientRequestInit) => {
		sent.push({ url, init });
		return fetch(url, init);
	};

	beforeAll(async () => {
		server = createServer(
			createNodeListener(api.createHandler({ onUnhandledError() {} })),
		);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		client = createClient<typeof api, typeof codecs>({
			...codecs,
			baseUrl,
			fetch: recording,
		});
	});

	afterAll(() => {
		server.close();
	});

	test("a FormData is sent as a multipart form, with its files", async () => {
		const form = new FormData();
		form.append("title", "A title");
		form.append("cover", new File(["PNG!"], "cover.png"));

		const result = await client.post("/form", { body: form });

		expect(result.body).toEqual({
			type: "multipart/form-data",
			entries: [
				["title", "A title"],
				["cover", "cover.png (4)"],
			],
		});
	});

	test("a content type among the client's headers does not take the boundary from a form", async () => {
		const typed = createClient<typeof api>({
			baseUrl,
			headers: { "content-type": "application/json" },
		});
		const form = new FormData();
		form.append("title", "A title");

		const result = await typed.post("/form", { body: form });

		expect(result.status).toBe(200);
	});

	test("a URLSearchParams is sent as a form that is not multipart", async () => {
		const result = await client.post("/form", {
			body: new URLSearchParams({ title: "A title", tag: "a b" }),
		});

		expect(result.body).toEqual({
			type: "application/x-www-form-urlencoded",
			entries: [
				["title", "A title"],
				["tag", "a b"],
			],
		});
	});

	test("a form is checked by the schema that the form parser was given", async () => {
		const form = new FormData();
		form.append("title", "A title");
		form.append("tag", "one");
		form.append("tag", "two");

		const fits = await client.post("/checked-form", { body: form });
		const empty = await client.post("/checked-form", { body: new FormData() });

		expect(fits.status).toBe(200);
		if (fits.status === 200) {
			expectTypeOf(fits.body).toEqualTypeOf<Article>();
		}
		expect(fits.body).toEqual({ title: "A title", tags: ["one", "two"] });
		expect(empty.status).toBe(422);
	});

	test("a text that is JSON already is sent as bytes, and arrives as it was written", async () => {
		const raw = '{"id": 1,  "kind": "paid"}';
		const asBlob = await client.post("/hook", {
			body: new Blob([raw]),
			contentType: "application/json",
		});
		const asBytes = await client.post("/hook", {
			body: new TextEncoder().encode(raw),
			contentType: "application/json",
		});
		const read = await client.put("/hook", {
			body: new TextEncoder().encode(raw),
			contentType: "application/json",
		});

		expect(asBlob.body).toEqual({ raw });
		expect(asBytes.body).toEqual({ raw });
		expect(read.body).toEqual({ length: raw.length });

		// @ts-expect-error A string would be written as JSON, in quotes.
		void (() => client.post("/hook", { body: raw }));
		// @ts-expect-error Bytes without a type are no JSON to the route.
		void (() => client.post("/hook", { body: new Blob([raw]) }));
	});

	test("a string is sent as it is when the call names a type that is not JSON", async () => {
		const note = await client.post("/note", {
			body: '"Hello"',
			contentType: "text/plain",
		});
		const csv = await client.post("/texts", {
			body: "a,b",
			contentType: "text/csv;charset=utf-8",
		});

		expect(note.body).toEqual({ note: '"Hello"' });
		expect(csv.body).toEqual({ type: "text/csv;charset=utf-8", text: "a,b" });

		// @ts-expect-error Without the type the string would be sent as JSON.
		void (() => client.post("/note", { body: "Hello" }));
	});

	test("bytes are sent as they are, as application/octet-stream unless something says otherwise", async () => {
		const view = await client.put("/blob", { body: new Uint8Array([1, 2, 3]) });
		const buffer = await client.put("/blob", {
			body: new Uint8Array([4, 5]).buffer,
		});
		const blob = await client.put("/blob", { body: new Blob(["A"]) });

		expect(view.body).toEqual({
			type: "application/octet-stream",
			bytes: [1, 2, 3],
		});
		expect(buffer.body).toEqual({
			type: "application/octet-stream",
			bytes: [4, 5],
		});
		expect(blob.body).toEqual({
			type: "application/octet-stream",
			bytes: [65],
		});

		const named = await client.put("/avatar", {
			body: new Uint8Array(7),
			contentType: "image/png",
		});
		// A blob that says its type is sent as that, whatever the client would
		// say by itself.
		const typed = await client.put("/avatar", {
			body: new Blob(["GIF89a"], { type: "image/gif" }),
			contentType: "image/gif",
		});

		expect(named.body).toEqual({ type: "image/png", size: 7 });
		expect(typed.body).toEqual({ type: "image/gif", size: 6 });
	});

	test("a route that takes JSON or a form reads each with its own parser, and gives the handler the same", async () => {
		const form = new FormData();
		form.append("title", "From a form");
		form.append("tag", "one");

		const asJson = await client.post("/articles", {
			body: { title: "From JSON" },
		});
		const asForm = await client.post("/articles", { body: form });
		const asPairs = await client.post("/articles", {
			body: new URLSearchParams({ title: "From pairs" }),
		});

		expect(asJson.status).toBe(201);
		expect(asJson.body).toEqual({
			article: { title: "From JSON", tags: [] },
			as: "application/json",
		});
		expect(asForm.body).toEqual({
			article: { title: "From a form", tags: ["one"] },
			as: "multipart/form-data",
		});
		expect(asPairs.body).toEqual({
			article: { title: "From pairs", tags: [] },
			as: "application/x-www-form-urlencoded",
		});

		// Each is refused by its own schema.
		const badJson = await client.post("/articles", {
			// @ts-expect-error The schema for JSON needs a title.
			body: { tags: [] },
		});
		const badForm = await client.post("/articles", { body: new FormData() });
		expect(badJson.status).toBe(422);
		expect(badForm.status).toBe(422);
	});

	test("the files of a form are removed when its schema refuses it, when the schema throws, and when the handler is done", async () => {
		const form = (title: string) => {
			const sent = new FormData();
			if (title) sent.append("title", title);
			sent.append("cover", new File(["PNG!"], "cover.png"));
			return sent;
		};

		// Until the removals are done: the response does not wait for them.
		const removed = async () => {
			for (let i = 0; i < 100 && storage.temporary.size; i++) {
				await new Promise((resolve) => setTimeout(resolve, 5));
			}
			return storage.temporary.size === 0;
		};

		const refused = await client.post("/articles", { body: form("") });
		expect(refused.status).toBe(422);
		expect(await removed()).toBe(true);

		const thrown = await client.post("/articles", { body: form("throw") });
		expect(thrown.status).toBe(500);
		expect(await removed()).toBe(true);

		const taken = await client.post("/articles", { body: form("Kept?") });
		expect(taken.status).toBe(201);
		expect(await removed()).toBe(true);
		expect(storage.kept.size).toBe(0);
	});

	test("a content type that none of the parsers takes is refused with the types of all of them", async () => {
		// The types refuse it: the route takes neither this type nor a text.
		const result = await client.post("/articles", {
			body: "<article/>",
			contentType: "application/xml",
		} as never);

		expect(result.status).toBe(415);
		expect(result.body).toEqual({
			accepted: [
				"application/json",
				"multipart/form-data",
				"application/x-www-form-urlencoded",
			],
		});
	});

	test("three parsers, and the first of them for a request without a body", async () => {
		const asJson = await client.post("/anything", { body: { a: 1 } });
		const asText = await client.post("/anything", {
			body: "plain",
			contentType: "text/plain",
		});
		const asBytes = await client.post("/anything", {
			body: new Uint8Array([7]),
		});
		// A string alone is JSON.
		const asString = await client.post("/anything", { body: "plain" });
		const none = await client.delete("/anything");

		expect(asJson.body).toEqual({ got: { json: { a: 1 } } });
		expect(asText.body).toEqual({ got: { text: "plain" } });
		expect(asBytes.body).toEqual({ got: { bytes: [7] } });
		expect(asString.body).toEqual({ got: { json: "plain" } });
		// What the JSON parser makes of a request without a body: `undefined`.
		expect(none.body).toEqual({ got: { json: null } });

		// The form parser has nothing for one, so with it first it is refused.
		const refused = await client.delete("/form-first");
		expect(refused.status).toBe(415);
	});

	test("a codec writes the body of a call that names its type, and reads the response", async () => {
		const at = new Date(Date.UTC(2026, 11, 11));

		const result = await client.post("/events", {
			body: { name: "Launch", at },
			contentType: "application/x-dated",
		});

		expect(result.status).toBe(201);
		if (result.status === 201) {
			// The type is the value as the server gave it: a date stays one.
			expectTypeOf(result.body).toEqualTypeOf<{
				event: NewEvent;
				year: number;
			}>();
			expectTypeOf(result.contentType).toEqualTypeOf<"application/x-dated">();
			expect(result.body.event.at).toBeInstanceOf(Date);
			expect(result.body.event.at.getTime()).toBe(at.getTime());
			expect(result.body.year).toBe(2026);
		}
		expect(sent.at(-1)!.init.body).toBeInstanceOf(Uint8Array);
		expect(sent.at(-1)!.init.headers.get("content-type")).toBe(
			"application/x-dated",
		);
	});

	test("a body that a codec cannot read, or that its schema refuses, is refused", async () => {
		const post = (body: string) =>
			fetch(`${baseUrl}/events`, {
				method: "POST",
				headers: { "content-type": "application/x-dated" },
				body,
			});

		expect((await post("{")).status).toBe(400);
		expect((await post('{"name":"No date"}')).status).toBe(422);

		const asJson = await fetch(`${baseUrl}/events`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(asJson.status).toBe(415);
		expect(await asJson.json()).toEqual({ accepted: ["application/x-dated"] });
	});

	test("a route can take JSON and a codec's notation", async () => {
		const at = new Date(0);

		const asJson = await client.post("/either", { body: { at } });
		const asDated = await client.post("/either", {
			body: { at },
			contentType: "application/x-dated",
		});

		// JSON made a string of the date on the way in.
		expect(asJson.body).toEqual({
			got: { at: "1970-01-01T00:00:00.000Z" },
			at: new Date(86_400_000),
		});
		expect(asDated.body).toEqual({ got: { at }, at: new Date(86_400_000) });
	});

	test("a codec that writes a text answers with it", async () => {
		const result = await client.get("/shout");

		// The codec only writes, so the client leaves the response unread,
		// and the type knows.
		expect(result.contentType).toBe("text/x-shouted");
		if (result.status === 200) expectTypeOf(result.body).toBeUndefined();
		expect(result.body).toBeUndefined();
		expect(await result.response.text()).toBe("QUIET");
	});

	test("a client without the codec refuses to send what it cannot write, before anything is sent", async () => {
		const plain = createClient<typeof api>({ baseUrl, fetch: recording });
		const before = sent.length;

		await expect(
			plain.post("/events", {
				body: { name: "Launch", at: new Date() },
				contentType: "application/x-dated",
			}),
		).rejects.toThrow(/no codec that encodes that type/);
		expect(sent.length).toBe(before);

		// And it has nothing to read such a response with.
		const result = await plain.post("/either", { body: {} });
		expect(result.contentType).toBe("application/x-dated");
		if (result.status === 200) expectTypeOf(result.body).toBeUndefined();
		expect(result.body).toBeUndefined();
		expect(await result.response.text()).toContain("$date");
	});

	test("a content type among the headers of a call is taken as the one that the call names", async () => {
		const result = await client.post("/anything", {
			body: "by hand",
			headers: { "content-type": "text/plain" },
		});

		expect(result.body).toEqual({ got: { text: "by hand" } });
	});

	test("a value that is sent as a text type is written as JSON", async () => {
		// A parser for JSON that takes a text type, which a page of another
		// origin can send without being asked about first.
		const app = bartok().post(
			"/",
			parseJson({ schema: NewArticle, contentTypes: ["text/plain"] }),
			(ctx) => json(ctx.body),
		);
		const handler = createFetchHandler(app.createHandler());
		let type: string | null = null;
		const local = createClient<typeof app>({
			baseUrl: "http://localhost",
			fetch: async (url, init) => {
				type = init.headers.get("content-type");
				return handler(new Request(url, init));
			},
		});

		const result = await local.post("/", {
			body: { title: "Simple" },
			contentType: "text/plain",
		});

		expect(type).toBe("text/plain");
		expect(result.body).toEqual({ title: "Simple", tags: [] });
	});

	test("JSON by another name is written by its codec, and not without one", async () => {
		const app = bartok().post(
			"/",
			parseJson({
				schema: NewArticle,
				contentTypes: ["application/merge-patch+json"],
			}),
			(ctx) => json(ctx.body),
		);
		const handler = createFetchHandler(app.createHandler());
		const asked: { type: string | null; body: unknown }[] = [];
		const fetch = async (url: string, init: ClientRequestInit) => {
			asked.push({ type: init.headers.get("content-type"), body: init.body });
			return handler(new Request(url, init));
		};
		const call = {
			body: { title: "Patch" },
			contentType: "application/merge-patch+json",
		} as const;

		// The client takes nothing but `application/json` for JSON by itself,
		// in what it sends as in what it reads.
		const plain = createClient<typeof app>({
			baseUrl: "http://localhost",
			fetch,
		});
		await expect(plain.post("/", call)).rejects.toThrow(
			/cannot send this body as application\/merge-patch\+json.*no codec/,
		);
		expect(asked).toEqual([]);

		const options = {
			codecs: [jsonCodec("application/merge-patch+json")],
		} satisfies ClientOptions;
		const patching = createClient<typeof app, typeof options>({
			...options,
			baseUrl: "http://localhost",
			fetch,
		});
		const result = await patching.post("/", call);

		expect(asked).toEqual([
			{ type: "application/merge-patch+json", body: '{"title":"Patch"}' },
		]);
		expect(result.body).toEqual({ title: "Patch", tags: [] });

		// A text is sent as it is, as for any type that a call names.
		await plain.post("/", {
			body: '{"title":"By hand"}' as never,
			contentType: "application/merge-patch+json",
		});
		expect(asked.at(-1)!.body).toBe('{"title":"By hand"}');
	});

	test("a schema after parseBody checks what any of the parsers gave", async () => {
		const asJson = await client.post("/checked-either", {
			body: { title: "Checked" },
		});
		const asText = await client.post("/checked-either", {
			// @ts-expect-error The schema takes an article, whatever it is sent as.
			body: "No article",
			contentType: "text/plain",
		});

		expect(asJson.body).toEqual({ title: "Checked", tags: [] });
		expect(asText.status).toBe(422);
	});

	test("a body for a route that reads it by hand is sent as takes() says", async () => {
		const result = await client.post("/raw", {
			body: new Uint8Array(5),
			contentType: "image/png",
		});

		expect(result.body).toEqual({ size: 5 });
	});

	describe("with readers of its own", () => {
		const seen: ClientRequest[] = [];

		const options = {
			readers: {
				"application/problem+json": async (response, request) => {
					seen.push(request);
					return new ProblemError(
						(await response.json()) as { title: string; status: number },
					);
				},
				"text/plain": async (response) => (await response.text()).length,
			},
		} satisfies ClientOptions;

		test("a response of a reader's type is read by it, and has what it gives as its type", async () => {
			const reading = createClient<typeof api, typeof options>({
				...options,
				baseUrl,
				fetch: recording,
			});

			const problem = await reading.get("/problem");
			const hello = await reading.get("/hello");
			const article = await reading.post("/articles", {
				body: { title: "As before" },
			});

			expect(problem.status).toBe(403);
			if (problem.status === 403) {
				expectTypeOf(problem.body).toEqualTypeOf<ProblemError>();
				expectTypeOf(
					problem.contentType,
				).toEqualTypeOf<"application/problem+json">();
				expect(problem.body).toBeInstanceOf(ProblemError);
				expect(problem.body.message).toBe("Refused");
				expect(problem.body.status).toBe(403);
			} else {
				expectTypeOf(problem.body).toBeUnknown();
			}

			// A reader comes before the client's own way for a type, and the
			// parameters of a content type do not matter.
			if (hello.status === 200) {
				expectTypeOf(hello.body).toEqualTypeOf<number>();
				expectTypeOf(
					hello.contentType,
				).toEqualTypeOf<"text/plain;charset=UTF-8">();
			}
			expect(hello.body).toBe(5);

			// A type without a reader is as it was.
			if (article.status === 201) {
				expectTypeOf(article.body).toEqualTypeOf<{
					article: Article;
					as: string;
				}>();
			}
			expect(article.status).toBe(201);
		});

		test("a reader is given the request that the response answers, and what sends requests", async () => {
			const reading = createClient<typeof api, typeof options>({
				...options,
				baseUrl,
				fetch: recording,
				headers: { authorization: "Token abc" },
			});
			seen.length = 0;

			await reading.get("/problem");

			expect(seen).toHaveLength(1);
			expect(seen[0]!.url).toBe(`${baseUrl}/problem`);
			expect(seen[0]!.init.method).toBe("GET");
			expect(seen[0]!.init.headers.get("authorization")).toBe("Token abc");
			expect(seen[0]!.fetch).toBe(recording);

			// It can ask again.
			const again = await seen[0]!.fetch(seen[0]!.url, seen[0]!.init);
			expect(again.status).toBe(403);
		});

		test("a reader comes before a codec of the same type, in the type as well", async () => {
			const options = {
				codecs: [dated],
				readers: { "application/x-dated": () => "read" as const },
			} satisfies ClientOptions;
			const both = createClient<typeof api, typeof options>({
				...options,
				baseUrl,
			});

			const result = await both.post("/either", { body: {} });

			if (result.status === 200) {
				expectTypeOf(result.body).toEqualTypeOf<"read">();
			}
			expect(result.body).toBe("read");
		});
	});
});

describe("parseBody", () => {
	test("takes parsers as they are made, and nothing else", () => {
		expect(() => parseBody(chain().derive("body", () => 1) as never)).toThrow(
			/takes body parsers/,
		);
		expect(() =>
			parseBody(parseJson().derive("more", () => 1) as never),
		).toThrow(/with nothing added/);
		expect(() =>
			parseBody(parseJson(), chain().decorate("a", 1) as never),
		).toThrow(/takes body parsers/);
	});

	test("the meta of its routes has the content types of all its parsers, each with its schema", () => {
		const types: Record<string, unknown>[] = [];
		const handler = bartok()
			.use(
				plugin().onRoutesResolved(({ routes }) => {
					for (const route of routes) {
						types.push(routeSchemas.get(route).bodyTypes ?? {});
					}
				}),
			)
			.post(
				"/",
				parseBody(
					parseJson(NewArticle),
					parseFormData(NewArticleForm),
					parseText({ contentTypes: ["text/*", "application/json"] }),
					parseEncoded(dated, NewEvent),
				),
				() => empty(),
			)
			.put("/", parseBytes({ contentTypes: ["image/*"] }), () => empty())
			.createHandler();
		void handler;

		expect(types).toEqual([
			{
				// The first parser that takes a type is the one that reads it.
				"application/json": NewArticle,
				"multipart/form-data": NewArticleForm,
				"application/x-www-form-urlencoded": NewArticleForm,
				"text/*": undefined,
				"application/x-dated": NewEvent,
			},
			{ "image/*": undefined },
		]);
	});

	test("the errors of a route are those of all its parsers", () => {
		const app = bartok().post(
			"/",
			parseBody(parseJson(NewArticle), parseFormData(), parseEncoded(dated)),
			() => empty(),
		);
		void app;

		expectTypeOf<RoutesOf<typeof app>["response"]["status"]>().toEqualTypeOf<
			204 | 400 | 413 | 415 | 422
		>();
	});
});

describe("a codec", () => {
	test("that does not read cannot parse, and one that does not write cannot answer", () => {
		expect(() => parseEncoded(shouted)).toThrow(/has no decode\(\)/);
		expect(() =>
			encoded(defineCodec({ contentType: "a/b", decode: () => 1 }), 1),
		).toThrow(/has no encode\(\)/);
	});

	test("a response of one has the codec's content type and the body as it was given", () => {
		const response = encoded(dated, { at: new Date(0) }, { status: 202 });

		expectTypeOf(response.status).toEqualTypeOf<202>();
		expectTypeOf(response.contentType).toEqualTypeOf<"application/x-dated">();
		expectTypeOf(response["~clientBody"]).toEqualTypeOf<
			{ at: Date } | undefined
		>();
		expect(response.status).toBe(202);
		expect(response.contentType).toBe("application/x-dated");
	});
});
