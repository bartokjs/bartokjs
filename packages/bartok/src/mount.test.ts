import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { connect } from "node:net";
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
import { createClient, type RouteTable } from "./client.ts";
import { bartok, compose, takes } from "./http.ts";
import { mount, type Mount } from "./mount.ts";
import { parseJson } from "./parse-json.ts";
import type { BaseContext } from "./request.ts";
import { rewrite } from "./composer.ts";
import { cors } from "./cors.ts";
import { text, type JsonResponse } from "./response.ts";

// A handler of the Fetch API that says what it was given.
const seen = async (request: Request): Promise<Response> => {
	const url = new URL(request.url);
	return Response.json({
		method: request.method,
		url: request.url,
		path: url.pathname,
		search: url.search,
		header: request.headers.get("x-test"),
		body: request.body ? await request.text() : null,
	});
};

interface Seen {
	method: string;
	url: string;
	path: string;
	search: string;
	header: string | null;
	body: string | null;
}

const errors: unknown[] = [];

// One server for each app, on a port of its own.
const servers: Server[] = [];
async function serve(app: {
	createHandler(options: { onUnhandledError(error: unknown): void }): any;
}): Promise<{ origin: string; port: number }> {
	const server = createServer(
		createNodeListener(
			app.createHandler({ onUnhandledError: (error) => errors.push(error) }),
			{ onUnhandledError: (error) => errors.push(error) },
		),
	);
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as AddressInfo).port;
	return { origin: `http://127.0.0.1:${port}`, port };
}

afterAll(() => {
	for (const server of servers) server.close();
});

const get = async (url: string, init?: RequestInit): Promise<Seen> =>
	(await (await fetch(url, init)).json()) as Seen;

// One request as raw bytes on a connection of its own.
function raw(port: number, request: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const socket = connect(port, "127.0.0.1");
		let answer = "";
		socket.on("data", (chunk) => (answer += chunk.toString("latin1")));
		socket.on("end", () => resolve(answer));
		socket.on("error", reject);
		socket.write(request);
	});
}

