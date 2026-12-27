import { bartok, chain, empty, fail, type StandardSchema } from "bartokjs";
import { createFetchHandler } from "bartokjs/fetch";
import { parse, stringify } from "devalue";
import { describe, expect, expectTypeOf, test, vi } from "vitest";
import {
	callKey,
	type CallOptions,
	type ServerMutation,
	type ServerQuery,
} from "./call.ts";
import { redirect, refused } from "./outcome.ts";
import { refusal } from "./refusal.ts";
import {
	entering,
	first,
	mutations,
	queries,
	type CallsOptions,
} from "./pages.ts";
import { FORMS_EXPORT } from "./server-form.ts";
import { serverMutation, serverQuery } from "./server-call.ts";

// An app of mutations, asked without a server. What was reported is kept.
function app(...groups: (CallsOptions & { queries?: true })[]) {
	const reported: unknown[] = [];
	let routes: any = bartok();
	for (const { queries: asked, ...options } of groups) {
		routes = routes.use(asked ? queries(options) : mutations(options));
	}
	const handle = createFetchHandler(
		routes.createHandler({
			onUnhandledError: (error: unknown) => void reported.push(error),
		}),
	);

	return {
		reported,
		// As the browser calls: with a value as devalue writes it, or nothing.
		call: (path: string, ...input: [unknown?]) =>
			handle(
				new Request("http://localhost" + path, {
					method: "POST",
					...(input.length > 0 && {
						body: stringify(input[0]),
						headers: { "content-type": "application/vnd.devalue+json" },
					}),
				}),
			),
		send: (path: string, init: RequestInit) =>
			handle(new Request("http://localhost" + path, init)),
	};
}

// What the plugin does to a module with mutations: names them, and
// exports them by their names.
function named(
	given: Record<string, ServerMutation<any, any> | ServerQuery<any, any>>,
) {
	for (const [id, made] of Object.entries(given)) {
		(made as unknown as { id: string }).id = id;
	}

	const module = { [FORMS_EXPORT]: given };
	return Object.fromEntries(
		Object.keys(given).map((id) => [id, () => Promise.resolve(module)]),
	);
}

// The address of a function for a page with these parameters, as the browser
// makes it.
const fn = (path: string, params?: Record<string, unknown>, input = "") => {
	const query = new URLSearchParams({
		...(input && { _input: input }),
		...(params && { _params: JSON.stringify(params) }),
	});
	return `/_app/fn/${path}` + (query.size > 0 ? "?" + query : "");
};

const said = async (response: Response) => parse(await response.text());

// A schema that takes a name that is there.
const Rename: StandardSchema<{ name: string }, { name: string; at: Date }> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate(value) {
			const name = (value as { name?: unknown } | undefined)?.name;
			return typeof name === "string" && name !== ""
				? { value: { name, at: new Date(0) } }
				: { issues: [{ message: "A name is needed", path: ["name"] }] };
		},
	},
};

