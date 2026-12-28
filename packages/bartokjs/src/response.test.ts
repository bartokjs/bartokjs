import { describe, expect, expectTypeOf, test } from "vitest";
import type { ProducedBy } from "./composer.ts";
import { RequestAbortedError, type BaseContext } from "./request.ts";
import {
	BartokResponse,
	empty,
	EmptyResponse,
	html,
	json,
	JsonResponse,
	redirect,
	responseProtocol,
	text,
	TextResponse,
	type JsonRoundtrip,
	type SerializedResponse,
	type TypedResponse,
} from "./response.ts";
import { chain } from "./http.ts";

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

describe("redirect()", () => {
	test("is a 302 without a body, with the target as its location", () => {
		const response = redirect("/login?from=%2Fsettings#top");
		expectTypeOf(response.status).toEqualTypeOf<302>();
		expect(response.status).toBe(302);
		expect(response).toBeInstanceOf(EmptyResponse);
		expect(response.typedBody).toBe(null);
		expect(response.contentType).toBeUndefined();
		expect(response.headers.get("location")).toBe(
			"/login?from=%2Fsettings#top",
		);
		expect(responseProtocol.isTyped(response)).toBe(true);
		expect(response.serialize(ctx)).toBe(response);
	});

	test("takes one of the statuses of a redirect, and other headers", () => {
		const response = redirect("https://example.com/", {
			status: 308,
			headers: { "cache-control": "max-age=3600" },
		});
		expectTypeOf(response.status).toEqualTypeOf<308>();
		expect(response.status).toBe(308);
		expect(response.headers.get("location")).toBe("https://example.com/");
		expect(response.headers.get("cache-control")).toBe("max-age=3600");

		// A status that is given as `undefined` is the default, and not that
		// of an empty response.
		expect(redirect("/", { status: undefined }).status).toBe(302);

		check(() => {
			// @ts-expect-error A 204 has no location to go to
			redirect("/", { status: 204 });
		});
	});

	test("its target replaces a location among the headers", () => {
		const response = redirect("/to", { headers: { location: "/other" } });
		expect(response.headers.get("location")).toBe("/to");
	});

	test("encodes what a header cannot carry, and nothing else", () => {
		const location = (to: string) => redirect(to).headers.get("location");

		// Latin-1 would be sent as it is, and not as the UTF-8 that a path has.
		expect(location("/ürün")).toBe("/%C3%BCr%C3%BCn");
		expect(location("/şehir/東京?q=çay")).toBe(
			"/%C5%9Fehir/%E6%9D%B1%E4%BA%AC?q=%C3%A7ay",
		);
		expect(location("/a b")).toBe("/a%20b");
		// A line break cannot begin a header of its own.
		expect(location("/a\r\nset-cookie: x=1")).toBe("/a%0D%0Aset-cookie:%20x=1");
		// An escape sequence stays as it is, and so does everything that a
		// URL is written with.
		expect(location("/%C3%BCr%C3%BCn")).toBe("/%C3%BCr%C3%BCn");
		expect(location("https://example.com:8080/a/b;c?d=e&f=[g]#h!$'()*+,")).toBe(
			"https://example.com:8080/a/b;c?d=e&f=[g]#h!$'()*+,",
		);
		expect(location("/100%")).toBe("/100%");
		// A pair of surrogates is one character, and a lone one has no UTF-8.
		expect(location("/😀")).toBe("/%F0%9F%98%80");
		expect(location("/a\ud83db")).toBe("/a%EF%BF%BDb");
	});

	test("is among a route's responses, by its status", () => {
		const handler = chain().createHandler((c) =>
			c.request.method === "POST"
				? redirect("/created", { status: 303 })
				: redirect("/form"),
		);

		producedBy(handler).toEqualTypeOf<
			| TypedResponse<null, 303, undefined, undefined>
			| TypedResponse<null, 302, undefined, undefined>
		>();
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
			// An item that may be missing is `null` when it is.
			expectTypeOf<JsonRoundtrip<(number | undefined)[]>>().toEqualTypeOf<
				(number | null)[]
			>();
			expectTypeOf<JsonRoundtrip<(Date | undefined)[]>>().toEqualTypeOf<
				(string | null)[]
			>();
			expectTypeOf<JsonRoundtrip<unknown[]>>().toEqualTypeOf<unknown[]>();
		});
	});

	test("an array that is always empty stays one", () => {
		check(() => {
			expectTypeOf<JsonRoundtrip<never[]>>().toEqualTypeOf<never[]>();
			expectTypeOf<JsonRoundtrip<[]>>().toEqualTypeOf<[]>();

			// As a route has it that answers with no items on one path and
			// with some on another.
			expectTypeOf(json({ items: [], count: 0 })).toEqualTypeOf<
				TypedResponse<
					{ items: never[]; count: number },
					200,
					"application/json",
					{ items: never[]; count: number }
				>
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

	test("the error response is an empty 500", () => {
		const thrown = new Error("on purpose");
		const response = responseProtocol.createErrorResponse(thrown, {});
		expect(response.status).toBe(500);
		expect(response.body).toBeNull();
		expect(response.headers.get("content-type")).toBeNull();
		// It says what it is, and has what was thrown.
		expect(response).toMatchObject({ unhandled: true, thrown, noRoute: false });
		expect(responseProtocol.expected!(thrown, {})).toBe(false);
	});

	describe("the error of a request whose client disconnected", () => {
		// A request whose signal was read and has aborted, and one whose
		// signal nothing has read.
		const reason = new DOMException("aborted", "AbortError");
		const aborted = { request: { "~abortReason": reason } };
		const unread = { request: { "~abortReason": undefined } };

		const cases: [string, unknown, object][] = [
			["a failed read of the body", new RequestAbortedError(), unread],
			[
				"an error whose cause is a failed read",
				new Error("upload failed", { cause: new RequestAbortedError() }),
				unread,
			],
			["the reason of the request's signal", reason, aborted],
			[
				"an error whose cause is that reason",
				new Error("The operation was aborted", { cause: reason }),
				aborted,
			],
		];

		test.each(cases)(
			"%s is expected, and an empty 499",
			(_name, thrown, ctx) => {
				expect(responseProtocol.expected!(thrown, ctx)).toBe(true);

				const response = responseProtocol.createErrorResponse(thrown, ctx);
				expect(response.status).toBe(499);
				expect(response.body).toBeNull();
				// Nothing else is given the error.
				expect(response).not.toHaveProperty("unhandled", true);
			},
		);

		test.each([
			["another error", new Error("a bug"), aborted],
			[
				"an AbortError of something else",
				new DOMException("x", "AbortError"),
				aborted,
			],
			["the reason, when the signal was not read", reason, unread],
			["a thrown value that is no object", "a string", aborted],
			["nothing", undefined, unread],
		])("%s is not", (_name, thrown, ctx) => {
			expect(responseProtocol.expected!(thrown, ctx)).toBe(false);
			expect(responseProtocol.createErrorResponse(thrown, ctx).status).toBe(
				500,
			);
		});

		test("a request without the member is asked for its signal", () => {
			const ctx = { request: { abortSignal: AbortSignal.abort(reason) } };
			expect(responseProtocol.expected!(reason, ctx)).toBe(true);
			expect(
				responseProtocol.expected!(reason, {
					request: { abortSignal: undefined },
				}),
			).toBe(false);
		});
	});

	test("a response has no field for a mark that it does not have", () => {
		const response = text("plain");
		expect(response).toMatchObject({
			noRoute: false,
			unhandled: false,
			thrown: undefined,
		});
		for (const mark of ["noRoute", "unhandled", "thrown"]) {
			expect(Object.hasOwn(response, mark)).toBe(false);
		}
	});
});

describe("chain", () => {
	test("runs a chain to a serialized response", async () => {
		const handler = chain()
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
		const handler = chain()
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
		const stopped = chain()
			.derive("upstream", () => upstream)
			.createHandler(() => text("never"));
		expect(await stopped(ctx)).toBe(upstream);

		const wrapped = chain()
			.derive("upstream", () => ({ response: upstream }))
			.createHandler((c) =>
				text(`upstream said ${c.upstream.response.status}`),
			);
		expect((await wrapped(ctx)).body).toBe("upstream said 503");
	});

	test("a handler may return a Fetch Response", async () => {
		const fetchResponse = new Response("raw");
		const handler = chain().createHandler(() => fetchResponse);
		expect(await handler(ctx)).toBe(fetchResponse);
	});

	test("a status given in the options keeps its exact type, wherever the call is", () => {
		check(() => {
			// A handler's return type is checked against "some response", and
			// that must not widen the status to `number`.
			const handler = chain()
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
			const handler = chain()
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
