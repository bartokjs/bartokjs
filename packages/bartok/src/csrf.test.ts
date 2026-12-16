import { describe, expect, expectTypeOf, test } from "vitest";
import { createFetchHandler } from "./adapter-fetch/fetch-handler.ts";
import type { RoutesOf } from "./app.ts";
import { csrf } from "./csrf.ts";
import { bartok, errorMap } from "./http.ts";
import { parseJson } from "./parse-json.ts";
import { json, text } from "./response.ts";

const APP = "https://app.example.com";
const OTHER = "https://other.example.com";
const STRANGER = "https://stranger.test";

// What a route did, to see that one that is refused does nothing.
const done: string[] = [];

const routes = (chain = csrf()) =>
	bartok()
		// What is refused says what was looked at.
		.use(
			errorMap({
				crossSiteRequest: (details) => json(details, { status: 403 }),
			}),
		)
		.use(chain)
		.get("/transfer", () => text("a form"))
		.all("/transfer", (ctx) => {
			done.push(ctx.request.method);
			return text("done");
		});

const handle = createFetchHandler(routes().createHandler());

// The status of the answer, and the details of a refusal.
async function send(
	method: string,
	headers: Record<string, string> = {},
	options: { handle?: typeof handle; url?: string } = {},
): Promise<[number, unknown?]> {
	const response = await (options.handle ?? handle)(
		new Request(options.url ?? `${APP}/transfer`, { method, headers }),
	);
	return response.status === 403
		? [403, await response.json()]
		: [response.status];
}

describe("csrf", () => {
	test("a GET, a HEAD and an OPTIONS pass, whatever they say", async () => {
		const headers = { "sec-fetch-site": "cross-site", origin: OTHER };
		expect(await send("GET", headers)).toEqual([200]);
		expect(await send("HEAD", headers)).toEqual([200]);

		done.length = 0;
		expect(await send("OPTIONS", headers)).toEqual([200]);
		expect(done).toEqual(["OPTIONS"]);
	});

	test("with `Sec-Fetch-Site`, the site's own and the visitor's own pass", async () => {
		for (const method of ["POST", "PUT", "PATCH", "DELETE", "PURGE"]) {
			done.length = 0;
			expect(await send(method, { "sec-fetch-site": "same-origin" })).toEqual([
				200,
			]);
			expect(await send(method, { "sec-fetch-site": "none" })).toEqual([200]);
			expect(done).toEqual([method, method]);
		}
	});

	test("with `Sec-Fetch-Site`, everything else is refused, and the route is not run", async () => {
		done.length = 0;

		for (const site of ["cross-site", "same-site", "something-new"]) {
			expect(
				await send("POST", { "sec-fetch-site": site, origin: OTHER }),
			).toEqual([403, { site, origin: OTHER, own: null }]);
		}

		// The origin is not looked at then: a browser that says where a
		// request is from has said that it is not from here.
		expect(
			await send("POST", { "sec-fetch-site": "cross-site", origin: APP }),
		).toEqual([403, { site: "cross-site", origin: APP, own: null }]);
		expect(await send("DELETE", { "sec-fetch-site": "cross-site" })).toEqual([
			403,
			{ site: "cross-site", origin: null, own: null },
		]);

		expect(done).toEqual([]);
	});

	test("with neither header, a request passes", async () => {
		expect(await send("POST")).toEqual([200]);
		// An empty one is none.
		expect(await send("POST", { "sec-fetch-site": "", origin: "" })).toEqual([
			200,
		]);
	});

	test("without `Sec-Fetch-Site`, the origin has to be the one that the request was made to", async () => {
		expect(await send("POST", { origin: APP })).toEqual([200]);

		for (const origin of [
			OTHER,
			// Another scheme, and another port.
			"http://app.example.com",
			"https://app.example.com:8443",
			// A page that has no origin to say.
			"null",
		]) {
			expect(await send("POST", { origin })).toEqual([
				403,
				{ site: null, origin, own: APP },
			]);
		}
	});

	test("the port that a scheme has anyway is not part of an origin", async () => {
		expect(
			await send(
				"POST",
				{ origin: APP },
				{ url: "https://app.example.com:443/transfer" },
			),
		).toEqual([200]);
		expect(
			await send(
				"POST",
				{ origin: "http://localhost:3000" },
				{ url: "http://localhost:3000/transfer" },
			),
		).toEqual([200]);
	});

	test("behind a proxy that ends TLS, the server has to know its origin", async () => {
		// As the server sees it: plain HTTP, to an address of its own.
		const url = "http://127.0.0.1:3000/transfer";
		expect(await send("POST", { origin: APP }, { url })).toEqual([
			403,
			{ site: null, origin: APP, own: "http://127.0.0.1:3000" },
		]);

		const told = createFetchHandler(routes().createHandler(), { origin: APP });
		expect(await send("POST", { origin: APP }, { url, handle: told })).toEqual([
			200,
		]);
		// `Sec-Fetch-Site` needs nothing of that.
		expect(
			await send("POST", { "sec-fetch-site": "same-origin" }, { url }),
		).toEqual([200]);
	});

	test("the body of a request that is refused is not read", async () => {
		let read = false;
		const app = bartok()
			.use(csrf())
			.post("/notes", parseJson(), (ctx) => {
				read = true;
				return json(ctx.body);
			});
		const response = await createFetchHandler(app.createHandler())(
			new Request(`${APP}/notes`, {
				method: "POST",
				headers: {
					"sec-fetch-site": "cross-site",
					"content-type": "application/json",
				},
				body: "{}",
			}),
		);

		expect(response.status).toBe(403);
		expect(await response.text()).toBe("");
		expect(read).toBe(false);
	});

	test("a route after it has the 403 in its type", async () => {
		const app = bartok()
			.use(csrf())
			.post("/notes", () => text("made", { status: 201 }));
		type Answer =
			RoutesOf<typeof app> extends { response: infer Answer } ? Answer : never;
		expectTypeOf<Answer["status"]>().toEqualTypeOf<201 | 403>();

		const response = await createFetchHandler(app.createHandler())(
			new Request(`${APP}/notes`, {
				method: "POST",
				headers: { "sec-fetch-site": "same-origin" },
			}),
		);
		expect(response.status).toBe(201);
	});
});

