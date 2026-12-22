import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, expectTypeOf, test } from "vitest";
import { createNodeListener } from "./adapter-node/index.ts";
import type { RoutesOf } from "./app.ts";
import { contentTypeCheck } from "./content-type.ts";
import { bartok, errorMap } from "./http.ts";
import { parseJson } from "./parse-json.ts";
import {
	parseBytes,
	parseText,
	type ParseBytesOptions,
	type ParseTextOptions,
} from "./parse-raw.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import { json } from "./response.ts";

interface Fake {
	method?: string;
	contentType?: string | null;
	body: string;
	// Whether the body is at hand already, as with a buffered request.
	sync?: boolean;
}

// A context for a request with a body, a method and a content type only.
function fake({ method = "POST", contentType, body, sync = false }: Fake) {
	const headers = new Headers();
	if (contentType != null) headers.set("content-type", contentType);

	const read = <Value>(maxSize: number, value: Value) => {
		if (maxSize && Buffer.byteLength(body) > maxSize) {
			const error = new RangeError("Max size exceeded");
			if (sync) throw error;
			return Promise.reject(error);
		}
		return sync ? value : Promise.resolve(value);
	};

	return {
		request: {
			method,
			path: "/",
			headers,
			text: (maxSize: number) => read(maxSize, body),
			bytes: (maxSize: number) => read(maxSize, new TextEncoder().encode(body)),
		} as unknown as BartokRequest,
	} satisfies BaseContext;
}

// What a route that gives the body back answers: the status, and the body
// it saw.
async function text(
	request: Fake,
	options?: ParseTextOptions,
): Promise<[status: number, body?: unknown]> {
	const handler = bartok()
		.route("", "/", parseText(options), (ctx) => json({ body: ctx.body }))
		.createHandler();
	const response = await handler(
		fake({ contentType: "text/plain", ...request }),
	);
	return typeof response.body === "string"
		? [response.status, (JSON.parse(response.body) as { body: unknown }).body]
		: [response.status];
}

// The same for bytes, which are given back as an array of numbers.
async function bytes(
	request: Fake,
	options?: ParseBytesOptions,
): Promise<[status: number, body?: unknown]> {
	const handler = bartok()
		.route("", "/", parseBytes(options), (ctx) =>
			json({ body: [...ctx.body], bytes: ctx.body instanceof Uint8Array }),
		)
		.createHandler();
	const response = await handler(
		fake({ contentType: "application/octet-stream", ...request }),
	);
	if (typeof response.body !== "string") return [response.status];
	const answer = JSON.parse(response.body) as { body: unknown; bytes: boolean };
	expect(answer.bytes).toBe(true);
	return [response.status, answer.body];
}

