import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, expectTypeOf, test } from "vitest";
import { createNodeListener } from "./adapter-node/index.ts";
import type { RoutesOf } from "./app.ts";
import { ErrorResponse } from "./errors.ts";
import { parseJson } from "./parse-json.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import { json } from "./response.ts";
import { bartok, compose, errorMap } from "./http.ts";
import { schema, type StandardSchema } from "./schema.ts";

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
	const handler = bartok()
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
		const handler = bartok()
			.route("", "/", parseJson(), (c) => json(c.body))
			.createHandler({ onUnhandledError: (error) => errors.push(error) });
		expect((await handler(ctx)).status).toBe(500);
		expect(errors).toEqual([broken]);
	});
});

// Takes { n: number } and gives { doubled: number }, so that what the schema
// gives back can be told from what was parsed. Takes no body as well, when
// told to.
function doubling(
	options: { async?: boolean; optional?: boolean } = {},
): StandardSchema<{ n: number }, { doubled: number }> {
	return {
		"~standard": {
			version: 1,
			vendor: "test",
			validate(value) {
				const n = (value as { n?: unknown } | null | undefined)?.n;
				const settled =
					typeof n === "number"
						? { value: { doubled: n * 2 } }
						: value === undefined && options.optional
							? { value: { doubled: 0 } }
							: {
									issues: [{ message: "expected { n: number }", path: ["n"] }],
								};
				return options.async ? Promise.resolve(settled) : settled;
			},
		},
	};
}

describe.each([
	["as the only argument", (s: StandardSchema<any, any>) => parseJson(s)],
	["as an option", (s: StandardSchema<any, any>) => parseJson({ schema: s })],
])("parseJson with a schema %s", (_, parser) => {
	// The status, and the body that the route saw or what is known about the
	// error.
	async function checked(
		request: Fake,
		schema: StandardSchema<any, any> = doubling(),
	): Promise<[status: number, body?: unknown]> {
		const handler = bartok()
			.route("", "/", parser(schema), (ctx) => json({ body: ctx.body }))
			.createHandler();
		const response = await handler(fake(request));
		if (response instanceof ErrorResponse) {
			return [response.status, response.details];
		}
		return [
			response.status,
			(JSON.parse(response.body as string) as { body: unknown }).body,
		];
	}

	test("the route gets what the schema gives back", async () => {
		for (const sync of [false, true]) {
			for (const async of [false, true]) {
				expect(
					await checked({ body: '{"n":21}', sync }, doubling({ async })),
				).toEqual([200, { doubled: 42 }]);
			}
		}
	});

	test("answers 422 for a body that does not fit, with what the schema found", async () => {
		for (const async of [false, true]) {
			expect(
				await checked({ body: '{"n":"no"}' }, doubling({ async })),
			).toEqual([
				422,
				{
					input: "body",
					issues: [{ message: "expected { n: number }", path: ["n"] }],
				},
			]);
		}
	});

	test("the parser's own errors come before the schema", async () => {
		expect(await checked({ body: "{nope" })).toEqual([400, undefined]);
		expect(
			await checked({ body: '{"n":1}', contentType: "text/plain" }),
		).toEqual([415, { accepted: ["application/json"] }]);
	});

	test("a request without a body is checked as undefined", async () => {
		expect(
			await checked({ method: "PUT", body: "", contentType: null }),
		).toEqual([
			422,
			{
				input: "body",
				issues: [{ message: "expected { n: number }", path: ["n"] }],
			},
		]);
		expect(
			await checked(
				{ method: "PUT", body: "", contentType: null },
				doubling({ optional: true }),
			),
		).toEqual([200, { doubled: 0 }]);
		// A POST without a body does not get as far as the schema.
		expect(
			await checked(
				{ body: "", contentType: null },
				doubling({ optional: true }),
			),
		).toEqual([415, { accepted: ["application/json"] }]);
	});
});

describe("parseJson with a schema", () => {
	test("the other options still apply", async () => {
		const handler = bartok()
			.route("", "/", parseJson({ schema: doubling(), maxSize: 8 }), (ctx) =>
				json(ctx.body),
			)
			.createHandler();
		expect((await handler(fake({ body: '{"n":21}' }))).status).toBe(200);
		expect((await handler(fake({ body: '{"n":  21}' }))).status).toBe(413);
	});

	test("the error map says what a mismatch looks like", async () => {
		const handler = bartok()
			.use(
				errorMap({
					schemaMismatch: ({ input, issues }) =>
						json({ input, first: issues[0]?.message }, { status: 422 }),
				}),
			)
			.route("", "/", parseJson(doubling()), (ctx) => json(ctx.body))
			.createHandler();
		const response = await handler(fake({ body: "{}" }));
		expect(response.status).toBe(422);
		expect(JSON.parse(response.body as string)).toEqual({
			input: "body",
			first: "expected { n: number }",
		});
	});
});

