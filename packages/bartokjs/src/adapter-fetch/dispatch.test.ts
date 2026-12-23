// A request that is sent into the app from inside it, and the `fetch` that
// is made of it. Asked through the handler of the Fetch API, and once
// through a server of Node, whose requests are of another class.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createNodeListener } from "../adapter-node/node-listener.ts";
import { createClient } from "../client.ts";
import { rewrite } from "../composer.ts";
import { bartok } from "../http.ts";
import { parseJson } from "../parse-json.ts";
import type { BaseContext } from "../request.ts";
import { BartokResponse, empty, json, text, UPGRADE } from "../response.ts";
import { dispatch, parentOf, selfFetch } from "./dispatch.ts";
import { createFetchHandler } from "./fetch-handler.ts";

const ORIGIN = "http://app.test";

// What a request is, said by the route that it reached.
const said = ({ request }: BaseContext) =>
	json({
		method: request.method,
		path: request.path,
		queryString: request.queryString,
		scheme: request.scheme,
		rawHost: request.rawHost,
		remoteAddress: request.remoteAddress,
		inside: parentOf(request) !== undefined,
		cookie: request.headers.get("cookie"),
		authorization: request.headers.get("authorization"),
		language: request.headers.get("accept-language"),
		own: request.headers.get("x-own"),
	});

