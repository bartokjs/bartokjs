// The handler for any runtime with the Fetch API, called as a function:
// which is how a test of an app uses it, and how these do.
import { describe, expect, expectTypeOf, test, vi } from "vitest";
import { NO_MATCH } from "../composer.ts";
import { bartok } from "../http.ts";
import { mount } from "../mount.ts";
import { parseJson } from "../parse-json.ts";
import { BartokResponse, empty, json, text } from "../response.ts";
import {
	createFetchHandler,
	type FetchHandlerOptions,
} from "./fetch-handler.ts";

const app = bartok()
	.get("/hello", () => text("Hello"))
	.get("/request{+rest}", ({ request }) =>
		json({
			method: request.method,
			path: request.path,
			queryString: request.queryString,
			scheme: request.scheme,
			rawHost: request.rawHost,
			url: request.toURL()?.href ?? null,
			remoteAddress: request.remoteAddress,
			adapter: request.adapter.name,
		}),
	)
	.post("/echo", parseJson(), (ctx) => json(ctx.body, { status: 201 }))
	.get("/own", ({ request }) => {
		const adapter = request.adapter;
		return json({
			own:
				adapter.name === "fetch" && adapter.request === request.toWebRequest(),
		});
	})
	.get("/platform", ({ request }) => {
		const adapter = request.adapter;
		return json({
			platform: adapter.name === "fetch" ? (adapter.platform ?? null) : "?",
		});
	})
	.get("/cookies", () => {
		const response = text("set");
		response.headers.append("set-cookie", "a=1");
		response.headers.append("set-cookie", "b=2");
		return response;
	})
	.get(
		"/stream",
		() =>
			new BartokResponse(
				(async function* () {
					yield new TextEncoder().encode("one ");
					yield new TextEncoder().encode("two");
				})(),
			),
	)
	.get("/fetch-response", () => new Response("from fetch", { status: 202 }))
	.get("/later", async () => {
		await Promise.resolve();
		return text("later");
	})
	.get("/closing", ({ request }) =>
		json({ closing: request.closingSignal?.aborted ?? null }),
	)
	.get("/wait-until", ({ request }) => {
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
	})
	.use(
		"/mounted",
		mount((request) => Response.json({ url: request.url })),
	);

const handlerOf = (options?: FetchHandlerOptions) =>
	createFetchHandler(app.createHandler({ onUnhandledError: () => {} }), {
		onUnhandledError: () => {},
		...options,
	});

const handle = handlerOf();

const seen = async (request: Request, how = handle) =>
	(await (await how(request)).json()) as Record<string, unknown>;

describe("a request that a program makes", () => {
	test("is answered, and at once by a route that answers at once", async () => {
		const response = handle(new Request("http://localhost/hello"));

		expect(response).toBeInstanceOf(Response);
		expect((response as Response).status).toBe(200);
		expect(await (response as Response).text()).toBe("Hello");
	});

	test("is answered with a promise by a route that waits", async () => {
		const response = handle(new Request("http://localhost/later"));

		expect(response).toBeInstanceOf(Promise);
		expect(await (await response).text()).toBe("later");
	});

	test("has the path and the query of its URL, and the URL's host for want of a header", async () => {
		expect(
			await seen(new Request("https://example.com:8443/request/a/../b?x=1")),
		).toEqual({
			method: "GET",
			path: "/request/b",
			queryString: "?x=1",
			scheme: "https",
			rawHost: "example.com:8443",
			url: "https://example.com:8443/request/b?x=1",
			remoteAddress: null,
			adapter: "fetch",
		});
	});

	test("has the host of its `Host` header when it has one", async () => {
		expect(
			await seen(
				new Request("http://127.0.0.1:3000/request/a", {
					headers: { host: "example.com" },
				}),
			),
		).toMatchObject({
			rawHost: "example.com",
			url: "http://example.com/request/a",
		});
	});

	test("a body is read, and a response has its status and headers", async () => {
		const response = await handle(
			new Request("http://localhost/echo", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ hello: "world" }),
			}),
		);

		expect(response.status).toBe(201);
		expect(response.headers.get("content-type")).toBe("application/json");
		expect(await response.json()).toEqual({ hello: "world" });
	});

	test("each cookie is a header of its own", async () => {
		const response = await handle(new Request("http://localhost/cookies"));

		expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
	});

	test("a stream and a Fetch `Response` are answered", async () => {
		const stream = await handle(new Request("http://localhost/stream"));
		expect(await stream.text()).toBe("one two");

		const fetched = await handle(
			new Request("http://localhost/fetch-response"),
		);
		expect(fetched.status).toBe(202);
		expect(await fetched.text()).toBe("from fetch");
	});

	// The body is left for who sends the response: a server of the Fetch
	// API says its length and leaves it out. A stream is not read for it.
	test("a HEAD is answered as a GET is, but for a stream, which is not read", async () => {
		const response = await handle(
			new Request("http://localhost/hello", { method: "HEAD" }),
		);
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("Hello");

		const stream = await handle(
			new Request("http://localhost/stream", { method: "HEAD" }),
		);
		expect(stream.status).toBe(200);
		expect(stream.body).toBeNull();
	});

	test("what no route takes is a 404, and a method that a path has not is a 405", async () => {
		expect((await handle(new Request("http://localhost/nothing"))).status).toBe(
			404,
		);

		const response = await handle(
			new Request("http://localhost/hello", { method: "DELETE" }),
		);
		expect(response.status).toBe(405);
		expect(response.headers.get("allow")).toBe("GET, HEAD");
	});

	test("its adapter has the request itself", async () => {
		expect(await seen(new Request("http://localhost/own"))).toEqual({
			own: true,
		});
	});

	test("a handler that is mounted in the app is given a request of its own", async () => {
		expect(await seen(new Request("http://localhost/mounted/a/b?x=1"))).toEqual(
			{
				url: "http://localhost/a/b?x=1",
			},
		);
	});
});