describe("a mutation", () => {
	test("is called with what its schema made of what was sent", async () => {
		const names: unknown[] = [];
		const rename = serverMutation(Rename, (_ctx: object, input) => {
			names.push(input);
			return { renamed: input.name, when: input.at, tags: new Set(["a"]) };
		});
		const { call } = app({ prefix: "/", load: named({ r1: rename }) });

		const response = await call(fn("r1"), { name: "Ada" });
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("application/json");
		// What JSON has no notation for comes back as it was.
		expect(await said(response)).toEqual({
			pages: "dev",
			ok: true,
			data: { renamed: "Ada", when: new Date(0), tags: new Set(["a"]) },
		});
		expect(names).toEqual([{ name: "Ada", at: new Date(0) }]);
	});

	test("does not run for what its schema does not take", async () => {
		let ran = false;
		const rename = serverMutation(Rename, () => {
			ran = true;
		});
		const { call } = app({ prefix: "/", load: named({ r1: rename }) });

		const response = await call(fn("r1"), { name: "" });
		expect(response.status).toBe(422);
		expect(await said(response)).toEqual({
			pages: "dev",
			ok: false,
			status: 422,
			issues: [{ message: "A name is needed", path: ["name"] }],
		});

		// Called with nothing: the schema is asked about that too.
		expect((await call(fn("r1"))).status).toBe(422);
		expect(ran).toBe(false);
	});

	test("is told from its schema where that is a function, and a query is too", async () => {
		// As a schema of ArkType is.
		const callable = Object.assign(() => "not the handler", Rename);
		const load = named({
			r1: serverMutation(callable, (_ctx, input) => input.name),
		});
		const asked = named({
			q1: serverQuery(callable, (_ctx, input) => input.name),
		});
		const { call } = app(
			{ prefix: "/", load },
			{ prefix: "/", load: asked, queries: true },
		);

		for (const path of [fn("r1"), fn("q1/key.json")]) {
			expect(await said(await call(path, { name: "Ada" }))).toMatchObject({
				ok: true,
				data: "Ada",
			});
			expect((await call(path, { name: "" })).status).toBe(422);
		}
	});

	test("without a schema is given nothing, and reads nothing", async () => {
		const given: unknown[][] = [];
		const signOut = serverMutation((...args: unknown[]) => {
			given.push(args.slice(1));
		});
		const { call } = app({ prefix: "/", load: named({ s1: signOut }) });

		const response = await call(fn("s1"), { anything: true });
		expect(response.status).toBe(200);
		// A function that returns nothing gives nothing.
		expect(await said(response)).toEqual({ pages: "dev", ok: true });
		expect(given).toEqual([[undefined]]);
	});

	test("that refuses says so, with its status and its data", async () => {
		const rename = serverMutation(Rename, (_ctx: object, input) =>
			input.name === "taken"
				? refused(409, { name: "Somebody has that name" })
				: { ok: true },
		);
		const { call } = app({ prefix: "/", load: named({ r1: rename }) });

		const response = await call(fn("r1"), { name: "taken" });
		expect(response.status).toBe(409);
		expect(await said(response)).toEqual({
			pages: "dev",
			ok: false,
			status: 409,
			data: { name: "Somebody has that name" },
		});
	});

	test("that refuses with a response says the same", async () => {
		const rename = serverMutation(Rename, (_ctx: object, input) =>
			input.name === "taken"
				? refusal(409, { name: "Somebody has that name" })
				: { ok: true },
		);
		const { call } = app({ prefix: "/", load: named({ r1: rename }) });

		const response = await call(fn("r1"), { name: "taken" });
		expect(response.status).toBe(409);
		expect(await said(response)).toEqual({
			pages: "dev",
			ok: false,
			status: 409,
			data: { name: "Somebody has that name" },
		});
	});

	test("that fails with a name says the name", async () => {
		const rename = serverMutation((ctx: any) =>
			fail(ctx, "tooManyRequests", 429, { retryAfter: 3 }),
		);
		const { call } = app({ prefix: "/", load: named({ r1: rename }) });

		const response = await call(fn("r1"));
		expect(response.status).toBe(429);
		expect(await said(response)).toEqual({
			pages: "dev",
			ok: false,
			status: 429,
			data: { name: "tooManyRequests", details: { retryAfter: 3 } },
		});
	});

	test("that throws is a 500, and what it threw is reported", async () => {
		const boom = new Error("boom");
		const rename = serverMutation(() => {
			throw boom;
		});
		const { call, reported } = app({
			prefix: "/",
			load: named({ r1: rename }),
		});

		const response = await call(fn("r1"));
		expect(response.status).toBe(500);
		expect(await said(response)).toEqual({
			pages: "dev",
			ok: false,
			status: 500,
		});
		expect(reported).toEqual([boom]);
	});

	test("that throws tells the browser what, in development", async () => {
		vi.stubEnv("BARTOK_PAGES_DEV", "true");
		try {
			const boom = new Error("boom");
			const rename = serverMutation(() => {
				throw boom;
			});
			const { call } = app({ prefix: "/", load: named({ r1: rename }) });

			expect(await said(await call(fn("r1")))).toEqual({
				pages: "dev",
				ok: false,
				status: 500,
				thrown: { message: "boom", stack: boom.stack },
			});
		} finally {
			vi.unstubAllEnvs();
		}
	});

	test("that redirects says where to in the body", async () => {
		const leave = serverMutation(() => redirect("/bye", { status: 303 }));
		const own = serverMutation(() =>
			empty({ status: 302, headers: { location: "/gone", "x-kept": "1" } }),
		);
		const { call } = app({ prefix: "/", load: named({ l1: leave, o1: own }) });

		const response = await call(fn("l1"));
		expect(response.status).toBe(200);
		expect(await said(response)).toEqual({
			pages: "dev",
			redirect: "/bye",
			status: 303,
		});

		// A response of its own that redirects, the same.
		const other = await call(fn("o1"));
		expect(other.status).toBe(200);
		expect(other.headers.get("x-kept")).toBe("1");
		expect(await said(other)).toEqual({
			pages: "dev",
			redirect: "/gone",
			status: 302,
		});
	});

	test("is asked with a POST, of what devalue wrote", async () => {
		const rename = serverMutation(Rename, () => ({}));
		const { send } = app({ prefix: "/", load: named({ r1: rename }) });

		expect((await send(fn("r1"), {})).status).toBe(405);

		// What a form of another site can send is not read.
		const form = await send(fn("r1"), {
			method: "POST",
			body: '[{"name":1},"Ada"]',
			headers: { "content-type": "text/plain" },
		});
		expect(form.status).toBe(415);
		expect(await said(form)).toEqual({
			pages: "dev",
			ok: false,
			status: 415,
			data: {
				name: "unsupportedMediaType",
				details: {
					accepted: ["application/vnd.devalue+json", "application/json"],
				},
			},
		});

		// What the browser's half sent before, and a tab of an earlier
		// deploy still does. With parameters, and in any case.
		for (const type of [
			"application/json",
			"application/json; charset=utf-8",
			"Application/Vnd.Devalue+JSON; charset=utf-8",
		]) {
			const earlier = await send(fn("r1"), {
				method: "POST",
				body: '[{"name":1},"Ada"]',
				headers: { "content-type": type },
			});
			expect(earlier.status, type).toBe(200);
		}

		const broken = await send(fn("r1"), {
			method: "POST",
			body: "{nothing",
			headers: { "content-type": "application/json" },
		});
		expect(broken.status).toBe(400);
		expect((await said(broken)).data.name).toBe("invalidBody");

		const large = await send(fn("r1"), {
			method: "POST",
			body: stringify({ name: "a".repeat(1024 * 1024) }),
			headers: { "content-type": "application/json" },
		});
		expect(large.status).toBe(413);
		expect((await said(large)).data.name).toBe("payloadTooLarge");
	});

	test("that the module does not have is not found", async () => {
		const rename = serverMutation(() => ({}));
		const module = { [FORMS_EXPORT]: { r1: rename } };
		const { call } = app({
			prefix: "/",
			load: {
				r1: () => Promise.resolve(module),
				// The written routes are of another day than the module.
				gone: () => Promise.resolve(module),
				// A server form of that name is no mutation.
				form: () =>
					Promise.resolve({
						[FORMS_EXPORT]: { form: { id: "form", handler: () => ({}) } },
					}),
				// And neither is a query.
				asked: () =>
					Promise.resolve({
						[FORMS_EXPORT]: { asked: serverQuery(() => ({})) },
					}),
			},
		});

		expect((await call(fn("r1"))).status).toBe(200);
		expect((await call(fn("gone"))).status).toBe(404);
		expect((await call(fn("form"))).status).toBe(404);
		expect((await call(fn("asked"))).status).toBe(404);
		expect((await call(fn("other"))).status).toBe(404);
	});

	test("is not to be called on the server", () => {
		const rename = serverMutation(Rename, () => ({}));
		expect(() => rename({ name: "Ada" })).toThrow(/called on the server/);
		// Nor for the page at an address.
		expect(() => rename.at("/orgs/acme")).toThrow(/called on the server/);
	});
});

