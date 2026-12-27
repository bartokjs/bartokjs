import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { bartok } from "../http.ts";
import { parseJson } from "../parse-json.ts";
import { BartokResponse, empty, json, text } from "../response.ts";
import {
	fakeAwsLambda,
	FakeResponseStream,
	recordingStream,
} from "./fixture-awslambda.ts";
import type { LambdaContext, LambdaEvent } from "./lambda-event.ts";
import {
	createLambdaHandler,
	createStreamingLambdaHandler,
} from "./lambda-handler.ts";

const context: LambdaContext = {
	awsRequestId: "request-1",
	functionName: "test",
	functionVersion: "$LATEST",
	invokedFunctionArn: "arn:aws:lambda:us-east-1:123456789012:function:test",
	memoryLimitInMB: "128",
	logGroupName: "/aws/lambda/test",
	logStreamName: "stream",
	getRemainingTimeInMillis: () => 1000,
};

const FUNCTION_URL = "abcdefg.lambda-url.us-east-1.on.aws";
const HTTP_API = "abcdefg.execute-api.us-east-1.amazonaws.com";

// An event as a function URL makes it, unless it is said otherwise.
function eventOf(
	method: string,
	rawPath: string,
	more: Partial<LambdaEvent> & { domainName?: string } = {},
): LambdaEvent {
	const { domainName = FUNCTION_URL, ...rest } = more;
	return {
		version: "2.0",
		rawPath,
		rawQueryString: "",
		headers: { host: domainName },
		requestContext: {
			domainName,
			http: { method, path: rawPath, sourceIp: "203.0.113.7" },
		},
		...rest,
	};
}

const encode = (value: string) => new TextEncoder().encode(value);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// What a handler says of the request that it was given.
const said = bartok().all("{+rest}", ({ request }) =>
	json({
		method: request.method,
		path: request.path,
		queryString: request.queryString,
		scheme: request.scheme,
		rawHost: request.rawHost,
		url: request.toURL()?.href ?? null,
		remoteAddress: request.remoteAddress,
		aborted: request.aborted,
		abortSignal: request.abortSignal ?? null,
		closingSignal: request.closingSignal ?? null,
		cookie: request.headers.get("cookie"),
		headers: [...request.headers],
	}),
);

async function ask(
	event: LambdaEvent,
	options?: Parameters<typeof createLambdaHandler>[1],
): Promise<Record<string, unknown>> {
	const result = await createLambdaHandler(said.createHandler(), options)(
		event,
		context,
	);
	expect(result.statusCode).toBe(200);
	return JSON.parse(result.body) as Record<string, unknown>;
}

describe("the request that is made of an event", () => {
	test("has what the event says", async () => {
		const answer = await ask(
			eventOf("GET", "/books/1", {
				rawQueryString: "x=1&y=%zz",
				headers: {
					host: FUNCTION_URL,
					accept: "text/html,application/json",
					"x-forwarded-for": "198.51.100.1",
					"x-forwarded-proto": "http",
				},
			}),
		);

		expect(answer).toEqual({
			method: "GET",
			path: "/books/1",
			queryString: "?x=1&y=%zz",
			// Whatever a header claims.
			scheme: "https",
			rawHost: FUNCTION_URL,
			url: `https://${FUNCTION_URL}/books/1?x=1&y=%zz`,
			remoteAddress: "203.0.113.7",
			aborted: false,
			abortSignal: null,
			closingSignal: null,
			cookie: null,
			headers: [
				["host", FUNCTION_URL],
				["accept", "text/html,application/json"],
				["x-forwarded-for", "198.51.100.1"],
				["x-forwarded-proto", "http"],
			],
		});
	});

	test("the host is the event's domain name for a request without the header, and an address of IPv4 over IPv6 is given as one of IPv4", async () => {
		const event = eventOf("GET", "/");
		event.headers = {};
		event.requestContext.http.sourceIp = "::ffff:203.0.113.7";

		expect(await ask(event)).toMatchObject({
			rawHost: FUNCTION_URL,
			remoteAddress: "203.0.113.7",
		});

		delete event.requestContext.http.sourceIp;
		delete event.requestContext.domainName;
		expect(await ask(event, { encodedPath: true })).toMatchObject({
			rawHost: "",
			url: null,
			remoteAddress: null,
		});
	});

	test("the cookies of the event are its Cookie header, unless it has one", async () => {
		const fromField = await ask(
			eventOf("GET", "/", { cookies: ["a=1", "b=2"] }),
		);
		expect(fromField.cookie).toBe("a=1; b=2");
		expect(fromField.headers).toEqual([
			["host", FUNCTION_URL],
			["cookie", "a=1; b=2"],
		]);

		const fromHeader = await ask(
			eventOf("GET", "/", {
				cookies: ["a=1", "b=2"],
				headers: { host: FUNCTION_URL, cookie: "a=1; b=2" },
			}),
		);
		expect(fromHeader.cookie).toBe("a=1; b=2");
		expect(fromHeader.headers).toHaveLength(2);

		expect((await ask(eventOf("GET", "/", { cookies: [] }))).cookie).toBeNull();
	});

	test("a name that every object answers to is no header", async () => {
		const seen = vi.fn<(names: unknown) => void>();
		const app = bartok().get("/", ({ request }) => {
			seen([
				request.headers.get("constructor"),
				request.headers.has("toString"),
				request.headers.get("__proto__"),
			]);
			return empty();
		});

		// An app in place of its handler, as `serve()` takes one.
		await createLambdaHandler(app)(eventOf("GET", "/"), context);

		expect(seen).toHaveBeenCalledWith([null, false, null]);
	});

	test("the origin and a proxy that is believed say what the public sees", async () => {
		const event = eventOf("GET", "/a", {
			headers: {
				host: FUNCTION_URL,
				"x-forwarded-for": "198.51.100.1, 203.0.113.7",
				"x-forwarded-host": "example.com",
			},
		});

		expect(await ask(event, { origin: "https://example.com" })).toMatchObject({
			rawHost: "example.com",
			url: "https://example.com/a",
			remoteAddress: "203.0.113.7",
		});

		expect(
			await ask(event, { proxy: { trust: 2, host: "x-forwarded-host" } }),
		).toMatchObject({
			rawHost: "example.com",
			remoteAddress: "198.51.100.1",
		});
	});
});