describe.each([
	["a body that is read", false],
	["a body that is at hand", true],
])("parseText with %s", (_, sync) => {
	test("gives the body as a string", async () => {
		expect(await text({ body: "héllo\n", sync })).toEqual([200, "héllo\n"]);
		expect(await text({ body: '{"a":1}', sync })).toEqual([200, '{"a":1}']);
	});

	test("accepts a content type with parameters, in any case", async () => {
		for (const contentType of [
			"text/plain; charset=utf-8",
			"text/plain;charset=iso-8859-1",
			" Text/PLAIN ",
		]) {
			expect(await text({ body: "a", contentType, sync })).toEqual([200, "a"]);
		}
	});

	test("answers 415 for another content type, or none", async () => {
		for (const contentType of [
			"application/json",
			"text/html",
			"text/plainer",
			null,
		]) {
			expect(await text({ body: "a", contentType, sync })).toEqual([415]);
		}
	});

	test("the accepted content types can be set", async () => {
		const options = { contentTypes: ["application/json", "text/csv"] };
		expect(
			await text({ body: "1", contentType: "application/json", sync }, options),
		).toEqual([200, "1"]);
		expect(
			await text({ body: "a,b", contentType: "text/csv", sync }, options),
		).toEqual([200, "a,b"]);
		expect(await text({ body: "a", sync }, options)).toEqual([415]);
	});

	test("`text/*` is every subtype of `text`", async () => {
		const options = { contentTypes: ["text/*"] };
		for (const contentType of ["text/plain", "TEXT/Markdown; charset=utf-8"]) {
			expect(await text({ body: "a", contentType, sync }, options)).toEqual([
				200,
				"a",
			]);
		}
		for (const contentType of [
			"application/json",
			"texts/plain",
			"text",
			null,
		]) {
			expect(await text({ body: "a", contentType, sync }, options)).toEqual([
				415,
			]);
		}
	});

	test("`*` is anything, and nothing", async () => {
		const options = { contentTypes: ["*"] };
		for (const contentType of ["application/json", "image/png", "bad", null]) {
			expect(await text({ body: "a", contentType, sync }, options)).toEqual([
				200,
				"a",
			]);
		}
	});

	test("answers 413 for a body over the limit", async () => {
		expect(await text({ body: "123456", sync }, { maxSize: 5 })).toEqual([413]);
		expect(await text({ body: "12345", sync }, { maxSize: 5 })).toEqual([
			200,
			"12345",
		]);
		// In bytes, not in characters.
		expect(await text({ body: "éééé", sync }, { maxSize: 5 })).toEqual([413]);
	});

	test("the limit is 1 MiB unless given, and `0` is none", async () => {
		const large = "x".repeat(1024 * 1024 + 1);
		expect(await text({ body: large, sync })).toEqual([413]);
		expect((await text({ body: large.slice(1), sync }))[0]).toBe(200);
		expect((await text({ body: large, sync }, { maxSize: 0 }))[0]).toBe(200);
	});

	test("no body is an empty string, whatever the content type, but not for a POST", async () => {
		for (const method of ["GET", "PUT", "DELETE"]) {
			for (const contentType of ["text/plain", "image/png", null]) {
				expect(await text({ method, body: "", contentType, sync })).toEqual([
					200,
					"",
				]);
			}
		}

		expect(await text({ body: "", sync })).toEqual([200, ""]);
		expect(await text({ body: "", contentType: null, sync })).toEqual([415]);
		expect(await text({ body: "", contentType: "image/png", sync })).toEqual([
			415,
		]);
	});

	test("a body of another method has its content type checked", async () => {
		expect(
			await text({ method: "PUT", body: "a", contentType: "image/png", sync }),
		).toEqual([415]);
		expect(await text({ method: "PUT", body: "a", sync })).toEqual([200, "a"]);
	});

	test("what else goes wrong while reading is not answered for", async () => {
		const ctx = fake({ body: "a", contentType: "text/plain" });
		const broken = new Error("the connection broke");
		(ctx.request as { text: unknown }).text = () => {
			if (sync) throw broken;
			return Promise.reject(broken);
		};
		const errors: unknown[] = [];
		const handler = bartok()
			.route("", "/", parseText(), (c) => json(c.body))
			.createHandler({ onUnhandledError: (error) => errors.push(error) });

		expect((await handler(ctx)).status).toBe(500);
		expect(errors).toEqual([broken]);
	});
});

