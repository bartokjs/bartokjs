// The Cloudflare adapter called as a function, on Node: what it makes of
// what a worker is given. Inside workerd it is tested with the suite of the
// adapters, in `cloudflare-handler.workerd.test.ts`.
import { describe, expect, expectTypeOf, test } from "vitest";
import { bartok } from "../http.ts";
import { BartokResponse, empty, json, text } from "../response.ts";
import { bindings } from "./bindings.ts";
import {
	createCloudflareHandler,
	type CloudflareExecutionContext,
	type CloudflareHandlerOptions,
} from "./cloudflare-handler.ts";

const app = bartok()
	.get("/hello", () => text("Hello"))
	.get("/snowman", () => text("☃"))
	.get("/bytes", () => new BartokResponse(new Uint8Array(7)))
	.get("/sized", () => {
		const response = text("Hello");
		response.headers.set("content-length", "99");
		return response;
	})
	.get(
		"/stream",
		() =>
			new BartokResponse(
				(async function* () {
					yield new TextEncoder().encode("one");
				})(),
			),
	)
	.get("/fetch-response", () => new Response("from fetch"))
	.get("/later", async () => {
		await Promise.resolve();
		return text("later");
	})
	.get("/request{+rest}", ({ request }) =>
		json({
			path: request.path,
			queryString: request.queryString,
			scheme: request.scheme,
			rawHost: request.rawHost,
			url: request.toURL()?.href ?? null,
			remoteAddress: request.remoteAddress,
			adapter: request.adapter.name,
			closing: request.closingSignal === undefined,
		}),
	)
	.get("/own", ({ request }) => {
		const adapter = request.adapter;
		return json(
			adapter.name === "cloudflare"
				? {
						env: adapter.env,
						sameContext: adapter.ctx === lastContext,
						sameRequest: adapter.request === request.toWebRequest(),
						sameAdapter: adapter === request.adapter,
					}
				: {},
		);
	})
	.get("/wait-until", ({ request }) => {
		request.waitUntil(Promise.resolve("done"));
		request.waitUntil(Promise.reject(new Error("background work failed")));
		request.reportError(new Error("reported by hand"));
		return empty();
	})
	.get("/throws", () => {
		throw new Error("thrown by the route");
	})
	.get("/bad-header", () => {
		const response = text("never sent");
		response.headers.set("x-bad", "line\nbreak");
		return response;
	});

class Context implements CloudflareExecutionContext {
	waiting: Promise<unknown>[] = [];
	waitUntil(promise: Promise<unknown>) {
		this.waiting.push(promise);
	}
	passThroughOnException() {}
}

let lastContext: Context;

const handlerOf = (
	options?: CloudflareHandlerOptions,
	onUnhandledError: (error: unknown) => void = () => {},
) => {
	const handle = createCloudflareHandler(
		app.createHandler({ onUnhandledError }),
		options,
	);
	return (request: Request, env: unknown = {}) =>
		handle(request, env, (lastContext = new Context()));
};

const handle = handlerOf();
const get = (url: string, init?: RequestInit) => handle(new Request(url, init));

