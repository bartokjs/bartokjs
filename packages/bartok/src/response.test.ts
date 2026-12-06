import { describe, expect, expectTypeOf, test } from "vitest";
import type { ProducedBy } from "./composer.ts";
import type { BaseContext } from "./request.ts";
import {
	BartokResponse,
	FILE,
	empty,
	EmptyResponse,
	html,
	json,
	JsonResponse,
	responseProtocol,
	text,
	TextResponse,
	type JsonRoundtrip,
	type SerializedResponse,
	type TypedResponse,
} from "./response.ts";
import { compose } from "./http.ts";

const ctx = { request: {} } as BaseContext;

function check(fn: () => void) {
	void fn;
}

function producedBy<H>(handler: H) {
	void handler;
	return expectTypeOf<ProducedBy<H>>();
}

describe("BartokResponse", () => {
	test("has the defaults of a Fetch response", () => {
		const response = new BartokResponse("hello");
		expect(response.status).toBe(200);
		expect(response.statusText).toBe("");
		expect(response.body).toBe("hello");
	});

	test("takes status, status text and headers", () => {
		const response = new BartokResponse(null, {
			status: 404,
			statusText: "Nope",
			headers: { "x-a": "1" },
		});
		expect(response.status).toBe(404);
		expect(response.statusText).toBe("Nope");
		expect(response.headers.get("x-a")).toBe("1");
		expectTypeOf(response.status).toEqualTypeOf<404>();
	});

	test("creates no headers object until one is needed", () => {
		const response = new BartokResponse("hello");
		expect(response.peekHeaders()).toBeUndefined();
		response.headers.set("x-a", "1");
		expect(response.peekHeaders()).toBe(response.headers);
	});

	test("headers given at creation are there when an adapter looks", () => {
		const response = new BartokResponse("hello", { headers: { "x-a": "1" } });
		expect(response.peekHeaders()?.get("x-a")).toBe("1");
	});

	test("the content type appears in the headers once they exist", () => {
		const response = text("hello");
		expect(response.headers.get("content-type")).toBe(
			"text/plain;charset=UTF-8",
		);
	});

	test("an untyped response takes its content type from its headers", () => {
		const response = new BartokResponse("<svg/>", {
			headers: { "Content-Type": "image/svg+xml" },
		});
		expect(response.headers.get("content-type")).toBe("image/svg+xml");
	});

	test("clone() copies a response with a buffered body", () => {
		const response = new BartokResponse("hello", {
			status: 201,
			headers: { "x-a": "1" },
		});
		const copy = response.clone();
		copy.headers.set("x-a", "2");
		expect(copy).not.toBe(response);
		expect(copy.status).toBe(201);
		expect(copy.body).toBe("hello");
		expect(response.headers.get("x-a")).toBe("1");
	});

	describe("clone() of a response with a stream", () => {
		const encoder = new TextEncoder();
		const decoder = new TextDecoder();

		// A stream of the words, that says how far it was read and whether it
		// was let go of.
		function words(...list: string[]) {
			const seen = { read: 0, started: false, finished: false };
			async function* stream() {
				seen.started = true;
				try {
					for (const word of list) {
						seen.read++;
						yield encoder.encode(word);
					}
				} finally {
					seen.finished = true;
				}
			}
			return { seen, stream: stream() };
		}

		async function read(response: SerializedResponse): Promise<string> {
			let all = "";
			for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
				all += decoder.decode(chunk);
			}
			return all;
		}

		test("gives both the whole body, one after the other", async () => {
			const { seen, stream } = words("one ", "two ", "three");
			const response = new BartokResponse(stream, { status: 201 });
			const copy = response.clone();

			expect(copy.status).toBe(201);
			expect(copy.body).not.toBe(response.body);
			// Nothing is read for a copy that nobody reads.
			expect(seen.started).toBe(false);

			expect(await read(copy)).toBe("one two three");
			expect(await read(response)).toBe("one two three");
			// And the stream was read once.
			expect(seen.read).toBe(3);
			expect(seen.finished).toBe(true);
		});

		test("gives both the whole body, at the same time", async () => {
			const { seen, stream } = words("a", "b", "c", "d");
			const response = new BartokResponse(stream);
			const copy = response.clone();

			expect(await Promise.all([read(response), read(copy)])).toEqual([
				"abcd",
				"abcd",
			]);
			expect(seen.read).toBe(4);
		});

		test("reads no further than the faster of the two has come", async () => {
			const { seen, stream } = words("a", "b", "c");
			const response = new BartokResponse(stream);
			const copy = response.clone();
			const fast = (copy.body as AsyncIterable<Uint8Array>)[
				Symbol.asyncIterator
			]();

			expect(decoder.decode((await fast.next()).value as Uint8Array)).toBe("a");
			expect(seen.read).toBe(1);
			expect(decoder.decode((await fast.next()).value as Uint8Array)).toBe("b");
			expect(seen.read).toBe(2);

			// The slower one finds what it missed, and then reads on.
			expect(await read(response)).toBe("abc");
			expect(decoder.decode((await fast.next()).value as Uint8Array)).toBe("c");
			expect((await fast.next()).done).toBe(true);
		});

		test("a copy of a copy is a third stream of the one", async () => {
			const { seen, stream } = words("a", "b");
			const response = new BartokResponse(stream);
			const second = response.clone();
			const third = second.clone();

			expect(
				await Promise.all([read(third), read(response), read(second)]),
			).toEqual(["ab", "ab", "ab"]);
			expect(seen.read).toBe(2);
		});

		test("what goes wrong in the stream goes wrong for both, after what came before it", async () => {
			const broken = new Error("the stream broke");
			async function* stream() {
				yield encoder.encode("before");
				throw broken;
			}
			const response = new BartokResponse(stream());
			const copy = response.clone();

			for (const each of [response, copy]) {
				const iterator = (each.body as AsyncIterable<Uint8Array>)[
					Symbol.asyncIterator
				]();
				expect(
					decoder.decode((await iterator.next()).value as Uint8Array),
				).toBe("before");
				await expect(iterator.next()).rejects.toBe(broken);
			}
		});

		test("one that stops leaves the other reading, and the stream is let go of when both have stopped", async () => {
			const { seen, stream } = words("a", "b", "c");
			const response = new BartokResponse(stream);
			const copy = response.clone();

			for await (const chunk of copy.body as AsyncIterable<Uint8Array>) {
				expect(decoder.decode(chunk)).toBe("a");
				break;
			}
			expect(seen.finished).toBe(false);
			expect(await read(response)).toBe("abc");
			expect(seen.finished).toBe(true);

			const again = words("a", "b", "c");
			const first = new BartokResponse(again.stream);
			const other = first.clone();
			for (const each of [first, other]) {
				for await (const chunk of each.body as AsyncIterable<Uint8Array>) {
					void chunk;
					break;
				}
			}
			expect(again.seen.read).toBe(1);
			expect(again.seen.finished).toBe(true);
			// Nothing comes after that.
			expect(await read(first)).toBe("");
		});

		test("a file stays the file that it is, for both", () => {
			const file = {
				[FILE]: { path: "/a", start: 0, end: 9, whole: true },
				async *[Symbol.asyncIterator]() {},
			};
			const response = new BartokResponse(file);
			const copy = response.clone();

			expect(response.body).toBe(file);
			expect(copy.body).toBe(file);
		});
	});

	test("a Fetch Response satisfies SerializedResponse", () => {
		const response: SerializedResponse = new Response("hello");
		expect(response.status).toBe(200);
	});
});