describe("an app that is a mounted handler", () => {
	let origin: string;
	let port: number;

	beforeAll(async () => {
		const app = bartok()
			.get("/api/mine", () => text("a route of the app"))
			.get("/to-the-mount", () => rewrite("/api/rewritten"))
			.afterSerialization((response) => {
				response.headers.set("x-from-a-hook", "yes");
			})
			.afterHandler(() => text("an afterHandler ran", { status: 500 }))
			.derive("user", () => "ada")
			.use("/api", mount(seen))
			.use("/whole", mount(seen, { stripPrefix: false }))
			.use(
				"/with-context",
				mount<BaseContext & { user: string }>((_request, ctx) =>
					Response.json({ user: ctx.user, pattern: ctx.route.pattern }),
				),
			)
			.use(
				"/cookies",
				mount(() => {
					const headers = new Headers({ "content-type": "text/plain" });
					headers.append("set-cookie", "a=1; Path=/");
					headers.append("set-cookie", "b=2; Path=/");
					return new Response("set", { status: 201, headers });
				}),
			)
			.use(
				"/stream",
				mount(
					() =>
						new Response(
							new ReadableStream<Uint8Array>({
								start(controller) {
									controller.enqueue(new TextEncoder().encode("one "));
									controller.enqueue(new TextEncoder().encode("two"));
									controller.close();
								},
							}),
						),
				),
			)
			.use("/parsed", bartok().use(parseJson()).use(mount(seen)))
			.use(
				"/throws",
				mount(() => {
					throw new Error("the handler threw");
				}),
			);

		({ origin, port } = await serve(app));
	});

	test("is given every path under its prefix, without the prefix", async () => {
		expect(await get(`${origin}/api/users/7?page=2`)).toEqual({
			method: "GET",
			url: `${origin}/users/7?page=2`,
			path: "/users/7",
			search: "?page=2",
			header: null,
			body: null,
		});
	});

	test("the prefix itself is the root, with a slash at its end or without", async () => {
		expect((await get(`${origin}/api`)).path).toBe("/");
		expect((await get(`${origin}/api/`)).path).toBe("/");
		expect((await get(`${origin}/api?x=1`)).url).toBe(`${origin}/?x=1`);
	});

	test("with `stripPrefix: false` it is given the whole path", async () => {
		expect((await get(`${origin}/whole/users/7`)).path).toBe("/whole/users/7");
		expect((await get(`${origin}/whole`)).path).toBe("/whole");
	});

	test("the method, the headers and the body go to it", async () => {
		const answer = await get(`${origin}/api/users`, {
			method: "POST",
			headers: { "x-test": "a header", "content-type": "text/plain" },
			body: "a body",
		});

		expect(answer).toMatchObject({
			method: "POST",
			path: "/users",
			header: "a header",
			body: "a body",
		});
	});

	test.each(["PUT", "PATCH", "DELETE", "OPTIONS"])(
		"a %s goes to it too",
		async (method) => {
			expect((await get(`${origin}/api/x`, { method })).method).toBe(method);
		},
	);

	test("a HEAD goes to it as a HEAD, and its answer has no body", async () => {
		const response = await fetch(`${origin}/api/x`, { method: "HEAD" });

		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("application/json");
		expect(await response.text()).toBe("");
	});

	test("the path that it is given is the one that the request was routed by", async () => {
		// Dots are resolved before a route is looked for, so the handler must
		// not see them: it would take the path for another one.
		const answer = await raw(
			port,
			"GET /api/x/../users/%2e%2e/admin HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n",
		);

		expect(answer).toContain('"url":"http://example.com/admin"');
		expect(answer).toContain('"path":"/admin"');
	});

	test("after a rewrite, the path is the new one", async () => {
		expect((await get(`${origin}/to-the-mount`)).path).toBe("/rewritten");
	});

	test("a route of the app with a more exact pattern answers first", async () => {
		expect(await (await fetch(`${origin}/api/mine`)).text()).toBe(
			"a route of the app",
		);
	});

	test("the context of the route is its second argument", async () => {
		expect(await (await fetch(`${origin}/with-context/x`)).json()).toEqual({
			user: "ada",
			pattern: "/with-context{+rest}",
		});
	});

	test("the status and the headers of its response are sent, each cookie by itself", async () => {
		const response = await fetch(`${origin}/cookies`);

		expect(response.status).toBe(201);
		expect(response.headers.get("content-type")).toBe("text/plain");
		expect(response.headers.getSetCookie()).toEqual([
			"a=1; Path=/",
			"b=2; Path=/",
		]);
		expect(await response.text()).toBe("set");
	});

	test("a response that is a stream is sent", async () => {
		expect(await (await fetch(`${origin}/stream`)).text()).toBe("one two");
	});

	test("the hooks before the place where it is used run for it, and no afterHandler", async () => {
		const response = await fetch(`${origin}/api/x`);

		// The `afterHandler` of the app would have made it a 500.
		expect(response.status).toBe(200);
		expect(response.headers.get("x-from-a-hook")).toBe("yes");
	});

	test("a body that was read before it is a 500 that says so", async () => {
		errors.length = 0;
		const response = await fetch(`${origin}/parsed/x`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});

		expect(response.status).toBe(500);
		expect(errors).toHaveLength(1);
		expect(String(errors[0])).toContain(
			"mount() cannot give the body of this request to its handler, because it was read already",
		);
	});

	test("what it throws is an error of the route", async () => {
		errors.length = 0;
		const response = await fetch(`${origin}/throws`);

		expect(response.status).toBe(500);
		expect(errors.map(String)).toEqual(["Error: the handler threw"]);
	});

	test.each([
		["no host", "Host: \r\n"],
		["a host that is none", "Host: evil/admin?\r\n"],
	])("a request with %s is a 400, and not given to it", async (_name, host) => {
		const answer = await raw(
			port,
			`GET /api/x HTTP/1.1\r\n${host}Connection: close\r\n\r\n`,
		);

		expect(answer.startsWith("HTTP/1.1 400 ")).toBe(true);
	});
});