const redirect = (location: string, status: number) =>
	new Response(null, { status, headers: { location } });

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("dispatch()", () => {
	test("gives what the app would answer a client, without the network", async () => {
		vi.stubGlobal("fetch", () => {
			throw new Error("the network was asked");
		});

		const app = bartok()
			.get("/inner", () => {
				const response = json({ n: 1 }, { status: 201 });
				response.headers.set("x-inner", "yes");
				return response;
			})
			.get("/outer", async (ctx) => {
				const response = await dispatch(ctx, new Request(ORIGIN + "/inner"));
				return json({
					status: response.status,
					header: response.headers.get("x-inner"),
					type: response.headers.get("content-type"),
					body: (await response.json()) as unknown,
				});
			});
		const handle = createFetchHandler(app.createHandler());

		const response = await handle(new Request(ORIGIN + "/outer"));
		expect(await response.json()).toEqual({
			status: 201,
			header: "yes",
			type: "application/json",
			body: { n: 1 },
		});
	});

	test("a handler can answer with the response as it is", async () => {
		const app = bartok()
			.get("/inner", () => text("inner", { status: 203 }))
			.get("/outer", (ctx) => dispatch(ctx, new Request(ORIGIN + "/inner")));
		const handle = createFetchHandler(app.createHandler());

		const response = await handle(new Request(ORIGIN + "/outer"));
		expect(response.status).toBe(203);
		expect(await response.text()).toBe("inner");
	});

	test("the request is one of its own, made of the `Request` alone", async () => {
		const app = bartok()
			.all("/said{+rest}", said)
			.get("/outer", (ctx) =>
				dispatch(
					ctx,
					new Request("https://other.test:8443/said/a?x=1&y=2", {
						method: "PUT",
						headers: { "x-own": "mine" },
					}),
				),
			);
		const handle = createFetchHandler(app.createHandler(), {
			remoteAddress: () => "203.0.113.7",
		});

		const response = await handle(
			new Request(ORIGIN + "/outer", {
				headers: {
					cookie: "session=1",
					authorization: "Bearer t",
					"accept-language": "tr",
				},
			}),
		);
		expect(await response.json()).toEqual({
			method: "PUT",
			path: "/said/a",
			queryString: "?x=1&y=2",
			scheme: "https",
			rawHost: "other.test:8443",
			// The client's, since no other client is there.
			remoteAddress: "203.0.113.7",
			inside: true,
			cookie: null,
			authorization: null,
			language: null,
			own: "mine",
		});

		// And a request that a client sent has no parent.
		const direct = await handle(new Request(ORIGIN + "/said"));
		expect(await direct.json()).toMatchObject({ inside: false });
	});

	test("a `Host` header of the request is its host", async () => {
		const app = bartok()
			.get("/said", said)
			.get("/outer", (ctx) =>
				dispatch(
					ctx,
					new Request(ORIGIN + "/said", { headers: { host: "named.test" } }),
				),
			);
		const handle = createFetchHandler(app.createHandler());

		const response = await handle(new Request(ORIGIN + "/outer"));
		expect(await response.json()).toMatchObject({ rawHost: "named.test" });
	});

	test("every hook of the app runs for it, with a context of its own", async () => {
		const ran: string[] = [];
		const app = bartok()
			.derive("n", ({ request }) => {
				ran.push(request.path);
				return { path: request.path };
			})
			.get("/inner", (ctx) => json(ctx.n))
			.get("/outer", async (ctx) => {
				const response = await dispatch(ctx, new Request(ORIGIN + "/inner"));
				return json({ inner: (await response.json()) as unknown, own: ctx.n });
			});
		const handle = createFetchHandler(app.createHandler());

		const response = await handle(new Request(ORIGIN + "/outer"));
		expect(await response.json()).toEqual({
			inner: { path: "/inner" },
			own: { path: "/outer" },
		});
		expect(ran).toEqual(["/outer", "/inner"]);
	});

	test("a body is sent and read", async () => {
		const app = bartok()
			.post("/inner", parseJson(), (ctx) => json({ got: ctx.body }))
			.post("/outer", parseJson(), (ctx) =>
				dispatch(
					ctx,
					new Request(ORIGIN + "/inner", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ wrapped: ctx.body }),
					}),
				),
			);
		const handle = createFetchHandler(app.createHandler());

		const response = await handle(
			new Request(ORIGIN + "/outer", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: '{"a":1}',
			}),
		);
		expect(await response.json()).toEqual({ got: { wrapped: { a: 1 } } });
	});

	test("what no route takes is answered as a client is answered", async () => {
		const app = bartok()
			.get("/inner", () => empty())
			.get("/outer", async (ctx) => {
				const missing = await dispatch(ctx, new Request(ORIGIN + "/nothing"));
				const wrong = await dispatch(
					ctx,
					new Request(ORIGIN + "/inner", { method: "DELETE" }),
				);
				const head = await dispatch(
					ctx,
					new Request(ORIGIN + "/outer-text", { method: "HEAD" }),
				);
				return json({
					missing: missing.status,
					wrong: wrong.status,
					allow: wrong.headers.get("allow"),
					head: [head.status, await head.text()],
				});
			})
			.get("/outer-text", () => text("a body"));
		const handle = createFetchHandler(app.createHandler());

		const response = await handle(new Request(ORIGIN + "/outer"));
		expect(await response.json()).toEqual({
			missing: 404,
			wrong: 405,
			allow: "GET, HEAD",
			head: [200, ""],
		});
	});

	test("it has the platform's things of the request that it is sent from", async () => {
		const waiting: Promise<unknown>[] = [];
		const closing = new AbortController();
		const app = bartok()
			.get("/inner", ({ request }) => {
				const adapter = request.adapter;
				request.waitUntil(Promise.resolve("work"));
				return json({
					adapter: adapter.name,
					platform: adapter.name === "fetch" ? adapter.platform : null,
					closing: request.closingSignal === closing.signal,
				});
			})
			.get("/outer", (ctx) => dispatch(ctx, new Request(ORIGIN + "/inner")));
		const handle = createFetchHandler(app.createHandler(), {
			waitUntil: (promise) => waiting.push(promise),
			closingSignal: closing.signal,
		});

		const response = await handle(new Request(ORIGIN + "/outer"), {
			binding: "of the platform",
		});
		expect(await response.json()).toEqual({
			adapter: "fetch",
			platform: { binding: "of the platform" },
			closing: true,
		});
		expect(waiting).toHaveLength(1);
		expect(await waiting[0]).toBe("work");
	});

	test("its work is given to a platform that waits for each request by itself", async () => {
		const kept: Promise<unknown>[] = [];
		const app = bartok()
			.get("/inner", ({ request }) => {
				request.waitUntil(Promise.resolve("work"));
				return empty();
			})
			.get("/outer", (ctx) => dispatch(ctx, new Request(ORIGIN + "/inner")));
		const handle = createFetchHandler(app.createHandler());

		await handle(new Request(ORIGIN + "/outer"), {
			waitUntil: (promise: Promise<unknown>) => kept.push(promise),
		});
		expect(kept).toHaveLength(1);
	});

	test("what goes wrong in it is a 500 for who sent it, and is reported once", async () => {
		const errors: unknown[] = [];
		const app = bartok()
			.get("/inner", () => {
				throw new Error("inner failed");
			})
			.get("/reports", ({ request }) => {
				request.reportError(new Error("by hand"));
				request.waitUntil(Promise.reject(new Error("in the background")));
				return empty();
			})
			.get("/outer", async (ctx) => {
				const failed = await dispatch(ctx, new Request(ORIGIN + "/inner"));
				await dispatch(ctx, new Request(ORIGIN + "/reports"));
				return json({ status: failed.status });
			});
		const handle = createFetchHandler(app.createHandler(), {
			onUnhandledError: (error) => errors.push(error),
			waitUntil: () => {},
		});

		const response = await handle(new Request(ORIGIN + "/outer"));
		expect(await response.json()).toEqual({ status: 500 });
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(errors.map(String).sort()).toEqual([
			"Error: by hand",
			"Error: in the background",
			"Error: inner failed",
		]);
	});

	test("it is aborted when the request that it is sent from is, or by its own signal", async () => {
		const client = new AbortController();
		const own = new AbortController();
		const seen: unknown[] = [];
		const app = bartok()
			.get("/inner", ({ request }) => {
				const signal = request.abortSignal!;
				seen.push(request.aborted, signal.aborted);
				if (request.queryString === "?own") own.abort();
				else client.abort();
				seen.push(
					request.aborted,
					signal.aborted,
					signal === request.abortSignal,
				);
				return empty();
			})
			.get("/outer", (ctx) =>
				dispatch(
					ctx,
					new Request(ORIGIN + "/inner" + ctx.request.queryString, {
						signal: own.signal,
					}),
				),
			);
		const handle = createFetchHandler(app.createHandler());

		await handle(new Request(ORIGIN + "/outer?own"));
		expect(seen).toEqual([false, false, true, true, true]);

		seen.length = 0;
		await handle(new Request(ORIGIN + "/outer", { signal: client.signal }));
		// The request's own signal was aborted before, by the first.
		expect(seen.slice(2)).toEqual([true, true, true]);
	});

	test("the signal of the request that it is sent from aborts one without a signal of its own", async () => {
		const client = new AbortController();
		const seen: boolean[] = [];
		const app = bartok()
			.get("/inner", ({ request }) => {
				const signal = request.abortSignal!;
				seen.push(request.aborted, signal.aborted);
				client.abort();
				seen.push(request.aborted, signal.aborted);
				return empty();
			})
			.get("/outer", (ctx) => dispatch(ctx, new Request(ORIGIN + "/inner")));
		const handle = createFetchHandler(app.createHandler());

		await handle(new Request(ORIGIN + "/outer", { signal: client.signal }));
		expect(seen).toEqual([false, false, true, true]);
	});

	test("a request that sends itself ends at ten deep", async () => {
		const errors: unknown[] = [];
		let ran = 0;
		const app = bartok().get("/again", (ctx) => {
			ran++;
			return dispatch(ctx, new Request(ORIGIN + "/again"));
		});
		const handle = createFetchHandler(app.createHandler(), {
			onUnhandledError: (error) => errors.push(error),
		});

		const response = await handle(new Request(ORIGIN + "/again"));
		expect(response.status).toBe(500);
		// The client's, and ten inside one another.
		expect(ran).toBe(11);
		expect(errors).toHaveLength(1);
		expect(String(errors[0])).toContain("10 deep: GET http://app.test/again");
	});

	test("a request inside a request can send one too", async () => {
		const app = bartok()
			.get("/c", ({ request }) => {
				let depth = 0;
				for (
					let at: typeof request | undefined = request;
					(at = parentOf(at));
				) {
					depth++;
				}
				return json({ depth });
			})
			.get("/b", (ctx) => dispatch(ctx, new Request(ORIGIN + "/c")))
			.get("/a", (ctx) => dispatch(ctx, new Request(ORIGIN + "/b")));
		const handle = createFetchHandler(app.createHandler());

		const response = await handle(new Request(ORIGIN + "/a"));
		expect(await response.json()).toEqual({ depth: 2 });
	});

	test("a route that takes the connection over is answered with a 501, and takes nothing", async () => {
		let asked = false;
		const app = bartok()
			.get("/socket", () => {
				const body = {
					[UPGRADE]: () => {
						asked = true;
						return new Response(null, { status: 101 });
					},
					async *[Symbol.asyncIterator]() {},
				};
				return new BartokResponse(body as AsyncIterable<Uint8Array>, {
					status: 101,
				});
			})
			.get("/outer", async (ctx) =>
				json({
					status: (await dispatch(ctx, new Request(ORIGIN + "/socket"))).status,
				}),
			);
		const handle = createFetchHandler(app.createHandler());

		const response = await handle(new Request(ORIGIN + "/outer"));
		expect(await response.json()).toEqual({ status: 501 });
		expect(asked).toBe(false);
	});

	test("a request of an adapter that does not say its handler cannot send one", () => {
		const ctx = { request: {} } as BaseContext;
		expect(() => dispatch(ctx, new Request(ORIGIN + "/"))).toThrow(
			"did not record the app's handler",
		);
	});

	test("from a request of Node's server", async () => {
		const app = bartok()
			.get("/said", said)
			.get("/outer", (ctx) =>
				dispatch(ctx, new Request(new URL("/said?x=1", ctx.request.toURL()!))),
			)
			.get("/fetched", async (ctx) =>
				json((await (await selfFetch(ctx)("/said")).json()) as unknown),
			);
		const server = createServer(createNodeListener(app.createHandler()));
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

		try {
			const response = await fetch(origin + "/outer");
			expect(await response.json()).toMatchObject({
				method: "GET",
				path: "/said",
				queryString: "?x=1",
				scheme: "http",
				rawHost: origin.slice(7),
				remoteAddress: "127.0.0.1",
				inside: true,
			});

			const fetched = await fetch(origin + "/fetched", {
				headers: { cookie: "session=1" },
			});
			expect(await fetched.json()).toMatchObject({
				inside: true,
				cookie: "session=1",
			});
		} finally {
			await new Promise((resolve) => server.close(resolve));
		}
	});
});