describe("json()", () => {
	test("serializes into itself", async () => {
		const response = json({ a: 1 }, { status: 201 });
		expect(response.typedBody).toEqual({ a: 1 });
		const serialized = await response.serialize(ctx);
		expect(serialized).toBe(response);
		expect(serialized.body).toBe('{"a":1}');
		expect(serialized.status).toBe(201);
	});

	test("needs no headers object to carry its content type", () => {
		const response = new JsonResponse({ a: 1 });
		expect(response.contentType).toBe("application/json");
		expect(response.peekHeaders()).toBeUndefined();
	});

	test("undefined is sent as null", async () => {
		expect((await json(undefined).serialize(ctx)).body).toBe("null");
	});

	test("carries body, status and content type in its type", () => {
		check(() => {
			const response = json({ a: 1 }, { status: 404 });
			expectTypeOf(response).toEqualTypeOf<
				TypedResponse<{ a: number }, 404, "application/json", { a: number }>
			>();
			expectTypeOf(json("x")).toEqualTypeOf<
				TypedResponse<string, 200, "application/json", string>
			>();
		});
	});
});

describe("text()", () => {
	test("is its own serialized form", async () => {
		const response = text("hello", { status: 202 });
		const serialized = await response.serialize(ctx);
		expect(serialized).toBe(response);
		expect(serialized.body).toBe("hello");
		expect(serialized.status).toBe(202);
		expectTypeOf(response.status).toEqualTypeOf<202>();
	});
});

