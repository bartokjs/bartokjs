// The part that the adapters for Fetch runtimes share, with requests as the
// least of those runtimes has them: the tests take away what Fastly's
// runtime does not have.
import { describe, expect, test } from "vitest";
import type { Adapter, RequestOwner } from "../request.ts";
import {
	FetchRequest,
	targetOfCheckedUrl,
	targetOfRawUrl,
} from "./fetch-request.ts";

class TestRequest extends FetchRequest {
	readonly adapter = { name: "test" } as unknown as Adapter;
	readonly scheme = "https";
	readonly remoteAddress = null;

	/** How often a body was read chunk by chunk, counting. */
	counted = 0;

	protected override collect(
		body: ReadableStream<Uint8Array>,
		maxSize: number,
	): Promise<Uint8Array> {
		this.counted++;
		return super.collect(body, maxSize);
	}
}

function mockOwner() {
	const waiting: Promise<unknown>[] = [];
	const errors: unknown[] = [];
	const owner: RequestOwner = {
		waitUntil(promise) {
			waiting.push(promise);
		},
		reportError(error) {
			errors.push(error);
		},
	};

	return { owner, waiting, errors };
}

function wrap(
	request: Request,
	path = "/",
	queryString = "",
	platformLimit?: number,
): TestRequest {
	return new TestRequest(
		request,
		mockOwner().owner,
		path,
		queryString,
		platformLimit,
	);
}

function post(
	body: string | ReadableStream<Uint8Array>,
	headers: Record<string, string> = {},
): Request {
	return new Request("https://example.com/", {
		method: "POST",
		body,
		headers,
		duplex: "half",
	} as RequestInit);
}

// A body in chunks, which has no length to say.
function chunked(...chunks: string[]): ReadableStream<Uint8Array> {
	return new ReadableStream({
		start(controller) {
			for (const chunk of chunks) {
				controller.enqueue(new TextEncoder().encode(chunk));
			}
			controller.close();
		},
	});
}

// The same request as a lesser runtime has it: without what is named.
function without(request: Request, ...names: string[]): Request {
	return new Proxy(request, {
		get(target, key) {
			if (names.includes(String(key))) return undefined;
			const value = Reflect.get(target, key, target) as unknown;
			return typeof value === "function"
				? (value.bind(target) as unknown)
				: value;
		},
		has: (target, key) => !names.includes(String(key)) && key in target,
	});
}

// A stream that cannot be iterated over.
function withoutIteration(request: Request): Request {
	const body = request.body!;
	const bare = { getReader: () => body.getReader() };
	return new Proxy(request, {
		get(target, key) {
			if (key === "body") return bare;
			const value = Reflect.get(target, key, target) as unknown;
			return typeof value === "function"
				? (value.bind(target) as unknown)
				: value;
		},
	});
}

describe("targetOfCheckedUrl()", () => {
	test.each([
		["http://example.com/a/b?x=1", "http", "/a/b", "?x=1"],
		["https://example.com/", "https", "/", ""],
		["http://example.com:8080/a?", "http", "/a", "?"],
		["http://[::1]:8080/a", "http", "/a", ""],
		["http://example.com/a//b", "http", "/a//b", ""],
		// What Bun gives when the Host header is missing or is no host.
		["/a/b?x=1", undefined, "/a/b", "?x=1"],
	])("%s", (url, scheme, path, queryString) => {
		expect(targetOfCheckedUrl(url)).toEqual({ scheme, path, queryString });
	});

	test("the path is brought to canonical form", () => {
		expect(targetOfCheckedUrl("http://example.com/caf%c3%a9/%41")).toEqual({
			scheme: "http",
			path: "/caf%C3%A9/A",
			queryString: "",
		});
		// A runtime that did not resolve them.
		expect(targetOfCheckedUrl("http://example.com/a/../b")?.path).toBe("/b");
	});

	test.each([
		["a fragment", "http://example.com/a#frag"],
		["a fragment after a query", "http://example.com/a?x=1#frag"],
		["a backslash", "http://example.com/a\\b"],
		["an origin without a path", "http://example.com"],
		["the authority of a CONNECT", "example.com:443"],
		["another scheme", "ftp://example.com/a"],
		["a file", "file:///etc/passwd"],
		["nothing", ""],
		["an asterisk", "*"],
	])("refuses %s", (_name, url) => {
		expect(targetOfCheckedUrl(url)).toBeUndefined();
	});
});

