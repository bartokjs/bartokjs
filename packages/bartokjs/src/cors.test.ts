import { describe, expect, test } from "vitest";
import type { Handler } from "./composer.ts";
import { cors, corsOptions } from "./cors.ts";
import { bartok, chain } from "./http.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import { text, type SerializedResponse } from "./response.ts";

const APP = "https://app.example.com";
const OTHER = "https://other.example.com";

// The status and the headers of the answer, the headers with lower-case
// names. `origin` is the origin of the request, if it has one.
async function call(
	handler: Handler<BaseContext, SerializedResponse, any>,
	method: string,
	path: string,
	origin?: string,
	headers: Record<string, string> = {},
): Promise<{ status: number; headers: Record<string, string> }> {
	const response = await handler({
		request: {
			method,
			path,
			headers: new Headers(origin ? { ...headers, origin } : headers),
		} as unknown as BartokRequest,
	});
	return {
		status: response.status,
		headers: Object.fromEntries(new Headers(response.headers as Headers)),
	};
}

// A preflight for a method, and maybe for headers.
const preflight = (
	handler: Handler<BaseContext, SerializedResponse, any>,
	path: string,
	origin: string,
	method: string,
	headers: Record<string, string> = {},
) =>
	call(handler, "OPTIONS", path, origin, {
		"access-control-request-method": method,
		...headers,
	});

const ok = () => text("ok");
const TEXT = "text/plain;charset=UTF-8";