describe("html()", () => {
	test("is text with the HTML type", async () => {
		const response = html("<p>Hi</p>", { status: 404 });
		expect(response.contentType).toBe("text/html;charset=UTF-8");
		expect(response.status).toBe(404);
		expect((await response.serialize(ctx)).body).toBe("<p>Hi</p>");
		check(() => {
			expectTypeOf(response).toEqualTypeOf<
				TypedResponse<string, 404, "text/html;charset=UTF-8", string>
			>();
			// @ts-expect-error: it is HTML
			html("", { contentType: "text/plain" });
		});
	});
});

describe("the content type", () => {
	test("can be chosen, and is in the type", () => {
		const csv = text("a,b", { contentType: "text/csv" });
		expect(csv.contentType).toBe("text/csv");
		expect(csv.headers.get("content-type")).toBe("text/csv");

		const problem = json(
			{ title: "No" },
			{ status: 403, contentType: "application/problem+json" },
		);
		expect(problem.contentType).toBe("application/problem+json");
		expect(new JsonResponse({}).contentType).toBe("application/json");

		check(() => {
			expectTypeOf(csv).toEqualTypeOf<
				TypedResponse<string, 200, "text/csv", string>
			>();
			expectTypeOf(problem).toEqualTypeOf<
				TypedResponse<
					{ title: string },
					403,
					"application/problem+json",
					{ title: string }
				>
			>();
		});
	});

	test("keeps its exact type where a response is expected", () => {
		check(() => {
			const handler: () => TypedResponse = () =>
				text("", { status: 201, contentType: "text/csv" });
			void handler;

			const produced = (): TypedResponse | undefined =>
				json({}, { contentType: "application/vnd.api+json; charset=utf-8" });
			void produced;

			expectTypeOf(
				((): TypedResponse<string, 201, "text/csv", string> =>
					text("", { status: 201, contentType: "text/csv" }))(),
			).toEqualTypeOf<TypedResponse<string, 201, "text/csv", string>>();
		});
	});

	test("has to be one that a client reads the same way", () => {
		check(() => {
			// @ts-expect-error: not a text type
			text("<svg/>", { contentType: "image/svg+xml" });
			// @ts-expect-error: not a JSON type
			json({}, { contentType: "text/plain" });
			json({}, { contentType: "application/json; charset=utf-8" });
			json({}, { contentType: "application/manifest+json" });
			text("", { contentType: "text/event-stream" });
		});
	});

	test("goes with other headers", () => {
		const response = text("a,b", {
			contentType: "text/csv",
			headers: { "content-disposition": "attachment" },
		});
		expect([...response.headers]).toEqual([
			["content-disposition", "attachment"],
			["content-type", "text/csv"],
		]);

		// What an adapter writes
		const peeked = new TextResponse("a,b", "text/csv", {
			headers: { "x-a": "1" },
		}).peekHeaders();
		expect(peeked?.get("content-type")).toBe("text/csv");

		const withDefault = json({}, { headers: [["x-a", "1"]] });
		expect(withDefault.headers.get("content-type")).toBe("application/json");
	});

	test("is refused among the headers by the type", () => {
		check(() => {
			// @ts-expect-error: the content type is not a header here
			text("", { headers: { "content-type": "text/html" } });
			// @ts-expect-error: the content type is not a header here
			json({}, { headers: { "Content-Type": "text/x-custom", "x-a": "1" } });
			// @ts-expect-error: the content type is not a header here
			html("", { headers: { "content-type": "text/html" } });
			// @ts-expect-error: the content type is not a header here
			empty({ headers: { "content-type": "text/html" } });

			const shared = { "cache-control": "no-store" };
			text("", { headers: shared });
			text("", { headers: { ...shared, "x-a": "1" } });
			text("", { headers: new Headers() });
			text("", { headers: new Map([["x-a", "1"]]) });
		});
	});

	test("is refused among the headers when the response is created", () => {
		const loose: Record<string, string> = { "CONTENT-TYPE": "text/html" };
		const message = /contentType option/;
		expect(() => text("", { headers: loose })).toThrow(message);
		expect(() => json({}, { headers: loose })).toThrow(message);
		expect(() => html("", { headers: loose })).toThrow(message);
		expect(() =>
			text("", { headers: new Headers({ "Content-Type": "text/html" }) }),
		).toThrow(TypeError);
		expect(() => json({}, { headers: [["content-type", "x/y"]] })).toThrow(
			TypeError,
		);
		expect(() => empty({ headers: loose })).toThrow(/without a body/);
	});

	test("can still be changed on a response that exists", () => {
		const response = new JsonResponse({});
		response.headers.set("content-type", "text/x-custom");
		expect(response.peekHeaders()?.get("content-type")).toBe("text/x-custom");
	});
});