describe("the path of an event", () => {
	test.each([
		["an escape stays one", "/a%2Fb", "/a%2Fb"],
		["an escape of an escape stays one", "/a%252Fb", "/a%252Fb"],
		["dot segments are resolved", "/a/%2e%2e/b", "/b"],
		["a lower-case escape", "/caf%c3%a9", "/caf%C3%A9"],
	])("from a function URL is as it was sent: %s", async (_name, raw, path) => {
		expect((await ask(eventOf("GET", raw))).path).toBe(path);
	});

	test.each([
		["what is plain stays", "/books/1", "/books/1"],
		// What was `%252F` for the client, and is one segment to a route.
		["a percent sign is one", "/a%2Fb", "/a%252Fb"],
		// What was `%252e%252e`: no way out of a route.
		["an escape of dots is no dot segment", "/a/%2e%2e/b", "/a/%252e%252e/b"],
		["a character above ASCII", "/café", "/caf%C3%A9"],
		["a space", "/a b", "/a%20b"],
		["a question mark is of the path", "/a?b", "/a%3Fb"],
		["a number sign", "/a#b", "/a%23b"],
		["a backslash", "/a\\b", "/a%5Cb"],
		["a control character", "/a\tb\x7f", "/a%09b%7F"],
		// What decoding lost is lost: this was `/a%2Fb`, or `/a/b`.
		["a slash is a slash", "/a/b", "/a/b"],
	])("from an HTTP API came decoded: %s", async (_name, raw, path) => {
		const answer = await ask(
			eventOf("GET", raw, { domainName: HTTP_API, rawQueryString: "x=1" }),
		);

		expect(answer.path).toBe(path);
		expect(answer.queryString).toBe("?x=1");
	});

	test("what a client escaped twice is one segment to a route, from either", async () => {
		const app = bartok()
			.get("/items/{id}", ({ params }) => text("item " + params.id))
			.get("/secret", () => text("the secret"));
		const handle = createLambdaHandler(app.createHandler());

		// The client sent `/items/a%252Fb`, and `/items/%252e%252e/secret`.
		const sent = [
			eventOf("GET", "/items/a%252Fb"),
			eventOf("GET", "/items/a%2Fb", { domainName: HTTP_API }),
		];
		for (const event of sent) {
			expect((await handle(event, context)).body).toBe("item a%2Fb");
		}

		const dots = [
			eventOf("GET", "/items/%252e%252e/secret"),
			eventOf("GET", "/items/%2e%2e/secret", { domainName: HTTP_API }),
		];
		for (const event of dots) {
			expect((await handle(event, context)).statusCode).toBe(404);
		}
	});

	test("an API with a domain of its own is no function URL", async () => {
		const answer = await ask(
			eventOf("GET", "/a%2Fb", { domainName: "api.example.com" }),
		);

		expect(answer.path).toBe("/a%252Fb");
	});

	test("the option says which it is, whatever the domain name", async () => {
		expect(
			(
				await ask(eventOf("GET", "/a%2Fb", { domainName: HTTP_API }), {
					encodedPath: true,
				})
			).path,
		).toBe("/a%2Fb");

		expect(
			(await ask(eventOf("GET", "/a%2Fb"), { encodedPath: false })).path,
		).toBe("/a%252Fb");
	});

	test("what is no path is a 400, and the handler is not asked", async () => {
		const handle = createLambdaHandler(said.createHandler());

		for (const path of ["", "no-slash", "/a#b", "/a b", "/a\\b"]) {
			expect(await handle(eventOf("GET", path), context)).toEqual({
				statusCode: 400,
				headers: {},
				body: "",
				isBase64Encoded: false,
			});
		}
	});

	test("an event of another shape fails the function, and says why", async () => {
		const handle = createLambdaHandler(said.createHandler());

		await expect(
			handle({ ...eventOf("GET", "/"), version: "1.0" }, context),
		).rejects.toThrow(
			"The handler only supports events in payload format 2.0, which Lambda function URLs and API Gateway HTTP APIs send. It was invoked with an event of version 1.0",
		);

		await expect(
			handle({ Records: [] } as unknown as LambdaEvent, context),
		).rejects.toThrow("It was invoked with an event without a version");
	});
});