// The URLs are what Deno 2.9 gave for such requests.
describe("targetOfRawUrl()", () => {
	test.each([
		["http://Example.com:8080/a/b?x=1", "Example.com:8080", "/a/b", "?x=1"],
		["https://example.com/", "example.com", "/", ""],
		["http://[::1]:8080/a", "[::1]:8080", "/a", ""],
		["http://example.com//a//b", "example.com", "//a//b", ""],
	])("%s", (url, host, path, queryString) => {
		// The scheme of the URL is what a client can choose: see C7 of the
		// review of 2026-12-05.
		expect(targetOfRawUrl(url, host)).toEqual({
			scheme: undefined,
			path,
			queryString,
		});
	});

	test.each([
		["a path and a query", "http://evil/hello?/a?x=1", "evil/hello?"],
		["a query", "http://example.com?y=2/a?x=1", "example.com?y=2"],
		["a scheme", "http://https://example.com/a?x=1", "https://example.com"],
		[
			"user information",
			"http://user:pass@example.com/a?x=1",
			"user:pass@example.com",
		],
		["two hosts", "http://a.example, b.example/a?x=1", "a.example, b.example"],
		["a fragment", "http://evil#/a?x=1", "evil#"],
	])("a Host header with %s does not move the path", (_name, url, host) => {
		expect(targetOfRawUrl(url, host)).toEqual({
			scheme: undefined,
			path: "/a",
			queryString: "?x=1",
		});
	});

	test.each([
		["no Host header", "http://localhost:8000/a?x=1", null],
		["an empty Host header", "http://localhost:8000/a?x=1", ""],
		[
			"a target that is a whole URL",
			"https://other.example/a?x=1",
			"example.com",
		],
		[
			"a whole URL whose host starts with the header",
			"http://example.community/a?x=1",
			"example.com",
		],
	])("%s: the path", (_name, url, host) => {
		expect(targetOfRawUrl(url, host)).toEqual({
			scheme: undefined,
			path: "/a",
			queryString: "?x=1",
		});
	});

	// Deno reads the bytes of the header as UTF-8 for the URL, and gives
	// them as Latin-1 as the header. Where they are no UTF-8, it puts its
	// own host into the URL.
	test.each([
		["before a slash", "http://é/admin?/a?x=1", "Ã©/admin?"],
		["after a slash", "http://evil/admin?é/a?x=1", "evil/admin?Ã©"],
		[
			"that is a space",
			"http://example.com\u00a0/admin?/a?x=1",
			"example.comÂ\u00a0/admin?",
		],
		["that is no UTF-8", "http://localhost:8000/a?x=1", "é/admin?"],
		["and no slash", "http://é/a?x=1", "Ã©"],
	])(
		"a Host header with a byte above ASCII %s is refused",
		(_name, url, host) => {
			expect(targetOfRawUrl(url, host)).toBeUndefined();
		},
	);

	test("the path is brought to canonical form", () => {
		expect(
			targetOfRawUrl("http://example.com/a/%2e%2E/caf%c3%a9", "example.com")
				?.path,
		).toBe("/caf%C3%A9");
	});

	test.each([
		["a fragment", "http://example.com/a#frag", "example.com"],
		["the authority of a CONNECT", "http://example.com:443", "example.com"],
		["an origin without a path", "http://example.com", "example.com"],
		["another scheme", "ftp://example.com/a", "example.com"],
		["nothing", "", null],
	])("refuses %s", (_name, url, host) => {
		expect(targetOfRawUrl(url, host)).toBeUndefined();
	});
});

describe("the parts of the URL", () => {
	test("the method, the path and the query string are what it was given", () => {
		const request = wrap(post("{}"), "/a", "?x=1");

		expect(request.method).toBe("POST");
		expect(request.path).toBe("/a");
		expect(request.queryString).toBe("?x=1");
	});

	test("the host is the Host header as it was sent", () => {
		const request = wrap(
			new Request("https://example.com/", {
				headers: { host: "EXAMPLE.com:8080" },
			}),
		);

		expect(request.rawHost).toBe("EXAMPLE.com:8080");
		expect(wrap(new Request("https://example.com/")).rawHost).toBe("");
	});

	test("toURL() is built from the parts", () => {
		const request = wrap(
			new Request("http://ignored.example/other", {
				headers: { host: "example.com" },
			}),
			"/a",
			"?x=1",
		);

		expect(request.toURL()?.href).toBe("https://example.com/a?x=1");
	});

	test("toURL() is null for a host that is none", () => {
		for (const host of [
			"",
			"evil/admin?",
			"user@example.com",
			"a.example, b.example",
		]) {
			const request = wrap(
				new Request("https://example.com/", { headers: { host } }),
			);
			expect(request.toURL()).toBeNull();
		}
	});

	test("the headers are the request's", () => {
		const request = wrap(
			new Request("https://example.com/", { headers: { "X-A": "1" } }),
		);

		expect(request.headers.get("x-a")).toBe("1");
		expect([...request.headers]).toEqual([["x-a", "1"]]);
	});
});