describe("a query", () => {
	// A schema that takes a text to look for.
	const Search: StandardSchema<{ text: string }> = {
		"~standard": {
			version: 1,
			vendor: "test",
			validate(value) {
				const text = (value as { text?: unknown } | undefined)?.text;
				return typeof text === "string"
					? { value: { text } }
					: { issues: [{ message: "A text is needed", path: ["text"] }] };
			},
		},
	};

	function search() {
		const asked: unknown[] = [];
		const find = serverQuery(Search, (ctx: any, input) => {
			asked.push([ctx.params.org, input.text]);
			return input.text === "nothing"
				? refused(404, "Nothing found")
				: { found: [input.text], since: new Date(0) };
		});
		const now = serverQuery(() => "now");

		return {
			asked,
			...app({
				queries: true,
				prefix: "/orgs/{org}",
				chain: chain().derive(
					"locals",
					first(0, (ctx: any) =>
						ctx.params.org === "closed" ? refused(403, "Closed") : {},
					),
				),
				load: named({ f1: find, n1: now }),
			}),
		};
	}

	const at = (id: string, input?: unknown, org = "acme") => {
		const text = input === undefined ? "" : stringify(input);
		return fn(`${id}/${callKey(text)}.json`, { org }, text);
	};

	test("is asked with a GET, with what it is called with in the address", async () => {
		const { send, asked } = search();

		const response = await send(at("f1", { text: "ada" }), {});
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("application/json");
		expect(await said(response)).toEqual({
			pages: "dev",
			ok: true,
			data: { found: ["ada"], since: new Date(0) },
		});
		expect(asked).toEqual([["acme", "ada"]]);

		// Without a schema it takes nothing, and reads nothing.
		const other = await send(at("n1") + "&_input=%5Bnothing", {});
		expect(await said(other)).toEqual({ pages: "dev", ok: true, data: "now" });
	});

	test("does not read the name that its path ends with", async () => {
		const { send, asked } = search();
		const text = stringify({ text: "ada" });

		const response = await send(
			fn("f1/anything.json", { org: "acme" }, text),
			{},
		);
		expect(response.status).toBe(200);
		expect(asked).toEqual([["acme", "ada"]]);

		// It is a part of the path all the same.
		expect((await send(fn("f1", { org: "acme" }), {})).status).toBe(404);
		expect((await send(fn("f1/x", { org: "acme" }), {})).status).toBe(404);
	});

	test("takes what would make too long an address as a POST", async () => {
		const { call, asked } = search();

		const response = await call(fn("f1/long.json", { org: "acme" }), {
			text: "long",
		});
		expect(response.status).toBe(200);
		expect((await said(response)).data.found).toEqual(["long"]);
		expect(asked).toEqual([["acme", "long"]]);
	});

	test("says what the schema found, what it refused with, and what a layout did", async () => {
		const { send, asked } = search();

		const wrong = await send(at("f1", { text: 1 }), {});
		expect(wrong.status).toBe(422);
		expect((await said(wrong)).issues).toEqual([
			{ message: "A text is needed", path: ["text"] },
		]);
		// Called with nothing: the schema is asked about that too.
		expect((await send(at("f1"), {})).status).toBe(422);

		const broken = await send(at("f1") + "&_input=%7Bnothing", {});
		expect(broken.status).toBe(400);
		expect((await said(broken)).data.name).toBe("invalidBody");

		const none = await send(at("f1", { text: "nothing" }), {});
		expect(none.status).toBe(404);
		expect(await said(none)).toEqual({
			pages: "dev",
			ok: false,
			status: 404,
			data: "Nothing found",
		});

		const closed = await send(at("f1", { text: "ada" }, "closed"), {});
		expect(closed.status).toBe(403);
		expect((await said(closed)).data).toBe("Closed");
		expect(asked).toEqual([["acme", "nothing"]]);
	});

	test("is no mutation: a mutation of its name is not found at its path", async () => {
		const rename = serverMutation(() => ({}));
		const { send } = app({
			queries: true,
			prefix: "/",
			load: named({ r1: rename }),
		});

		expect((await send(fn(`r1/${callKey("")}.json`), {})).status).toBe(404);
	});

	test("is not to be called on the server", () => {
		const find = serverQuery(Search, () => ({}));
		expect(() => find({ text: "ada" })).toThrow(
			/A query was called on the server/,
		);
		expect(() => find.at("/orgs/acme")).toThrow(
			/A query was called on the server/,
		);
	});

	test("has the type of what it takes and gives", () => {
		const find = serverQuery(Search, (_ctx: object, input) => {
			expectTypeOf(input).toEqualTypeOf<{ text: string }>();
			return input.text === "" ? refused(404) : [input.text];
		});
		expectTypeOf(find).toEqualTypeOf<ServerQuery<{ text: string }, string[]>>();
		expectTypeOf(find).parameters.toEqualTypeOf<
			[input: { text: string }, options?: CallOptions]
		>();
		expectTypeOf(find).returns.toEqualTypeOf<Promise<string[]>>();

		const now = serverQuery(() => 1);
		expectTypeOf(now).toEqualTypeOf<ServerQuery<undefined, number>>();
		// No mutation is a query, to somebody who takes one of the two.
		expectTypeOf(now).not.toEqualTypeOf<ServerMutation<undefined, number>>();
	});
});