describe("a URL that was made of the `Host` header as it came", () => {
	// What a runtime, or a program in front of this one, makes of a request
	// for `/hello` whose header is `evil/request/admin?`.
	const pasted = () =>
		new Request("http://evil/request/admin?/hello", {
			headers: { host: "evil/request/admin?" },
		});

	test("has the path that was asked for, and not the one in the header", async () => {
		const response = await handle(pasted());

		expect(await response.text()).toBe("Hello");
	});

	test("a header with a byte above ASCII is a 400", async () => {
		const response = await handle(
			new Request("http://localhost/hello", { headers: { host: "\xe9/x?" } }),
		);

		expect(response.status).toBe(400);
	});
});

describe("a URL that is a path alone", () => {
	// Bun gives such a URL for a request without a usable `Host` header.
	const bare = (url: string) =>
		new Proxy(new Request("http://localhost/"), {
			get(target, key) {
				if (key === "url") return url;
				const value = Reflect.get(target, key, target) as unknown;
				return typeof value === "function"
					? (value.bind(target) as unknown)
					: value;
			},
		});

	test("is read as the target", async () => {
		expect(await seen(bare("/request/a?x=1"))).toMatchObject({
			path: "/request/a",
			queryString: "?x=1",
			scheme: "http",
			rawHost: "",
			url: null,
		});
	});

	test("that is no path is a 400", async () => {
		expect((await handle(bare("example.com:443"))).status).toBe(400);
	});
});