describe.each([
	["a body that is read", false],
	["a body that is at hand", true],
])("parseBytes with %s", (_, sync) => {
	test("gives the body as bytes", async () => {
		expect(await bytes({ body: "hé", sync })).toEqual([
			200,
			[0x68, 0xc3, 0xa9],
		]);
	});

	test("answers 415 for another content type, or none", async () => {
		for (const contentType of ["image/png", "text/plain", null]) {
			expect(await bytes({ body: "a", contentType, sync })).toEqual([415]);
		}
	});

	test("the accepted content types can be set, with every subtype of a type and with anything", async () => {
		const images = { contentTypes: ["image/*", "application/pdf"] };
		for (const contentType of ["image/png", "image/webp", "application/pdf"]) {
			expect(await bytes({ body: "a", contentType, sync }, images)).toEqual([
				200,
				[0x61],
			]);
		}
		expect(await bytes({ body: "a", sync }, images)).toEqual([415]);

		const anything = { contentTypes: ["*"] };
		for (const contentType of ["video/mp4", null]) {
			expect(await bytes({ body: "a", contentType, sync }, anything)).toEqual([
				200,
				[0x61],
			]);
		}
	});

	test("answers 413 for a body over the limit", async () => {
		expect(await bytes({ body: "123456", sync }, { maxSize: 5 })).toEqual([
			413,
		]);
		expect((await bytes({ body: "12345", sync }, { maxSize: 5 }))[0]).toBe(200);
	});

	test("the limit is 1 MiB unless given, and `0` is none", async () => {
		const large = "x".repeat(1024 * 1024 + 1);
		expect(await bytes({ body: large, sync })).toEqual([413]);
		expect((await bytes({ body: large.slice(1), sync }))[0]).toBe(200);
		expect((await bytes({ body: large, sync }, { maxSize: 0 }))[0]).toBe(200);
	});

	test("no body is no bytes, whatever the content type, but not for a POST", async () => {
		for (const contentType of ["application/octet-stream", "text/html", null]) {
			expect(
				await bytes({ method: "PUT", body: "", contentType, sync }),
			).toEqual([200, []]);
		}

		expect(await bytes({ body: "", sync })).toEqual([200, []]);
		expect(await bytes({ body: "", contentType: null, sync })).toEqual([415]);
	});
});

describe("what a parser answers with", () => {
	test("can be said by an error map", async () => {
		const handler = bartok()
			.use(
				errorMap({
					unsupportedMediaType: (data) => json(data, { status: 415 }),
					payloadTooLarge: (data) => json(data, { status: 413 }),
				}),
			)
			.route("", "/", parseText({ contentTypes: ["text/*"], maxSize: 3 }), () =>
				json(null),
			)
			.createHandler();

		const refused = await handler(fake({ body: "a", contentType: "a/b" }));
		expect(refused.status).toBe(415);
		expect(JSON.parse(refused.body as string)).toEqual({
			accepted: ["text/*"],
		});

		const large = await handler(fake({ body: "abcd", contentType: "text/x" }));
		expect(large.status).toBe(413);
		expect(JSON.parse(large.body as string)).toEqual({ maxSize: 3 });
	});
});

describe("a second parser for the same request", () => {
	test("is a type error where the types can see it", () => {
		bartok().post("/a", parseText(), (ctx) => json(ctx.body));
		bartok().post("/a", parseBytes(), (ctx) => json(ctx.body.length));

		// @ts-expect-error: twice in one chain
		bartok().use(parseText()).use(parseBytes());
		bartok()
			.use(parseJson())
			// @ts-expect-error: the body was read by the parser above
			.post("/a", parseText(), (ctx) => json(ctx.body));
		bartok()
			.use(parseBytes())
			// @ts-expect-error: the body was read by the parser above
			.post("/a", parseJson(), (ctx) => json(ctx.body));
	});

	test.each([
		["parseText", parseText, "text"],
		["parseBytes", parseBytes, "bytes"],
	] as const)("%s says what is wrong when it runs", async (name, make, key) => {
		// As a request does when its body was read already: it throws before
		// it reads.
		const ctx = fake({ body: "a" });
		(ctx.request as unknown as Record<string, unknown>)[key] = () => {
			throw new TypeError("Body already used");
		};
		const errors: unknown[] = [];
		const handler = bartok()
			.route("", "/", make(), () => json(null))
			.createHandler({ onUnhandledError: (error) => errors.push(error) });

		expect((await handler(ctx)).status).toBe(500);
		expect(errors).toHaveLength(1);
		const error = errors[0] as TypeError;
		expect(error).toBeInstanceOf(TypeError);
		expect(error.message).toMatch(
			new RegExp(`^${name}\\(\\) cannot read .* it was read already`),
		);
		expect((error.cause as Error).message).toBe("Body already used");
	});
});

