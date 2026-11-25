import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, expectTypeOf, test } from "vitest";
import { createNodeListener } from "./adapter-node/index.ts";
import type { RoutesOf } from "./app.ts";
import { parseJson } from "./parse-json.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import { json } from "./response.ts";
import { bartok } from "./http.ts";

interface Fake {
	method?: string;
	contentType?: string | null;
	body: string;
	// Whether the body is at hand already, as with a buffered request.
	sync?: boolean;
}

// A context for a request with a body, a method and a content type only.
function fake({
	method = "POST",
	contentType = "application/json",
	body,
	sync = false,
}: Fake): BaseContext {
	const headers = new Headers();
	if (contentType !== null) headers.set("content-type", contentType);
	return {
		request: {
			method,
			path: "/",
			headers,
			text(maxSize: number) {
				if (maxSize && Buffer.byteLength(body) > maxSize) {
					const error = new RangeError("Max size exceeded");
					if (sync) throw error;
					return Promise.reject(error);
				}
				return sync ? body : Promise.resolve(body);
			},
		} as unknown as BartokRequest,
	};
}

// What a route that gives the parsed body back answers: the status, and the
// body it saw.
async function run(
	request: Fake,
	options?: Parameters<typeof parseJson>[0],
): Promise<[status: number, body?: unknown]> {
	const handler = bartok<BaseContext>()
		.route("", "/", parseJson(options), (ctx) => json({ body: ctx.body }))
		.createHandler();
	const response = await handler(fake(request));
	return typeof response.body === "string"
		? [response.status, (JSON.parse(response.body) as { body: unknown }).body]
		: [response.status];
}

describe.each([
	["a body that is read", false],
	["a body that is at hand", true],
])("parseJson with %s", (_, sync) => {
	test("parses a JSON body", async () => {
		expect(await run({ body: '{"a":1,"b":"two"}', sync })).toEqual([
			200,
			{ a: 1, b: "two" },
		]);
		expect(await run({ body: "[1,null]", sync })).toEqual([200, [1, null]]);
		expect(await run({ body: '"text"', sync })).toEqual([200, "text"]);
	});

	test("accepts a content type with parameters, in any case", async () => {
		for (const contentType of [
			"application/json; charset=utf-8",
			"application/json;charset=utf-8",
			" Application/JSON ",
		]) {
			expect(await run({ body: "1", contentType, sync })).toEqual([200, 1]);
		}
	});

	test("answers 415 for another content type, or none", async () => {
		expect(await run({ body: "{}", contentType: "text/plain", sync })).toEqual([
			415,
		]);
		expect(
			await run({
				body: "a=1",
				contentType: "application/x-www-form-urlencoded",
				sync,
			}),
		).toEqual([415]);
		expect(await run({ body: "{}", contentType: null, sync })).toEqual([415]);
		expect(
			await run({ body: "{}", contentType: "application/jsonx", sync }),
		).toEqual([415]);
	});

	test("the accepted content types can be set", async () => {
		const options = { contentTypes: ["application/vnd.api+json"] };
		expect(
			await run(
				{ body: "1", contentType: "application/vnd.api+json", sync },
				options,
			),
		).toEqual([200, 1]);
		expect(await run({ body: "1", sync }, options)).toEqual([415]);
	});

	test("answers 400 for a body that is not JSON", async () => {
		expect(await run({ body: "not json", sync })).toEqual([400]);
		expect(await run({ body: '{"a":', sync })).toEqual([400]);
	});

	test("answers 413 for a body over the limit", async () => {
		expect(await run({ body: '{"a":"lots"}', sync }, { maxSize: 5 })).toEqual([
			413,
		]);
		expect(await run({ body: "12345", sync }, { maxSize: 5 })).toEqual([
			200, 12345,
		]);
	});

	test("the limit is 1 MiB unless given", async () => {
		const large = JSON.stringify("x".repeat(1024 * 1024));
		expect(await run({ body: large, sync })).toEqual([413]);
		const fits = JSON.stringify("x".repeat(1024 * 1024 - 2));
		expect((await run({ body: fits, sync }))[0]).toBe(200);
	});

	test("drops keys that could change a prototype", async () => {
		const [status, body] = await run({
			body: '{"__proto__":{"admin":true},"a":{"__proto__":{"x":1},"b":2},"constructor":{"prototype":{"y":1}}}',
			sync,
		});
		expect(status).toBe(200);
		expect(body).toEqual({ a: { b: 2 } });
		expect(({} as { admin?: boolean }).admin).toBeUndefined();
	});

	test("keeps a constructor key that is harmless", async () => {
		expect(await run({ body: '{"constructor":"Bob"}', sync })).toEqual([
			200,
			{ constructor: "Bob" },
		]);
	});

	test("a request without a body gives undefined, except for POST", async () => {
		for (const method of ["PUT", "PATCH", "DELETE", "GET"]) {
			// `undefined` is left out by JSON.stringify.
			expect(await run({ method, body: "", contentType: null, sync })).toEqual([
				200,
				undefined,
			]);
		}
		// A POST has to say that it sends JSON, and then it has to send some.
		expect(await run({ body: "", contentType: null, sync })).toEqual([415]);
		expect(await run({ body: "", sync })).toEqual([400]);
	});

	test("an error that is not about the size is not swallowed", async () => {
		const ctx = fake({ body: "{}", sync });
		const broken = new Error("connection reset");
		(ctx.request as { text: unknown }).text = () => {
			if (sync) throw broken;
			return Promise.reject(broken);
		};
		const errors: unknown[] = [];
		const handler = bartok<BaseContext>()
			.route("", "/", parseJson(), (c) => json(c.body))
			.createHandler({ onUnhandledError: (error) => errors.push(error) });
		expect((await handler(ctx)).status).toBe(500);
		expect(errors).toEqual([broken]);
	});
});

describe("parseJson types", () => {
	test("the body is unknown, and the errors are among the route's responses", () => {
		const app = bartok<BaseContext>().post("/", parseJson(), (ctx) => {
			expectTypeOf(ctx.body).toBeUnknown();
			return json({ ok: true });
		});
		void app;
		expectTypeOf<RoutesOf<typeof app>["response"]["status"]>().toEqualTypeOf<
			200 | 400 | 413 | 415
		>();
	});
});

describe("parseJson over a socket", () => {
	test("a body that is far over the limit still gets its 413, and the next request works", async () => {
		const app = bartok<BaseContext>().post(
			"/",
			parseJson({ maxSize: 1024 }),
			(ctx) => json({ body: ctx.body }),
		);
		const server = createServer(
			createNodeListener(app.createHandler({ baseKeys: ["request"] })),
		);
		await new Promise<void>((resolve) => server.listen(0, resolve));
		const origin = `http://localhost:${(server.address() as AddressInfo).port}`;
		const post = (body: string) =>
			fetch(origin, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body,
			});

		try {
			// 8 MB: far more than fits in the buffers between the two ends.
			const large = await post(JSON.stringify("x".repeat(8 * 1024 * 1024)));
			expect(large.status).toBe(413);
			await large.arrayBuffer();

			const small = await post('{"a":1}');
			expect(small.status).toBe(200);
			expect(await small.json()).toEqual({ body: { a: 1 } });
		} finally {
			server.closeAllConnections();
			await new Promise((resolve) => server.close(resolve));
		}
	});
});