describe("the options", () => {
	test("`scheme` is the scheme of every request, whatever its URL says", async () => {
		const secure = handlerOf({ scheme: "https" });

		expect(
			await seen(new Request("http://example.com/request/a"), secure),
		).toMatchObject({
			scheme: "https",
			url: "https://example.com/request/a",
		});
	});

	test("`remoteAddress` is asked for the address, with the request", async () => {
		const asked: Request[] = [];
		const withAddress = handlerOf({
			remoteAddress(request) {
				asked.push(request);
				return request.headers.get("x-real-ip");
			},
		});
		const request = new Request("http://localhost/request/a", {
			headers: { "x-real-ip": "203.0.113.7" },
		});

		expect(await seen(request, withAddress)).toMatchObject({
			remoteAddress: "203.0.113.7",
		});
		expect(asked).toEqual([request]);

		// Not asked by a route that does not look.
		asked.length = 0;
		await withAddress(new Request("http://localhost/hello"));
		expect(asked).toEqual([]);
	});

	test("an address of IPv4 that comes as one of IPv6 is given plain", async () => {
		const mapped = handlerOf({ remoteAddress: () => "::ffff:203.0.113.7" });
		expect(
			await seen(new Request("http://localhost/request"), mapped),
		).toMatchObject({ remoteAddress: "203.0.113.7" });
	});

	test("`closingSignal` is what a request has as its own", async () => {
		const controller = new AbortController();
		const closing = handlerOf({ closingSignal: controller.signal });

		expect(
			await seen(new Request("http://localhost/closing"), closing),
		).toEqual({ closing: false });
		controller.abort();
		expect(
			await seen(new Request("http://localhost/closing"), closing),
		).toEqual({ closing: true });
		expect(await seen(new Request("http://localhost/closing"))).toEqual({
			closing: null,
		});
	});

	test("`waitUntil` is given promises that do not reject, and `onUnhandledError` what went wrong", async () => {
		const waiting: Promise<unknown>[] = [];
		const errors: unknown[] = [];
		const watched = handlerOf({
			waitUntil: (promise) => waiting.push(promise),
			onUnhandledError: (error) => errors.push(error),
		});

		const response = await watched(new Request("http://localhost/wait-until"));
		expect(response.status).toBe(204);
		expect(waiting).toHaveLength(1);
		await expect(waiting[0]).resolves.toBeUndefined();
		expect(errors.map(String)).toEqual([
			"Error: reported by hand",
			"Error: background work failed",
		]);
	});

	test("what the handler is given beside the request is the adapter's `platform`, and `remoteAddress` is given it", async () => {
		const handle = createFetchHandler<{ ip: string }>(app.createHandler(), {
			remoteAddress: (_, platform) => platform.ip,
		});

		const platform = { ip: "203.0.113.9" };
		const told = await handle(
			new Request("http://localhost/platform"),
			platform,
		);
		expect(await told.json()).toEqual({ platform });

		const address = await handle(
			new Request("http://localhost/request/a"),
			platform,
		);
		expect(await address.json()).toMatchObject({
			remoteAddress: "203.0.113.9",
		});

		// Without it, there is none.
		// An app in place of its handler, as `serve()` takes one.
		const plain = createFetchHandler(app);
		const bare = await plain(new Request("http://localhost/platform"));
		expect(await bare.json()).toEqual({ platform: null });
	});

	test("a `waitUntil` that came beside the request is the request's, and the option is not asked", async () => {
		const forHandler: Promise<unknown>[] = [];
		const errors: unknown[] = [];
		const handle = createFetchHandler(app.createHandler(), {
			waitUntil: (promise) => forHandler.push(promise),
			onUnhandledError: (error) => errors.push(error),
		});

		// As the context of a platform is: a method that needs its object.
		class Context {
			waiting: Promise<unknown>[] = [];
			waitUntil(promise: Promise<unknown>) {
				this.waiting.push(promise);
			}
		}
		const first = new Context();
		const second = new Context();

		await handle(new Request("http://localhost/wait-until"), first);
		await handle(new Request("http://localhost/wait-until"), second);
		await handle(new Request("http://localhost/hello"), new Context());

		expect(first.waiting).toHaveLength(1);
		expect(second.waiting).toHaveLength(1);
		expect(forHandler).toHaveLength(0);
		// It never rejects, and what went wrong is reported.
		await expect(first.waiting[0]).resolves.toBeUndefined();
		expect(errors.map(String)).toContain("Error: background work failed");

		// What has no `waitUntil` leaves the option to be asked.
		await handle(new Request("http://localhost/wait-until"), { ip: "::1" });
		await handle(new Request("http://localhost/wait-until"), null);
		expect(forHandler).toHaveLength(2);
	});

	test("a response that the platform refuses is a bare 500, and reported", async () => {
		const errors: unknown[] = [];
		const watched = handlerOf({
			onUnhandledError: (error) => errors.push(error),
		});

		const response = await watched(new Request("http://localhost/bad-header"));
		expect(response.status).toBe(500);
		expect(await response.text()).toBe("");
		expect(errors).toHaveLength(1);
	});
});

test("what a route throws is the app's to answer", async () => {
	const response = await handle(new Request("http://localhost/throws"));

	expect(response.status).toBe(500);
	expect(await response.text()).toBe("");
});