describe("the body of an event", () => {
	const app = bartok()
		.post("/text", async ({ request }) => text(await request.text(0)))
		.post("/bytes", async ({ request }) => json([...(await request.bytes(0))]))
		.post("/limit/text", async ({ request }) => text(await request.text(4)))
		.post("/limit/bytes", async ({ request }) =>
			json([...(await request.bytes(4))]),
		)
		.post("/json", parseJson({ maxSize: 8 }), (ctx) => json(ctx.body))
		.post("/stream", async ({ request }) => {
			const chunks: number[][] = [];
			for await (const chunk of request.stream) chunks.push([...chunk]);
			return json({ chunks, used: request.bodyUsed });
		})
		.post("/twice", async ({ request }) => {
			await request.text(0);
			try {
				await request.bytes(0);
				return text("read twice", { status: 500 });
			} catch (error) {
				return text(String(error));
			}
		})
		.post("/web", async ({ request }) => {
			const web = request.toWebRequest();
			return json({
				url: web.url,
				method: web.method,
				type: web.headers.get("content-type"),
				cookie: web.headers.get("cookie"),
				body: await web.text(),
				used: request.bodyUsed,
			});
		})
		.all("/has-none", async ({ request }) =>
			json({ text: await request.text(0), used: request.bodyUsed }),
		);
	const handle = createLambdaHandler(app.createHandler());

	const base64 = (value: string | Uint8Array) =>
		Buffer.from(value).toString("base64");

	test("that is a text is the text of the request, and its bytes", async () => {
		const asText = await handle(
			eventOf("POST", "/text", { body: "héllo" }),
			context,
		);
		expect(asText.body).toBe("héllo");

		const asBytes = await handle(
			eventOf("POST", "/bytes", { body: "hé" }),
			context,
		);
		expect(JSON.parse(asBytes.body)).toEqual([0x68, 0xc3, 0xa9]);
	});

	test("that is in base64 is decoded", async () => {
		const asText = await handle(
			eventOf("POST", "/text", {
				body: base64("héllo"),
				isBase64Encoded: true,
			}),
			context,
		);
		expect(asText.body).toBe("héllo");

		const asBytes = await handle(
			eventOf("POST", "/bytes", {
				body: base64(Uint8Array.of(0, 255, 128)),
				isBase64Encoded: true,
			}),
			context,
		);
		expect(JSON.parse(asBytes.body)).toEqual([0, 255, 128]);
	});

	test("a byte order mark is left out of a text, and not of bytes", async () => {
		for (const event of [
			{ body: "﻿hi" },
			{ body: base64("﻿hi"), isBase64Encoded: true },
		]) {
			expect(
				(await handle(eventOf("POST", "/text", event), context)).body,
			).toBe("hi");
			expect(
				JSON.parse(
					(await handle(eventOf("POST", "/bytes", event), context)).body,
				),
			).toEqual([0xef, 0xbb, 0xbf, 0x68, 0x69]);
		}
	});

	test("the limit holds, though the body is there already: in bytes, for a text too", async () => {
		const run = async (route: string, event: Partial<LambdaEvent>) =>
			(await handle(eventOf("POST", route, event), context)).statusCode;

		for (const route of ["/limit/text", "/limit/bytes"]) {
			expect(await run(route, { body: "abcd" })).toBe(200);
			expect(await run(route, { body: "abcde" })).toBe(500);
			// Two characters, which are four bytes, and three, which are six.
			expect(await run(route, { body: "éé" })).toBe(200);
			expect(await run(route, { body: "ééé" })).toBe(500);

			const encoded = { isBase64Encoded: true };
			expect(await run(route, { ...encoded, body: base64("abcd") })).toBe(200);
			expect(await run(route, { ...encoded, body: base64("abcde") })).toBe(500);
			expect(
				await run(route, { ...encoded, body: base64("x".repeat(100)) }),
			).toBe(500);
		}
	});

	test("a parser answers a body over its limit with a 413", async () => {
		const json = { "content-type": "application/json" };

		const within = await handle(
			eventOf("POST", "/json", { body: '"small"', headers: json }),
			context,
		);
		expect(within.body).toBe('"small"');

		const over = await handle(
			eventOf("POST", "/json", { body: '"too large"', headers: json }),
			context,
		);
		expect(over.statusCode).toBe(413);
	});

	test("as a stream is one chunk, or none", async () => {
		const one = await handle(
			eventOf("POST", "/stream", { body: "hi" }),
			context,
		);
		expect(JSON.parse(one.body)).toEqual({
			chunks: [[0x68, 0x69]],
			used: true,
		});

		const none = await handle(eventOf("POST", "/stream"), context);
		expect(JSON.parse(none.body)).toEqual({ chunks: [], used: true });
	});

	test("can be read once", async () => {
		const answer = await handle(
			eventOf("POST", "/twice", { body: "hi" }),
			context,
		);

		expect(answer.body).toBe("TypeError: Body already used");
	});

	test("goes with the web request, which says no content type that the request did not", async () => {
		const answer = await handle(
			eventOf("POST", "/web", {
				rawQueryString: "x=1",
				body: "the body",
				cookies: ["a=1"],
			}),
			context,
		);

		expect(JSON.parse(answer.body)).toEqual({
			url: `https://${FUNCTION_URL}/web?x=1`,
			method: "POST",
			type: null,
			cookie: "a=1",
			body: "the body",
			used: true,
		});
	});

	test("a request without one has an empty text, and so has a GET whatever its event says", async () => {
		const post = await handle(eventOf("POST", "/has-none"), context);
		expect(JSON.parse(post.body)).toEqual({ text: "", used: true });

		const get = await handle(
			eventOf("GET", "/has-none", { body: "ignored" }),
			context,
		);
		expect(JSON.parse(get.body)).toEqual({ text: "", used: true });
	});
});