describe("a mutation behind layouts", () => {
	// A folder of an organisation: a hook that knows who asks, and a
	// before-load that lets members in.
	function org(member: (ctx: any) => unknown) {
		const seen: unknown[] = [];
		const rename = serverMutation(Rename, (ctx: any, input) => {
			seen.push([ctx.params.org, ctx.user, ctx.locals.role, input.name]);
			return { org: ctx.params.org };
		});

		return {
			seen,
			...app({
				prefix: "/orgs/{org}",
				chain: chain()
					.derive("user", (ctx: any) => ctx.request.headers.get("x-user"))
					.derive("locals", first(0, member)),
				load: named({ r1: rename }),
			}),
		};
	}

	test("has their context, with the parameters of its path", async () => {
		const { send, seen } = org(() => ({ role: "owner" }));

		const response = await send(fn("r1", { org: "a/b" }), {
			method: "POST",
			body: stringify({ name: "Ada" }),
			headers: { "content-type": "application/json", "x-user": "ada" },
		});
		expect(await said(response)).toEqual({
			pages: "dev",
			ok: true,
			data: { org: "a/b" },
		});
		expect(seen).toEqual([["a/b", "ada", "owner", "Ada"]]);
	});

	test("is at one address, which says nothing of where it is", async () => {
		const { call, seen } = org(() => ({ role: "owner" }));
		const response = await call(
			"/_app/fn/r1?_params=%7B%22org%22:%22acme%22%7D",
			{
				name: "Ada",
			},
		);
		expect(response.status).toBe(200);
		expect(seen).toHaveLength(1);

		for (const path of ["/_app/fn/orgs/acme/r1", "/_app/fn/dev/r1"]) {
			expect((await call(path, { name: "Ada" })).status).toBe(404);
		}
	});

	test("has the parameters of its folder alone, whatever else was sent", async () => {
		const params: unknown[] = [];
		const peek = serverMutation((ctx: any) => void params.push(ctx.params));
		const { call } = app(
			{ prefix: "/orgs/{org}/{team}-team", load: named({ p1: peek }) },
			{ prefix: "/admin", load: named({ p2: serverMutation(peekAll) }) },
		);
		function peekAll(ctx: any) {
			params.push(ctx.params);
		}

		await call(fn("p1", { more: "1", team: "é", org: "a/b c", build: "x" }));
		await call(fn("p2", { org: "acme" }));
		await call(fn("p2"));
		expect(params).toEqual([{ org: "a/b c", team: "é" }, {}, {}]);
	});

	test("is refused before anything runs for parameters that no page has", async () => {
		const ran: unknown[] = [];
		const { call, seen } = org((ctx) => {
			ran.push(ctx.params);
			return {};
		});

		for (const params of [
			undefined,
			{},
			{ team: "acme" },
			{ org: "" },
			{ org: "." },
			{ org: ".." },
			{ org: "\ud800" },
			{ org: 1 },
			{ org: null },
			{ org: ["acme"] },
		]) {
			const response = await call(fn("r1", params), { name: "Ada" });
			expect(response.status).toBe(400);
			expect(await said(response)).toEqual({
				pages: "dev",
				ok: false,
				status: 400,
			});
		}
		for (const text of ["", "acme", "null", "[]", '"acme"', "%7B"]) {
			const path = fn("r1") + "?_params=" + text;
			expect((await call(path, { name: "Ada" })).status).toBe(400);
		}
		// What every object has is not what was sent.
		const inherited = app({
			prefix: "/{constructor}",
			load: named({ c1: serverMutation(() => ran.push("c1")) }),
		});
		expect((await inherited.call(fn("c1", {}))).status).toBe(400);

		expect(ran).toEqual([]);
		expect(seen).toEqual([]);
	});

	test("has the rest of a path as a page has it", async () => {
		const seen: string[] = [];
		const load = () => ({
			d1: serverMutation((ctx: any) => void seen.push(ctx.params.rest)),
		});
		const { call } = app({ prefix: "/docs{+rest}", load: named(load()) });
		const send = async (rest: string) =>
			(await call(fn("d1", { rest }))).status;

		for (const rest of ["", "/", "/a%20b/c", "/a/b/", "/%41/é", "/a//b"]) {
			expect(await send(rest)).toBe(200);
		}
		expect(seen).toEqual(["", "", "/a%20b/c", "/a/b", "/A/%C3%A9", "/a//b"]);

		for (const rest of [
			"a",
			"/..",
			"/a/../b",
			"/a/%2e%2E/b",
			"/.",
			"/a?b",
			"/a#b",
			"/a b",
			"/a\\b",
			"/\ud800",
		]) {
			expect(await send(rest)).toBe(400);
		}
		expect(seen).toHaveLength(6);
	});

	test("does not run where a before-load refuses or redirects", async () => {
		const refusing = org(() => refused(403, { why: "no member" }));
		const response = await refusing.call(fn("r1", { org: "acme" }), {
			name: "Ada",
		});
		expect(response.status).toBe(403);
		expect(await said(response)).toEqual({
			pages: "dev",
			ok: false,
			status: 403,
			data: { why: "no member" },
		});
		expect(refusing.seen).toEqual([]);

		const redirecting = org(() => redirect("/sign-in"));
		const sent = await redirecting.call(fn("r1", { org: "acme" }), {
			name: "Ada",
		});
		expect(sent.status).toBe(200);
		expect(await said(sent)).toEqual({
			pages: "dev",
			redirect: "/sign-in",
			status: 302,
		});
		expect(redirecting.seen).toEqual([]);
	});

	test("does not run where a before-load throws, which is reported", async () => {
		const boom = new Error("boom");
		const { call, reported, seen } = org(() => {
			throw boom;
		});

		const response = await call(fn("r1", { org: "acme" }), { name: "Ada" });
		expect(response.status).toBe(500);
		expect(await said(response)).toEqual({
			pages: "dev",
			ok: false,
			status: 500,
		});
		expect(reported).toEqual([boom]);
		expect(seen).toEqual([]);
	});

	test("tells the browser what a before-load threw, in development", async () => {
		vi.stubEnv("BARTOK_PAGES_DEV", "true");
		try {
			const boom = new Error("boom");
			const { call } = org(() => {
				throw boom;
			});

			expect(
				await said(await call(fn("r1", { org: "acme" }), { name: "Ada" })),
			).toEqual({
				pages: "dev",
				ok: false,
				status: 500,
				thrown: { message: "boom", stack: boom.stack },
			});
		} finally {
			vi.unstubAllEnvs();
		}
	});

	test("is refused by a hook that fails with a name, with its headers", async () => {
		let ran = false;
		const rename = serverMutation(() => {
			ran = true;
		});
		const { call } = app({
			prefix: "/admin",
			chain: chain()
				.beforeHandler(entering(1))
				.beforeHandler((ctx) => {
					const response = fail(ctx, "unauthorized", 401, { realm: "admin" });
					response.headers.set("www-authenticate", "Basic");
					return response;
				}),
			load: named({ r1: rename }),
		});

		const response = await call(fn("r1"));
		expect(response.status).toBe(401);
		expect(response.headers.get("www-authenticate")).toBe("Basic");
		expect(await said(response)).toEqual({
			pages: "dev",
			ok: false,
			status: 401,
			data: { name: "unauthorized", details: { realm: "admin" } },
		});
		expect(ran).toBe(false);
	});

	test("is refused by a hook that refuses, with its data and its headers", async () => {
		let ran = false;
		const rename = serverMutation(() => {
			ran = true;
		});
		const { call } = app({
			prefix: "/admin",
			chain: chain()
				.beforeHandler(entering(1))
				.beforeHandler(() =>
					refusal(
						401,
						{ reason: "signedOut" },
						{ "www-authenticate": "Basic" },
					),
				),
			load: named({ r1: rename }),
		});

		const response = await call(fn("r1"));
		expect(response.status).toBe(401);
		expect(response.headers.get("www-authenticate")).toBe("Basic");
		expect(await said(response)).toEqual({
			pages: "dev",
			ok: false,
			status: 401,
			data: { reason: "signedOut" },
		});
		expect(ran).toBe(false);
	});

	test("is answered by a hook that redirects, in the body", async () => {
		const rename = serverMutation(() => ({}));
		const { call } = app({
			prefix: "/",
			chain: chain().beforeHandler(() =>
				empty({ status: 307, headers: { location: "/sign-in" } }),
			),
			load: named({ r1: rename }),
		});

		const response = await call(fn("r1"));
		expect(response.status).toBe(200);
		expect(await said(response)).toEqual({
			pages: "dev",
			redirect: "/sign-in",
			status: 307,
		});
	});
});