test("a response of Bartok that is returned for a second request is a bare 500, and reported", async () => {
	const errors: unknown[] = [];
	const shared = text("Hello");
	let count = 0;
	const twice = createFetchHandler(
		bartok()
			.afterSerialization((response) => {
				response.headers.append("set-cookie", `client=${++count}`);
			})
			.get("/", () => shared)
			.createHandler(),
		{ onUnhandledError: (error) => errors.push(error) },
	);

	const first = await twice(new Request("http://localhost/"));
	expect(first.status).toBe(200);
	expect(first.headers.getSetCookie()).toEqual(["client=1"]);
	expect(errors).toEqual([]);

	// The hook has written the second client's cookie beside the first's.
	const second = await twice(new Request("http://localhost/"));
	expect(second.status).toBe(500);
	expect(second.headers.getSetCookie()).toEqual([]);
	expect(await second.text()).toBe("");
	expect(errors.map(String)).toEqual([
		"TypeError: The response was already sent. A response can only be sent once: create a new one for each request.",
	]);
});

describe("an error goes to one `onUnhandledError`", () => {
	// "/throws" goes wrong in the run, "/bad-header" where the response is
	// made, and "/wait-until" reports through the request, twice.
	async function reported(
		path: string,
		given: { handler: boolean; adapter: boolean },
	): Promise<string[]> {
		const reports: string[] = [];
		const to =
			(name: string) =>
			(error: unknown, ctx: { request: { path: string } }): void => {
				reports.push(`${name} ${ctx.request.path}: ${String(error)}`);
			};
		const printed = vi.spyOn(console, "error").mockImplementation((error) => {
			reports.push(`printed: ${String(error)}`);
		});
		try {
			const handle = createFetchHandler(
				app.createHandler(
					given.handler ? { onUnhandledError: to("handler") } : {},
				),
				given.adapter ? { onUnhandledError: to("adapter") } : {},
			);
			await handle(new Request("http://localhost" + path));
			await new Promise((resolve) => setTimeout(resolve, 0));
		} finally {
			printed.mockRestore();
		}
		return reports;
	}

	const THROWN = "Error: thrown by the route";

	test("the handler's alone hears of everything", async () => {
		const given = { handler: true, adapter: false };
		expect(await reported("/throws", given)).toEqual([
			`handler /throws: ${THROWN}`,
		]);
		const sending = await reported("/bad-header", given);
		expect(sending).toHaveLength(1);
		expect(sending[0]).toMatch(/^handler \/bad-header: /);
		expect(await reported("/wait-until", given)).toEqual([
			"handler /wait-until: Error: reported by hand",
			"handler /wait-until: Error: background work failed",
		]);
	});

	test("the adapter's alone hears of everything", async () => {
		const given = { handler: false, adapter: true };
		expect(await reported("/throws", given)).toEqual([
			`adapter /throws: ${THROWN}`,
		]);
		const sending = await reported("/bad-header", given);
		expect(sending).toHaveLength(1);
		expect(sending[0]).toMatch(/^adapter \/bad-header: /);
		expect(await reported("/wait-until", given)).toEqual([
			"adapter /wait-until: Error: reported by hand",
			"adapter /wait-until: Error: background work failed",
		]);
	});

	test("with both, each hears of its own", async () => {
		const given = { handler: true, adapter: true };
		expect(await reported("/throws", given)).toEqual([
			`handler /throws: ${THROWN}`,
		]);
		expect((await reported("/bad-header", given))[0]).toMatch(
			/^adapter \/bad-header: /,
		);
		expect(await reported("/wait-until", given)).toEqual([
			"adapter /wait-until: Error: reported by hand",
			"adapter /wait-until: Error: background work failed",
		]);
	});

	test("with neither, all of it is printed", async () => {
		const given = { handler: false, adapter: false };
		expect(await reported("/throws", given)).toEqual([`printed: ${THROWN}`]);
		expect((await reported("/bad-header", given))[0]).toMatch(/^printed: /);
		expect(await reported("/wait-until", given)).toEqual([
			"printed: Error: reported by hand",
			"printed: Error: background work failed",
		]);
	});
});