describe("a response that is whole", () => {
	const reported = vi.fn<(error: unknown) => void>();
	const stream = (...chunks: (string | Uint8Array)[]) =>
		(async function* () {
			for (const chunk of chunks) {
				await Promise.resolve();
				yield typeof chunk === "string" ? encode(chunk) : chunk;
			}
		})();

	const app = bartok()
		.get("/text", () => text("héllo"))
		.get("/json", () => json({ a: 1 }, { status: 201 }))
		.get("/empty", () => empty())
		.get("/null", () => new BartokResponse(null, { status: 202 }))
		.get("/headers", () => {
			const response = text("x");
			response.headers.append("vary", "accept");
			response.headers.append("vary", "origin");
			response.headers.append("set-cookie", "a=1; Path=/");
			response.headers.append("set-cookie", "b=2");
			response.headers.set("content-length", "1");
			response.headers.set("constructor", "of a header");
			return response;
		})
		.get("/connection", () =>
			text("x", {
				status: 426,
				headers: {
					upgrade: "websocket",
					connection: "upgrade",
					"keep-alive": "timeout=5",
					"proxy-connection": "keep-alive",
					"transfer-encoding": "chunked",
					"x-kept": "yes",
				},
			}),
		)
		.get(
			"/connection/web",
			() =>
				new Response("x", {
					status: 426,
					headers: { Upgrade: "websocket", Connection: "upgrade" },
				}),
		)
		.get("/bytes/text", () => new BartokResponse(encode("﻿héllo")))
		.get("/bytes/binary", () => new BartokResponse(Uint8Array.of(0, 255, 128)))
		.get("/stream/text", () => new BartokResponse(stream("one ", "two")))
		.get(
			"/stream/binary",
			() => new BartokResponse(stream("one", Uint8Array.of(255))),
		)
		.get("/stream/empty", () => new BartokResponse(stream()))
		.get("/stream/sized", () => {
			const response = new BartokResponse(stream("one ", "two", " three"));
			response.headers.set("content-length", "7");
			return response;
		})
		.get("/stream/short", () => {
			const response = new BartokResponse(stream("one"));
			response.headers.set("content-length", "7");
			return response;
		})
		.get("/fetch", () =>
			Response.json({ from: "fetch" }, { headers: { "Set-Cookie": "c=3" } }),
		)
		.get("/not-modified", () => {
			const response = new BartokResponse(null, { status: 304 });
			response.headers.set("content-length", "42");
			response.headers.set("etag", '"x"');
			return response;
		})
		.get("/status/{status}", ({ params }) =>
			text("x", { status: Number(params.status) as 200 }),
		)
		.get("/twice", () => kept);
	const kept = text("once");
	const handle = createLambdaHandler(app.createHandler(), {
		onUnhandledError: reported,
	});
	const get = (path: string, method = "GET") =>
		handle(eventOf(method, path), context);

	beforeEach(() => {
		reported.mockClear();
	});

	test("a text and a JSON are given as they are", async () => {
		expect(await get("/text")).toEqual({
			statusCode: 200,
			headers: { "content-type": "text/plain;charset=UTF-8" },
			body: "héllo",
			isBase64Encoded: false,
		});

		expect(await get("/json")).toEqual({
			statusCode: 201,
			headers: { "content-type": "application/json" },
			body: '{"a":1}',
			isBase64Encoded: false,
		});
	});

	test("one without a body has an empty one", async () => {
		expect(await get("/empty")).toEqual({
			statusCode: 204,
			headers: {},
			body: "",
			isBase64Encoded: false,
		});
		expect(await get("/null")).toMatchObject({ statusCode: 202, body: "" });
	});

	test("each cookie is an entry of the cookies, a header that is set twice is joined, and the length is left to the platform", async () => {
		const result = await get("/headers");

		expect(result).toEqual({
			statusCode: 200,
			headers: {
				"content-type": "text/plain;charset=UTF-8",
				vary: "accept, origin",
				constructor: "of a header",
			},
			cookies: ["a=1; Path=/", "b=2"],
			body: "x",
			isBase64Encoded: false,
		});
		// What the runtime makes of it.
		expect(JSON.parse(JSON.stringify(result))).toEqual(result);
	});

	test("the headers of one connection are left out", async () => {
		// An HTTP API sends them on, and a client over HTTP/2 takes
		// `upgrade` for a protocol error.
		expect((await get("/connection")).headers).toEqual({
			"content-type": "text/plain;charset=UTF-8",
			"x-kept": "yes",
		});
		expect((await get("/connection/web")).headers).toEqual({
			"content-type": "text/plain;charset=UTF-8",
		});
	});

	test("bytes that are a text go as the text, and others in base64", async () => {
		expect(await get("/bytes/text")).toMatchObject({
			body: "﻿héllo",
			isBase64Encoded: false,
		});
		expect(await get("/bytes/binary")).toMatchObject({
			body: "AP+A",
			isBase64Encoded: true,
		});
	});

	test("a body that comes over time is read to its end", async () => {
		expect(await get("/stream/text")).toMatchObject({
			body: "one two",
			isBase64Encoded: false,
		});
		expect(await get("/stream/binary")).toMatchObject({
			body: Buffer.from([0x6f, 0x6e, 0x65, 255]).toString("base64"),
			isBase64Encoded: true,
		});
		expect(await get("/stream/empty")).toMatchObject({
			statusCode: 200,
			body: "",
		});
	});

	test("and is held to the length that its response says", async () => {
		expect(await get("/stream/sized")).toMatchObject({ body: "one two" });

		expect(await get("/stream/short")).toEqual({
			statusCode: 500,
			headers: {},
			body: "",
			isBase64Encoded: false,
		});
		expect(String(reported.mock.calls[0]![0])).toBe(
			"Error: The response body ended after 3 bytes, and its content-length is 7",
		);
	});

	test("a Fetch Response is answered with, its cookies too", async () => {
		expect(await get("/fetch")).toEqual({
			statusCode: 200,
			headers: { "content-type": "application/json" },
			cookies: ["c=3"],
			body: '{"from":"fetch"}',
			isBase64Encoded: false,
		});
	});

	test("a HEAD has no body, and the length that a GET would get", async () => {
		expect(await get("/text", "HEAD")).toEqual({
			statusCode: 200,
			headers: {
				"content-type": "text/plain;charset=UTF-8",
				"content-length": "6",
			},
			body: "",
			isBase64Encoded: false,
		});
		expect((await get("/bytes/binary", "HEAD")).headers["content-length"]).toBe(
			"3",
		);
		expect((await get("/stream/sized", "HEAD")).headers["content-length"]).toBe(
			"7",
		);
		// What a stream would give is not known without reading it.
		expect((await get("/stream/text", "HEAD")).headers).toEqual({});
		expect((await get("/empty", "HEAD")).headers).toEqual({});
	});

	test("a 304 may say the length of what it stands for", async () => {
		expect(await get("/not-modified")).toEqual({
			statusCode: 304,
			headers: { etag: '"x"', "content-length": "42" },
			body: "",
			isBase64Encoded: false,
		});
	});

	test("a status that Lambda does not take is a bare 500, and is reported", async () => {
		expect((await get("/status/599")).statusCode).toBe(599);

		expect(await get("/status/600")).toEqual({
			statusCode: 500,
			headers: {},
			body: "",
			isBase64Encoded: false,
		});
		expect(String(reported.mock.calls[0]![0])).toBe(
			"RangeError: Invalid status code 600: AWS Lambda requires a whole number from 100 to 599",
		);
	});

	test("a response that was sent before is not sent again", async () => {
		expect((await get("/twice")).body).toBe("once");
		expect((await get("/twice")).statusCode).toBe(500);
		expect(String(reported.mock.calls[0]![0])).toContain(
			"The response was already sent",
		);
	});
});