describe("a request that is not a preflight", () => {
	test("from any origin may be read when nothing else is said", async () => {
		const handler = bartok().use(cors()).get("/a", ok).createHandler();

		expect((await call(handler, "GET", "/a", APP)).headers).toEqual({
			"content-type": TEXT,
			"access-control-allow-origin": "*",
		});
		// The same without an origin: the answer does not depend on who
		// asks, so a cache can give its copy to a script of another origin.
		expect((await call(handler, "GET", "/a")).headers).toEqual({
			"content-type": TEXT,
			"access-control-allow-origin": "*",
		});
	});

	test("for every origin, a response without an origin has what a script may read too", async () => {
		const handler = bartok()
			.use(cors({ exposeHeaders: ["x-total"] }))
			.get("/a", ok)
			.get("/fetch", () => Response.redirect("https://example.com/", 302))
			.createHandler();

		const answer = await call(handler, "GET", "/a");
		expect(answer.headers).toEqual({
			"content-type": TEXT,
			"access-control-allow-origin": "*",
			"access-control-expose-headers": "x-total",
		});
		// And never `Vary`: there is nothing that it varies by.
		expect((await call(handler, "GET", "/a", APP)).headers).toEqual(
			answer.headers,
		);

		// Also a Fetch response whose headers cannot be changed.
		expect((await call(handler, "GET", "/fetch")).headers).toMatchObject({
			location: "https://example.com/",
			"access-control-allow-origin": "*",
		});
	});

	test("from an origin that is named, and not from another", async () => {
		const handler = bartok()
			.use(cors({ origin: APP }))
			.get("/a", ok)
			.get("/varies", () => text("ok", { headers: { vary: "Accept" } }))
			.createHandler();

		expect((await call(handler, "GET", "/a", APP)).headers).toEqual({
			"content-type": TEXT,
			"access-control-allow-origin": APP,
			vary: "Origin",
		});
		// The answer depends on the origin, also where it is not allowed
		// and where there is none.
		expect((await call(handler, "GET", "/a", OTHER)).headers).toEqual({
			"content-type": TEXT,
			vary: "Origin",
		});
		expect((await call(handler, "GET", "/a")).headers).toEqual({
			"content-type": TEXT,
			vary: "Origin",
		});
		expect((await call(handler, "GET", "/varies", APP)).headers.vary).toBe(
			"Accept, Origin",
		);
	});

	test.each([
		["Origin", "Origin"],
		["origin", "origin"],
		["Accept, Origin", "Accept, Origin"],
		["ORIGIN ,Accept", "ORIGIN ,Accept"],
		["*", "*"],
		["Accept", "Accept, Origin"],
		// Not the name, though it has it.
		["Original, X-Origin", "Original, X-Origin, Origin"],
	])(
		"a response that varies by %s already is not told twice",
		async (vary, expected) => {
			const handler = bartok()
				.use(cors({ origin: APP }))
				.get("/a", () => text("ok", { headers: { vary } }))
				.get("/fetch", () => new Response("ok", { headers: { vary } }) as never)
				.createHandler();

			for (const path of ["/a", "/fetch"]) {
				for (const origin of [APP, OTHER, undefined]) {
					const response = await call(handler, "GET", path, origin);
					expect(response.headers.vary).toBe(expected);
				}
			}
		},
	);

	test("from one of a list, and from one that a function accepts", async () => {
		const listed = bartok()
			.use(cors({ origin: [APP, "https://admin.example.com"] }))
			.get("/a", ok)
			.createHandler();
		expect(
			(await call(listed, "GET", "/a", APP)).headers[
				"access-control-allow-origin"
			],
		).toBe(APP);
		expect(
			(await call(listed, "GET", "/a", OTHER)).headers[
				"access-control-allow-origin"
			],
		).toBeUndefined();

		const seen: string[] = [];
		const decided = bartok()
			.use(
				cors({
					origin: (origin, ctx) => {
						seen.push(ctx.request.path);
						return origin.endsWith(".example.com");
					},
				}),
			)
			.get("/a", ok)
			.createHandler();
		expect(
			(await call(decided, "GET", "/a", APP)).headers[
				"access-control-allow-origin"
			],
		).toBe(APP);
		expect(
			(await call(decided, "GET", "/a", "https://example.org")).headers[
				"access-control-allow-origin"
			],
		).toBeUndefined();
		expect(seen).toEqual(["/a", "/a"]);

		// An object with a `then` that is no promise is waited for as well.
		const later = (value: boolean) =>
			({
				then(resolve: (value: boolean) => void) {
					resolve(value);
				},
			}) as unknown as Promise<boolean>;
		const thenable = bartok()
			.use(cors({ origin: (origin) => later(origin === APP) }))
			.get("/a", ok)
			.createHandler();
		expect(
			(await call(thenable, "GET", "/a", APP)).headers[
				"access-control-allow-origin"
			],
		).toBe(APP);
		expect(
			(await call(thenable, "GET", "/a", OTHER)).headers[
				"access-control-allow-origin"
			],
		).toBeUndefined();

		const waited = bartok()
			.use(cors({ origin: (origin) => Promise.resolve(origin === APP) }))
			.get("/a", ok)
			.createHandler();
		expect((await call(waited, "GET", "/a", APP)).headers).toEqual({
			"content-type": TEXT,
			"access-control-allow-origin": APP,
			vary: "Origin",
		});
		expect(
			(await call(waited, "GET", "/a", OTHER)).headers[
				"access-control-allow-origin"
			],
		).toBeUndefined();
		expect(
			(await preflight(waited, "/a", APP, "GET")).headers[
				"access-control-allow-origin"
			],
		).toBe(APP);
	});

	test("with credentials and with headers to read", async () => {
		const handler = bartok()
			.use(
				cors({
					origin: APP,
					credentials: true,
					exposeHeaders: ["x-total", "x-page"],
				}),
			)
			.get("/a", ok)
			.createHandler();
		expect((await call(handler, "GET", "/a", APP)).headers).toEqual({
			"content-type": TEXT,
			"access-control-allow-origin": APP,
			"access-control-allow-credentials": "true",
			"access-control-expose-headers": "x-total, x-page",
			vary: "Origin",
		});
	});

	test("credentials for every origin are refused when it is written", () => {
		expect(() => cors({ credentials: true })).toThrow(
			"requires specific origins",
		);
		expect(() => cors({ origin: "*", credentials: true })).toThrow(TypeError);
		// For one route, when the handler is made.
		const app = bartok()
			.use(cors({ origin: APP, credentials: true }))
			.get("/a", corsOptions({ origin: "*" }), ok);
		expect(() => app.createHandler()).toThrow("requires specific origins");
	});

	test("a route before it has nothing of it", async () => {
		const handler = bartok()
			.get("/before", ok)
			.use(cors())
			.get("/after", ok)
			.createHandler();
		expect((await call(handler, "GET", "/before", APP)).headers).toEqual({
			"content-type": TEXT,
		});
		expect((await preflight(handler, "/before", APP, "GET")).status).toBe(405);
	});

	test("an error gets the headers", async () => {
		const handler = bartok()
			.use(cors({ origin: APP }))
			.get("/a", () => {
				throw new Error("broken");
			})
			.createHandler({ onUnhandledError: () => undefined });
		const response = await call(handler, "GET", "/a", APP);
		expect(response.status).toBe(500);
		expect(response.headers["access-control-allow-origin"]).toBe(APP);
	});

	test("what no route answers gets them with an onNoRoute after it", async () => {
		const without = bartok().use(cors()).get("/a", ok).createHandler();
		expect((await call(without, "GET", "/nowhere", APP)).headers).toEqual({});

		const handler = bartok()
			.use(cors())
			.onNoRoute()
			.get("/a", ok)
			.createHandler();
		const response = await call(handler, "GET", "/nowhere", APP);
		expect(response.status).toBe(404);
		expect(response.headers).toEqual({ "access-control-allow-origin": "*" });
	});

	test("a Fetch response, also one with headers that cannot be changed", async () => {
		const handler = bartok()
			.use(cors({ origin: APP }))
			.get("/plain", () => new Response("ok", { headers: { vary: "Accept" } }))
			.get("/redirect", () =>
				Response.redirect("http://localhost/elsewhere", 302),
			)
			.createHandler();

		const plain = await call(handler, "GET", "/plain", APP);
		expect(plain.headers["access-control-allow-origin"]).toBe(APP);
		expect(plain.headers.vary).toBe("Accept, Origin");

		const redirect = await call(handler, "GET", "/redirect", APP);
		expect(redirect.status).toBe(302);
		expect(redirect.headers).toEqual({
			location: "http://localhost/elsewhere",
			"access-control-allow-origin": APP,
			vary: "Origin",
		});
	});
});