describe("the option `onNoRoute`", () => {
	const routes = bartok()
		.get("/hello", () => text("Hello"))
		.get("/gone", () => empty({ status: 404 }))
		.get("/declines", () => NO_MATCH)
		.post("/echo", parseJson(), (ctx) => json(ctx.body))
		.use(
			"/answered",
			bartok().onNoRoute((miss) => text("the app's own", miss)),
		);

	interface Context {
		origin: string;
	}

	const asked: [string, Context | undefined][] = [];
	const errors: unknown[] = [];
	const handedOn = createFetchHandler(
		routes.createHandler({ onUnhandledError: (error) => errors.push(error) }),
		{
			onNoRoute: (request, context: Context | undefined) => {
				asked.push([request.url, context]);
				return new Response(`from ${context?.origin ?? "elsewhere"}`);
			},
		},
	);

	test("is given a request that no route takes, and what it returns is the answer", async () => {
		const context = { origin: "the origin" };

		for (const [method, path] of [
			["GET", "/nothing"],
			// A method that its path does not have, and one that every route
			// declined.
			["DELETE", "/hello"],
			["GET", "/declines"],
		] as const) {
			asked.length = 0;
			const request = new Request(`http://localhost${path}`, { method });
			const response = await handedOn(request, context);

			expect(response.status).toBe(200);
			expect(await response.text()).toBe("from the origin");
			expect(asked).toEqual([[request.url, context]]);
		}
	});

	test("is not asked for what a route answers, nor for what the app's own `onNoRoute` does", async () => {
		asked.length = 0;

		const hello = await handedOn(new Request("http://localhost/hello"));
		expect(await hello.text()).toBe("Hello");
		const gone = await handedOn(new Request("http://localhost/gone"));
		expect(gone.status).toBe(404);
		const answered = await handedOn(
			new Request("http://localhost/answered/nothing"),
		);
		expect([answered.status, await answered.text()]).toEqual([
			404,
			"the app's own",
		]);

		expect(asked).toEqual([]);
	});

	test("is given the plain answer, which it may return", async () => {
		const seen: [number, string | null][] = [];
		const fallsBack = createFetchHandler(routes.createHandler(), {
			onNoRoute: (_request, _platform, plain) => {
				seen.push([plain.status, plain.headers.get("allow")]);
				return plain;
			},
		});

		const nothing = await fallsBack(new Request("http://localhost/nothing"));
		expect(nothing.status).toBe(404);

		const method = await fallsBack(
			new Request("http://localhost/hello", { method: "DELETE" }),
		);
		expect([method.status, method.headers.get("allow")]).toEqual([
			405,
			"GET, HEAD",
		]);

		const head = await fallsBack(
			new Request("http://localhost/echo", { method: "HEAD" }),
		);
		expect([head.status, head.headers.get("allow")]).toEqual([405, "POST"]);

		expect(seen).toEqual([
			[404, null],
			[405, "GET, HEAD"],
			[405, "POST"],
		]);
	});

	test("the plain answer for a method that a path lacks is kept when elsewhere has nothing", async () => {
		const elsewhere = (request: Request) =>
			new URL(request.url).pathname === "/echo" && request.method === "GET"
				? new Response("a page")
				: new Response(null, { status: 404 });
		const keeps = createFetchHandler(routes.createHandler(), {
			onNoRoute: (request, _platform, plain) => {
				const response = elsewhere(request);
				return plain.status === 405 && response.status >= 400
					? plain
					: response;
			},
		});

		// A page and the route that takes its form, at one path.
		const page = await keeps(new Request("http://localhost/echo"));
		expect(await page.text()).toBe("a page");

		const refused = await keeps(
			new Request("http://localhost/echo", { method: "PUT" }),
		);
		expect([refused.status, refused.headers.get("allow")]).toEqual([
			405,
			"POST",
		]);

		const nothing = await keeps(new Request("http://localhost/nothing"));
		expect([nothing.status, nothing.headers.get("allow")]).toEqual([404, null]);
	});

	test("gets the request with its body unread", async () => {
		const forwards = createFetchHandler(routes.createHandler(), {
			onNoRoute: async (request) => new Response(await request.text()),
		});
		const response = await forwards(
			new Request("http://localhost/nothing", { method: "POST", body: "kept" }),
		);
		expect(await response.text()).toBe("kept");
	});

	test("may return nothing, and the function then returns nothing", async () => {
		const passes = createFetchHandler(routes.createHandler(), {
			onNoRoute: () => undefined,
		});
		expectTypeOf(passes).returns.toEqualTypeOf<
			Response | undefined | Promise<Response | undefined>
		>();

		expect(await passes(new Request("http://localhost/nothing"))).toBe(
			undefined,
		);
		const hello = await passes(new Request("http://localhost/hello"));
		expect(await hello?.text()).toBe("Hello");

		// After a wait too, and with nothing said at all.
		const later = createFetchHandler<Context>(routes.createHandler(), {
			onNoRoute: async () => {},
		});
		expect(await later(new Request("http://localhost/nothing"))).toBe(
			undefined,
		);
	});

	test("the function returns a response where the option does, and without it", () => {
		expectTypeOf(handedOn).returns.toEqualTypeOf<
			Response | Promise<Response>
		>();
		expectTypeOf(
			createFetchHandler(routes.createHandler()),
		).returns.toEqualTypeOf<Response | Promise<Response>>();
		// Options that are not said to hand on nothing.
		const options: FetchHandlerOptions<Context> = {};
		expectTypeOf(
			createFetchHandler(routes.createHandler(), options),
		).returns.toEqualTypeOf<Response | Promise<Response>>();
		const mayPass: FetchHandlerOptions<Context, Response | undefined> = {};
		expectTypeOf(
			createFetchHandler(routes.createHandler(), mayPass),
		).returns.toEqualTypeOf<
			Response | undefined | Promise<Response | undefined>
		>();
	});

	test("what it throws is a bare 500, and is reported", async () => {
		for (const onNoRoute of [
			() => {
				throw new Error("from the option");
			},
			() => Promise.reject(new Error("from the option")),
		]) {
			errors.length = 0;
			const fails = createFetchHandler(
				routes.createHandler({
					onUnhandledError: (error) => errors.push(error),
				}),
				{ onNoRoute },
			);

			const response = await fails(new Request("http://localhost/nothing"));
			expect(response?.status).toBe(500);
			expect(await response?.text()).toBe("");
			expect(errors).toHaveLength(1);
			expect(String(errors[0])).toContain("from the option");
		}
	});
});

