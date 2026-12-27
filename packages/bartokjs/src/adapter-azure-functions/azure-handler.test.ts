// The Azure Functions adapter called as a function: what it makes of
// Azure's request, and what it gives back. With a stand-in for Azure
// Functions around it, it is tested with the suite of the adapters, in
// `azure-suite.test.ts`.
import { describe, expect, test } from "vitest";
import { bartok } from "../http.ts";
import { mount } from "../mount.ts";
import { parseText } from "../parse-raw.ts";
import { BartokResponse, empty, json, text } from "../response.ts";
import { toAzureCookie } from "./azure-cookie.ts";
import {
	createAzureHandler,
	type AzureHandlerOptions,
} from "./azure-handler.ts";
import { contextOf, HttpRequest } from "./fixture-functions-host.ts";

const encode = (value: string) => new TextEncoder().encode(value);

const fromFetch = new Response("from fetch", {
	headers: [
		["set-cookie", "a=1"],
		["set-cookie", "b=2"],
		["x-own", "1"],
	],
});

const once = text("only once");

// A body that fails after some chunks.
async function* failing(after: number): AsyncGenerator<Uint8Array> {
	for (let i = 0; i < after; i++) yield encode(String(i));
	await Promise.resolve();
	throw new Error(`failed after ${after}`);
}

let stopped = false;

// What a body that was given to Azure says, read as Azure's library reads
// it.
async function said(body: unknown): Promise<string> {
	let text = "";
	for await (const chunk of body as AsyncIterable<Uint8Array>) {
		text += new TextDecoder().decode(chunk);
	}
	return text;
}

const app = bartok()
	.get("/hello", () => text("Hello"))
	.get("/snowman", () => text("☃"))
	.get("/bytes", () => new BartokResponse(new Uint8Array(7)))
	.get("/nothing", () => empty())
	.get("/sized", () => {
		const response = text("Hello");
		response.headers.set("content-length", "99");
		return response;
	})
	.get(
		"/iterable",
		() =>
			new BartokResponse(
				(async function* () {
					yield encode("one ");
					yield encode("two");
				})(),
			),
	)
	.get(
		"/stream",
		() =>
			new BartokResponse(
				new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(encode("streamed"));
						controller.close();
					},
				}),
			),
	)
	.get(
		"/fails/{after}",
		({ params }) => new BartokResponse(failing(Number(params.after))),
	)
	.get(
		"/fails-as-a-stream",
		() => new BartokResponse(ReadableStream.from(failing(2))),
	)
	.get(
		"/endless",
		() =>
			new BartokResponse(
				(async function* () {
					try {
						for (;;) yield encode("more ");
					} finally {
						stopped = true;
					}
				})(),
			),
	)
	.get("/fetch-response", () => fromFetch.clone())
	.get("/later", async () => {
		await Promise.resolve();
		return text("later");
	})
	.get("/request{+rest}", ({ request }) =>
		json({
			path: request.path,
			queryString: request.queryString,
			scheme: request.scheme,
			rawHost: request.rawHost,
			url: request.toURL()?.href ?? null,
			remoteAddress: request.remoteAddress,
			adapter: request.adapter.name,
			signal: request.abortSignal === undefined,
			closing: request.closingSignal === undefined,
		}),
	)
	.post("/text", parseText(), ({ body }) => text(body))
	.use(
		"/mounted",
		mount(async (request) =>
			Response.json({
				isRequest: request instanceof Request,
				method: request.method,
				url: request.url,
				header: request.headers.get("x-test"),
				body: request.body ? await request.text() : null,
			}),
		),
	)
	.get("/cookies/{count}", ({ params }) => {
		const response = text("cookies");
		for (let i = 0; i < Number(params.count); i++) {
			response.headers.append("set-cookie", `c${i}=${i}; Path=/`);
		}
		return response;
	})
	.get("/throws", () => {
		throw new Error("thrown by the route");
	})
	.get("/bad-header", () => {
		const response = text("never sent");
		response.headers.set("x-bad", "line\nbreak");
		return response;
	})
	.get("/bad-status", () => new BartokResponse("never sent", { status: 101 }))
	.get("/once", () => once);