describe("a preflight", () => {
	test("is answered with the methods that the path has", async () => {
		const handler = bartok()
			.use(cors())
			.get("/notes", ok)
			.post("/notes", ok)
			.delete("/notes/{id}", ok)
			.createHandler();

		expect(await preflight(handler, "/notes", APP, "POST")).toEqual({
			status: 204,
			headers: {
				allow: "GET, POST, HEAD, OPTIONS",
				"access-control-allow-origin": "*",
				"access-control-allow-methods": "GET, POST, HEAD",
			},
		});
		expect(
			(await preflight(handler, "/notes/7", APP, "DELETE")).headers[
				"access-control-allow-methods"
			],
		).toBe("DELETE");
	});

	test("for a method that the path does not have is told only the methods", async () => {
		const handler = bartok().use(cors()).get("/notes", ok).createHandler();
		expect(await preflight(handler, "/notes", APP, "DELETE")).toEqual({
			status: 204,
			headers: { allow: "GET, HEAD, OPTIONS" },
		});
	});

	describe("for a path that two patterns have", () => {
		const shared = (methods: string) => ({
			status: 204,
			headers: {
				"access-control-allow-origin": "*",
				"access-control-allow-methods": methods,
			},
		});

		test("is answered by the route that the request would go to", async () => {
			const handler = bartok()
				.use(cors())
				.get("/files{+rest}", ok)
				.post("/files/upload", ok)
				.delete("/items/{id}", ok)
				.get("/items/special", ok)
				.createHandler();

			// The requests themselves are answered, and may be read.
			for (const [method, path] of [
				["GET", "/files/upload"],
				["DELETE", "/items/special"],
			] as const) {
				const answer = await call(handler, method, path, APP);
				expect(answer.status).toBe(200);
				expect(answer.headers["access-control-allow-origin"]).toBe("*");
			}

			// So their preflights are allowed, by the other pattern's route.
			expect(await preflight(handler, "/files/upload", APP, "GET")).toEqual(
				shared("GET, HEAD"),
			);
			expect(await preflight(handler, "/items/special", APP, "DELETE")).toEqual(
				shared("DELETE"),
			);

			// The pattern's own methods are as before, with what it has.
			expect(await preflight(handler, "/files/upload", APP, "POST")).toEqual({
				status: 204,
				headers: {
					"access-control-allow-origin": "*",
					"access-control-allow-methods": "POST",
					allow: "POST, OPTIONS",
				},
			});
			// And a method that no route has for the path is not allowed.
			expect(await preflight(handler, "/files/upload", APP, "DELETE")).toEqual({
				status: 204,
				headers: { allow: "POST, OPTIONS" },
			});
		});

		test("with the options of that route", async () => {
			const handler = bartok()
				.use(cors({ origin: APP, credentials: true, maxAge: 600 }))
				.get("/files{+rest}", ok)
				.put("/files{+rest}", corsOptions({ origin: [APP, OTHER] }), ok)
				.post("/files/upload", corsOptions(false), ok)
				.get("/open{+rest}", corsOptions(false), ok)
				.post("/open/door", ok)
				.createHandler();

			// A route for `OPTIONS` is there for the other pattern alone.
			expect(await preflight(handler, "/files/upload", APP, "GET")).toEqual({
				status: 204,
				headers: {
					"access-control-allow-origin": APP,
					"access-control-allow-methods": "GET, HEAD",
					"access-control-allow-credentials": "true",
					"access-control-max-age": "600",
					allow: "GET, PUT, HEAD, OPTIONS",
				},
			});
			expect(
				(await preflight(handler, "/files/upload", OTHER, "PUT")).headers,
			).toMatchObject({
				"access-control-allow-origin": OTHER,
				"access-control-allow-methods": "PUT",
			});
			expect(
				(await preflight(handler, "/files/upload", OTHER, "GET")).headers[
					"access-control-allow-origin"
				],
			).toBeUndefined();
			// Turned off for the route that the request goes to.
			expect(
				(await preflight(handler, "/files/upload", APP, "POST")).headers[
					"access-control-allow-origin"
				],
			).toBeUndefined();
			expect(
				(await preflight(handler, "/open/door", APP, "GET")).headers[
					"access-control-allow-origin"
				],
			).toBeUndefined();
			expect(
				(await preflight(handler, "/open/door", APP, "POST")).headers[
					"access-control-allow-origin"
				],
			).toBe(APP);
		});

		test("a route from before cors shares nothing", async () => {
			const handler = bartok()
				.get("/files{+rest}", ok)
				.use(cors())
				.post("/files/upload", ok)
				.createHandler();

			expect(
				(await call(handler, "GET", "/files/upload", APP)).headers[
					"access-control-allow-origin"
				],
			).toBeUndefined();
			expect(await preflight(handler, "/files/upload", APP, "GET")).toEqual({
				status: 204,
				headers: { allow: "POST, OPTIONS" },
			});
		});
	});

	describe("for patterns that differ by the names of their parameters", () => {
		test("is answered as for one pattern", async () => {
			const handler = bartok()
				.use(cors())
				.get("/users/{id}", ok)
				.put("/users/{name}", ok)
				.get("/files/{dir}/{name}.{ext}", ok)
				.delete("/files/{a}/{b}.{c}", ok)
				.get("/tree{+rest}", ok)
				.post("/tree{+path}", ok)
				.createHandler();

			for (const [path, method, methods] of [
				["/users/1", "PUT", "GET, PUT, HEAD"],
				["/users/1", "GET", "GET, PUT, HEAD"],
				["/files/a/b.txt", "DELETE", "GET, DELETE, HEAD"],
				["/tree/a/b", "POST", "GET, POST, HEAD"],
			] as const) {
				expect(await preflight(handler, path, APP, method)).toEqual({
					status: 204,
					headers: {
						"access-control-allow-origin": "*",
						"access-control-allow-methods": methods,
						allow: `${methods}, OPTIONS`,
					},
				});
			}

			// And an OPTIONS request that is no preflight is told all of them.
			expect(await call(handler, "OPTIONS", "/users/1", APP)).toEqual({
				status: 204,
				headers: { allow: "GET, PUT, HEAD, OPTIONS" },
			});
		});

		test("each route still has what it says for itself", async () => {
			const handler = bartok()
				.use(cors({ origin: APP }))
				.get("/users/{id}", ok)
				.put("/users/{name}", corsOptions({ origin: OTHER }), ok)
				.delete("/users/{user}", corsOptions(false), ok)
				.createHandler();

			expect(
				(await preflight(handler, "/users/1", APP, "GET")).headers,
			).toMatchObject({
				"access-control-allow-origin": APP,
				"access-control-allow-methods": "GET, HEAD",
			});
			expect(
				(await preflight(handler, "/users/1", OTHER, "PUT")).headers,
			).toMatchObject({
				"access-control-allow-origin": OTHER,
				"access-control-allow-methods": "PUT",
			});
			// Not for the origin of another route, and not where it is off.
			for (const [origin, method] of [
				[APP, "PUT"],
				[OTHER, "GET"],
				[APP, "DELETE"],
			] as const) {
				expect(await preflight(handler, "/users/1", origin, method)).toEqual({
					status: 204,
					headers: { allow: "GET, PUT, DELETE, HEAD, OPTIONS" },
				});
			}
		});

		test("a parameter for one segment and one for the rest are two paths", async () => {
			const handler = bartok()
				.use(cors())
				.get("/docs/{page}", ok)
				.post("/docs{+rest}", ok)
				.createHandler();

			expect(await call(handler, "OPTIONS", "/docs/a", APP)).toEqual({
				status: 204,
				headers: { allow: "GET, HEAD, OPTIONS" },
			});
			expect(await call(handler, "OPTIONS", "/docs/a/b", APP)).toEqual({
				status: 204,
				headers: { allow: "POST, OPTIONS" },
			});
		});
	});

	test("for a path without routes is not answered", async () => {
		const handler = bartok().use(cors()).get("/notes", ok).createHandler();
		expect(await preflight(handler, "/nowhere", APP, "GET")).toEqual({
			status: 404,
			headers: {},
		});
	});

	test("from an origin that may not is told only the methods", async () => {
		const handler = bartok()
			.use(cors({ origin: APP }))
			.get("/notes", ok)
			.createHandler();
		expect((await preflight(handler, "/notes", OTHER, "GET")).headers).toEqual({
			allow: "GET, HEAD, OPTIONS",
		});
	});

	test("allows the headers it asks for, or the ones that are named", async () => {
		const asked = { "access-control-request-headers": "x-a, x-b" };
		const reflecting = bartok().use(cors()).get("/a", ok).createHandler();
		expect(
			(await preflight(reflecting, "/a", APP, "GET", asked)).headers[
				"access-control-allow-headers"
			],
		).toBe("x-a, x-b");
		expect(
			(await preflight(reflecting, "/a", APP, "GET")).headers[
				"access-control-allow-headers"
			],
		).toBeUndefined();

		const naming = bartok()
			.use(cors({ allowHeaders: ["content-type", "authorization"] }))
			.get("/a", ok)
			.createHandler();
		expect(
			(await preflight(naming, "/a", APP, "GET", asked)).headers[
				"access-control-allow-headers"
			],
		).toBe("content-type, authorization");
	});

	test("an empty list of headers allows none", async () => {
		const none = bartok()
			.use(cors({ allowHeaders: [] }))
			.post("/a", ok)
			.createHandler();

		// The preflight is answered, without the header: the browser then
		// lets through the headers that are always allowed, and no other.
		expect(
			(
				await preflight(none, "/a", APP, "POST", {
					"access-control-request-headers": "x-secret, authorization",
				})
			).headers,
		).toEqual({
			"access-control-allow-origin": "*",
			"access-control-allow-methods": "POST",
			allow: "POST, OPTIONS",
		});
	});

	test("says the rest of what was asked of it", async () => {
		const handler = bartok()
			.use(
				cors({
					origin: APP,
					credentials: true,
					maxAge: 600,
					privateNetworkAccess: true,
					exposeHeaders: ["x-total"],
				}),
			)
			.get("/a", ok)
			.createHandler();

		expect((await preflight(handler, "/a", APP, "GET")).headers).toEqual({
			allow: "GET, HEAD, OPTIONS",
			"access-control-allow-origin": APP,
			"access-control-allow-methods": "GET, HEAD",
			"access-control-allow-credentials": "true",
			"access-control-max-age": "600",
		});
		expect(
			(
				await preflight(handler, "/a", APP, "GET", {
					"access-control-request-private-network": "true",
				})
			).headers["access-control-allow-private-network"],
		).toBe("true");
		// It has to ask for it.
		for (const asked of ["false", "0", "", "TRUE", "true, true"]) {
			expect(
				(
					await preflight(handler, "/a", APP, "GET", {
						"access-control-request-private-network": asked,
					})
				).headers,
			).not.toHaveProperty("access-control-allow-private-network");
		}
	});

	test.each([NaN, Infinity, -1, 1.5, "600" as unknown as number])(
		"a maxAge of %s is refused when it is written",
		(maxAge) => {
			expect(() => cors({ maxAge })).toThrow(TypeError);
			expect(() => cors({ maxAge })).toThrow(/maxAge/);
			// For one route, when the handler is made.
			const app = bartok().use(cors()).get("/a", corsOptions({ maxAge }), ok);
			expect(() => app.createHandler()).toThrow(/maxAge/);
		},
	);

	test("a maxAge of 0 is said", async () => {
		const handler = bartok()
			.use(cors({ maxAge: 0 }))
			.get("/a", ok)
			.createHandler();
		expect(
			(await preflight(handler, "/a", APP, "GET")).headers[
				"access-control-max-age"
			],
		).toBe("0");
	});

	test("an OPTIONS request that is none is told the methods", async () => {
		const handler = bartok().use(cors()).get("/a", ok).createHandler();
		expect(await call(handler, "OPTIONS", "/a", APP)).toEqual({
			status: 204,
			headers: { allow: "GET, HEAD, OPTIONS" },
		});
	});

	test("does not run the hooks that come after cors", async () => {
		const ran: string[] = [];
		const handler = bartok()
			.beforeHandler(() => void ran.push("before cors"))
			.use(cors())
			.beforeHandler(() => void ran.push("authentication"))
			.get("/a", ok)
			.createHandler();
		await preflight(handler, "/a", APP, "GET");
		expect(ran).toEqual(["before cors"]);
	});

	test("is answered where an app with cors is used under a prefix", async () => {
		const handler = bartok()
			.get("/outside", ok)
			.use(
				"/api",
				bartok()
					.use(cors({ origin: APP }))
					.get("/notes", ok),
			)
			.createHandler();
		expect(
			(await preflight(handler, "/api/notes", APP, "GET")).headers[
				"access-control-allow-origin"
			],
		).toBe(APP);
		expect((await preflight(handler, "/outside", APP, "GET")).status).toBe(405);
	});

	test("is answered for a single route in a group, which cors cannot be given to itself", async () => {
		const shared = cors({ origin: APP });
		expect(() =>
			// @ts-expect-error -- a plugin, which has a route hook, is no chain
			bartok().get("/a", shared, ok),
		).toThrow("cannot have routes of its own");
		// @ts-expect-error -- and a chain cannot use it
		expect(() => chain().use(shared)).toThrow("cannot use an app or a plugin");

		const handler = bartok()
			.get("/a", ok)
			.useGroup((group) => group.use(shared).get("/b", ok))
			.get("/c", ok)
			.createHandler();
		expect(
			(await preflight(handler, "/b", APP, "GET")).headers[
				"access-control-allow-origin"
			],
		).toBe(APP);
		expect((await preflight(handler, "/a", APP, "GET")).status).toBe(405);
		expect((await preflight(handler, "/c", APP, "GET")).status).toBe(405);
		expect((await call(handler, "GET", "/c", APP)).headers).toEqual({
			"content-type": TEXT,
		});
	});
});