describe("keys that could change a prototype", () => {
	// What the route saw, as the text of its answer: a key `__proto__` that
	// got through is in it.
	async function seen(body: string): Promise<string> {
		const handler = bartok()
			.route("", "/", parseJson(), (ctx) => json(ctx.body))
			.createHandler();
		const response = await handler(fake({ body, sync: true }));
		expect(response.status).toBe(200);
		return response.body as string;
	}

	test("are dropped in any spelling", async () => {
		for (const key of [
			"__proto__",
			"\\u005f_proto__",
			"\\u005F\\u005fproto_\\u005F",
			"__\\u0070\\u0072\\u006f\\u0074\\u006F__",
			"\\u005f\\u005f\\u0070\\u0072\\u006f\\u0074\\u006f\\u005f\\u005f",
		]) {
			expect(await seen(`{"a":1,"${key}":{"admin":true}}`), key).toBe(
				'{"a":1}',
			);
			expect(await seen(`{"a":{"${key}"  \n:{"admin":true},"b":2}}`), key).toBe(
				'{"a":{"b":2}}',
			);
		}
		for (const key of [
			"constructor",
			"\\u0063onstructor",
			"constructo\\u0072",
			"\\u0063\\u006F\\u006e\\u0073\\u0074\\u0072\\u0075\\u0063\\u0074\\u006f\\u0072",
		]) {
			expect(await seen(`{"a":1,"${key}":{"prototype":{"x":1}}}`), key).toBe(
				'{"a":1}',
			);
			// Harmless: not an object with a prototype.
			expect(await seen(`{"${key}":"Bob"}`), key).toBe('{"constructor":"Bob"}');
		}
		expect(({} as { admin?: boolean }).admin).toBeUndefined();
	});

	test("the names are left alone where they are not keys", async () => {
		for (const body of [
			'{"a":"__proto__","b":["constructor","__proto__"]}',
			'{"note":"set \\"__proto__\\": true, or \\"constructor\\": x"}',
			'{"__proto":1,"proto__":2,"constructors":3,"_constructor":4}',
			'{"caf\\u00e9":"\\u00c9t\\u00e9"}',
		]) {
			expect(await seen(body)).toBe(JSON.stringify(JSON.parse(body)));
		}
	});

	test("many texts: the same as with a check of every key", async () => {
		// What the parser did before it looked at the text first.
		const reference = (key: string, value: unknown): unknown => {
			if (key === "__proto__") return undefined;
			if (
				key === "constructor" &&
				value !== null &&
				typeof value === "object" &&
				"prototype" in value
			) {
				return undefined;
			}
			return value;
		};

		let seed = 20261125;
		const random = (n: number) => {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			return Math.floor((seed / 4294967296) * n);
		};
		const names = [
			"a",
			"b",
			"__proto__",
			"constructor",
			"prototype",
			"__proto",
			"proto__",
			"constructors",
		];
		// A key, with some of its letters as escapes, in either case.
		const key = () => {
			let out = "";
			for (const char of names[random(names.length)]!) {
				if (random(4) === 0) {
					const hex = char.charCodeAt(0).toString(16).padStart(4, "0");
					out += "\\u" + (random(2) ? hex : hex.toUpperCase());
				} else {
					out += char;
				}
			}
			return `"${out}"${["", " ", "\n\t"][random(3)]!}:`;
		};
		const value = (depth: number): string => {
			switch (random(depth > 3 ? 4 : 7)) {
				case 0:
					return String(random(100));
				case 1:
					return '"text"';
				case 2:
					return '"\\"__proto__\\": 1"';
				case 3:
					return "null";
				case 4:
					return `[${value(depth + 1)},${value(depth + 1)}]`;
				case 5:
					return `{"prototype":${value(depth + 1)}}`;
				default: {
					const count = random(4);
					const members = [];
					for (let i = 0; i < count; i++) {
						members.push(key() + value(depth + 1));
					}
					return `{${members.join(",")}}`;
				}
			}
		};

		let dropped = 0;
		for (let i = 0; i < 3000; i++) {
			const body = `{${key()}${value(0)},${key()}${value(0)}}`;
			const expected = JSON.stringify(JSON.parse(body, reference));
			if (expected !== JSON.stringify(JSON.parse(body))) dropped++;
			expect(await seen(body), body).toBe(expected);
		}
		// The test is about something.
		expect(dropped).toBeGreaterThan(500);
	});
});

