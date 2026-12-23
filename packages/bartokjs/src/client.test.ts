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
import { createNodeListener } from "./adapter-node/node-listener.ts";
import type { RoutesOf } from "./app.ts";
import {
	createClient,
	jsonCodec,
	type CallOptions,
	type ClientOptions,
	type Codec,
	type ClientRequestInit,
	type QueryInit,
	type QueryOf,
	type RouteTable,
} from "./client.ts";
import { bartok, chain, errorMap } from "./http.ts";
import { parseJson } from "./parse-json.ts";
import { queryParser } from "./query.ts";
import { readBytes, readText } from "./readers.ts";
import { empty, html, json, text } from "./response.ts";
import { schema, type StandardSchema } from "./schema.ts";

// A schema that takes `{ title: string; tags?: string[] }` and gives it
// back with the tags always there.
interface NewArticle {
	title: string;
	tags?: string[];
}
interface Article {
	title: string;
	tags: string[];
}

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

// One that also takes no body at all.
const Rename: StandardSchema<{ title: string } | undefined, { title: string }> =
	{
		"~standard": {
			version: 1,
			vendor: "test",
			validate: (value) => ({
				value: (value as { title: string } | undefined) ?? { title: "none" },
			}),
		},
	};

// A schema for a query, as a library gives one: a word that is needed, an
// order out of two, tags that come once or more than once, and a limit that
// is taken as anything and made a number.
interface SearchInput {
	q: string;
	sort?: "asc" | "desc";
	tag?: string | string[];
	limit?: unknown;
}
interface Search {
	q: string;
	sort: "asc" | "desc";
	tags: string[];
	limit: number;
}

const Search: StandardSchema<SearchInput, Search> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate(value) {
			const given = value as SearchInput;
			return typeof given.q === "string"
				? {
						value: {
							q: given.q,
							sort: given.sort ?? "asc",
							tags: [given.tag ?? []].flat(),
							limit: Number(given.limit ?? 20),
						},
					}
				: { issues: [{ message: "A word is needed", path: ["q"] }] };
		},
	},
};

// One whose keys can all be left out.
const Paging: StandardSchema<{ page?: number }, { page: number }> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate: (value) => ({
			value: { page: Number((value as { page?: string }).page ?? 1) },
		}),
	},
};

// And one for a dialect that has objects in objects.
interface Filter {
	filter: { status: "open" | "closed"; owner?: { id: number } };
}
const Filter: StandardSchema<Filter, Filter> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate: (value) => ({ value: value as Filter }),
	},
};

// The dialect: the whole query as JSON, under one key.
const dialect = {
	parse: (queryString: string): unknown =>
		JSON.parse(new URLSearchParams(queryString).get("json") ?? "{}"),
	stringify: (query: Record<string, unknown>): string =>
		new URLSearchParams({ json: JSON.stringify(query) }).toString(),
};

const articles = bartok()
	.get("/", () => json({ articles: [{ title: "First", at: new Date(0) }] }))
	.get("/{slug}", (ctx) =>
		ctx.params.slug === "missing"
			? json({ error: "No such article" as const }, { status: 404 })
			: json({ article: { slug: ctx.params.slug } }),
	)
	.post("/", parseJson(NewArticle), (ctx) =>
		json({ article: ctx.body }, { status: 201 }),
	)
	.put("/{slug}", parseJson(), schema({ body: Rename }), (ctx) =>
		json({ slug: ctx.params.slug, title: ctx.body.title }),
	)
	.patch("/{slug}", parseJson(), (ctx) => json({ got: ctx.body }))
	.delete("/{slug}", () => empty());

const api = bartok()
	.use("/articles", articles)
	.get("/hello", () => text("Hello"))
	.get("/null", () => json(null))
	.get("/page", () => html("<p>Hello</p>"))
	.get("/export", () =>
		text("a,b", {
			contentType: "text/csv",
			headers: { "content-disposition": "attachment" },
		}),
	)
	.get("/refused", () =>
		json(
			{ title: "Refused" },
			{ status: 403, contentType: "application/problem+json" },
		),
	)
	.get("/echo", (ctx) =>
		json({
			query: ctx.request.queryString,
			token: ctx.request.headers.get("authorization"),
			trace: ctx.request.headers.get("x-trace"),
		}),
	)
	.get("/search", schema({ query: Search }), (ctx) => json(ctx.query))
	.get("/pages", schema({ query: Paging }), (ctx) => json(ctx.query))
	.post("/search", parseJson(NewArticle), schema({ query: Search }), (ctx) =>
		json({ query: ctx.query, body: ctx.body }),
	)
	.get(
		"/filtered",
		queryParser(dialect.parse),
		schema({ query: Filter }),
		(ctx) => json(ctx.query),
	)
	.get("/files{+rest}", (ctx) => json({ rest: ctx.params.rest }))
	.get("/files{+rest}/meta.json", (ctx) => json({ meta: ctx.params.rest }))
	.get("/map/{lat}-{lng}", (ctx) => json(ctx.params))
	.get("/broken", (): never => {
		throw new Error("Broken on purpose");
	})
	.all("/any", (ctx) => json({ method: ctx.request.method }))
	.head("/export", () => empty({ headers: { "x-rows": "1" } }))
	.options("/hello", () => empty({ headers: { allow: "GET, HEAD, OPTIONS" } }))
	.route("PURGE", "/articles/{slug}", (ctx) =>
		json({ purged: ctx.params.slug }),
	);