describe("empty()", () => {
	test("is a 204 without a body unless a status is given", () => {
		const response = empty();
		expectTypeOf(response.status).toEqualTypeOf<204>();
		expect(response.status).toBe(204);
		expect(new EmptyResponse().status).toBe(204);
		expect(new EmptyResponse().body).toBe(null);
		expect(response.typedBody).toBe(null);
		expect(response.contentType).toBeUndefined();
		expect(responseProtocol.isTyped(response)).toBe(true);
		expect(response.serialize(ctx)).toBe(response);
	});

	test("keeps the status and the headers it is given", () => {
		const response = empty({ status: 404, headers: { "x-why": "gone" } });
		expectTypeOf(response.status).toEqualTypeOf<404>();
		expect(response.status).toBe(404);
		expect(response.headers.get("x-why")).toBe("gone");
	});
});

describe("JsonRoundtrip", () => {
	test("maps what JSON changes", () => {
		check(() => {
			expectTypeOf<JsonRoundtrip<string>>().toEqualTypeOf<string>();
			expectTypeOf<JsonRoundtrip<"a" | 1 | null>>().toEqualTypeOf<
				"a" | 1 | null
			>();
			expectTypeOf<JsonRoundtrip<Date>>().toEqualTypeOf<string>();
			expectTypeOf<JsonRoundtrip<unknown>>().toEqualTypeOf<unknown>();
			expectTypeOf<JsonRoundtrip<{ at: Date; n: number }>>().toEqualTypeOf<{
				at: string;
				n: number;
			}>();
			expectTypeOf<JsonRoundtrip<{ at: Date }[]>>().toEqualTypeOf<
				{ at: string }[]
			>();
		});
	});

	test("drops what JSON cannot hold", () => {
		check(() => {
			expectTypeOf<
				JsonRoundtrip<{
					a: number;
					fn: () => void;
					sym: symbol;
					undef: undefined;
				}>
			>().toEqualTypeOf<{ a: number }>();
			expectTypeOf<JsonRoundtrip<{ a?: number }>>().toEqualTypeOf<{
				a?: number;
			}>();
			expectTypeOf<JsonRoundtrip<Map<string, number>>>().toEqualTypeOf<{}>();
		});
	});

	test("keeps tuples, and turns holes in arrays into null", () => {
		check(() => {
			expectTypeOf<JsonRoundtrip<[Date, number]>>().toEqualTypeOf<
				[string, number]
			>();
			expectTypeOf<JsonRoundtrip<[undefined, () => void]>>().toEqualTypeOf<
				[null, null]
			>();
		});
	});
});