describe("the option `origins` of csrf", () => {
	const SIBLING = "https://www.example.com";

	test("an origin that is named passes, where it would be refused", async () => {
		for (const origins of [SIBLING, [SIBLING, "https://admin.example.com"]]) {
			const handle = createFetchHandler(
				routes(csrf({ origins })).createHandler(),
			);

			expect(
				await send(
					"POST",
					{ "sec-fetch-site": "same-site", origin: SIBLING },
					{ handle },
				),
			).toEqual([200]);
			expect(await send("POST", { origin: SIBLING }, { handle })).toEqual([
				200,
			]);

			expect(
				await send(
					"POST",
					{ "sec-fetch-site": "cross-site", origin: OTHER },
					{ handle },
				),
			).toEqual([403, { site: "cross-site", origin: OTHER, own: null }]);
			// A request that does not say where it is from is from none of
			// them.
			expect(
				await send("POST", { "sec-fetch-site": "same-site" }, { handle }),
			).toEqual([403, { site: "same-site", origin: null, own: null }]);
		}
	});

	test("a function is asked for a request that would be refused, and for no other", async () => {
		for (const later of [false, true]) {
			const asked: string[] = [];
			const handle = createFetchHandler(
				routes(
					csrf({
						origins: (origin, ctx) => {
							asked.push(`${ctx.request.method} ${origin}`);
							const may = origin.endsWith(".example.com");
							return later ? Promise.resolve(may) : may;
						},
					}),
				).createHandler(),
			);

			expect(
				await send(
					"POST",
					{ "sec-fetch-site": "same-site", origin: SIBLING },
					{ handle },
				),
			).toEqual([200]);
			expect(await send("PUT", { origin: STRANGER }, { handle })).toEqual([
				403,
				{ site: null, origin: STRANGER, own: APP },
			]);
			expect(asked).toEqual([`POST ${SIBLING}`, `PUT ${STRANGER}`]);

			asked.length = 0;
			expect(await send("GET", { origin: OTHER }, { handle })).toEqual([200]);
			expect(await send("POST", { origin: APP }, { handle })).toEqual([200]);
			expect(
				await send("POST", { "sec-fetch-site": "same-origin" }, { handle }),
			).toEqual([200]);
			expect(await send("POST", {}, { handle })).toEqual([200]);
			// Nobody's origin, and no origin at all.
			expect(await send("POST", { origin: "null" }, { handle })).toEqual([
				403,
				{ site: null, origin: "null", own: APP },
			]);
			expect(
				await send("POST", { "sec-fetch-site": "cross-site" }, { handle }),
			).toEqual([403, { site: "cross-site", origin: null, own: null }]);
			expect(asked).toEqual([]);
		}
	});

	test("an origin that is not written as a browser sends it is refused when the chain is made", () => {
		for (const origins of [
			"https://www.example.com/",
			"https://www.example.com/app",
			"www.example.com",
			"HTTPS://www.example.com",
			"https://www.example.com:443",
			"*",
			"null",
			[SIBLING, "https://*.example.com"],
		]) {
			expect(() => csrf({ origins })).toThrow(
				/an origin is written as a browser sends it/,
			);
		}
	});
});

describe("csrf without an error map", () => {
	test("what is refused is an empty 403", async () => {
		const app = bartok()
			.use(csrf())
			.post("/notes", () => text("made"));
		const response = await createFetchHandler(app.createHandler())(
			new Request(`${APP}/notes`, {
				method: "POST",
				headers: { "sec-fetch-site": "cross-site" },
			}),
		);

		expect(response.status).toBe(403);
		expect(await response.text()).toBe("");
	});
});