describe("waitUntil() of a response that is whole", () => {
	test("holds the response back, also for what is given while it waits, and a rejection is reported", async () => {
		const reported = vi.fn<(error: unknown) => void>();
		const done: string[] = [];
		const app = bartok().get("/", ({ request }) => {
			request.waitUntil(
				sleep(30).then(() => {
					done.push("first");
					request.waitUntil(
						sleep(30).then(() => {
							done.push("second");
						}),
					);
				}),
			);
			request.waitUntil(Promise.reject(new Error("failed behind")));
			return text("answered");
		});

		const result = await createLambdaHandler(app.createHandler(), {
			onUnhandledError: reported,
		})(eventOf("GET", "/"), context);

		expect(result.body).toBe("answered");
		expect(done).toEqual(["first", "second"]);
		expect(reported.mock.calls.map(([error]) => String(error))).toEqual([
			"Error: failed behind",
		]);
	});

	test("a reporter that throws does not fail the function", async () => {
		const app = bartok().get("/", ({ request }) => {
			request.waitUntil(Promise.reject(new Error("failed behind")));
			return text("answered");
		});

		const result = await createLambdaHandler(app.createHandler(), {
			onUnhandledError: () => {
				throw new Error("the reporter failed");
			},
		})(eventOf("GET", "/"), context);

		expect(result.body).toBe("answered");
	});
});