describe("the Cloudflare adapter", () => {
	test("answers at once from a route that answers at once", async () => {
		const response = get("https://example.com/hello");

		expect(response).toBeInstanceOf(Response);
		expect(await (response as Response).text()).toBe("Hello");
		expect(get("https://example.com/later")).toBeInstanceOf(Promise);
	});

	test("the request has the path and the scheme of the URL, and the address that Cloudflare says", async () => {
		const response = await get("https://example.com/request/a/../b?x=1", {
			headers: { "cf-connecting-ip": "203.0.113.7" },
		});

		expect(await response.json()).toEqual({
			path: "/request/b",
			queryString: "?x=1",
			scheme: "https",
			rawHost: "example.com",
			url: "https://example.com/request/b?x=1",
			remoteAddress: "203.0.113.7",
			adapter: "cloudflare",
			closing: true,
		});
	});

	test("without the header there is no address, and a plain URL has its scheme", async () => {
		const response = await get("http://localhost:8787/request");

		expect(await response.json()).toMatchObject({
			scheme: "http",
			rawHost: "localhost:8787",
			remoteAddress: null,
		});
	});

	test("the Host header is the host, when there is one", async () => {
		const response = await get("https://worker.example/request", {
			headers: { host: "public.example" },
		});

		expect(await response.json()).toMatchObject({
			rawHost: "public.example",
			url: "https://public.example/request",
		});
	});

	test("a URL that is none is a 400", async () => {
		const response = await handle({
			url: "example.com:443",
			method: "CONNECT",
			headers: new Headers(),
		} as Request);

		expect(response.status).toBe(400);
	});

	test("the adapter has the bindings, the context and the request of the worker", async () => {
		const env = { GREETING: "Hello" };
		const response = await handle(new Request("https://example.com/own"), env);

		expect(await response.json()).toEqual({
			env,
			sameContext: true,
			sameRequest: true,
			sameAdapter: true,
		});
	});

	test("`bindings()` puts the bindings into the context, with the type that it is given", async () => {
		interface Env {
			GREETING: string;
		}

		const greeter = bartok()
			.use(bindings<Env>())
			.get("/greet", (ctx) => {
				expectTypeOf(ctx.env).toEqualTypeOf<Env>();
				return text(`${ctx.env.GREETING}, worker`);
			});

		// An app in place of its handler, as `serve()` takes one.
		const fromApp = await createCloudflareHandler(greeter)(
			new Request("https://example.com/greet"),
			{ GREETING: "Hi" } satisfies Env,
			new Context(),
		);
		expect(await fromApp.text()).toBe("Hi, worker");

		const reported: unknown[] = [];
		const made = greeter.createHandler({
			onUnhandledError: (error) => reported.push(error),
		});
		const response = await createCloudflareHandler(made)(
			new Request("https://example.com/greet"),
			{ GREETING: "Hello" } satisfies Env,
			new Context(),
		);
		expect(await response.text()).toBe("Hello, worker");

		// A request that came another way has none.
		const elsewhere = await made({
			request: {
				method: "GET",
				path: "/greet",
				adapter: { name: "test" },
			},
		} as unknown as Parameters<typeof made>[0]);
		expect(elsewhere.status).toBe(500);
		expect(String(reported[0])).toContain("bindings() found no bindings");
	});

	test("`waitUntil()` is that of the request's context, with promises that do not reject", async () => {
		const errors: unknown[] = [];
		const watched = handlerOf({
			onUnhandledError: (error) => errors.push(error),
		});

		const response = await watched(
			new Request("https://example.com/wait-until"),
		);
		const first = lastContext;
		await watched(new Request("https://example.com/hello"));

		expect(response.status).toBe(204);
		expect(first.waiting).toHaveLength(2);
		expect(lastContext.waiting).toHaveLength(0);
		await expect(first.waiting[0]).resolves.toBe("done");
		await expect(first.waiting[1]).resolves.toBeUndefined();
		expect(errors.map(String)).toEqual([
			"Error: reported by hand",
			"Error: background work failed",
		]);
	});

	test("an error goes to the handler's callback when it is thrown in a run, and to the adapter's when the response cannot be made", async () => {
		const inRun: unknown[] = [];
		const here: unknown[] = [];
		const watched = handlerOf(
			{ onUnhandledError: (error) => here.push(error) },
			(error) => inRun.push(error),
		);

		const thrown = await watched(new Request("https://example.com/throws"));
		expect(thrown.status).toBe(500);
		expect(inRun.map(String)).toEqual(["Error: thrown by the route"]);
		expect(here).toEqual([]);

		const refused = await watched(
			new Request("https://example.com/bad-header"),
		);
		expect(refused.status).toBe(500);
		expect(await refused.text()).toBe("");
		expect(here).toHaveLength(1);
	});

	describe("a HEAD", () => {
		const head = (path: string) =>
			get(`https://example.com${path}`, { method: "HEAD" });

		test("says the length of a text, in bytes", async () => {
			expect((await head("/hello")).headers.get("content-length")).toBe("5");
			expect((await head("/snowman")).headers.get("content-length")).toBe("3");
			expect((await head("/later")).headers.get("content-length")).toBe("5");
		});

		test("says the length of bytes", async () => {
			expect((await head("/bytes")).headers.get("content-length")).toBe("7");
		});

		test("leaves a length that the handler set", async () => {
			expect((await head("/sized")).headers.get("content-length")).toBe("99");
		});

		test("says none for a stream, and none for a Fetch response", async () => {
			expect((await head("/stream")).headers.has("content-length")).toBe(false);
			expect(
				(await head("/fetch-response")).headers.has("content-length"),
			).toBe(false);
		});

		test("and a GET is left to the runtime", async () => {
			const response = await get("https://example.com/hello");
			expect(response.headers.has("content-length")).toBe(false);
		});
	});
});