describe("the type of a mutation", () => {
	test("takes what the schema takes and gives what the function returns", () => {
		const rename = serverMutation(Rename, (_ctx: object, input) => {
			expectTypeOf(input).toEqualTypeOf<{ name: string; at: Date }>();
			return input.name === "taken"
				? refused(409, "taken")
				: input.name === "away"
					? redirect("/away")
					: { renamed: input.name };
		});

		expectTypeOf(rename).toEqualTypeOf<
			ServerMutation<{ name: string }, { renamed: string }>
		>();
		expectTypeOf(rename).parameters.toEqualTypeOf<
			[input: { name: string }, options?: CallOptions]
		>();
		expectTypeOf(rename).returns.toEqualTypeOf<Promise<{ renamed: string }>>();
	});

	test("takes nothing without a schema, and may give nothing", () => {
		const signOut = serverMutation(async () => {});

		expectTypeOf(signOut).toEqualTypeOf<ServerMutation<undefined, void>>();
		expectTypeOf(signOut).parameters.toEqualTypeOf<
			[input?: undefined, options?: CallOptions]
		>();
		expectTypeOf(signOut).returns.toEqualTypeOf<Promise<void>>();
	});
});

describe("the options of a mutation and of a query", () => {
	test("are after the handler, with a schema or without", async () => {
		const options = { keepUntil: "2027-01-31" };
		const plain = serverMutation(() => "plain", options);
		expectTypeOf(plain).toEqualTypeOf<ServerMutation<undefined, string>>();
		const schema: StandardSchema<{ text: string }, { text: string }> = {
			"~standard": {
				version: 1,
				vendor: "test",
				validate: (value) => ({ value: value as { text: string } }),
			},
		};
		const query = serverQuery(schema, (_ctx, input) => input.text, options);
		expectTypeOf(query).toEqualTypeOf<ServerQuery<{ text: string }, string>>();

		const { call } = app({
			prefix: "/",
			load: {
				plain: () => Promise.resolve({ [FORMS_EXPORT]: { plain } }),
			},
		});
		const answer = await call(fn("plain"));
		expect(parse(await answer.text())).toEqual({
			pages: "dev",
			ok: true,
			data: "plain",
		});
	});
});