const handlerOf = (
	options?: AzureHandlerOptions,
	onUnhandledError: (error: unknown) => void = () => {},
) => {
	const handle = createAzureHandler(
		app.createHandler({ onUnhandledError }),
		options,
	);
	return (url: string, init?: RequestInit) =>
		handle(new HttpRequest(new Request(url, init)), contextOf("invocation-1"));
};

const get = handlerOf();

describe("what is given back to Azure Functions", () => {
	test("is there at once for a route that answers at once", () => {
		const result = get("http://example.com/hello");

		expect(result).not.toBeInstanceOf(Promise);
		expect(result).toEqual({
			status: 200,
			headers: [["content-type", "text/plain;charset=UTF-8"]],
			body: "Hello",
		});
	});

	test("is a promise for a route that takes its time", async () => {
		const result = get("http://example.com/later");

		expect(result).toBeInstanceOf(Promise);
		expect(await result).toMatchObject({ status: 200, body: "later" });
	});

	test("has bytes as they are", async () => {
		const result = await get("http://example.com/bytes");

		expect(result.body).toBeInstanceOf(Uint8Array);
		expect((result.body as Uint8Array).byteLength).toBe(7);
	});

	test("has no body for a response without one", async () => {
		expect(await get("http://example.com/nothing")).toEqual({
			status: 204,
			headers: [],
		});
	});

	test("has an async iterable from its first chunk on", async () => {
		const result = await get("http://example.com/iterable");

		expect(await said(result.body)).toBe("one two");
	});

	test("has a web stream that the handler made, from its first chunk on", async () => {
		const result = await get("http://example.com/stream");

		expect(await said(result.body)).toBe("streamed");
	});

	test("a body that fails before its first chunk is a bare 500, and is reported", async () => {
		const errors: unknown[] = [];
		const result = await handlerOf({
			onUnhandledError: (error) => errors.push(error),
		})("http://example.com/fails/0");

		expect(result).toEqual({ status: 500, headers: [] });
		expect(errors.map(String)).toEqual(["Error: failed after 0"]);
	});

	test.each(["/fails/2", "/fails-as-a-stream"])(
		"a body that fails later ends where it failed, and is reported: %s",
		async (path) => {
			const errors: unknown[] = [];
			const result = await handlerOf({
				onUnhandledError: (error) => errors.push(error),
			})(`http://example.com${path}`);

			// Nothing is thrown to Azure's library, which would leave the
			// client waiting.
			expect(result.status).toBe(200);
			expect(await said(result.body)).toBe("01");
			expect(errors.map(String)).toEqual(["Error: failed after 2"]);
		},
	);

	test("a body that Azure's library gives up on is told so", async () => {
		const result = await get("http://example.com/endless");
		const iterator = (result.body as AsyncIterable<Uint8Array>)[
			Symbol.asyncIterator
		]();

		await iterator.next();
		await iterator.next();
		await iterator.return!();

		expect(stopped).toBe(true);
	});

	test("has the parts of a Fetch Response", async () => {
		const result = await get("http://example.com/fetch-response");

		expect(result.status).toBe(200);
		expect(result.headers).toEqual([
			["content-type", "text/plain;charset=UTF-8"],
			["x-own", "1"],
		]);
		expect(result.cookies).toEqual([
			{ name: "a", value: "1" },
			{ name: "b", value: "2" },
		]);
		expect(await said(result.body)).toBe("from fetch");
	});

	test("says the length that a GET would have to a HEAD", async () => {
		expect(await get("http://example.com/snowman", { method: "HEAD" })).toEqual(
			{
				status: 200,
				headers: [
					["content-type", "text/plain;charset=UTF-8"],
					["content-length", "3"],
				],
			},
		);

		// One that the response says stays.
		expect(
			(await get("http://example.com/sized", { method: "HEAD" })).headers,
		).toContainEqual(["content-length", "99"]);

		// A stream has none to say, and is not read.
		expect(
			await get("http://example.com/iterable", { method: "HEAD" }),
		).toEqual({ status: 200, headers: [] });
	});
});