describe("with a `toRequest` of its own", () => {
	let origin: string;
	let port: number;
	const made: string[] = [];

	beforeAll(async () => {
		const toRequest = (
			request: BaseContext["request"],
			path: string,
		): Request => {
			made.push(`${request.method} ${path}`);
			return new Request(`http://made.example${path}`, {
				method: request.method,
				headers: { "x-test": "made by toRequest" },
			});
		};

		const app = bartok()
			.use("/api", mount(seen, { toRequest }))
			.use("/whole", mount(seen, { toRequest, stripPrefix: false }))
			.use(
				"/as-it-is",
				mount(seen, {
					toRequest: (request, path) => request.toWebRequest(path),
				}),
			)
			.post(
				"/read",
				parseJson(),
				mount(seen, {
					toRequest: (request, path) => request.toWebRequest(path),
				}).handler,
			)
			.use(
				"/throws",
				mount(seen, {
					toRequest: () => {
						throw new Error("toRequest threw");
					},
				}),
			);

		({ origin, port } = await serve(app));
	});

	test("the handler is given what it returns", async () => {
		made.length = 0;
		const answer = await get(`${origin}/api/users/7?x=1`, {
			headers: { "x-test": "sent" },
		});

		expect(answer).toMatchObject({
			url: "http://made.example/users/7",
			header: "made by toRequest",
		});
		expect(made).toEqual(["GET /users/7"]);
	});

	test("the path is without the prefix, or with it when told", async () => {
		made.length = 0;
		await get(`${origin}/api`);
		await get(`${origin}/whole/users`);
		await get(`${origin}/api/a/../b`);

		expect(made).toEqual(["GET /", "GET /whole/users", "GET /b"]);
	});

	test("one that gives the request's own does what no option does", async () => {
		const answer = await get(`${origin}/as-it-is/users?x=1`, {
			method: "POST",
			headers: { "x-test": "sent" },
			body: "a body",
		});

		expect(answer).toMatchObject({
			method: "POST",
			url: `${origin}/users?x=1`,
			header: "sent",
			body: "a body",
		});
	});

	test("a request with a host that is none is a 400, and it is not asked", async () => {
		made.length = 0;
		const answer = await raw(
			port,
			"GET /api/x HTTP/1.1\r\nHost: evil/admin?\r\nConnection: close\r\n\r\n",
		);

		expect(answer.startsWith("HTTP/1.1 400 ")).toBe(true);
		expect(made).toEqual([]);
	});

	test("a body that was read already is the error that says so", async () => {
		errors.length = 0;
		const response = await fetch(`${origin}/read`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});

		expect(response.status).toBe(500);
		expect(String(errors[0])).toContain(
			"mount() cannot give the body of this request to its handler, because it was read already",
		);
	});

	test("what it throws is an error of the route", async () => {
		errors.length = 0;
		const response = await fetch(`${origin}/throws/x`);

		expect(response.status).toBe(500);
		expect(errors.map(String)).toEqual(["Error: toRequest threw"]);
	});
});

describe("with `cors()` before it", () => {
	const APP = "https://app.example";

	test("a preflight is answered for it, and its answers get the headers", async () => {
		const { origin } = await serve(
			bartok()
				.use(cors({ origin: APP }))
				.use("/api", mount(seen)),
		);

		const preflight = await fetch(`${origin}/api/users`, {
			method: "OPTIONS",
			headers: { origin: APP, "access-control-request-method": "PATCH" },
		});
		expect(preflight.status).toBe(204);
		expect(preflight.headers.get("access-control-allow-origin")).toBe(APP);
		expect(preflight.headers.get("access-control-allow-methods")).toBe("PATCH");

		const response = await fetch(`${origin}/api/users`, {
			headers: { origin: APP },
		});
		expect(response.headers.get("access-control-allow-origin")).toBe(APP);
		expect(((await response.json()) as Seen).path).toBe("/users");

		// An OPTIONS that is no preflight is the handler's to answer.
		const options = await fetch(`${origin}/api/users`, { method: "OPTIONS" });
		expect(((await options.json()) as Seen).method).toBe("OPTIONS");
	});
});

describe("used at the root", () => {
	test("it is given what no other route takes, with its path as it is", async () => {
		const { origin } = await serve(
			bartok()
				.get("/health", () => text("ok"))
				.use(mount(seen)),
		);

		expect(await (await fetch(`${origin}/health`)).text()).toBe("ok");
		expect((await get(`${origin}/anything/else`)).path).toBe("/anything/else");
		expect((await get(`${origin}/`)).path).toBe("/");
	});
});