describe("the protocol", () => {
	test("recognizes typed responses by their mark", () => {
		expect(responseProtocol.isTyped(json({}))).toBe(true);
		expect(responseProtocol.isTyped(text("x"))).toBe(true);
		expect(responseProtocol.isTyped(new BartokResponse("x"))).toBe(false);
	});

	test("recognizes Bartok's serialized responses by their mark", () => {
		expect(responseProtocol.isSerialized(new BartokResponse("x"))).toBe(true);
		expect(responseProtocol.isSerialized(json({}))).toBe(true);
	});

	test("does not take a look-alike for a response", () => {
		const lookAlikes = [
			{ serialize: () => "a=1" },
			{ status: 200, headers: new Headers(), body: null },
			"text",
			42,
			null,
			undefined,
		];
		for (const value of lookAlikes) {
			expect(responseProtocol.isTyped(value)).toBe(false);
			expect(responseProtocol.isSerialized(value)).toBe(false);
		}
	});

	test("the error response is a plain 500", () => {
		const response = responseProtocol.createErrorResponse();
		expect(response.status).toBe(500);
		expect(response.body).toBe("Internal Server Error");
	});
});

describe("compose", () => {
	test("runs a chain to a serialized response", async () => {
		const handler = compose()
			.derive("user", () => ({ name: "alice" }))
			.afterSerialization((response) => {
				response.headers.set("x-served-by", "bartok");
			})
			.createHandler((c) => json({ hello: c.user.name }));

		const response = await handler(ctx);
		expect(response.status).toBe(200);
		expect(response.body).toBe('{"hello":"alice"}');
		expect(response.headers.get("x-served-by")).toBe("bartok");
		expect(response.headers.get("content-type")).toBe("application/json");
	});

	test("a derive can stop the chain with a typed response", async () => {
		const handler = compose()
			.derive("user", () => json({ error: "no session" }, { status: 401 }))
			.createHandler(() => text("never"));

		const response = await handler(ctx);
		expect(response.status).toBe(401);
		expect(response.body).toBe('{"error":"no session"}');
	});

	test("a Fetch Response counts as a response, also from a derive", async () => {
		expect(responseProtocol.isSerialized(new Response("x"))).toBe(true);
		expect(responseProtocol.isTyped(new Response("x"))).toBe(false);

		// The known gap: one that is meant as a value has to be wrapped.
		const upstream = new Response("from upstream", { status: 503 });
		const stopped = compose()
			.derive("upstream", () => upstream)
			.createHandler(() => text("never"));
		expect(await stopped(ctx)).toBe(upstream);

		const wrapped = compose()
			.derive("upstream", () => ({ response: upstream }))
			.createHandler((c) =>
				text(`upstream said ${c.upstream.response.status}`),
			);
		expect((await wrapped(ctx)).body).toBe("upstream said 503");
	});

	test("a handler may return a Fetch Response", async () => {
		const fetchResponse = new Response("raw");
		const handler = compose().createHandler(() => fetchResponse);
		expect(await handler(ctx)).toBe(fetchResponse);
	});

	test("a status given in the options keeps its exact type, wherever the call is", () => {
		check(() => {
			// A handler's return type is checked against "some response", and
			// that must not widen the status to `number`.
			const handler = compose()
				.beforeHandler((c) => {
					if (c.request.method === "DELETE") {
						return text("no", { status: 405 });
					}
				})
				.onError(() => new JsonResponse({ error: "oops" }, { status: 500 }))
				.createHandler((c) =>
					c.request.method === "GET"
						? json({ ok: true })
						: json({ error: "forbidden" }, { status: 403 }),
				);

			producedBy(handler).toEqualTypeOf<
				| TypedResponse<string, 405, "text/plain;charset=UTF-8", string>
				| JsonResponse<{ error: string }, 500>
				| TypedResponse<
						{ ok: boolean },
						200,
						"application/json",
						{ ok: boolean }
				  >
				| TypedResponse<
						{ error: string },
						403,
						"application/json",
						{ error: string }
				  >
			>();
		});
	});

	test("the handler's typed responses are collected for the client", () => {
		check(() => {
			const handler = compose()
				.derive("user", () =>
					Math.random() > 0.5
						? { name: "alice" }
						: json({ error: "no session" }, { status: 401 }),
				)
				.createHandler((c) => json({ hello: c.user.name, at: new Date() }));

			producedBy(handler).toEqualTypeOf<
				| TypedResponse<
						{ error: string },
						401,
						"application/json",
						{ error: string }
				  >
				| TypedResponse<
						{ hello: string; at: Date },
						200,
						"application/json",
						{ hello: string; at: string }
				  >
			>();
		});
	});
});
