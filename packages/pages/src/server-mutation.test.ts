import { bartok, chain, empty, fail, type StandardSchema } from "bartokjs";
import { createFetchHandler } from "bartokjs/fetch";
import { parse, stringify } from "devalue";
import { describe, expect, expectTypeOf, test } from "vitest";
import type { CallOptions, ServerMutation } from "./call.ts";
import { redirect, refused } from "./outcome.ts";
import { entering, first, mutations, type MutationsOptions } from "./pages.ts";
import { FORMS_EXPORT } from "./server-form.ts";
import { serverMutation } from "./server-mutation.ts";

// An app of mutations, asked without a server. What was reported is kept.
function app(...groups: MutationsOptions[]) {
	const reported: unknown[] = [];
	let routes: any = bartok();
	for (const options of groups) routes = routes.use(mutations(options));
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
						headers: { "content-type": "application/json" },
					}),
				}),
			),
		send: (path: string, init: RequestInit) =>
			handle(new Request("http://localhost" + path, init)),
	};
}

// What the plugin does to a module with mutations: names them, and
// exports them by their names.
function named(given: Record<string, ServerMutation<any, any>>) {
	for (const [id, made] of Object.entries(given)) {
		(made as unknown as { id: string }).id = id;
	}

	const module = { [FORMS_EXPORT]: given };
	return Object.fromEntries(
		Object.keys(given).map((id) => [id, () => Promise.resolve(module)]),
	);
}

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

		const response = await call("/_app/fn/r1", { name: "Ada" });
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

		const response = await call("/_app/fn/r1", { name: "" });
		expect(response.status).toBe(422);
		expect(await said(response)).toEqual({
			pages: "dev",
			ok: false,
			status: 422,
			issues: [{ message: "A name is needed", path: ["name"] }],
		});

		// Called with nothing: the schema is asked about that too.
		expect((await call("/_app/fn/r1")).status).toBe(422);
		expect(ran).toBe(false);
	});

	test("without a schema is given nothing, and reads nothing", async () => {
		const given: unknown[][] = [];
		const signOut = serverMutation((...args: unknown[]) => {
			given.push(args.slice(1));
		});
		const { call } = app({ prefix: "/", load: named({ s1: signOut }) });

		const response = await call("/_app/fn/s1", { anything: true });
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

		const response = await call("/_app/fn/r1", { name: "taken" });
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

		const response = await call("/_app/fn/r1");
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

		const response = await call("/_app/fn/r1");
		expect(response.status).toBe(500);
		expect(await said(response)).toEqual({
			pages: "dev",
			ok: false,
			status: 500,
		});
		expect(reported).toEqual([boom]);
	});

	test("that redirects says where to in the body", async () => {
		const leave = serverMutation(() => redirect("/bye", { status: 303 }));
		const own = serverMutation(() =>
			empty({ status: 302, headers: { location: "/gone", "x-kept": "1" } }),
		);
		const { call } = app({ prefix: "/", load: named({ l1: leave, o1: own }) });

		const response = await call("/_app/fn/l1");
		expect(response.status).toBe(200);
		expect(await said(response)).toEqual({
			pages: "dev",
			redirect: "/bye",
			status: 303,
		});

		// A response of its own that redirects, the same.
		const other = await call("/_app/fn/o1");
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

		expect((await send("/_app/fn/r1", {})).status).toBe(405);

		// What a form of another site can send is not read.
		const form = await send("/_app/fn/r1", {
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
				details: { accepted: ["application/json"] },
			},
		});

		const broken = await send("/_app/fn/r1", {
			method: "POST",
			body: "{nothing",
			headers: { "content-type": "application/json" },
		});
		expect(broken.status).toBe(400);
		expect((await said(broken)).data.name).toBe("invalidBody");

		const large = await send("/_app/fn/r1", {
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
			},
		});

		expect((await call("/_app/fn/r1")).status).toBe(200);
		expect((await call("/_app/fn/gone")).status).toBe(404);
		expect((await call("/_app/fn/form")).status).toBe(404);
		expect((await call("/_app/fn/other")).status).toBe(404);
	});

	test("is not to be called on the server", () => {
		const rename = serverMutation(Rename, () => ({}));
		expect(() => rename({ name: "Ada" })).toThrow(/called on the server/);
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

		const response = await send("/_app/fn/orgs/a%2Fb/r1", {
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

	test("does not run where a before-load refuses or redirects", async () => {
		const refusing = org(() => refused(403, { why: "no member" }));
		const response = await refusing.call("/_app/fn/orgs/acme/r1", {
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
		const sent = await redirecting.call("/_app/fn/orgs/acme/r1", {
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

		const response = await call("/_app/fn/orgs/acme/r1", { name: "Ada" });
		expect(response.status).toBe(500);
		expect(await said(response)).toEqual({
			pages: "dev",
			ok: false,
			status: 500,
		});
		expect(reported).toEqual([boom]);
		expect(seen).toEqual([]);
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

		const response = await call("/_app/fn/admin/r1");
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

	test("is answered by a hook that redirects, in the body", async () => {
		const rename = serverMutation(() => ({}));
		const { call } = app({
			prefix: "/",
			chain: chain().beforeHandler(() =>
				empty({ status: 307, headers: { location: "/sign-in" } }),
			),
			load: named({ r1: rename }),
		});

		const response = await call("/_app/fn/r1");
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