describe("selfFetch()", () => {
	// An app whose `/ask` asks what its query says, with what the test puts
	// into `init`, and answers with what came back.
	let init: RequestInit | undefined;
	let options: Parameters<typeof selfFetch>[1];
	const network: { url: string; cookie: string | null; method: string }[] = [];

	function stubNetwork(): void {
		network.length = 0;
		vi.stubGlobal("fetch", (input: string | Request, given?: RequestInit) => {
			const request = new Request(input, given);
			network.push({
				url: request.url,
				cookie: request.headers.get("cookie"),
				method: request.method,
			});
			return Promise.resolve(new Response("from the network"));
		});
	}

	const app = bartok()
		.all("/said{+rest}", said)
		.post("/echo", async ({ request }) =>
			json({
				method: request.method,
				type: request.headers.get("content-type"),
				body: await request.text(0),
			}),
		)
		.get("/to-said", () => redirect("/said/redirected", 302))
		.all("/to-said-303", () => redirect("/said/redirected", 303))
		.all("/to-said-302", () => redirect("/said/redirected", 302))
		.all("/to-echo-307", () => redirect("/echo", 307))
		.all("/twice", () => redirect("/to-said-302", 303))
		.all("/twice-307", () => redirect("/to-echo-307", 307))
		.get("/to-elsewhere", () => redirect("https://elsewhere.test/x", 302))
		.get("/round", () => redirect("/round", 302))
		.all("/old/said{+rest}", said)
		.get("/old/page", () => rewrite("/ask-relative"))
		.get("/ask-relative", (ctx) => selfFetch(ctx)("said/beside"))
		.get("/ask", async (ctx) => {
			const target = new URLSearchParams(ctx.request.queryString).get("to")!;
			try {
				const response = await selfFetch(ctx, options)(target, init);
				return json({
					status: response.status,
					location: response.headers.get("location"),
					body: await response.text(),
				});
			} catch (error) {
				return json({ thrown: String(error) });
			}
		});
	const handle = createFetchHandler(app.createHandler());

	async function ask(
		to: string,
		headers?: Record<string, string>,
	): Promise<{
		status?: number;
		location?: string | null;
		body?: any;
		thrown?: string;
	}> {
		const response = await handle(
			new Request(ORIGIN + "/ask?to=" + encodeURIComponent(to), { headers }),
		);
		const answer = (await response.json()) as {
			status?: number;
			location?: string | null;
			body?: string;
			thrown?: string;
		};
		try {
			return { ...answer, body: JSON.parse(answer.body!) as unknown };
		} catch {
			return answer;
		}
	}

	afterEach(() => {
		init = undefined;
		options = undefined;
	});

	const READER = {
		cookie: "session=1",
		authorization: "Bearer t",
		"accept-language": "tr",
	};

	test("an address without an origin is one of the app, with the reader's cookies and language", async () => {
		stubNetwork();

		const answer = await ask("/said/a?x=1", READER);
		expect(answer.body).toEqual({
			method: "GET",
			path: "/said/a",
			queryString: "?x=1",
			scheme: "http",
			rawHost: "app.test",
			remoteAddress: null,
			inside: true,
			cookie: "session=1",
			authorization: "Bearer t",
			language: "tr",
			own: null,
		});
		expect(network).toEqual([]);
	});

	test("so is one with the app's origin, and a `Request`", async () => {
		expect((await ask(ORIGIN + "/said/b", READER)).body).toMatchObject({
			path: "/said/b",
			cookie: "session=1",
		});

		const fetched = bartok()
			.get("/said", said)
			.get("/outer", (ctx) =>
				selfFetch(ctx)(
					new Request(ORIGIN + "/said", { headers: { "x-own": "mine" } }),
				),
			);
		const response = await createFetchHandler(fetched.createHandler())(
			new Request(ORIGIN + "/outer", { headers: READER }),
		);
		expect(await response.json()).toMatchObject({
			inside: true,
			cookie: "session=1",
			own: "mine",
		});
	});

	test("an address that is relative is read against the one that the client asked for", async () => {
		const response = await handle(new Request(ORIGIN + "/old/page"));
		expect(await response.json()).toMatchObject({ path: "/old/said/beside" });
	});

	test("what the request has of its own is kept", async () => {
		init = { headers: { cookie: "mine=1", "accept-language": "en" } };

		expect((await ask("/said", READER)).body).toMatchObject({
			cookie: "mine=1",
			authorization: "Bearer t",
			language: "en",
		});
	});

	test('`credentials: "omit"` leaves the cookies and the credentials out, and not the language', async () => {
		init = { credentials: "omit" };

		expect((await ask("/said", READER)).body).toMatchObject({
			cookie: null,
			authorization: null,
			language: "tr",
		});
	});

	test("another origin is asked over the network, as it was given", async () => {
		stubNetwork();
		init = { method: "POST" };

		const answer = await ask("https://elsewhere.test/api?x=1", READER);
		expect(answer).toMatchObject({ status: 200, body: "from the network" });
		expect(network).toEqual([
			{ url: "https://elsewhere.test/api?x=1", cookie: null, method: "POST" },
		]);

		// The same host on another port, or with another scheme, is another
		// origin.
		await ask("http://app.test:8080/said", READER);
		await ask("https://app.test/said", READER);
		expect(network.slice(1).map((asked) => asked.url)).toEqual([
			"http://app.test:8080/said",
			"https://app.test/said",
		]);
	});

	test("what no route takes is the app's own answer, or what `onNoRoute` says", async () => {
		expect(await ask("/nothing")).toMatchObject({ status: 404 });

		const asked: [string, number][] = [];
		options = {
			onNoRoute: (request, plain) => {
				asked.push([request.url, plain.status]);
				return new Response("from elsewhere", { status: 203 });
			},
		};
		expect(await ask("/nothing")).toMatchObject({
			status: 203,
			body: "from elsewhere",
		});
		expect(asked).toEqual([["http://app.test/nothing", 404]]);

		// A route's own answer is not asked about.
		expect((await ask("/said")).status).toBe(200);
		expect(asked).toHaveLength(1);
	});

	describe("a redirect", () => {
		test("is followed into the app, with the reader's cookies again", async () => {
			const answer = await ask("/to-said", READER);
			expect(answer.status).toBe(200);
			expect(answer.body).toMatchObject({
				method: "GET",
				path: "/said/redirected",
				cookie: "session=1",
			});
		});

		test.each([
			["/to-said-303", "POST"],
			["/to-said-303", "PUT"],
			["/to-said-302", "POST"],
		])(
			"of %s after a %s is asked with a GET and without the body",
			async (to, method) => {
				init = {
					method,
					body: "x=1",
					headers: {
						"content-type": "application/x-www-form-urlencoded",
						"x-own": "mine",
					},
				};

				expect((await ask(to)).body).toMatchObject({
					method: "GET",
					path: "/said/redirected",
					own: "mine",
				});
			},
		);

		test("of 302 after a PUT keeps the method", async () => {
			init = { method: "PUT" };

			expect((await ask("/to-said-302")).body).toMatchObject({
				method: "PUT",
			});
		});

		test("of 307 sends the body again", async () => {
			init = {
				method: "POST",
				body: '{"a":1}',
				headers: { "content-type": "application/json" },
			};

			expect((await ask("/to-echo-307")).body).toEqual({
				method: "POST",
				type: "application/json",
				body: '{"a":1}',
			});
		});

		test("after a redirect is of the request as the first one left it", async () => {
			init = { method: "POST", body: "x=1" };
			// A GET since the 303, so the 302 behind it does not make it one.
			expect((await ask("/twice")).body).toMatchObject({
				method: "GET",
				path: "/said/redirected",
			});

			init = { method: "POST", body: "twice" };
			expect((await ask("/twice-307")).body).toMatchObject({
				method: "POST",
				body: "twice",
			});
		});

		test("of 307 with a body that is a stream is refused", async () => {
			init = {
				method: "POST",
				body: new Response("streamed").body,
				duplex: "half",
			} as RequestInit;

			expect((await ask("/to-echo-307")).thrown).toContain(
				"its body cannot be sent again",
			);
		});

		test('is given as it is with `redirect: "manual"`', async () => {
			init = { redirect: "manual" };

			expect(await ask("/to-said")).toMatchObject({
				status: 302,
				location: "/said/redirected",
			});
		});

		test('is refused with `redirect: "error"`', async () => {
			init = { redirect: "error" };

			expect((await ask("/to-said")).thrown).toContain("was redirected");
		});

		test("out of the app goes over the network, without the reader's cookies", async () => {
			stubNetwork();

			const answer = await ask("/to-elsewhere", READER);
			expect(answer.body).toBe("from the network");
			expect(network).toEqual([
				{ url: "https://elsewhere.test/x", cookie: null, method: "GET" },
			]);
		});

		test("that never ends is given up", async () => {
			expect((await ask("/round")).thrown).toContain("too many times");
		});
	});

	test("a request without a host has no app to ask, and no address to read one against", async () => {
		stubNetwork();
		const hostless = bartok().get("/outer", async (ctx) => {
			const fetch = selfFetch(ctx);
			const absolute = await fetch("http://app.test/said");
			const relative = await fetch("/said").then(
				() => "answered",
				(error: unknown) => String(error),
			);
			return json({ absolute: await absolute.text(), relative });
		});
		const handleHostless = createFetchHandler(hostless.createHandler());

		const response = await handleHostless(
			new Request(ORIGIN + "/outer", { headers: { host: "not a host" } }),
		);
		expect(await response.json()).toEqual({
			absolute: "from the network",
			relative: expect.stringContaining("TypeError") as unknown,
		});
	});

	test("is a `fetch` for the typed client", async () => {
		const api = bartok().get("/api/me", ({ request }) =>
			json({ cookie: request.headers.get("cookie") }),
		);
		const site = bartok()
			.use(api)
			.get("/dashboard", async (ctx) => {
				const client = createClient<typeof api>({ fetch: selfFetch(ctx) });
				const me = await client.get("/api/me");
				return json({ status: me.status, me: me.status === 200 && me.body });
			});

		const response = await createFetchHandler(site.createHandler())(
			new Request(ORIGIN + "/dashboard", { headers: { cookie: "session=1" } }),
		);
		expect(await response.json()).toEqual({
			status: 200,
			me: { cookie: "session=1" },
		});
	});
});