type Routes = RoutesOf<typeof api>;
type Route<Method, Pattern> = Extract<
	Routes,
	{ method: Method; pattern: Pattern }
>;

// The calls of the app, with a name.
interface Api extends RouteTable<typeof api> {}

describe("what a route takes, in its type", () => {
	test("a parser with a schema gives the schema's input type", () => {
		expectTypeOf<Route<"POST", "/articles">["takes"]>().toEqualTypeOf<{
			body: { "application/json": NewArticle };
		}>();
	});

	test("a parser without a schema gives unknown", () => {
		expectTypeOf<Route<"PATCH", "/articles/{slug}">["takes"]>().toEqualTypeOf<{
			body: { "application/json": unknown };
		}>();
	});

	test("a schema for the body that comes after the parser replaces it", () => {
		expectTypeOf<Route<"PUT", "/articles/{slug}">["takes"]>().toEqualTypeOf<{
			body: { "application/json": { title: string } | undefined };
		}>();
	});

	test("a route without a parser takes nothing", () => {
		expectTypeOf<
			Route<"GET", "/articles/{slug}">["takes"]
		>().toEqualTypeOf<{}>();
		expectTypeOf<
			Route<"DELETE", "/articles/{slug}">["takes"]
		>().toEqualTypeOf<{}>();
	});

	test("a parser of the chain says it for every route after it", () => {
		const app = bartok()
			.get("/before", () => empty())
			.use(parseJson())
			.post("/after", () => empty())
			.post("/checked", schema({ body: NewArticle }), () => empty());

		void app;

		type Takes<Pattern> = Extract<
			RoutesOf<typeof app>,
			{ pattern: Pattern }
		>["takes"];
		expectTypeOf<Takes<"/before">>().toEqualTypeOf<{}>();
		expectTypeOf<Takes<"/after">>().toEqualTypeOf<{
			body: { "application/json": unknown };
		}>();
		expectTypeOf<Takes<"/checked">>().toEqualTypeOf<{
			body: { "application/json": NewArticle };
		}>();
	});

	test("it does not change with what later steps make of the body", () => {
		const app = bartok().post(
			"/",
			parseJson(NewArticle),
			chain<{ body: Article }>().derive("body", (ctx) => ctx.body.tags.length),
			(ctx) => {
				expectTypeOf(ctx.body).toEqualTypeOf<number>();
				return empty();
			},
		);

		void app;

		expectTypeOf<RoutesOf<typeof app>["takes"]>().toEqualTypeOf<{
			body: { "application/json": NewArticle };
		}>();
	});

	test("a schema for the query gives its input type, beside the body", () => {
		expectTypeOf<Route<"GET", "/search">["takes"]>().toEqualTypeOf<{
			query: SearchInput;
		}>();
		expectTypeOf<Route<"POST", "/search">["takes"]>().toEqualTypeOf<{
			body: { "application/json": NewArticle };
			query: SearchInput;
		}>();
	});

	test("a schema for the query in the chain says it for every route after it, and a later one replaces it", () => {
		const app = bartok()
			.get("/before", () => empty())
			.use(schema({ query: Paging }))
			.get("/after", () => empty())
			.get("/other", schema({ query: Search }), () => empty());

		void app;

		type Takes<Pattern> = Extract<
			RoutesOf<typeof app>,
			{ pattern: Pattern }
		>["takes"];
		expectTypeOf<Takes<"/before">>().toEqualTypeOf<{}>();
		expectTypeOf<Takes<"/after">>().toEqualTypeOf<{
			query: { page?: number };
		}>();
		expectTypeOf<Takes<"/other">>().toEqualTypeOf<{ query: SearchInput }>();
	});

	test("the handler's context has no key for it to offer", () => {
		bartok().post("/", parseJson(NewArticle), (ctx) => {
			expectTypeOf(ctx).toHaveProperty("body");
			expectTypeOf<keyof typeof ctx & string>().toEqualTypeOf<
				"request" | "params" | "route" | "body"
			>();
			return empty();
		});
	});
});