describe("the routes of a mounted handler, said one by one", () => {
	let origin: string;
	const hono = mount(seen);

	beforeAll(async () => {
		const marked = compose().afterSerialization((response) => {
			response.headers.set("x-marked", "yes");
		});

		const api = bartok()
			.get("/users", hono.handler)
			.get("/users/{id}", marked, hono.handler)
			.post("/users", hono.handler)
			.useGroup("/v2", (group) => group.get("/users", hono.handler));

		({ origin } = await serve(
			bartok()
				.use("/api", api)
				.get("/top", hono.handler)
				.onRoutesResolved(({ routes }) => {
					patterns.push(
						...routes.map((route) => `${route.method} ${route.pattern}`),
					);
				})
				.use("/seen", bartok().get("/a/{b}", hono.handler)),
		));
	});

	const patterns: string[] = [];

	test("each is given its path without what the route was put under", async () => {
		expect((await get(`${origin}/api/users`)).path).toBe("/users");
		expect((await get(`${origin}/api/users/7?x=1`)).url).toBe(
			`${origin}/users/7?x=1`,
		);
		expect((await get(`${origin}/api/v2/users`)).path).toBe("/users");
		expect((await get(`${origin}/top`)).path).toBe("/top");
	});

	test("a path that was not said is a 404, and a method that was not is a 405", async () => {
		expect((await fetch(`${origin}/api/other`)).status).toBe(404);

		const response = await fetch(`${origin}/api/users/7`, { method: "POST" });
		expect(response.status).toBe(405);
		expect(response.headers.get("allow")).toBe("GET, HEAD");
	});

	test("a chain of a route applies to it", async () => {
		expect((await fetch(`${origin}/api/users/7`)).headers.get("x-marked")).toBe(
			"yes",
		);
		expect((await fetch(`${origin}/api/users`)).headers.get("x-marked")).toBe(
			null,
		);
	});

	test("a route hook is shown them", () => {
		expect(patterns).toEqual(["GET /seen/a/{b}"]);
	});
});

describe("the types", () => {
	interface User {
		id: string;
		name: string;
	}
	interface NewUser {
		name: string;
	}
	interface Problem {
		title: string;
	}

	const hono = mount(seen);

	const api = bartok()
		.get(
			"/users/{id}",
			hono.answers<JsonResponse<User> | JsonResponse<Problem, 404>>(),
		)
		.post("/users", takes<NewUser>(), hono.answers<JsonResponse<User, 201>>())
		.get("/plain", hono.handler);

	const app = bartok().use("/api", api).use("/legacy", mount(seen));

	type Routes = RoutesOf<typeof app>;
	type Route<M, P> = Extract<Routes, { method: M; pattern: P }>;

	test("what `mount` returns is what an app with such a route is", () => {
		const written = bartok().any("{+rest}", (): Promise<Response> =>
			Promise.resolve(new Response()),
		);

		expectTypeOf<RoutesOf<Mount>>().toEqualTypeOf<RoutesOf<typeof written>>();
		expectTypeOf(mount(seen)).toExtend<typeof written>();
		expectTypeOf(written).not.toExtend<Mount>();
		expectTypeOf(mount(seen)).toEqualTypeOf<Mount>();
	});

	test("a route has the responses that it claims, and takes the body that is said", () => {
		expectTypeOf<
			Route<"GET", "/api/users/{id}">["response"]["status"]
		>().toEqualTypeOf<200 | 404>();
		expectTypeOf<Route<"POST", "/api/users">["takes"]>().toEqualTypeOf<{
			body: { "application/json": NewUser };
		}>();
		expectTypeOf<Route<"GET", "/api/plain">["response"]>().toBeNever();
		expectTypeOf<Route<"GET", "/api/plain">["takes"]>().toEqualTypeOf<{}>();
	});

	test("the client is typed by the claims", async () => {
		const { origin } = await serve(app);
		const client = createClient<typeof app>({ baseUrl: origin });

		const one = await client.get("/api/users/{id}", { params: { id: "7" } });
		if (one.status === 200) {
			expectTypeOf(one.body).toEqualTypeOf<User>();
		} else if (one.status === 404) {
			expectTypeOf(one.body).toEqualTypeOf<Problem>();
		}
		// What the handler says it was given, which is no user: the claim is
		// not checked.
		expect(one.body).toMatchObject({ method: "GET", path: "/users/7" });

		const made = await client.post("/api/users", { body: { name: "Ada" } });
		if (made.status === 201) expectTypeOf(made.body).toEqualTypeOf<User>();
		expect(made.body).toMatchObject({
			method: "POST",
			path: "/users",
			body: '{"name":"Ada"}',
		});

		// @ts-expect-error The route takes a `NewUser`.
		void (() => client.post("/api/users", { body: { title: "x" } }));

		// A mount without routes is a route for every method, without a type.
		const legacy = await client.get("/legacy{+rest}", {
			params: { rest: "/a/b" },
		});
		expectTypeOf(legacy.body).toBeUnknown();
		expect(legacy.body).toMatchObject({ path: "/a/b" });

		interface Api extends RouteTable<typeof app> {}
		expectTypeOf<Api>().toHaveProperty("GET /api/users/{id}");
	});

	test("a handler that needs more of the context than the route has is refused", () => {
		const needy = mount<BaseContext & { user: string }>(seen);

		// @ts-expect-error There is no `user` in the context of this app.
		bartok().get("/x", needy.handler);
		// @ts-expect-error Nor here.
		bartok().use("/x", needy);

		bartok()
			.derive("user", () => "ada")
			.get("/x", needy.handler)
			.use("/y", needy);
	});
});