describe("what a route says for itself", () => {
	test("is what its responses and the preflights for its method get", async () => {
		const handler = bartok()
			.use(cors({ origin: APP, maxAge: 60 }))
			.get("/notes", ok)
			.post("/notes", corsOptions({ origin: OTHER, credentials: true }), ok)
			.createHandler();

		expect(
			(await call(handler, "GET", "/notes", APP)).headers[
				"access-control-allow-origin"
			],
		).toBe(APP);
		const posted = (await call(handler, "POST", "/notes", OTHER)).headers;
		expect(posted["access-control-allow-origin"]).toBe(OTHER);
		expect(posted["access-control-allow-credentials"]).toBe("true");

		// A preflight is answered by what the method that it asks for says,
		// and is told no method that says something else.
		expect((await preflight(handler, "/notes", OTHER, "POST")).headers).toEqual(
			{
				allow: "GET, POST, HEAD, OPTIONS",
				"access-control-allow-origin": OTHER,
				"access-control-allow-methods": "POST",
				"access-control-allow-credentials": "true",
				// What it did not change is as it was.
				"access-control-max-age": "60",
			},
		);
		expect(
			(await preflight(handler, "/notes", OTHER, "GET")).headers[
				"access-control-allow-origin"
			],
		).toBeUndefined();
	});

	// A browser keeps the answer to a preflight for every method that it
	// lists, and then sends a request of such a method without asking.
	test("a preflight is not told the methods that are not for its origin", async () => {
		const handler = bartok()
			.use(cors({ origin: APP, credentials: true, maxAge: 600 }))
			.get("/notes/{id}", corsOptions({ origin: [APP, OTHER] }), ok)
			.put("/notes/{id}", ok)
			.delete("/notes/{id}", ok)
			.createHandler();

		// Reading is shared with both, writing with the one.
		const reading = await preflight(handler, "/notes/1", OTHER, "GET");
		expect(reading.headers).toEqual({
			allow: "GET, PUT, DELETE, HEAD, OPTIONS",
			"access-control-allow-origin": OTHER,
			"access-control-allow-methods": "GET, HEAD",
			"access-control-allow-credentials": "true",
			"access-control-max-age": "600",
		});
		expect(
			(await preflight(handler, "/notes/1", OTHER, "DELETE")).headers[
				"access-control-allow-origin"
			],
		).toBeUndefined();

		// Routes that say the same are told together, also to the one.
		expect(
			(await preflight(handler, "/notes/1", APP, "PUT")).headers[
				"access-control-allow-methods"
			],
		).toBe("PUT, DELETE");
		expect(
			(await preflight(handler, "/notes/1", APP, "GET")).headers[
				"access-control-allow-methods"
			],
		).toBe("GET, HEAD");
	});

	test.each<[string, Parameters<typeof corsOptions>[0], string]>([
		["the same, written again", { origin: [OTHER, APP] }, "GET, PUT, HEAD"],
		["other origins", { origin: APP }, "PUT"],
		["credentials", { origin: [APP, OTHER], credentials: true }, "PUT"],
		["other headers", { origin: [APP, OTHER], allowHeaders: ["x-a"] }, "PUT"],
		["no headers", { origin: [APP, OTHER], allowHeaders: [] }, "PUT"],
		["another time to keep it", { origin: [APP, OTHER], maxAge: 5 }, "PUT"],
		[
			"a private network",
			{ origin: [APP, OTHER], privateNetworkAccess: true },
			"PUT",
		],
		["a function", { origin: () => true }, "PUT"],
		// What a script may read is not in the answer to a preflight.
		[
			"other headers to read",
			{ origin: [APP, OTHER], exposeHeaders: ["x-total"] },
			"GET, PUT, HEAD",
		],
	])("a preflight for a route with %s", async (_name, options, methods) => {
		const handler = bartok()
			.use(cors({ origin: [APP, OTHER] }))
			.get("/a", ok)
			.put("/a", corsOptions(options), ok)
			.createHandler();

		expect(
			(await preflight(handler, "/a", APP, "PUT")).headers[
				"access-control-allow-methods"
			],
		).toBe(methods);
	});

	test("a preflight for routes with the same function is told both", async () => {
		const origin = () => true;
		const handler = bartok()
			.use(cors({ origin }))
			.get("/a", ok)
			.put("/a", corsOptions({ exposeHeaders: ["x-total"] }), ok)
			.createHandler();

		expect(
			(await preflight(handler, "/a", APP, "PUT")).headers[
				"access-control-allow-methods"
			],
		).toBe("GET, PUT, HEAD");
	});

	test("turned off, the route is not shared", async () => {
		const handler = bartok()
			.use(cors())
			.get("/notes", ok)
			.delete("/notes", corsOptions(false), ok)
			.get("/internal", corsOptions(false), ok)
			.createHandler();

		expect((await call(handler, "DELETE", "/notes", APP)).headers).toEqual({
			"content-type": TEXT,
		});
		expect((await preflight(handler, "/notes", APP, "GET")).headers).toEqual({
			allow: "GET, DELETE, HEAD, OPTIONS",
			"access-control-allow-origin": "*",
			"access-control-allow-methods": "GET, HEAD",
		});
		expect((await preflight(handler, "/notes", APP, "DELETE")).headers).toEqual(
			{ allow: "GET, DELETE, HEAD, OPTIONS" },
		);
		// A path with nothing to share gets no route for OPTIONS.
		expect((await preflight(handler, "/internal", APP, "GET")).status).toBe(
			405,
		);
	});

	test("applies to the routes after it in a group", async () => {
		const handler = bartok()
			.use(cors({ origin: APP }))
			.useGroup("/public", (group) =>
				group.use(corsOptions({ origin: "*" })).get("/feed", ok),
			)
			.get("/notes", ok)
			.createHandler();
		expect(
			(await call(handler, "GET", "/public/feed", OTHER)).headers[
				"access-control-allow-origin"
			],
		).toBe("*");
		expect(
			(await call(handler, "GET", "/notes", OTHER)).headers[
				"access-control-allow-origin"
			],
		).toBeUndefined();
	});
});