describe("the options of a call", () => {
	test("the parameters of the pattern are needed", () => {
		expectTypeOf<
			CallOptions<"/articles/{slug}", {}>["params"]
		>().toEqualTypeOf<{ slug: string }>();
		expectTypeOf<CallOptions<"/files{+rest}", {}>["params"]>().toEqualTypeOf<{
			rest: string;
		}>();
		expectTypeOf<
			CallOptions<"/hello", {}>["params"]
		>().toEqualTypeOf<undefined>();
	});

	test("the body is needed unless it can be left out", () => {
		type Json<Body> = { body: { "application/json": Body } };

		expectTypeOf<CallOptions<"/", Json<NewArticle>>>()
			.toHaveProperty("body")
			.toEqualTypeOf<NewArticle>();
		expectTypeOf<{}>().not.toExtend<CallOptions<"/", Json<NewArticle>>>();
		expectTypeOf<{}>().toExtend<CallOptions<"/", Json<unknown>>>();
		expectTypeOf<{}>().toExtend<CallOptions<"/", Json<{ a: 1 } | undefined>>>();
		expectTypeOf<CallOptions<"/", {}>["body"]>().toEqualTypeOf<undefined>();
	});
});

describe("the query of a call", () => {
	test("has the keys of the schema's input, and what can be left out there can be left out here", () => {
		expectTypeOf<QueryOf<SearchInput>>().toEqualTypeOf<{
			q: string;
			sort?: "asc" | "desc";
			tag?: string | readonly string[];
			limit?: string | readonly string[];
		}>();
	});

	test("what is not a string when the schema takes it is a string when it is sent", () => {
		expectTypeOf<
			QueryOf<{
				page: number;
				draft: boolean;
				since: Date;
				ids: number[];
				either: string | number;
				nothing: string | null;
				whatever: any;
			}>
		>().toEqualTypeOf<{
			page: string | readonly string[];
			draft: string | readonly string[];
			since: string | readonly string[];
			ids: readonly string[];
			either: string | readonly string[];
			nothing: string | readonly string[];
			whatever: string | readonly string[];
		}>();
	});

	test("literals and their arrays stay, and so do objects, for a dialect that has them", () => {
		expectTypeOf<
			QueryOf<{
				sort: "asc" | "desc";
				fields: ("id" | "title")[];
				filter: { status: "open" | "closed"; owner?: { id: number } };
			}>
		>().toEqualTypeOf<{
			sort: "asc" | "desc";
			fields: readonly ("id" | "title")[];
			filter: {
				status: "open" | "closed";
				owner?: { id: string | readonly string[] };
			};
		}>();
	});

	test("a schema that takes anything, or what is no object, leaves the query as it is without one", () => {
		expectTypeOf<QueryOf<unknown>>().toEqualTypeOf<QueryInit>();
		expectTypeOf<QueryOf<any>>().toEqualTypeOf<QueryInit>();
		expectTypeOf<QueryOf<string>>().toEqualTypeOf<QueryInit>();
		expectTypeOf<QueryOf<string[]>>().toEqualTypeOf<QueryInit>();
	});

	test("it is needed when the schema needs a key, and typed by the route", () => {
		expectTypeOf<CallOptions<"/", { query: SearchInput }>>()
			.toHaveProperty("query")
			.toEqualTypeOf<QueryOf<SearchInput>>();
		expectTypeOf<{}>().not.toExtend<CallOptions<"/", { query: SearchInput }>>();
		expectTypeOf<{}>().toExtend<
			CallOptions<"/", { query: { page?: number } }>
		>();
		expectTypeOf<CallOptions<"/", {}>["query"]>().toEqualTypeOf<
			QueryInit | undefined
		>();

		expectTypeOf<Api["GET /search"]["args"]>().toEqualTypeOf<
			[options: CallOptions<"/search", { query: SearchInput }>]
		>();
		expectTypeOf<Api["GET /pages"]["args"]>().toEqualTypeOf<
			[options?: CallOptions<"/pages", { query: { page?: number } }>]
		>();
	});
});