describe("cookies", () => {
	test("one stays a header", async () => {
		expect(await get("http://example.com/cookies/1")).toEqual({
			status: 200,
			headers: [
				["content-type", "text/plain;charset=UTF-8"],
				["set-cookie", "c0=0; Path=/"],
			],
			body: "cookies",
		});
	});

	test("several are given as Azure's cookies, and are no header", async () => {
		expect(await get("http://example.com/cookies/3")).toEqual({
			status: 200,
			headers: [["content-type", "text/plain;charset=UTF-8"]],
			body: "cookies",
			cookies: [
				{ name: "c0", value: "0", path: "/" },
				{ name: "c1", value: "1", path: "/" },
				{ name: "c2", value: "2", path: "/" },
			],
		});
	});

	test("a cookie is parsed with the attributes that Azure has", () => {
		expect(
			toAzureCookie(
				"session=abc; Domain=example.com; Path=/app; Expires=Fri, 02 Jan 1970 00:00:00 GMT; Max-Age=60; Secure; HttpOnly; SameSite=Lax",
			),
		).toEqual({
			name: "session",
			value: "abc",
			domain: "example.com",
			path: "/app",
			expires: new Date(86_400_000),
			maxAge: 60,
			secure: true,
			httpOnly: true,
			sameSite: "Lax",
		});
	});

	test("the names of attributes are in any case, with any space", () => {
		expect(
			toAzureCookie("a=1;path=/ ;  SECURE;httponly; samesite=NONE;max-age=-1"),
		).toEqual({
			name: "a",
			value: "1",
			path: "/",
			secure: true,
			httpOnly: true,
			sameSite: "None",
			maxAge: -1,
		});
	});

	test("a value is decoded, since Azure encodes it", () => {
		expect(toAzureCookie("a=one%20two%3D").value).toBe("one two=");
		// What is no escape stays, and what is not UTF-8 too.
		expect(toAzureCookie("a=100%").value).toBe("100%");
		expect(toAzureCookie("a=%E0%A4%A").value).toBe("%E0%A4%A");
		expect(toAzureCookie("a=%FF%20b").value).toBe("%FF%20b");
		// A value with an equals sign is one value.
		expect(toAzureCookie("a=b=c==; Path=/")).toEqual({
			name: "a",
			value: "b=c==",
			path: "/",
		});
	});

	test("what Azure has no property for is left out, and what is no value of its attribute", () => {
		expect(
			toAzureCookie(
				"a=1; Partitioned; Priority=High; SameSite=Sometimes; Max-Age=soon; Expires=never; Domain=; Path=",
			),
		).toEqual({ name: "a", value: "1" });
	});

	test("a cookie without a name is a value", () => {
		expect(toAzureCookie("alone")).toEqual({ name: "", value: "alone" });
	});
});

describe("the request", () => {
	test("has the parts of Azure's URL, and no address", async () => {
		const result = await get("https://example.com/request/a%20b?x=1&y=%zz");

		expect(JSON.parse(result.body as string)).toEqual({
			path: "/request/a%20b",
			queryString: "?x=1&y=%zz",
			scheme: "https",
			rawHost: "example.com",
			url: "https://example.com/request/a%20b?x=1&y=%zz",
			remoteAddress: null,
			adapter: "azure-functions",
			signal: true,
			closing: true,
		});
	});

	test("its host is the Host header before the URL's", async () => {
		const result = await get("http://inner.internal:7071/request/a", {
			headers: { host: "example.com" },
		});

		expect(JSON.parse(result.body as string)).toMatchObject({
			rawHost: "example.com",
			url: "http://example.com/request/a",
		});
	});

	test("its body is read from Azure's request", async () => {
		const result = await get("http://example.com/text", {
			method: "POST",
			body: "posted ☃",
		});

		expect(result.body).toBe("posted ☃");
	});

	test("a Request is made of it for what asks for one, with its body", async () => {
		const result = await get("http://example.com/mounted/inside?x=1", {
			method: "POST",
			headers: { "x-test": "yes" },
			body: "to the mount",
		});

		expect(JSON.parse(await said(result.body))).toEqual({
			isRequest: true,
			method: "POST",
			url: "http://example.com/inside?x=1",
			header: "yes",
			body: "to the mount",
		});
	});

	test("a URL that is no URL of HTTP is a 400", () => {
		// An app in place of its handler, as `serve()` takes one.
		const handle = createAzureHandler(app);
		const request = {
			method: "GET",
			url: "ftp://example.com/hello",
			headers: new Headers(),
			body: null,
			bodyUsed: false,
			arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
			text: () => Promise.resolve(""),
		};

		expect(handle(request, contextOf("invocation-1"))).toEqual({
			status: 400,
			headers: [],
		});
	});
});