describe("a path that answers OPTIONS itself", () => {
	test("with a route for OPTIONS: preflights are answered before it", async () => {
		const ran: string[] = [];
		const handler = bartok()
			.use(cors({ origin: APP, maxAge: 60 }))
			.beforeHandler(() => void ran.push("after cors"))
			.get("/a", ok)
			.options("/a", () => text("written"))
			.createHandler();

		expect(await preflight(handler, "/a", APP, "GET")).toEqual({
			status: 204,
			headers: {
				allow: "GET, HEAD, OPTIONS",
				"access-control-allow-origin": APP,
				"access-control-allow-methods": "GET, HEAD",
				"access-control-max-age": "60",
			},
		});
		expect(ran).toEqual([]);

		// What is not a preflight, or not allowed, is the route's: a
		// response like any other.
		const plain = await call(handler, "OPTIONS", "/a", APP);
		expect(plain.status).toBe(200);
		expect(plain.headers).toEqual({
			"content-type": TEXT,
			"access-control-allow-origin": APP,
			vary: "Origin",
		});
		expect((await preflight(handler, "/a", APP, "DELETE")).status).toBe(200);
		expect((await preflight(handler, "/a", OTHER, "GET")).status).toBe(200);
	});

	test("with a route for OPTIONS from before cors: that route has the preflights too", async () => {
		// It is not a route of `cors()`, which can put nothing in front of
		// it, and it comes before the route that is added for the path.
		const handler = bartok()
			.options("/a", () => text("mine"))
			.all("/b", () => text("every"))
			.use(cors())
			.put("/a", ok)
			.put("/b", ok)
			.createHandler();

		expect(await preflight(handler, "/a", APP, "PUT")).toEqual({
			status: 200,
			headers: { "content-type": TEXT },
		});
		expect(
			(await call(handler, "PUT", "/a", APP)).headers[
				"access-control-allow-origin"
			],
		).toBe("*");

		// A route for every method from before is behind the one for
		// OPTIONS that is added.
		expect((await preflight(handler, "/b", APP, "PUT")).headers).toEqual({
			allow: "PUT, OPTIONS",
			"access-control-allow-origin": "*",
			"access-control-allow-methods": "PUT",
		});
	});

	test("with a route for OPTIONS that turns it off is left alone", async () => {
		const handler = bartok()
			.use(cors())
			.get("/a", ok)
			.options("/a", corsOptions(false), () => text("written"))
			.createHandler();
		expect(await preflight(handler, "/a", APP, "GET")).toEqual({
			status: 200,
			headers: { "content-type": TEXT },
		});
	});

	test("with a route for every method: a preflight for any method is allowed", async () => {
		const handler = bartok()
			.use(cors())
			.all("/proxy{+rest}", () => text("proxied"))
			.get("/both", ok)
			.all("/both", () => text("the rest"))
			.createHandler();

		expect(await preflight(handler, "/proxy/x", APP, "PATCH")).toEqual({
			status: 204,
			headers: {
				"access-control-allow-origin": "*",
				"access-control-allow-methods": "PATCH",
			},
		});
		expect(
			(await preflight(handler, "/both", APP, "PUT")).headers[
				"access-control-allow-methods"
			],
		).toBe("GET, HEAD, PUT");

		// A route for a method that says something else is not told to a
		// preflight which the route for every method answers.
		const apart = bartok()
			.use(cors())
			.get("/both", corsOptions({ origin: APP }), ok)
			.all("/both", () => text("the rest"))
			.createHandler();
		expect(
			(await preflight(apart, "/both", OTHER, "PUT")).headers[
				"access-control-allow-methods"
			],
		).toBe("PUT");
		// What is not a preflight is the route's.
		expect((await call(handler, "OPTIONS", "/proxy/x", APP)).status).toBe(200);
		expect((await call(handler, "OPTIONS", "/both")).status).toBe(200);
	});

	test("with a route for every method that says its methods: only for those", async () => {
		const handler = bartok()
			.use(cors())
			.all("/rpc", corsOptions({ methods: ["GET", "POST"] }), () => text("rpc"))
			.createHandler();
		expect(await preflight(handler, "/rpc", APP, "POST")).toEqual({
			status: 204,
			headers: {
				"access-control-allow-origin": "*",
				"access-control-allow-methods": "GET, POST, HEAD",
			},
		});
		// Not one of them: the route gets the request, as it gets what is
		// not a preflight.
		const other = await preflight(handler, "/rpc", APP, "PUT");
		expect(other.status).toBe(200);
		expect(other.headers["access-control-allow-methods"]).toBeUndefined();
	});

	test.each([
		[
			"on the route",
			() =>
				bartok()
					.use(cors())
					.get("/items", corsOptions({ methods: ["GET", "DELETE"] }), ok),
		],
		[
			"from cors() itself",
			() =>
				bartok()
					.use(cors({ methods: ["GET", "POST"] }))
					.all("/rpc", ok)
					.post("/items", ok),
		],
		[
			"from what is said for the routes after it",
			() =>
				bartok()
					.use(cors())
					.use(corsOptions({ methods: ["GET", "POST"] }))
					.all("/rpc", ok)
					.options("/items", ok),
		],
	])(
		"a route for one method that is given methods, %s: no handler is made",
		(_name, make) => {
			const app = make();
			expect(() => app.createHandler()).toThrow(TypeError);
			expect(() => app.createHandler()).toThrow(
				/ \/items has `methods` in its corsOptions\(\).*a route for every method/,
			);
		},
	);

	test("methods without cors() say nothing, and nothing is refused", async () => {
		const handler = bartok()
			.get("/items", corsOptions({ methods: ["GET", "DELETE"] }), ok)
			.createHandler();
		expect((await call(handler, "GET", "/items", APP)).status).toBe(200);
	});

	test("with a route for every method that turns it off is left alone", async () => {
		const handler = bartok()
			.use(cors())
			.all("/proxy", corsOptions(false), () => text("proxied"))
			.createHandler();
		expect(await preflight(handler, "/proxy", APP, "GET")).toEqual({
			status: 200,
			headers: { "content-type": TEXT },
		});
	});
});