describe("a client that goes away", () => {
	test("the request's signal tells", () => {
		const controller = new AbortController();
		const request = wrap(
			new Request("https://example.com/", { signal: controller.signal }),
		);

		expect(request.aborted).toBe(false);
		expect(request.abortSignal?.aborted).toBe(false);
		controller.abort();
		expect(request.aborted).toBe(true);
		expect(request.abortSignal?.aborted).toBe(true);
	});

	test("a runtime without signals has none, and nothing is ever aborted", () => {
		const request = wrap(
			without(new Request("https://example.com/"), "signal"),
		);

		expect(request.abortSignal).toBeUndefined();
		expect(request.aborted).toBe(false);
	});
});

describe("the body", () => {
	test("a request without one gives nothing, without waiting", () => {
		const request = wrap(new Request("https://example.com/"));

		expect(request.text(0)).toBe("");
		expect(wrap(new Request("https://example.com/")).bytes(0)).toEqual(
			new Uint8Array(),
		);
	});

	test("a method that has a body, without one, gives nothing without waiting", () => {
		const request = wrap(
			new Request("https://example.com/", { method: "POST" }),
		);

		expect(request.text(1024)).toBe("");
	});

	test("as text and as bytes", async () => {
		expect(await wrap(post("héllo")).text(0)).toBe("héllo");
		expect(await wrap(post("héllo")).bytes(0)).toEqual(
			new TextEncoder().encode("héllo"),
		);
	});

	test("as bytes where the runtime has no bytes()", async () => {
		const request = wrap(without(post("héllo"), "bytes"));

		expect(await request.bytes(0)).toEqual(new TextEncoder().encode("héllo"));
	});

	test("a second read throws", async () => {
		const request = wrap(post("hello"));
		await request.text(0);

		expect(request.bodyUsed).toBe(true);
		expect(() => request.text(0)).toThrow(new TypeError("Body already used"));
		expect(() => request.bytes(0)).toThrow(TypeError);
		expect(() => request.toWebRequest()).toThrow(TypeError);
	});

	test("a body that was read from the platform's request cannot be read again", async () => {
		const web = post("hello");
		const request = wrap(web);
		await web.text();

		expect(request.bodyUsed).toBe(true);
		expect(() => request.text(0)).toThrow(TypeError);
	});

	describe("with a limit", () => {
		const length = (text: string) => ({
			"content-length": String(text.length),
		});

		test("a body that says it is too long is not read", async () => {
			const web = post("x".repeat(100), length("x".repeat(100)));
			const request = wrap(web);

			await expect(request.text(10)).rejects.toThrow(
				new RangeError("Max size exceeded"),
			);
			expect(web.bodyUsed).toBe(false);
		});

		test("a body that says a length within the limit is read", async () => {
			const request = wrap(post("hello", length("hello")));

			expect(await request.text(10)).toBe("hello");
		});

		test("a body in chunks within the limit is read", async () => {
			expect(await wrap(post(chunked("hel", "lo"))).text(10)).toBe("hello");
			expect(await wrap(post(chunked("hel", "lo"))).bytes(10)).toEqual(
				new TextEncoder().encode("hello"),
			);
			expect(await wrap(post(chunked("hello"))).bytes(5)).toEqual(
				new TextEncoder().encode("hello"),
			);
		});

		test("a body in chunks over the limit is refused while it is read", async () => {
			let pulled = 0;
			let cancelled = false;
			const body = new ReadableStream<Uint8Array>({
				pull(controller) {
					pulled++;
					controller.enqueue(new Uint8Array(4));
				},
				cancel() {
					cancelled = true;
				},
			});
			const request = wrap(post(body));

			await expect(request.bytes(10)).rejects.toThrow(RangeError);
			// It stopped soon after the limit, and let the source know.
			expect(pulled).toBeLessThan(6);
			expect(cancelled).toBe(true);
		});

		test("a length is not believed for a body in chunks", async () => {
			const request = wrap(
				post(chunked("x".repeat(40)), {
					"content-length": "5",
					"transfer-encoding": "chunked",
				}),
			);

			await expect(request.text(10)).rejects.toThrow(RangeError);
		});

		test("text in chunks is decoded as a whole", async () => {
			const bytes = new TextEncoder().encode("é");
			const body = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(bytes.subarray(0, 1));
					controller.enqueue(bytes.subarray(1));
					controller.close();
				},
			});

			expect(await wrap(post(body)).text(10)).toBe("é");
		});
	});

	describe("on a platform that has a limit of its own", () => {
		// A request of a platform that lets through 100 bytes at most.
		const limited = (request: Request) => wrap(request, "/", "", 100);

		test("a body in chunks is counted when the read takes less than the platform", async () => {
			const request = limited(post(chunked("hel", "lo")));

			expect(await request.text(10)).toBe("hello");
			expect(request.counted).toBe(1);
		});

		test("it is counted, and refused, when it is over the read's limit", async () => {
			const request = limited(post(chunked("x".repeat(40))));

			await expect(request.text(10)).rejects.toThrow(RangeError);
			expect(request.counted).toBe(1);
		});

		test.each([
			["as much as the platform", 100],
			["more than the platform", 1000],
		])(
			"it is left to the platform when the read takes %s",
			async (_name, maxSize) => {
				const text = limited(post(chunked("hel", "lo")));
				const bytes = limited(post(chunked("hel", "lo")));

				expect(await text.text(maxSize)).toBe("hello");
				expect(await bytes.bytes(maxSize)).toEqual(
					new TextEncoder().encode("hello"),
				);
				expect(text.counted).toBe(0);
				expect(bytes.counted).toBe(0);
			},
		);

		test("a body with a length and chunks is left to it too", async () => {
			const request = limited(
				post(chunked("hello"), {
					"content-length": "5",
					"transfer-encoding": "chunked",
				}),
			);

			expect(await request.text(100)).toBe("hello");
			expect(request.counted).toBe(0);
		});

		test("without such a limit a body in chunks is always counted", async () => {
			const request = wrap(post(chunked("hel", "lo")));

			expect(await request.text(1_000_000_000)).toBe("hello");
			expect(request.counted).toBe(1);
		});

		test.each([
			["no limit of its own", 0],
			["as much as the platform", 100],
		])(
			"a read with %s does not look at the request before it reads",
			async (_name, maxSize) => {
				const looked: string[] = [];
				const web = post("hello", { "content-length": "5" });
				const watched = new Proxy(web, {
					get(target, key) {
						if (key === "headers" || key === "body") looked.push(key);
						const value = Reflect.get(target, key, target) as unknown;
						return typeof value === "function"
							? (value.bind(target) as unknown)
							: value;
					},
				});

				expect(await limited(watched).text(maxSize)).toBe("hello");
				expect(looked).toEqual([]);
			},
		);

		test("a read that is left to the platform takes a body that says it is larger", async () => {
			// Refusing it is the platform's work then, before the read or in it.
			const request = limited(
				post("x".repeat(200), { "content-length": "200" }),
			);

			expect(await request.text(100)).toBe("x".repeat(200));
		});
	});

	describe("as a stream", () => {
		async function chunksOf(request: FetchRequest): Promise<string> {
			let text = "";
			const decoder = new TextDecoder();
			for await (const chunk of request.stream) {
				text += decoder.decode(chunk, { stream: true });
			}
			return text;
		}

		test("gives the chunks", async () => {
			expect(await chunksOf(wrap(post(chunked("one ", "two"))))).toBe(
				"one two",
			);
		});

		test("gives none for a request without a body", async () => {
			expect(await chunksOf(wrap(new Request("https://example.com/")))).toBe(
				"",
			);
		});

		test("works where a stream cannot be iterated over", async () => {
			const request = wrap(withoutIteration(post(chunked("one ", "two"))));

			expect(await chunksOf(request)).toBe("one two");
		});

		test("leaving the loop early cancels the stream there too", async () => {
			let cancelled = false;
			const body = new ReadableStream<Uint8Array>({
				pull(controller) {
					controller.enqueue(new Uint8Array(1));
				},
				cancel() {
					cancelled = true;
				},
			});
			const request = wrap(withoutIteration(post(body)));

			for await (const chunk of request.stream) {
				expect(chunk.byteLength).toBe(1);
				break;
			}
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(cancelled).toBe(true);
		});
	});

	describe("toWebRequest()", () => {
		test("gives the platform's request and uses the body", async () => {
			const web = post("hello");
			const request = wrap(web);

			expect(request.toWebRequest()).toBe(web);
			expect(request.bodyUsed).toBe(true);
			expect(await web.text()).toBe("hello");
		});

		test("can be asked again for a request without a body", () => {
			const web = new Request("https://example.com/");
			const request = wrap(web);

			expect(request.toWebRequest()).toBe(web);
			expect(request.toWebRequest()).toBe(web);
			expect(request.bodyUsed).toBe(false);
		});

		test("with the path that the platform's request has, gives that request", () => {
			const web = new Request("https://example.com/a/b?x=1", {
				headers: { host: "example.com" },
			});
			const request = wrap(web, "/a/b", "?x=1");

			expect(request.toWebRequest("/a/b")).toBe(web);
		});

		test("with another path, gives a request that differs in its URL alone", async () => {
			const web = new Request("https://example.com/api/users?x=1", {
				method: "POST",
				body: "hello",
				headers: { host: "example.com", "x-test": "yes" },
			});
			const request = wrap(web, "/api/users", "?x=1");

			const other = request.toWebRequest("/users");
			expect(other).not.toBe(web);
			expect(other.url).toBe("https://example.com/users?x=1");
			expect(other.method).toBe("POST");
			expect(other.headers.get("x-test")).toBe("yes");
			expect(request.bodyUsed).toBe(true);
			expect(await other.text()).toBe("hello");
		});

		test("with another path, the signal of the request is that of the new one", () => {
			const controller = new AbortController();
			const web = new Request("https://example.com/api/users", {
				headers: { host: "example.com" },
				signal: controller.signal,
			});

			const other = wrap(web, "/api/users").toWebRequest("/users");
			expect(other.signal.aborted).toBe(false);
			controller.abort();
			expect(other.signal.aborted).toBe(true);
		});

		// The path that a request is routed by is not always the one of the
		// platform's URL: a URL keeps an escape that need not be one.
		test("with the canonical path of a URL that is not canonical, the URL is", () => {
			const web = new Request("https://example.com/%7euser", {
				headers: { host: "example.com" },
			});
			const request = wrap(web, "/~user");

			const other = request.toWebRequest(request.path);
			expect(other).not.toBe(web);
			expect(other.url).toBe("https://example.com/~user");
		});

		test("with a path, a host that is no host is refused before the body is used", () => {
			const web = new Request("https://example.com/", {
				method: "POST",
				body: "hello",
				headers: { host: "evil/admin?" },
			});
			const request = wrap(web);

			expect(() => request.toWebRequest("/x")).toThrow(TypeError);
			expect(request.bodyUsed).toBe(false);
		});
	});
});