describe("the options `origin` and `proxy`", () => {
	const forwarded = {
		"x-forwarded-for": "1.1.1.1, 203.0.113.7",
		"x-forwarded-proto": "https",
		"x-forwarded-host": "example.com",
	};

	const ask = async (options: FetchHandlerOptions<{ ip?: string }>) => {
		const handle = createFetchHandler(app.createHandler(), options);
		const response = await handle(
			new Request("http://inner.internal:3000/request/a?x=1", {
				headers: forwarded,
			}),
			{ ip: "10.0.0.1" },
		);
		return (await response.json()) as Record<string, unknown>;
	};

	test("without them nothing is believed", async () => {
		expect(await ask({})).toMatchObject({
			scheme: "http",
			rawHost: "inner.internal:3000",
			remoteAddress: null,
		});
	});

	test("an origin is the scheme and the host, also over `scheme`", async () => {
		expect(
			await ask({ origin: "https://example.com", scheme: "http" }),
		).toMatchObject({
			scheme: "https",
			rawHost: "example.com",
			url: "https://example.com/request/a?x=1",
			remoteAddress: null,
		});
	});

	test("a number of proxies needs no address of what connected", async () => {
		expect(
			await ask({ proxy: { trust: 1, host: "x-forwarded-host" } }),
		).toMatchObject({
			url: "https://example.com/request/a?x=1",
			remoteAddress: "203.0.113.7",
		});
	});

	test("a list goes by the address that `remoteAddress` gives", async () => {
		const proxy = ["10.0.0.0/8"];

		// Nothing says what connected: nothing is believed.
		expect(await ask({ proxy })).toMatchObject({
			scheme: "http",
			remoteAddress: null,
		});

		expect(
			await ask({ proxy, remoteAddress: (_request, platform) => platform.ip! }),
		).toMatchObject({ scheme: "https", remoteAddress: "203.0.113.7" });

		expect(
			await ask({ proxy, remoteAddress: () => "192.0.2.1" }),
		).toMatchObject({ scheme: "http", remoteAddress: "192.0.2.1" });
	});

	test("what is mounted is given the URL that the public sees", async () => {
		const seen: string[] = [];
		const mounted = bartok().use(
			"/auth",
			mount((request) => {
				seen.push(request.url);
				return new Response("ok");
			}),
		);

		const handle = createFetchHandler(mounted.createHandler(), {
			origin: "https://example.com",
		});
		await handle(
			new Request("http://inner.internal:3000/auth/callback?code=1"),
		);
		await handle(
			new Request("http://inner.internal:3000/auth/token", {
				method: "POST",
				body: "a=1",
			}),
		);

		expect(seen).toEqual([
			"https://example.com/callback?code=1",
			"https://example.com/token",
		]);
	});

	test("options that are wrong are refused when the function is made", () => {
		expect(() =>
			createFetchHandler(app.createHandler(), { proxy: true as never }),
		).toThrow(TypeError);
	});
});