describe("a Fetch response whose headers cannot be changed", () => {
	// On Node the headers of what `Response.redirect()` and `fetch()` give
	// refuse every change.
	const APP = "https://app.example";
	const redirect = () => Response.redirect("https://example.com/next", 303);

	test("is that, on this runtime", () => {
		expect(() => redirect().headers.set("x-a", "1")).toThrow(TypeError);
	});

	test("gets the headers of the hooks before it: from a mount, behind `cors()`", async () => {
		const { origin } = await serve(
			bartok()
				.use(cors({ origin: APP }))
				.use("/go", mount(redirect))
				.use(
					"/proxy",
					mount(() => fetch("data:text/plain,from%20upstream")),
				),
		);

		const response = await fetch(`${origin}/go`, {
			headers: { origin: APP },
			redirect: "manual",
		});
		expect(response.status).toBe(303);
		expect(response.headers.get("location")).toBe("https://example.com/next");
		expect(response.headers.get("access-control-allow-origin")).toBe(APP);

		const proxied = await fetch(`${origin}/proxy`, {
			headers: { origin: APP },
		});
		expect(proxied.status).toBe(200);
		expect(proxied.headers.get("access-control-allow-origin")).toBe(APP);
		expect(proxied.headers.get("content-type")).toBe("text/plain");
		expect(await proxied.text()).toBe("from upstream");
	});

	test("from a route, and through every kind of hook on a serialized response", async () => {
		const errors: unknown[] = [];
		const handler = bartok()
			.afterSerialization((response) => {
				response.headers.set("x-outer", "1");
			})
			.use(
				compose().wrap(() => ({
					afterSerialization(response) {
						response.headers.append("x-wrap", "2");
					},
				})),
			)
			.afterSerialization(async (response) => {
				await Promise.resolve();
				response.headers.set("x-inner", "3");
			})
			.get("/go", redirect)
			.createHandler({ onUnhandledError: (error) => errors.push(error) });

		const response = await handler({
			request: { method: "GET", path: "/go" },
		} as BaseContext);

		expect(errors).toEqual([]);
		expect(response.status).toBe(303);
		expect([
			response.headers.get("location"),
			response.headers.get("x-inner"),
			response.headers.get("x-wrap"),
			response.headers.get("x-outer"),
		]).toEqual(["https://example.com/next", "3", "2", "1"]);
	});

	test("that a hook puts in the place of another is one that the next hook can change", async () => {
		const handler = bartok()
			.afterSerialization((response) => {
				response.headers.set("x-outer", "1");
			})
			.afterSerialization(() => redirect())
			.get("/", () => text("replaced"))
			.createHandler();

		const response = await handler({
			request: { method: "GET", path: "/" },
		} as BaseContext);

		expect(response.status).toBe(303);
		expect(response.headers.get("x-outer")).toBe("1");
	});

	test("is given as it is where no hook is, and where its headers can be changed", async () => {
		const given = redirect();
		const plain = new Response("plain");
		let seen: unknown;
		const handler = bartok()
			.get("/untouched", () => given)
			.use(
				bartok()
					.afterSerialization((response) => {
						seen = response;
					})
					.get("/plain", () => plain),
			)
			.createHandler();

		expect(
			await handler({
				request: { method: "GET", path: "/untouched" },
			} as BaseContext),
		).toBe(given);
		expect(
			await handler({
				request: { method: "GET", path: "/plain" },
			} as BaseContext),
		).toBe(plain);
		expect(seen).toBe(plain);
	});

	test("one that cannot be made again fails as it did: `Response.error()`", async () => {
		const errors: unknown[] = [];
		const handler = bartok()
			.afterSerialization((response) => {
				response.headers.set("x-outer", "1");
			})
			.get("/", () => Response.error())
			.createHandler({ onUnhandledError: (error) => errors.push(error) });

		const response = await handler({
			request: { method: "GET", path: "/" },
		} as BaseContext);

		expect(response.status).toBe(500);
		expect(errors).toHaveLength(1);
	});
});