describe("the option `onNoRoute` of the Cloudflare adapter", () => {
	interface Env {
		ASSETS: { fetch(request: Request): Promise<Response> };
	}

	const env: Env = {
		ASSETS: {
			fetch: (request) =>
				Promise.resolve(
					new Response(`an asset for ${new URL(request.url).pathname}`),
				),
		},
	};

	const errors: unknown[] = [];
	const withAssets = createCloudflareHandler(
		app.createHandler({ onUnhandledError: (error) => errors.push(error) }),
		{ onNoRoute: (request, env: Env) => env.ASSETS.fetch(request) },
	);

	test("hands a request that no route takes to the bindings", async () => {
		const context = new Context();
		const asset = await withAssets(
			new Request("https://example.com/logo.png"),
			env,
			context,
		);
		expect(await asset.text()).toBe("an asset for /logo.png");

		// A method that its path does not have, and a HEAD.
		for (const method of ["DELETE", "HEAD"]) {
			const response = await withAssets(
				new Request(
					method === "HEAD"
						? "https://example.com/logo.png"
						: "https://example.com/hello",
					{ method },
				),
				env,
				context,
			);
			expect(await response.text()).toContain("an asset for");
		}
	});

	test("is given the plain answer last, which it may return", async () => {
		const seen: [number, string | null][] = [];
		const fallsBack = createCloudflareHandler(app.createHandler(), {
			onNoRoute: (_request, _env: Env, _context, plain) => {
				seen.push([plain.status, plain.headers.get("allow")]);
				return plain;
			},
		});

		const nothing = await fallsBack(
			new Request("https://example.com/logo.png"),
			env,
			new Context(),
		);
		expect(nothing.status).toBe(404);

		const method = await fallsBack(
			new Request("https://example.com/hello", { method: "DELETE" }),
			env,
			new Context(),
		);
		expect(method.status).toBe(405);
		expect(method.headers.get("allow")).toContain("GET");

		expect(seen).toEqual([
			[404, null],
			[405, method.headers.get("allow")],
		]);
	});

	test("answers its routes as without it", async () => {
		const hello = await withAssets(
			new Request("https://example.com/hello"),
			env,
			new Context(),
		);
		expect(await hello.text()).toBe("Hello");

		const head = await withAssets(
			new Request("https://example.com/hello", { method: "HEAD" }),
			env,
			new Context(),
		);
		expect(head.headers.get("content-length")).toBe("5");
	});

	test("is given the context too, and what it throws is a bare 500", async () => {
		errors.length = 0;
		const seen: unknown[] = [];
		const fails = createCloudflareHandler(
			app.createHandler({ onUnhandledError: (error) => errors.push(error) }),
			{
				onNoRoute: (_request, _env, context) => {
					seen.push(context);
					throw new Error("no assets");
				},
			},
		);

		const context = new Context();
		const response = await fails(
			new Request("https://example.com/nothing"),
			{},
			context,
		);
		expect(response.status).toBe(500);
		expect(seen).toEqual([context]);
		expect(String(errors[0])).toContain("no assets");
	});
});