describe("a second parser for the same request", () => {
	test("is a type error where the types can see it", () => {
		// Once is fine: on a route, for many routes, in a chain.
		bartok().post("/a", parseJson(), (ctx) => json(ctx.body));
		bartok()
			.use(parseJson())
			.post("/a", schema({ body: doubling() }), (ctx) =>
				json(ctx.body.doubled),
			);
		compose().use(parseJson(doubling()));

		// One for many routes, and another on one of them.
		bartok()
			.use(parseJson())
			// @ts-expect-error: the body was read by the parser above
			.post("/a", parseJson(doubling()), (ctx) => json(ctx.body));
		// @ts-expect-error: twice in one chain
		bartok().use(parseJson()).use(parseJson());
		bartok().post(
			"/a",
			parseJson(),
			parseJson(),
			// @ts-expect-error: twice on one route
			() => json(1),
		);
		// A module that says its host has read the body.
		bartok<BaseContext & { body: unknown }>()
			// @ts-expect-error: then it cannot read it again
			.post("/a", parseJson(), () => json(1));
	});

	test("says what is wrong when it runs", async () => {
		// As a request does when its body was read already: it throws before
		// it reads.
		const ctx = fake({ body: "{}" });
		(ctx.request as { text: unknown }).text = () => {
			throw new TypeError("Body already used");
		};
		const errors: unknown[] = [];
		const handler = bartok()
			.route("", "/", parseJson(), (c) => json(c.body))
			.createHandler({ onUnhandledError: (error) => errors.push(error) });
		expect((await handler(ctx)).status).toBe(500);
		expect(errors).toHaveLength(1);
		const error = errors[0] as TypeError;
		expect(error).toBeInstanceOf(TypeError);
		expect(error.message).toMatch(/it was read already/);
		expect(error.message).toMatch(/schema\(\{ body \}\)/);
		expect((error.cause as Error).message).toBe("Body already used");
	});

	test("over a socket, for a body that is read and for one that is not there", async () => {
		const errors: unknown[] = [];
		const app = bartok()
			.use(parseJson())
			// @ts-expect-error: the mistake that this is about
			.route("", "/", parseJson(), (ctx) => json({ body: ctx.body }));
		const server = createServer(
			createNodeListener(
				app.createHandler({ onUnhandledError: (error) => errors.push(error) }),
			),
		);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		try {
			const posted = await fetch(origin, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}",
			});
			expect(posted.status).toBe(500);
			expect((await fetch(origin)).status).toBe(500);
			expect(errors).toHaveLength(2);
			for (const error of errors) {
				expect((error as Error).message).toMatch(/it was read already/);
			}
		} finally {
			await new Promise((resolve) => server.close(resolve));
		}
	});
});

describe("parseJson types", () => {
	test("with a schema, the body is what the schema gives, and 422 is among the responses", () => {
		const app = bartok()
			.post("/a", parseJson(doubling()), (ctx) => {
				expectTypeOf(ctx.body).toEqualTypeOf<{ doubled: number }>();
				return json({ ok: true });
			})
			.post("/b", parseJson({ schema: doubling(), maxSize: 10 }), (ctx) => {
				expectTypeOf(ctx.body).toEqualTypeOf<{ doubled: number }>();
				return json({ ok: true });
			});
		void app;
		expectTypeOf<RoutesOf<typeof app>["response"]["status"]>().toEqualTypeOf<
			200 | 400 | 413 | 415 | 422
		>();
	});

	test("options without a schema leave the body unknown", () => {
		const app = bartok().post("/", parseJson({ maxSize: 10 }), (ctx) => {
			expectTypeOf(ctx.body).toBeUnknown();
			return json({ ok: true });
		});
		void app;
		expectTypeOf<RoutesOf<typeof app>["response"]["status"]>().toEqualTypeOf<
			200 | 400 | 413 | 415
		>();
	});

	test("the body is unknown, and the errors are among the route's responses", () => {
		const app = bartok().post("/", parseJson(), (ctx) => {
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
		const app = bartok().post("/", parseJson({ maxSize: 1024 }), (ctx) =>
			json({ body: ctx.body }),
		);
		const server = createServer(
			createNodeListener(app.createHandler({ baseKeys: ["request"] })),
		);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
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