describe("a client", () => {
	let server: Server;
	let client: ReturnType<typeof createClient<typeof api>>;
	let baseUrl: string;
	const sent: { url: string; init: ClientRequestInit }[] = [];

	beforeAll(async () => {
		server = createServer(
			createNodeListener(api.createHandler({ onUnhandledError() {} })),
		);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		client = createClient<typeof api>({
			baseUrl,
			headers: { authorization: "Token abc" },
			fetch(url, init) {
				sent.push({ url, init });
				return fetch(url, init);
			},
		});
	});

	afterAll(() => {
		server.close();
	});

	test("calls a route by its pattern and gives the typed body", async () => {
		const result = await client.get("/articles");

		expect(result.status).toBe(200);
		if (result.status === 200) {
			// A date arrives as a string.
			expectTypeOf(result.body).toEqualTypeOf<{
				articles: { title: string; at: string }[];
			}>();
			expectTypeOf(result.contentType).toEqualTypeOf<"application/json">();
			expect(result.body.articles).toEqual([
				{ title: "First", at: "1970-01-01T00:00:00.000Z" },
			]);
		} else {
			expectTypeOf(result.body).toBeUnknown();
		}
	});

	test("the responses of a route are told apart by status", async () => {
		const found = await client.get("/articles/{slug}", {
			params: { slug: "hello world/?" },
		});
		const missing = await client.get("/articles/{slug}", {
			params: { slug: "missing" },
		});

		if (found.status === 200) {
			expectTypeOf(found.body).toEqualTypeOf<{ article: { slug: string } }>();
		} else if (found.status === 404) {
			expectTypeOf(found.body).toEqualTypeOf<{ error: "No such article" }>();
		} else {
			expectTypeOf(found.body).toBeUnknown();
			expectTypeOf(found.status).not.toExtend<200 | 404>();
		}

		// The parameter is encoded on the way and decoded by the router.
		expect(found.body).toEqual({ article: { slug: "hello world/?" } });
		expect(missing.status).toBe(404);
		expect(missing.body).toEqual({ error: "No such article" });
	});

	test("what is left after the declared statuses is unknown, not the last of them", async () => {
		const result = await client.get("/articles/{slug}", {
			params: { slug: "a" },
		});

		if (result.status !== 200) {
			// Not the body of the 404: it can be any other status.
			expectTypeOf(result.body).toBeUnknown();
		}
	});

	test("sends the body as JSON, typed by the parser's schema", async () => {
		const result = await client.post("/articles", {
			body: { title: "Second" },
		});

		expect(result.status).toBe(201);
		if (result.status === 201) {
			// What the schema gives back, not what was sent.
			expectTypeOf(result.body).toEqualTypeOf<{ article: Article }>();
			expect(result.body).toEqual({ article: { title: "Second", tags: [] } });
		}
		expect(sent.at(-1)!.init.headers.get("content-type")).toBe(
			"application/json",
		);
	});

	test("what an error map answers with json() has a body to read", () => {
		const mapped = bartok()
			.use(
				errorMap({
					invalidJson: () => json({ why: "not JSON" }, { status: 400 }),
				}),
			)
			.post("/numbers", parseJson(), () => json({ ok: true }));
		const reading = createClient<typeof mapped>({ baseUrl });
		void mapped;

		// For the types alone.
		void (async () => {
			const result = await reading.post("/numbers", { body: 1 });
			if (result.status === 400) {
				expectTypeOf(result.body).toEqualTypeOf<{ why: string }>();
				expectTypeOf(result.contentType).toEqualTypeOf<"application/json">();
			}
		});
	});

	test("a body that the schema refuses is a declared response", async () => {
		const result = await client.post("/articles", {
			// @ts-expect-error The schema's input type needs a title.
			body: { tags: [] },
		});

		expect(result.status).toBe(422);
		if (result.status === 422) {
			expectTypeOf(result.body).toBeUndefined();
			expectTypeOf(result.contentType).toBeUndefined();
			expect(result.body).toBeUndefined();
		}
	});

	test("a body that the schema lets out can be left out", async () => {
		const given = await client.put("/articles/{slug}", {
			params: { slug: "a" },
			body: { title: "New" },
		});
		const none = await client.put("/articles/{slug}", {
			params: { slug: "a" },
		});

		expect(given.body).toEqual({ slug: "a", title: "New" });
		expect(none.body).toEqual({ slug: "a", title: "none" });
		expect(sent.at(-1)!.init.body).toBeUndefined();
		expect(sent.at(-1)!.init.headers.has("content-type")).toBe(false);
	});

	test("a parser without a schema takes anything", async () => {
		const result = await client.patch("/articles/{slug}", {
			params: { slug: "a" },
			body: [1, "two"],
		});

		expect(result.body).toEqual({ got: [1, "two"] });
	});

	test("a response without a body gives undefined", async () => {
		const result = await client.delete("/articles/{slug}", {
			params: { slug: "a" },
		});

		expect(result.status).toBe(204);
		if (result.status === 204) {
			expectTypeOf(result.body).toBeUndefined();
		}
		expect(result.body).toBeUndefined();
		expect(result.contentType).toBeUndefined();
	});

	test("a null that the server sent as JSON is null", async () => {
		const result = await client.get("/null");

		if (result.status === 200) expectTypeOf(result.body).toBeNull();
		expect(result.body).toBeNull();
	});

	test("a response that is not JSON is left unread, and is there to be read", async () => {
		const result = await client.get("/hello");

		if (result.status === 200) {
			expectTypeOf(result.body).toBeUndefined();
			expectTypeOf(
				result.contentType,
			).toEqualTypeOf<"text/plain;charset=UTF-8">();
		}
		expect(result.body).toBeUndefined();
		expect(result.response.bodyUsed).toBe(false);
		expect(await result.response.text()).toBe("Hello");

		const page = await client.get("/page");
		if (page.status === 200) expectTypeOf(page.body).toBeUndefined();
		expect(page.body).toBeUndefined();
		expect(page.contentType).toBe("text/html;charset=UTF-8");
		expect(await page.response.text()).toBe("<p>Hello</p>");
	});

	test("JSON by another name is left unread too", async () => {
		const refused = await client.get("/refused");

		if (refused.status === 403) {
			expectTypeOf(refused.body).toBeUndefined();
			expectTypeOf(
				refused.contentType,
			).toEqualTypeOf<"application/problem+json">();
		}
		expect(refused.body).toBeUndefined();
		expect(await refused.response.json()).toEqual({ title: "Refused" });
	});

	test("the helpers read what the client does not: text, bytes, JSON by another name", async () => {
		const options = {
			codecs: [jsonCodec("application/problem+json")],
			readers: {
				"text/plain": readText,
				"text/html": readText,
				"text/csv": readBytes,
			},
		} satisfies ClientOptions;
		const reading = createClient<typeof api, typeof options>({
			...options,
			baseUrl,
		});

		const hello = await reading.get("/hello");
		if (hello.status === 200) expectTypeOf(hello.body).toBeString();
		expect(hello.body).toBe("Hello");

		const page = await reading.get("/page");
		if (page.status === 200) expectTypeOf(page.body).toBeString();
		expect(page.body).toBe("<p>Hello</p>");

		const csv = await reading.get("/export");
		if (csv.status === 200) {
			expectTypeOf(csv.body).toEqualTypeOf<Uint8Array>();
			expectTypeOf(csv.contentType).toEqualTypeOf<"text/csv">();
		}
		expect(new TextDecoder().decode(csv.body as Uint8Array)).toBe("a,b");
		expect(csv.response.headers.get("content-disposition")).toBe("attachment");

		// A codec leaves the body the type that the route says.
		const refused = await reading.get("/refused");
		if (refused.status === 403) {
			expectTypeOf(refused.body).toEqualTypeOf<{ title: string }>();
		}
		expect(refused.body).toEqual({ title: "Refused" });

		// JSON itself is read as before.
		const article = await reading.get("/articles/{slug}", {
			params: { slug: "first" },
		});
		if (article.status === 200) {
			expectTypeOf(article.body).toEqualTypeOf<{ article: { slug: string } }>();
		}
		expect(article.body).toEqual({ article: { slug: "first" } });
	});

	test("readers and codecs are not taken without the type of the options", () => {
		const options = {
			codecs: [jsonCodec("application/problem+json")],
			readers: { "text/plain": readText },
		} satisfies ClientOptions;

		// The types of the bodies would say that nothing reads these.
		// @ts-expect-error The type of the options is not given.
		void createClient<typeof api>({ ...options, baseUrl });
		// @ts-expect-error Readers alone, written in place.
		void createClient<typeof api>({ readers: { "text/plain": readText } });
		// @ts-expect-error Options whose type does not say which.
		void createClient<typeof api, ClientOptions>(options);

		void createClient<typeof api, typeof options>(options);
		void createClient<typeof api, typeof options>({ ...options, baseUrl });
	});

	test("an array in a query is a key that comes once for each value, and a key without a value is left out", async () => {
		const result = await client.get("/echo", {
			query: { tag: ["a b", "c"], limit: "5", author: undefined, none: [] },
		});

		expect(result.body).toMatchObject({ query: "?tag=a+b&tag=c&limit=5" });
	});

	test("the query can be anything that URLSearchParams takes", async () => {
		const asRecord = await client.get("/echo", {
			query: { tag: "a b", limit: "5" },
		});
		const asString = await client.get("/echo", { query: "?tag=x" });
		const asParams = await client.get("/echo", {
			query: new URLSearchParams([
				["tag", "a"],
				["tag", "b"],
			]),
		});
		const empty = await client.get("/echo", { query: {} });

		expect(asRecord.body).toMatchObject({ query: "?tag=a+b&limit=5" });
		expect(asString.body).toMatchObject({ query: "?tag=x" });
		expect(asParams.body).toMatchObject({ query: "?tag=a&tag=b" });
		expect(empty.body).toMatchObject({ query: "" });
	});

	test("a query is typed by the route's schema, and the server reads what the client writes", async () => {
		const result = await client.get("/search", {
			query: { q: "a b", sort: "desc", tag: ["x", "y"], limit: "5" },
		});

		expect(sent.at(-1)!.url).toBe(
			baseUrl + "/search?q=a+b&sort=desc&tag=x&tag=y&limit=5",
		);
		if (result.status === 200) {
			expectTypeOf(result.body).toEqualTypeOf<Search>();
		}
		expect(result.body).toEqual({
			q: "a b",
			sort: "desc",
			tags: ["x", "y"],
			limit: 5,
		});

		const least = await client.get("/search", { query: { q: "a" } });
		expect(least.body).toEqual({ q: "a", sort: "asc", tags: [], limit: 20 });

		const refused = await client.get("/search", {
			query: {} as { q: string },
		});
		expect(refused.status).toBe(422);

		const paged = await client.get("/pages");
		expect(paged.body).toEqual({ page: 1 });

		const both = await client.post("/search", {
			query: { q: "a", tag: "x" },
			body: { title: "T" },
		});
		expect(both.body).toEqual({
			query: { q: "a", sort: "asc", tags: ["x"], limit: 20 },
			body: { title: "T", tags: [] },
		});

		// Never called: the types alone are looked at.
		const calls = () => [
			// @ts-expect-error The schema needs a query.
			client.get("/search"),
			// @ts-expect-error The schema needs `q`.
			client.get("/search", { query: { sort: "asc" } }),
			// @ts-expect-error The schema has no such order.
			client.get("/search", { query: { q: "a", sort: "up" } }),
			// @ts-expect-error A number is a string when it is sent.
			client.get("/search", { query: { q: "a", limit: 5 } }),
			// @ts-expect-error The schema has no such key.
			client.get("/search", { query: { q: "a", page: "2" } }),
			// @ts-expect-error A query that is typed is given as an object.
			client.get("/search", { query: "q=a" }),
		];
		void calls;
	});

	test("an object in a query is refused before anything is sent, unless the client has a serializer", async () => {
		const before = sent.length;

		await expect(
			client.get("/filtered", { query: { filter: { status: "open" } } }),
		).rejects.toThrow('"filter" is neither a string nor an array');
		expect(sent.length).toBe(before);
	});

	test("a serializer of the program's own writes the query that is given as an object", async () => {
		const urls: string[] = [];
		const other = createClient<typeof api>({
			baseUrl,
			querySerializer: dialect.stringify,
			fetch(url, init) {
				urls.push(url);
				return fetch(url, init);
			},
		});

		const result = await other.get("/filtered", {
			query: { filter: { status: "open", owner: { id: "7" } } },
		});
		expect(result.body).toEqual({
			filter: { status: "open", owner: { id: "7" } },
		});
		expect(urls[0]).toBe(
			baseUrl +
				"/filtered?json=" +
				encodeURIComponent('{"filter":{"status":"open","owner":{"id":"7"}}}'),
		);

		// What is a query string already is sent as it is.
		await other.get("/echo", { query: "a=1" });
		await other.get("/echo", { query: new URLSearchParams({ b: "2" }) });
		await other.get("/echo", { query: [["c", "3"]] });
		expect(urls.slice(1)).toEqual([
			baseUrl + "/echo?a=1",
			baseUrl + "/echo?b=2",
			baseUrl + "/echo?c=3",
		]);
	});

	test("the headers of the client and of the call are sent", async () => {
		const result = await client.get("/echo", { headers: { "X-Trace": "1" } });
		const over = await client.get("/echo", {
			headers: { Authorization: "Token other" },
		});

		expect(result.body).toMatchObject({ token: "Token abc", trace: "1" });
		expect(over.body).toMatchObject({ token: "Token other" });
	});

	test("headers from a function are asked for with every request", async () => {
		let count = 0;
		const counting = createClient<typeof api>({
			baseUrl: `${baseUrl}/`,
			headers: () => Promise.resolve({ authorization: `Token ${++count}` }),
		});

		expect((await counting.get("/echo")).body).toMatchObject({
			token: "Token 1",
		});
		expect((await counting.get("/echo")).body).toMatchObject({
			token: "Token 2",
		});
	});

	test("the rest of a path is sent as it is", async () => {
		const result = await client.get("/files{+rest}", {
			params: { rest: "/a/b%20c.txt" },
		});
		const none = await client.get("/files{+rest}", { params: { rest: "" } });

		expect(result.body).toEqual({ rest: "/a/b%20c.txt" });
		expect(none.body).toEqual({ rest: "" });
	});

	test("the rest of a path with text after it", async () => {
		const result = await client.get("/files{+rest}/meta.json", {
			params: { rest: "/a/b%20c.txt" },
		});
		const none = await client.get("/files{+rest}/meta.json", {
			params: { rest: "" },
		});

		expect(result.body).toEqual({ meta: "/a/b%20c.txt" });
		expect(none.body).toEqual({ meta: "" });
	});

	test("several parameters in one segment", async () => {
		const result = await client.get("/map/{lat}-{lng}", {
			params: { lat: "41.0", lng: "29.0" },
		});

		expect(result.body).toEqual({ lat: "41.0", lng: "29.0" });
	});

	test("a route for every method can be called with each", async () => {
		const got = await client.get("/any");
		const posted = await client.post("/any");

		expect(got.body).toEqual({ method: "GET" });
		expect(posted.body).toEqual({ method: "POST" });
	});

	test("a HEAD is answered by the route of a GET, and has no body", async () => {
		const result = await client.head("/articles/{slug}", {
			params: { slug: "first" },
		});

		expect(sent.at(-1)!.init.method).toBe("HEAD");
		expect(result.status).toBe(200);
		if (result.status === 200 || result.status === 404) {
			// The response says the type of the body that a GET would get.
			expectTypeOf(result.contentType).toEqualTypeOf<"application/json">();
			expectTypeOf(result.body).toBeUndefined();
		} else {
			expectTypeOf(result.body).toBeUnknown();
		}
		expect(result.contentType).toBe("application/json");
		expect(result.body).toBeUndefined();
		expect(result.response.headers.get("content-length")).toBe(
			String(JSON.stringify({ article: { slug: "first" } }).length),
		);

		const missing = await client.head("/articles/{slug}", {
			params: { slug: "missing" },
		});
		expect(missing.status).toBe(404);
		expect(missing.body).toBeUndefined();
	});

	test("nothing reads the answer to a HEAD, a reader neither", async () => {
		let read = 0;
		const options = {
			baseUrl,
			readers: { "text/plain": () => ++read },
		};
		const reading = createClient<typeof api, typeof options>(options);

		const got = await reading.get("/hello");
		if (got.status === 200) expectTypeOf(got.body).toBeNumber();
		const head = await reading.head("/hello");
		if (head.status === 200) expectTypeOf(head.body).toBeUndefined();

		expect(got.body).toBe(1);
		expect(head.body).toBeUndefined();
		expect(read).toBe(1);
	});

	test("a HEAD goes to the route for HEAD of a path that has one", async () => {
		const result = await client.head("/export");

		// What the GET route of the path answers is not in the type.
		expectTypeOf(result.status).toEqualTypeOf<
			Awaited<ReturnType<typeof client.delete<"/articles/{slug}">>>["status"]
		>();
		expect(result.status).toBe(204);
		expect(result.response.headers.get("x-rows")).toBe("1");
		expect(result.body).toBeUndefined();
	});

	test("a HEAD and an OPTIONS can be sent to a route for every method", async () => {
		const head = await client.head("/any");
		const options = await client.options("/any");

		expect(head.status).toBe(200);
		expect(head.body).toBeUndefined();
		if (options.status === 200) {
			expectTypeOf(options.body).toEqualTypeOf<{ method: string }>();
		}
		expect(options.body).toEqual({ method: "OPTIONS" });
	});

	test("a route for OPTIONS is called as any other", async () => {
		const result = await client.options("/hello");

		if (result.status === 204) expectTypeOf(result.body).toBeUndefined();
		expect(result.status).toBe(204);
		expect(result.response.headers.get("allow")).toBe("GET, HEAD, OPTIONS");
	});

	test("a route for a method of its own is called with the method as a string", async () => {
		const result = await client.request("PURGE", "/articles/{slug}", {
			params: { slug: "first" },
		});

		expect(sent.at(-1)!.init.method).toBe("PURGE");
		if (result.status === 200) {
			expectTypeOf(result.body).toEqualTypeOf<{ purged: string }>();
		} else {
			expectTypeOf(result.body).toBeUnknown();
		}
		expect(result.body).toEqual({ purged: "first" });
	});

	test("a method as a string calls what its function calls", async () => {
		const got = await client.request("GET", "/articles/{slug}", {
			params: { slug: "first" },
		});
		expectTypeOf(got).toEqualTypeOf<
			Awaited<ReturnType<typeof client.get<"/articles/{slug}">>>
		>();
		expect(got.body).toEqual({ article: { slug: "first" } });

		const posted = await client.request("POST", "/articles", {
			body: { title: "As a string" },
		});
		if (posted.status === 201) {
			expectTypeOf(posted.body).toEqualTypeOf<{ article: Article }>();
		}
		expect(posted.status).toBe(201);

		const head = await client.request("HEAD", "/hello");
		expectTypeOf(head).toEqualTypeOf<
			Awaited<ReturnType<typeof client.head<"/hello">>>
		>();
		expect(head.body).toBeUndefined();
		expect(head.response.headers.get("content-length")).toBe("5");

		// A method that is known only when the program runs.
		const method = "DELETE" as "GET" | "DELETE";
		const either = await client.request(method, "/articles/{slug}", {
			params: { slug: "first" },
		});
		expect(either.status).toBe(204);

		// Never called: the types alone are looked at.
		const calls = () => [
			// @ts-expect-error No route has this method.
			client.request("TRACE", "/hello"),
			// @ts-expect-error The route is not for this method.
			client.request("PURGE", "/hello"),
			// @ts-expect-error The pattern has a parameter.
			client.request("PURGE", "/articles/{slug}"),
			// @ts-expect-error The route needs a body.
			client.request("POST", "/articles"),
			// @ts-expect-error No route answers a GET or a HEAD there.
			client.head("/nothing"),
			// @ts-expect-error A HEAD has the parameters of the GET.
			client.head("/articles/{slug}"),
			// @ts-expect-error The path has no route for OPTIONS.
			client.options("/page"),
		];
		void calls;
	});

	test("an error of the server is a response that the type does not have", async () => {
		const result = await client.get("/broken");

		expectTypeOf(result.body).toBeUnknown();
		expect(result.status).toBe(500);
		// The 500 of the framework has no body.
		expect(result.body).toBeUndefined();
		expect(result.response.status).toBe(500);
	});

	test("a path that no route has is one too", async () => {
		const other = createClient<typeof api>({ baseUrl: `${baseUrl}/nowhere` });
		const result = await other.get("/hello");

		expect(result.status).toBe(404);
		expect(result.body).toBeUndefined();
	});

	test("a table of the app's calls with a name gives the same client", async () => {
		const named = createClient<Api>({ baseUrl });

		const result = await named.post("/articles", { body: { title: "Named" } });
		if (result.status === 201) {
			expectTypeOf(result.body).toEqualTypeOf<{ article: Article }>();
		} else if (result.status === 422) {
			expectTypeOf(result.body).toBeUndefined();
		} else {
			expectTypeOf(result.body).toBeUnknown();
		}
		expect(result.body).toEqual({ article: { title: "Named", tags: [] } });

		expectTypeOf(named.get).toEqualTypeOf(client.get);
		expectTypeOf(named.delete).toEqualTypeOf(client.delete);
		// Never called: the types alone are looked at.
		const calls = () => [
			// @ts-expect-error No such route.
			named.get("/nothing"),
			// @ts-expect-error The route needs a body.
			named.post("/articles"),
			// @ts-expect-error The route is not for this method.
			named.put("/any/other"),
		];
		void calls;
	});

	test("the table has a route for every method under each", () => {
		expectTypeOf<Extract<keyof Api, `${string} /any`>>().toEqualTypeOf<
			| "GET /any"
			| "POST /any"
			| "PUT /any"
			| "PATCH /any"
			| "DELETE /any"
			| "HEAD /any"
			| "OPTIONS /any"
		>();
		expectTypeOf<Api["DELETE /articles/{slug}"]["args"]>().toEqualTypeOf<
			[options: CallOptions<"/articles/{slug}", {}>]
		>();
		expectTypeOf<Api["GET /hello"]["args"]>().toEqualTypeOf<
			[options?: CallOptions<"/hello", {}>]
		>();
	});

	test("a pattern that the app does not have is a type error", () => {
		// Never called: the types alone are looked at.
		const calls = () => [
			// @ts-expect-error No such route.
			client.get("/nothing"),
			// @ts-expect-error The route is not for this method.
			client.post("/hello"),
			// @ts-expect-error The pattern has a parameter.
			client.get("/articles/{slug}"),
			// @ts-expect-error The route has no parameter of this name.
			client.get("/articles/{slug}", { params: { id: "a" } }),
			// @ts-expect-error The route takes no body.
			client.get("/hello", { body: { a: 1 } }),
			// @ts-expect-error The route needs a body.
			client.post("/articles"),
		];
		void calls;
	});

	test.each([
		["a missing parameter", {}, 'needs the parameter "slug"'],
		["an empty parameter", { slug: "" }, "cannot be empty"],
		["a segment of dots", { slug: ".." }, 'has a "." or ".." segment'],
		["a segment of one dot", { slug: "." }, 'has a "." or ".." segment'],
	])("%s is refused before anything is sent", async (_, params, message) => {
		const before = sent.length;

		await expect(
			client.get("/articles/{slug}", {
				params: params as { slug: string },
			}),
		).rejects.toThrow(message);
		expect(sent.length).toBe(before);
	});

	test("a rest that is not a path, or has dots, is refused", async () => {
		await expect(
			client.get("/files{+rest}", { params: { rest: "a" } }),
		).rejects.toThrow("start with a slash");
		await expect(
			client.get("/files{+rest}", { params: { rest: "/a/%2E%2e/b" } }),
		).rejects.toThrow('has a "." or ".." segment');
	});

	test("a request that gets no response rejects", async () => {
		const nowhere = createClient<typeof api>({
			fetch: () => Promise.reject(new TypeError("fetch failed")),
		});

		await expect(nowhere.get("/hello")).rejects.toThrow("fetch failed");
	});
});

describe("a codec whose type does not say whether it reads", () => {
	test("gives a body that may be undefined", () => {
		const byHand: Codec<"application/problem+json"> = {
			contentType: "application/problem+json",
			decode: () => ({ title: "Read" }),
		};
		const options = { codecs: [byHand] } satisfies ClientOptions;
		const client = createClient<typeof api, typeof options>(options);

		// Never called: the types alone are looked at.
		const calls = async () => {
			const refused = await client.get("/refused");
			if (refused.status === 403) {
				expectTypeOf(refused.body).toEqualTypeOf<
					{ title: string } | undefined
				>();
			}
		};
		void calls;
	});
});

describe("jsonCodec()", () => {
	test("writes and reads JSON under the content type that it is given", () => {
		const codec = jsonCodec("application/merge-patch+json");

		expectTypeOf(
			codec.contentType,
		).toEqualTypeOf<"application/merge-patch+json">();
		const written = codec.encode({ title: "żółć", tags: null });
		expect(written).toBe('{"title":"żółć","tags":null}');
		expect(codec.decode(new TextEncoder().encode(written as string))).toEqual({
			title: "żółć",
			tags: null,
		});
	});
});