describe("a response that is streamed", () => {
	const reported = vi.fn<(error: unknown) => void>();
	const log: string[] = [];

	beforeEach(() => {
		(globalThis as { awslambda?: unknown }).awslambda = fakeAwsLambda;
		reported.mockClear();
		log.length = 0;
	});

	afterEach(() => {
		delete (globalThis as { awslambda?: unknown }).awslambda;
	});

	const app = bartok()
		.get("/text", () => {
			const response = text("héllo");
			response.headers.append("set-cookie", "a=1");
			response.headers.append("set-cookie", "b=2");
			return response;
		})
		.get("/empty", () => empty())
		.get("/empty-text", () => text(""))
		.get("/bytes", () => new BartokResponse(Uint8Array.of(0, 255)))
		.get(
			"/stream",
			() =>
				new BartokResponse(
					(async function* () {
						log.push("started");
						try {
							yield encode("one ");
							await sleep(5);
							yield new Uint8Array();
							yield encode("two");
						} finally {
							log.push("finished");
						}
					})(),
				),
		)
		.get(
			"/stream/large",
			() =>
				new BartokResponse(
					(async function* () {
						for (let i = 0; i < 20; i++) {
							log.push(`chunk ${i}`);
							yield new Uint8Array(1000).fill(97);
						}
					})(),
				),
		)
		.get("/stream/sized", () => {
			const response = new BartokResponse(
				(async function* () {
					try {
						yield encode("one ");
						yield encode("two");
						yield encode(" three");
						log.push("read on");
					} finally {
						log.push("told");
					}
				})(),
			);
			response.headers.set("content-length", "7");
			return response;
		})
		.get("/stream/short", () => {
			const response = new BartokResponse(
				(async function* () {
					await Promise.resolve();
					yield encode("one");
				})(),
			);
			response.headers.set("content-length", "7");
			return response;
		})
		.get(
			"/stream/empty",
			() =>
				new BartokResponse(
					(async function* (): AsyncGenerator<Uint8Array> {})(),
				),
		)
		.get(
			"/fails-first",
			() =>
				new BartokResponse(
					// oxlint-disable-next-line require-yield
					(async function* (): AsyncGenerator<Uint8Array> {
						await Promise.resolve();
						throw new Error("failed before the first chunk");
					})(),
					{ status: 201 },
				),
		)
		.get("/fails-later", ({ request }) => {
			request.waitUntil(
				sleep(30).then(() => {
					log.push("the work is done");
				}),
			);
			return new BartokResponse(
				(async function* () {
					yield encode("the first chunk");
					await Promise.resolve();
					throw new Error("failed after the first chunk");
				})(),
				{ status: 201 },
			);
		})
		.get("/bad-header", () => {
			const response = text("never sent");
			response.headers.set("x-bad", "line\nbreak");
			return response;
		})
		.get("/waits", ({ request }) => {
			request.waitUntil(
				sleep(30).then(() => {
					log.push("the work is done");
				}),
			);
			return text("answered");
		})
		.get("/adapter", ({ request }) => {
			const adapter = request.adapter;
			return json({
				stream:
					adapter.name === "aws-lambda" && adapter.responseStream === current,
			});
		});

	let current: unknown;
	async function get(path: string, method = "GET", highWaterMark?: number) {
		const recording = recordingStream(highWaterMark);
		current = recording.stream;
		// What is given to `end()` goes past the prelude: nothing must be.
		const end = vi.spyOn(recording.stream, "end");

		const handle = createStreamingLambdaHandler(app.createHandler(), {
			onUnhandledError: reported,
		});
		let thrown: unknown;
		await handle(eventOf(method, path), recording.stream, context).catch(
			(error: unknown) => {
				thrown = error;
			},
		);

		// A function that fails does not wait for the stream to take what it
		// was given, which this does, to see it: a turn of the loop for each
		// chunk, however long a turn takes.
		if (thrown !== undefined) {
			while (recording.stream.writableLength > 0) {
				await new Promise((resolve) => setImmediate(resolve));
			}
		}

		expect(end.mock.calls.every((args) => args.length === 0)).toBe(true);

		return {
			...recording.response(),
			written: recording.written,
			ended: recording.stream.writableFinished,
			thrown,
		};
	}

	test("needs the runtime's global, and says so", () => {
		delete (globalThis as { awslambda?: unknown }).awslambda;

		expect(() => createStreamingLambdaHandler(app.createHandler())).toThrow(
			"Response streaming requires the Node.js runtime of AWS Lambda: the global `awslambda` is not defined here",
		);
	});

	test("a body that is whole is written behind the status and the headers, with its length", async () => {
		const answer = await get("/text");

		expect(answer.prelude).toEqual({
			statusCode: 200,
			headers: {
				"content-type": "text/plain;charset=UTF-8",
				"content-length": "6",
			},
			cookies: ["a=1", "b=2"],
		});
		expect(answer.body).toBe("héllo");
		expect(answer.ended).toBe(true);
		expect(answer.thrown).toBeUndefined();

		const bytes = await get("/bytes");
		expect(bytes.prelude?.headers).toEqual({ "content-length": "2" });
		expect([...bytes.written.at(-1)!]).toEqual([0, 255]);
	});

	test("a response without a body still writes, so that its status is sent", async () => {
		const none = await get("/empty");
		expect(none.prelude).toEqual({ statusCode: 204, headers: {} });
		expect(none.body).toBe("");
		expect(none.ended).toBe(true);

		const emptyText = await get("/empty-text");
		expect(emptyText.prelude).toEqual({
			statusCode: 200,
			headers: {
				"content-type": "text/plain;charset=UTF-8",
				"content-length": "0",
			},
		});

		const emptyStream = await get("/stream/empty");
		expect(emptyStream.prelude).toEqual({ statusCode: 200, headers: {} });
		expect(emptyStream.ended).toBe(true);
	});

	test("a HEAD has the length that a GET would get, and reads no stream", async () => {
		const answer = await get("/text", "HEAD");
		expect(answer.prelude?.headers).toMatchObject({ "content-length": "6" });
		expect(answer.body).toBe("");

		await get("/stream", "HEAD");
		expect(log).toEqual([]);
	});

	test("a body that comes over time is written chunk by chunk, an empty one left out", async () => {
		const answer = await get("/stream");

		expect(answer.prelude).toEqual({ statusCode: 200, headers: {} });
		expect(answer.body).toBe("one two");
		// The prelude, the eight zero bytes, and the two chunks.
		expect(answer.written.map((chunk) => chunk.toString())).toEqual([
			'{"statusCode":200,"headers":{}}',
			"\0".repeat(8),
			"one ",
			"two",
		]);
		expect(log).toEqual(["started", "finished"]);
		expect(answer.ended).toBe(true);
	});

	test("a body waits for a stream that has more than it could send", async () => {
		// A stream that holds 2,000 bytes takes a chunk of 1,000 at a time
		// from here on: the body is never more than a few chunks ahead.
		const recording = recordingStream(2000);
		// An app in place of its handler, as `serve()` takes one.
		const handle = createStreamingLambdaHandler(app);
		const ahead: number[] = [];
		const original = recording.stream.write.bind(recording.stream);
		recording.stream.write = (...args: Parameters<typeof original>) => {
			const made = log.length;
			const taken = recording.written.filter(
				(chunk) => chunk.byteLength === 1000,
			).length;
			ahead.push(made - taken);
			return original(...args);
		};

		await handle(eventOf("GET", "/stream/large"), recording.stream, context);

		expect(recording.response().body).toHaveLength(20_000);
		expect(Math.max(...ahead)).toBeLessThanOrEqual(4);
	});

	test("a stream that is closed while a body waits for it fails the function, and the body is told", async () => {
		// It takes nothing, and is closed.
		const stream = new FakeResponseStream(() => {
			setImmediate(() => stream.destroy());
		}, 10);
		const handle = createStreamingLambdaHandler(app.createHandler(), {
			onUnhandledError: reported,
		});

		await expect(
			handle(eventOf("GET", "/stream/large"), stream, context),
		).rejects.toThrow(
			"The response stream was closed before the response was sent",
		);
		expect(reported).toHaveBeenCalledTimes(1);
		await sleep(5);
		expect(log.length).toBeLessThan(5);
	});

	test("a body is held to the length that its response says", async () => {
		const sized = await get("/stream/sized");
		expect(sized.prelude?.headers).toEqual({ "content-length": "7" });
		expect(sized.body).toBe("one two");
		expect(sized.ended).toBe(true);
		await sleep(5);
		// The body is told that nobody reads on, and does not go on.
		expect(log).toEqual(["told"]);

		const short = await get("/stream/short");
		expect(short.prelude?.statusCode).toBe(200);
		expect(short.body).toBe("one");
		expect(short.ended).toBe(false);
		expect(String(short.thrown)).toBe(
			"Error: The response body ended after 3 bytes, and its content-length is 7",
		);
	});

	test("what goes wrong before anything is written is a bare 500, and is reported", async () => {
		for (const path of ["/fails-first", "/bad-header"]) {
			reported.mockClear();
			const answer = await get(path);

			expect(answer.prelude).toEqual({
				statusCode: 500,
				headers: { "content-length": "0" },
			});
			expect(answer.body).toBe("");
			expect(answer.ended).toBe(true);
			expect(answer.thrown).toBeUndefined();
			expect(reported).toHaveBeenCalledTimes(1);
		}
	});

	test("a body that fails after its first chunk fails the function, once the work behind the response is done", async () => {
		const answer = await get("/fails-later");

		expect(answer.prelude?.statusCode).toBe(201);
		expect(answer.body).toBe("the first chunk");
		// Not ended as one that is whole would be: the runtime breaks it off.
		expect(answer.ended).toBe(false);
		expect(String(answer.thrown)).toBe("Error: failed after the first chunk");
		expect(reported.mock.calls.map(([error]) => String(error))).toEqual([
			"Error: failed after the first chunk",
		]);
		expect(log).toEqual(["the work is done"]);
	});

	test("what waitUntil() was given is waited for behind a response that is ended", async () => {
		const recording = recordingStream();
		const handle = createStreamingLambdaHandler(app.createHandler());
		let endedBeforeTheWork: boolean | undefined;
		recording.stream.once("finish", () => {
			endedBeforeTheWork = log.length === 0;
		});

		await handle(eventOf("GET", "/waits"), recording.stream, context);

		expect(endedBeforeTheWork).toBe(true);
		expect(log).toEqual(["the work is done"]);
		expect(recording.response().body).toBe("answered");
	});

	test("a path that is none is a 400, and the stream is on the request's adapter", async () => {
		const bad = await get("/a b");
		expect(bad.prelude).toEqual({
			statusCode: 400,
			headers: { "content-length": "0" },
		});
		expect(bad.ended).toBe(true);

		expect((await get("/adapter")).body).toBe('{"stream":true}');
	});

	test("an event of another shape fails the function", async () => {
		const handle = createStreamingLambdaHandler(app.createHandler());
		const recording = recordingStream();

		await expect(
			handle(
				{ ...eventOf("GET", "/"), version: "1.0" },
				recording.stream,
				context,
			),
		).rejects.toThrow("payload format 2.0");
		expect(recording.written).toEqual([]);
	});
});