describe("waitUntil() and reportError()", () => {
	function setup() {
		const { owner, waiting, errors } = mockOwner();
		const request = new TestRequest(
			new Request("https://example.com/"),
			owner,
			"/",
			"",
		);
		return { request, waiting, errors };
	}

	test("hands the promise to the owner", async () => {
		const { request, waiting, errors } = setup();
		request.waitUntil(Promise.resolve("done"));

		expect(waiting).toHaveLength(1);
		await waiting[0];
		expect(errors).toEqual([]);
	});

	test("a rejection is reported and the owner's promise does not reject", async () => {
		const { request, waiting, errors } = setup();
		const error = new Error("background work failed");
		request.waitUntil(Promise.reject(error));

		await expect(waiting[0]).resolves.toBeUndefined();
		expect(errors).toEqual([error]);
	});

	test("reportError passes the error to the owner", () => {
		const { request, errors } = setup();
		const error = new Error("cache write failed");
		request.reportError(error);

		expect(errors).toEqual([error]);
	});
});

describe("rewrite()", () => {
	test("changes the path in place and keeps the one that came", () => {
		const request = wrap(new Request("https://example.com/"), "/en/a", "?x=1");
		expect(request.originalPath).toBe("/en/a");

		request.rewrite("/b/../a");
		expect(request.path).toBe("/a");
		expect(request.originalPath).toBe("/en/a");
		expect(request.queryString).toBe("?x=1");

		request.rewrite("/c");
		expect(request.path).toBe("/c");
		expect(request.originalPath).toBe("/en/a");
	});

	test("refuses what is not a path", () => {
		const request = wrap(new Request("https://example.com/"), "/a");
		expect(() => request.rewrite("/b?x=1")).toThrow(TypeError);
		expect(() => request.rewrite("b")).toThrow(TypeError);
		expect(request.path).toBe("/a");
	});
});