describe("the options `origin` and `proxy`", () => {
	const ask = async (options: AzureHandlerOptions) => {
		const result = await handlerOf(options)(
			"http://inner.internal:7071/request/a?x=1",
			{
				headers: {
					"x-forwarded-for": "1.1.1.1, 203.0.113.7:51234",
					"x-forwarded-proto": "https",
					"x-forwarded-host": "example.com",
				},
			},
		);
		return JSON.parse(result.body as string) as Record<string, unknown>;
	};

	test("without them nothing is believed", async () => {
		expect(await ask({})).toMatchObject({
			scheme: "http",
			rawHost: "inner.internal:7071",
			remoteAddress: null,
		});
	});

	test("an origin is the scheme and the host", async () => {
		expect(await ask({ origin: "https://example.com" })).toMatchObject({
			url: "https://example.com/request/a?x=1",
			remoteAddress: null,
		});
	});

	test("a number of proxies is believed, and an address may have a port", async () => {
		expect(
			await ask({ proxy: { trust: 1, host: "x-forwarded-host" } }),
		).toMatchObject({
			url: "https://example.com/request/a?x=1",
			remoteAddress: "203.0.113.7",
		});
	});

	test("the Request that is made has what the proxy says", async () => {
		const result = await handlerOf({
			proxy: { trust: 1, host: "x-forwarded-host" },
		})("http://inner.internal:7071/mounted/inside", {
			headers: {
				"x-forwarded-proto": "https",
				"x-forwarded-host": "example.com",
			},
		});

		expect(JSON.parse(await said(result.body))).toMatchObject({
			isRequest: true,
			url: "https://example.com/inside",
		});
	});
});

describe("errors", () => {
	test("of a route go to the handler's onUnhandledError, and the answer is the app's 500", async () => {
		const errors: unknown[] = [];
		const result = await handlerOf(undefined, (error) => errors.push(error))(
			"http://example.com/throws",
		);

		expect(result.status).toBe(500);
		expect(String(errors[0])).toBe("Error: thrown by the route");
	});

	test.each([
		[
			"a header that a Response cannot have",
			"/bad-header",
			"Invalid character",
		],
		["a status that a Response cannot have", "/bad-status", "Invalid status"],
	])("%s is a bare 500, and is reported", async (_title, path, message) => {
		const errors: unknown[] = [];
		const result = await handlerOf({
			onUnhandledError: (error) => errors.push(error),
		})(`http://example.com${path}`);

		expect(result).toEqual({ status: 500, headers: [] });
		expect(errors).toHaveLength(1);
		expect(String(errors[0])).toContain(message);
	});

	test("a response is sent once", async () => {
		const errors: unknown[] = [];
		const ask = handlerOf({ onUnhandledError: (error) => errors.push(error) });

		expect((await ask("http://example.com/once")).status).toBe(200);
		expect(await ask("http://example.com/once")).toEqual({
			status: 500,
			headers: [],
		});
		expect(String(errors[0])).toContain("already sent");
	});
});

describe("the adapter of a request", () => {
	test("has Azure's request and the invocation's context", async () => {
		let seen: unknown;
		const handle = createAzureHandler(
			bartok()
				.get("/", ({ request }) => {
					seen = request.adapter;
					return empty();
				})
				.createHandler(),
		);

		const azureRequest = new HttpRequest(new Request("http://example.com/"), {
			path: "",
		});
		const context = contextOf("invocation-7");
		await handle(azureRequest, context);

		expect(seen).toEqual({
			name: "azure-functions",
			request: azureRequest,
			context,
		});
		expect((seen as { request: unknown }).request).toBe(azureRequest);
	});
});