describe("the types", () => {
	test("the body is a string, and the errors are among the route's responses", () => {
		const app = bartok().post("/", parseText({ maxSize: 10 }), (ctx) => {
			expectTypeOf(ctx.body).toBeString();
			return json({ ok: true });
		});
		void app;
		expectTypeOf<RoutesOf<typeof app>["response"]["status"]>().toEqualTypeOf<
			200 | 413 | 415
		>();
	});

	test("the body is bytes, and the errors are among the route's responses", () => {
		const app = bartok().put("/", parseBytes(), (ctx) => {
			expectTypeOf(ctx.body).toEqualTypeOf<Uint8Array>();
			return json({ ok: true });
		});
		void app;
		expectTypeOf<RoutesOf<typeof app>["response"]["status"]>().toEqualTypeOf<
			200 | 413 | 415
		>();
	});
});

describe("the check of a content type", () => {
	test("a type is matched without its parameters and in any case", () => {
		const accepts = contentTypeCheck(["application/json", "text/*"]);

		expect(accepts("application/json")).toBe(true);
		expect(accepts("Application/JSON;charset=utf-8")).toBe(true);
		expect(accepts("  application/json ; a=b")).toBe(true);
		expect(accepts("text/anything")).toBe(true);
		expect(accepts("application/jsonx")).toBe(false);
		expect(accepts("application/*")).toBe(false);
		expect(accepts("text")).toBe(false);
		expect(accepts("")).toBe(false);
		expect(accepts(null)).toBe(false);
	});

	test("with `*` in the list, nothing is looked at", () => {
		const accepts = contentTypeCheck(["text/plain", "*"]);

		expect(accepts("image/png")).toBe(true);
		expect(accepts("not a type")).toBe(true);
		expect(accepts(null)).toBe(true);
	});

	test("the parser for JSON takes the same list", async () => {
		const handler = bartok()
			.route("", "/", parseJson({ contentTypes: ["*"] }), (ctx) =>
				json({ body: ctx.body }),
			)
			.createHandler();
		const response = await handler(fake({ body: "[1]", contentType: null }));

		expect(response.status).toBe(200);
		expect(JSON.parse(response.body as string)).toEqual({ body: [1] });
	});
});

describe("over a socket", () => {
	test("a text and bytes are read, a body over the limit gets its 413, and the next request works", async () => {
		const app = bartok()
			.post("/text", parseText({ maxSize: 1024 }), (ctx) =>
				json({ body: ctx.body }),
			)
			.put("/bytes", parseBytes({ contentTypes: ["*"] }), (ctx) =>
				json({ body: [...ctx.body] }),
			);
		const server = createServer(
			createNodeListener(app.createHandler({ baseKeys: ["request"] })),
		);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		const post = (body: string) =>
			fetch(origin + "/text", { method: "POST", body });

		try {
			// A string is sent as `text/plain;charset=UTF-8`.
			const small = await post("héllo");
			expect(small.status).toBe(200);
			expect(await small.json()).toEqual({ body: "héllo" });

			// 8 MB: far more than fits in the buffers between the two ends.
			const large = await post("x".repeat(8 * 1024 * 1024));
			expect(large.status).toBe(413);
			await large.arrayBuffer();

			// A byte order mark is not part of a text, and is part of bytes.
			const marked = await post("\ufeffhi");
			expect(await marked.json()).toEqual({ body: "hi" });

			const put = await fetch(origin + "/bytes", {
				method: "PUT",
				body: new Uint8Array([0xef, 0xbb, 0xbf, 0, 255]),
			});
			expect(await put.json()).toEqual({ body: [0xef, 0xbb, 0xbf, 0, 255] });

			const nothing = await fetch(origin + "/bytes", { method: "PUT" });
			expect(await nothing.json()).toEqual({ body: [] });
		} finally {
			server.closeAllConnections();
			await new Promise((resolve) => server.close(resolve));
		}
	});
});
