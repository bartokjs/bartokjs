import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { connect } from "node:net";
import { Readable } from "node:stream";
import { describe, expect, expectTypeOf, test } from "vitest";
import type {
	BartokRequest,
	RequestHeaders,
	RequestOwner,
} from "../request.ts";
import type { LambdaEvent } from "../adapter-aws-lambda/lambda-event.ts";
import type { BunServer } from "../adapter-bun/bun-handler.ts";
import type { DenoServeInfo } from "../adapter-deno/deno-handler.ts";
import {
	NodeRequest,
	type NodeIncoming,
	type NodeOutgoing,
} from "./node-request.ts";

interface MockReqOptions {
	method?: string;
	url?: string;
	headers?: Record<string, string | string[]>;
	encrypted?: boolean;
	remoteAddress?: string;
	rawBody?: Buffer | string;
	body?: Uint8Array[];
}

// A real Readable, so that the body readers work, with the few properties
// NodeRequest reads. No socket or server is involved.
function mockReq(options: MockReqOptions = {}): NodeIncoming {
	const {
		method,
		url = "/",
		headers = {},
		encrypted,
		remoteAddress,
		rawBody,
		body = [],
	} = options;

	return Object.assign(Readable.from(body), {
		method,
		url,
		headers,
		socket: { encrypted, remoteAddress },
		rawBody,
	}) as unknown as NodeIncoming;
}

function mockRes(): NodeOutgoing {
	return Object.assign(new EventEmitter(), {
		writableEnded: false,
		destroyed: false,
	}) as unknown as NodeOutgoing;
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

function create(options?: MockReqOptions): NodeRequest | undefined {
	return NodeRequest.create(mockReq(options), mockRes(), mockOwner().owner);
}

function makeRequest(options?: MockReqOptions): NodeRequest {
	const request = create(options);
	if (!request) throw new Error("The request was rejected");
	return request;
}

describe("request line", () => {
	test("defaults the method to GET when missing", () => {
		expect(makeRequest({ method: undefined }).method).toBe("GET");
	});

	test("passes the method through unchanged", () => {
		expect(makeRequest({ method: "POST" }).method).toBe("POST");
	});

	test("splits path and query string, keeping the leading '?'", () => {
		const request = makeRequest({ url: "/foo/bar?a=1&b=2" });
		expect(request.path).toBe("/foo/bar");
		expect(request.queryString).toBe("?a=1&b=2");
	});

	test("leaves the query string empty when there is no '?'", () => {
		const request = makeRequest({ url: "/foo" });
		expect(request.path).toBe("/foo");
		expect(request.queryString).toBe("");
	});

	test("preserves a lone trailing '?'", () => {
		const request = makeRequest({ url: "/foo?" });
		expect(request.path).toBe("/foo");
		expect(request.queryString).toBe("?");
	});

	test("defaults the target to '/' when the url is missing", () => {
		expect(makeRequest({ url: "" }).path).toBe("/");
	});

	test("the path is canonical, and Node's request has the target as sent", () => {
		const request = makeRequest({ url: "/a/./b/../caf%c3%a9?x=1" });
		expect(request.path).toBe("/a/caf%C3%A9");
		expect(request.queryString).toBe("?x=1");
		expect(request.adapter.req.url).toBe("/a/./b/../caf%c3%a9?x=1");
	});

	test.each([
		["a fragment", "/a#frag"],
		["a backslash", "/a\\b"],
		["asterisk form", "*"],
		["authority form", "example.com:443"],
	])("rejects %s", (_name, url) => {
		expect(create({ url })).toBeUndefined();
	});
});

describe("absolute form", () => {
	test("is the same request as the origin form when it agrees with Host", () => {
		const request = makeRequest({
			url: "http://example.com/foo?a=1",
			headers: { host: "example.com" },
		});
		expect(request.path).toBe("/foo");
		expect(request.queryString).toBe("?a=1");
		expect(request.rawHost).toBe("example.com");
		expect(request.adapter.req.url).toBe("http://example.com/foo?a=1");
	});

	test("the scheme it claims is not used", () => {
		const request = makeRequest({
			url: "https://example.com/foo",
			headers: { host: "example.com" },
			encrypted: false,
		});
		expect(request.scheme).toBe("http");
	});

	test.each([
		["another host", "http://other.example/foo"],
		["another port", "http://example.com:8080/foo"],
		["userinfo", "http://user@example.com/foo"],
		["a foreign scheme", "ftp://example.com/foo"],
		["a file URL", "file:///etc/passwd"],
		["a fragment", "http://example.com/foo#frag"],
	])("rejects %s", (_name, url) => {
		expect(create({ url, headers: { host: "example.com" } })).toBeUndefined();
	});

	test("rejects it when there is no Host header", () => {
		expect(create({ url: "http://example.com/foo" })).toBeUndefined();
	});
});

describe("connection", () => {
	test("returns the Host header as sent", () => {
		const request = makeRequest({ headers: { host: "Example.COM:8080" } });
		expect(request.rawHost).toBe("Example.COM:8080");
	});

	test("returns an empty host when the header is absent", () => {
		expect(makeRequest().rawHost).toBe("");
	});

	test("takes the host from :authority on HTTP/2", () => {
		const request = makeRequest({
			headers: { ":authority": "example.com:8443", ":scheme": "https" },
		});
		expect(request.rawHost).toBe("example.com:8443");
	});

	test("reports https for encrypted sockets", () => {
		expect(makeRequest({ encrypted: true }).scheme).toBe("https");
	});

	test("reports http for plain sockets", () => {
		expect(makeRequest({ encrypted: false }).scheme).toBe("http");
	});

	test("the scheme comes from the socket, not from :scheme", () => {
		const request = makeRequest({
			headers: { ":scheme": "https" },
			encrypted: false,
		});
		expect(request.scheme).toBe("http");
	});

	test("rejects a :scheme other than http and https", () => {
		expect(create({ headers: { ":scheme": "file" } })).toBeUndefined();
	});
});

describe("toURL()", () => {
	test("joins scheme, host, path and query", () => {
		const request = makeRequest({
			url: "/a/../foo?a=1",
			headers: { host: "example.com:8080" },
			encrypted: true,
		});
		const url = request.toURL()!;
		expect(url.href).toBe("https://example.com:8080/foo?a=1");
		expect(url.pathname).toBe(request.path);
	});

	test("returns a new object each time", () => {
		const request = makeRequest({ headers: { host: "example.com" } });
		expect(request.toURL()).not.toBe(request.toURL());
	});

	test("a path that looks like a host stays a path", () => {
		const request = makeRequest({
			url: "//other.example/a",
			headers: { host: "example.com" },
		});
		const url = request.toURL()!;
		expect(url.host).toBe("example.com");
		expect(url.pathname).toBe("//other.example/a");
	});

	test.each([
		["an empty host", ""],
		["a query in the host", "example.com?foo=bar"],
		["a fragment in the host", "example.com#frag"],
		["a scheme in the host", "https://example.com"],
		["userinfo", "user:pass@example.com"],
		["a path in the host", "example.com/evil"],
		["a non-numeric port", "example.com:abc"],
		["several hosts", "example.com, other.example"],
		["a host that is not a valid address", "1.2.3.4.5"],
	])("returns null for %s", (_name, host) => {
		expect(makeRequest({ headers: { host } }).toURL()).toBeNull();
	});
});

describe("headers", () => {
	function headersOf(headers: Record<string, string | string[]>) {
		return makeRequest({ headers }).headers;
	}

	test("reads a header, whatever the case of the name", () => {
		const headers = headersOf({ "content-type": "text/plain" });
		expect(headers.get("content-type")).toBe("text/plain");
		expect(headers.get("Content-Type")).toBe("text/plain");
		expect(headers.has("CONTENT-TYPE")).toBe(true);
	});

	test("returns null for a header that is absent", () => {
		const headers = headersOf({});
		expect(headers.get("x-missing")).toBeNull();
		expect(headers.has("x-missing")).toBe(false);
	});

	// Node's headers are a plain object, which has these without any
	// header.
	test.each(["constructor", "Constructor", "__proto__"])(
		"a name that every object answers to is no header (%s)",
		(name) => {
			const headers = headersOf({ accept: "*/*" });
			expect(headers.get(name)).toBeNull();
			expect(headers.has(name)).toBe(false);
			expect([...headers.keys()]).toEqual(["accept"]);
		},
	);

	test("a header of such a name that was sent is read", () => {
		const headers = headersOf({ constructor: "sent" });
		expect(headers.get("constructor")).toBe("sent");
		expect(headers.has("Constructor")).toBe(true);
		expect([...headers]).toEqual([["constructor", "sent"]]);
	});

	test("joins a header that Node keeps as a list", () => {
		expect(headersOf({ "set-cookie": ["a=1", "b=2"] }).get("set-cookie")).toBe(
			"a=1, b=2",
		);
	});

	test("hides HTTP/2 pseudo-headers", () => {
		const headers = headersOf({
			":path": "/",
			":scheme": "https",
			accept: "*/*",
		});
		expect(headers.get(":path")).toBeNull();
		expect(headers.has(":path")).toBe(false);
		expect([...headers]).toEqual([["accept", "*/*"]]);
	});

	test("iterates in every way a Headers does", () => {
		const headers = headersOf({ accept: "*/*", "x-a": "1" });
		expect([...headers.keys()]).toEqual(["accept", "x-a"]);
		expect([...headers.values()]).toEqual(["*/*", "1"]);
		expect([...headers.entries()]).toEqual([
			["accept", "*/*"],
			["x-a", "1"],
		]);
		const seen: string[] = [];
		headers.forEach((value, name) => seen.push(`${name}=${value}`));
		expect(seen).toEqual(["accept=*/*", "x-a=1"]);
	});

	test("is the same object on every access", () => {
		const request = makeRequest();
		expect(request.headers).toBe(request.headers);
	});

	test("a Fetch Headers satisfies the interface", () => {
		const headers: RequestHeaders = new Headers({ accept: "*/*" });
		expect(headers.get("accept")).toBe("*/*");
	});
});

describe("bytes()", () => {
	test("reads the whole streamed body", async () => {
		const request = makeRequest({
			method: "POST",
			body: [Buffer.from("hello "), Buffer.from("world")],
		});
		expect(new TextDecoder().decode(await request.bytes(0))).toBe(
			"hello world",
		);
	});

	test("returns an empty array for bodyless methods", async () => {
		expect(await makeRequest({ method: "GET" }).bytes(0)).toEqual(
			new Uint8Array(),
		);
	});

	test("rejects when the streamed body exceeds maxSize", async () => {
		const request = makeRequest({
			method: "POST",
			body: [Buffer.from("hello world")],
		});
		await expect(request.bytes(5)).rejects.toThrow(RangeError);
	});

	test("a body over the limit does not destroy the request", async () => {
		const req = mockReq({
			method: "POST",
			body: [Buffer.from("hello"), Buffer.from(" world"), Buffer.from("!")],
		});
		const request = NodeRequest.create(req, mockRes(), mockOwner().owner)!;
		const readable = req as unknown as Readable;
		const ended = new Promise((resolve) => readable.once("end", resolve));
		await expect(request.bytes(5)).rejects.toThrow("Max size exceeded");

		// The rest is read and dropped, so that an answer can be sent.
		await ended;
		expect(readable.errored).toBe(null);
		expect(request.aborted).toBe(false);
	});

	test("a body that says it is over the limit is not read at all", async () => {
		const req = mockReq({
			method: "POST",
			headers: { "content-length": "11" },
			body: [Buffer.from("hello world")],
		});
		const request = NodeRequest.create(req, mockRes(), mockOwner().owner)!;
		await expect(request.bytes(5)).rejects.toThrow(RangeError);
		expect((req as unknown as Readable).readableFlowing).toBe(null);
	});

	test("a body that says it is within the limit is read", async () => {
		const request = makeRequest({
			method: "POST",
			headers: { "content-length": "5" },
			body: [Buffer.from("hello")],
		});
		expect(new TextDecoder().decode(await request.bytes(5))).toBe("hello");
	});

	test("returns a prebuffered rawBody", async () => {
		const request = makeRequest({
			method: "POST",
			rawBody: Buffer.from("cached"),
		});
		expect(new TextDecoder().decode(await request.bytes(0))).toBe("cached");
	});

	test("accepts a prebuffered rawBody that is a string", async () => {
		const request = makeRequest({ method: "POST", rawBody: "héllo" });
		expect(new TextDecoder().decode(await request.bytes(0))).toBe("héllo");
		expect(makeRequest({ method: "POST", rawBody: "héllo" }).text(0)).toBe(
			"héllo",
		);
	});

	test("does not enforce maxSize on a prebuffered rawBody", () => {
		const request = makeRequest({ method: "POST", rawBody: Buffer.alloc(100) });
		// Synchronous, and does not throw although maxSize is smaller.
		expect(request.bytes(5)).toHaveLength(100);
	});

	test("throws on a second read", async () => {
		const request = makeRequest({ method: "POST", body: [Buffer.from("x")] });
		await request.bytes(0);
		expect(() => request.bytes(0)).toThrow(TypeError);
	});
});

describe("text()", () => {
	test("decodes the streamed body as UTF-8", async () => {
		const request = makeRequest({
			method: "POST",
			body: [Buffer.from("héllo", "utf-8")],
		});
		expect(await request.text(0)).toBe("héllo");
	});

	test("a character that came in two pieces of the body is one character", async () => {
		const bytes = Buffer.from("héllo", "utf-8");
		const request = makeRequest({
			method: "POST",
			// The two bytes of the "é" are in different pieces.
			body: [bytes.subarray(0, 2), bytes.subarray(2)],
		});
		expect(await request.text(0)).toBe("héllo");
	});

	test("returns an empty string for bodyless methods", async () => {
		expect(await makeRequest({ method: "GET" }).text(0)).toBe("");
	});

	// As the Fetch API decodes a text, so that a body is the same text on
	// every runtime.
	test("leaves a byte order mark out", async () => {
		const bytes = Buffer.from("\ufeffhéllo", "utf-8");

		expect(await makeRequest({ method: "POST", body: [bytes] }).text(0)).toBe(
			"héllo",
		);
		// The mark came in two pieces.
		expect(
			await makeRequest({
				method: "POST",
				body: [bytes.subarray(0, 2), bytes.subarray(2)],
			}).text(0),
		).toBe("héllo");
		expect(makeRequest({ method: "POST", rawBody: bytes }).text(0)).toBe(
			"héllo",
		);
		expect(
			makeRequest({ method: "POST", rawBody: "\ufeffhéllo" }).text(0),
		).toBe("héllo");

		// The first one alone, and nowhere else.
		expect(
			await makeRequest({
				method: "POST",
				body: [Buffer.from("\ufeff\ufeffa\ufeff", "utf-8")],
			}).text(0),
		).toBe("\ufeffa\ufeff");
		// Not from the bytes.
		expect(
			await makeRequest({ method: "POST", body: [bytes] }).bytes(0),
		).toHaveLength(9);
	});

	test("decodes a prebuffered rawBody", async () => {
		const request = makeRequest({
			method: "POST",
			rawBody: Buffer.from("cached", "utf-8"),
		});
		expect(await request.text(0)).toBe("cached");
	});

	test("consuming with bytes() blocks a later text()", async () => {
		const request = makeRequest({ method: "POST", body: [Buffer.from("x")] });
		await request.bytes(0);
		expect(() => request.text(0)).toThrow(TypeError);
	});
});

describe.each([
	["with listeners", false],
	["with lazyAbort", true],
])("reading a body, %s", (_name, lazyAbort) => {
	function setup(body: Uint8Array[]) {
		const req = mockReq({ method: "POST", body });
		const request = NodeRequest.create(
			req,
			mockRes(),
			mockOwner().owner,
			lazyAbort,
		)!;
		return { request, req: req as unknown as EventEmitter };
	}

	// A second listener for one event makes the EventEmitter allocate an
	// array for each request, which V8 sometimes moves to the old generation.
	test("no event on the request gets a second listener", async () => {
		const { request, req } = setup([Buffer.from("hello")]);
		const reading = request.text(0);
		for (const name of req.eventNames()) {
			expect([name, req.listenerCount(name)]).toEqual([name, 1]);
		}
		expect(await reading).toBe("hello");
	});

	test("an error while reading rejects the read and marks the abort", async () => {
		const { request, req } = setup([Buffer.from("hello")]);
		const reading = Promise.resolve(request.text(0));
		const error = new Error("connection reset");
		req.emit("error", error);
		await expect(reading).rejects.toBe(error);
		expect(request.aborted).toBe(true);
	});

	test("a body that is too large rejects with a RangeError", async () => {
		const { request } = setup([Buffer.from("hello world")]);
		await expect(request.bytes(5)).rejects.toThrow(RangeError);
	});
});

describe("reading a body after the client went away", () => {
	test("rejects with the error that ended the request", async () => {
		const req = mockReq({ method: "POST", body: [Buffer.from("x")] });
		const request = NodeRequest.create(req, mockRes(), mockOwner().owner)!;
		const error = new Error("connection reset");
		(req as unknown as EventEmitter).emit("error", error);
		await expect(Promise.resolve().then(() => request.text(0))).rejects.toBe(
			error,
		);
	});

	test("rejects when the response was destroyed, with lazyAbort", async () => {
		const res = mockRes();
		const request = NodeRequest.create(
			mockReq({ method: "POST", body: [Buffer.from("x")] }),
			res,
			mockOwner().owner,
			true,
		)!;
		(res as unknown as { destroyed: boolean }).destroyed = true;
		await expect(Promise.resolve().then(() => request.text(0))).rejects.toThrow(
			"The client disconnected",
		);
	});
});

describe("bodyUsed", () => {
	test("is false before the body is read", () => {
		expect(makeRequest({ method: "POST" }).bodyUsed).toBe(false);
	});

	test("is true after the body is consumed", async () => {
		const request = makeRequest({ method: "POST", body: [Buffer.from("x")] });
		await request.bytes(0);
		expect(request.bodyUsed).toBe(true);
	});
});

describe("a body that is read twice", () => {
	const post = () =>
		makeRequest({
			method: "POST",
			headers: { host: "example.com" },
			body: [Buffer.from("he"), Buffer.from("llo")],
		});

	const lengthOf = async (stream: AsyncIterable<Uint8Array>) => {
		let length = 0;
		for await (const chunk of stream) length += chunk.length;
		return length;
	};

	test("text() and bytes() after the stream was read throw, and do not wait", async () => {
		for (const read of ["text", "bytes"] as const) {
			const request = post();
			expect(await lengthOf(request.stream)).toBe(5);
			expect(request.bodyUsed).toBe(true);
			expect(() => request[read](0)).toThrow(
				new TypeError("Body already used"),
			);
		}
	});

	test("the same after a part of the stream was read", async () => {
		const request = post();
		for await (const chunk of request.stream) {
			expect(chunk.length).toBe(2);
			break;
		}
		expect(() => request.text(0)).toThrow(new TypeError("Body already used"));
	});

	test("toWebRequest() after the stream was read throws", async () => {
		const request = post();
		await lengthOf(request.stream);
		expect(() => request.toWebRequest()).toThrow(
			new TypeError("Body already used"),
		);
	});

	test("the stream after text(), bytes() or toWebRequest() fails when it is read", async () => {
		for (const read of ["text", "bytes"] as const) {
			const request = post();
			await request[read](0);
			await expect(lengthOf(request.stream)).rejects.toThrow(
				new TypeError("Body already used"),
			);
		}

		const request = post();
		expect(await request.toWebRequest().text()).toBe("hello");
		await expect(lengthOf(request.stream)).rejects.toThrow(
			new TypeError("Body already used"),
		);
	});

	test("a body that the host left on the request is not the stream", async () => {
		const request = makeRequest({
			method: "POST",
			body: [],
			rawBody: "kept",
		});
		expect(await lengthOf(request.stream)).toBe(0);
		expect(request.text(0)).toBe("kept");
	});

	test("a method without a body has none to use", async () => {
		const request = makeRequest({ method: "GET", body: [] });
		expect(await lengthOf(request.stream)).toBe(0);
		expect(request.text(0)).toBe("");
	});
});

describe("toWebRequest()", () => {
	test("builds a Request with the URL, method, headers and body", async () => {
		const request = makeRequest({
			method: "POST",
			url: "/foo?a=1",
			headers: { host: "example.com", "content-type": "text/plain" },
			body: [Buffer.from("hello")],
		});
		const web = request.toWebRequest();
		expect(web.url).toBe("http://example.com/foo?a=1");
		expect(web.method).toBe("POST");
		expect(web.headers.get("content-type")).toBe("text/plain");
		expect(await web.text()).toBe("hello");
		expect(request.bodyUsed).toBe(true);
	});

	test("has no body for a bodyless method", () => {
		const request = makeRequest({ headers: { host: "example.com" } });
		expect(request.toWebRequest().body).toBeNull();
	});

	test("with a path, the URL has that path and the query of the request", async () => {
		const request = makeRequest({
			method: "POST",
			url: "/api/users?a=1",
			headers: { host: "example.com", "x-test": "yes" },
			body: [Buffer.from("hello")],
		});
		const web = request.toWebRequest("/users");
		expect(web.url).toBe("http://example.com/users?a=1");
		expect(web.method).toBe("POST");
		expect(web.headers.get("x-test")).toBe("yes");
		expect(await web.text()).toBe("hello");
		expect(request.path).toBe("/api/users");
	});

	test("without one, the path is the canonical one", () => {
		const request = makeRequest({
			url: "/a/../b/%7e",
			headers: { host: "example.com" },
		});
		expect(request.toWebRequest().url).toBe("http://example.com/b/~");
	});

	test("throws when the host is not valid, without reading the body", () => {
		const request = makeRequest({
			method: "POST",
			headers: { host: "example.com?x" },
			body: [Buffer.from("hello")],
		});
		expect(() => request.toWebRequest()).toThrow(TypeError);
		expect(request.bodyUsed).toBe(false);
	});

	test("throws when the body has been read", async () => {
		const request = makeRequest({
			method: "POST",
			headers: { host: "example.com" },
			body: [Buffer.from("x")],
		});
		await request.bytes(0);
		expect(() => request.toWebRequest()).toThrow(TypeError);
	});
});

describe("abort", () => {
	function setup() {
		const req = mockReq();
		const res = mockRes();
		const request = NodeRequest.create(req, res, mockOwner().owner)!;
		return {
			request,
			req: req as unknown as EventEmitter,
			res: res as unknown as EventEmitter & { writableEnded: boolean },
		};
	}

	test("is not aborted initially", () => {
		expect(setup().request.aborted).toBe(false);
	});

	test("the request stream closing is not an abort", () => {
		const { request, req } = setup();
		req.emit("close");
		expect(request.aborted).toBe(false);
	});

	test("the response closing before it was ended is an abort", () => {
		const { request, res } = setup();
		res.emit("close");
		expect(request.aborted).toBe(true);
	});

	test("the response closing after it was ended is not an abort", () => {
		const { request, res } = setup();
		res.writableEnded = true;
		res.emit("close");
		expect(request.aborted).toBe(false);
	});

	test("an error on the response is an abort", () => {
		const { request, res } = setup();
		res.emit("error", new Error("boom"));
		expect(request.aborted).toBe(true);
	});

	test("aborts a signal created before the abort, with the reason", () => {
		const { request, req } = setup();
		const signal = request.abortSignal;
		expect(signal.aborted).toBe(false);

		const reason = new Error("boom");
		req.emit("error", reason);

		expect(signal.aborted).toBe(true);
		expect(signal.reason).toBe(reason);
	});

	test("returns an already-aborted signal when accessed after the abort", () => {
		const { request, req } = setup();
		const reason = new Error("boom");
		req.emit("error", reason);

		const signal = request.abortSignal;
		expect(signal.aborted).toBe(true);
		expect(signal.reason).toBe(reason);
	});
});

describe("abort with lazyAbort", () => {
	function setup() {
		const req = mockReq();
		const res = mockRes();
		const request = NodeRequest.create(req, res, mockOwner().owner, true)!;
		return {
			request,
			req: req as unknown as EventEmitter,
			res: res as unknown as EventEmitter & {
				writableEnded: boolean;
				destroyed: boolean;
			},
		};
	}

	const listeners = (req: EventEmitter, res: EventEmitter) =>
		res.listenerCount("close") +
		res.listenerCount("error") +
		req.listenerCount("error");

	test("without it, the listeners are attached at once", () => {
		const req = mockReq();
		const res = mockRes();
		NodeRequest.create(req, res, mockOwner().owner);
		expect(
			listeners(req as unknown as EventEmitter, res as unknown as EventEmitter),
		).toBe(3);
	});

	test("no listener is attached until a signal is asked for", () => {
		const { request, req, res } = setup();
		expect(listeners(req, res)).toBe(0);
		void request.aborted;
		expect(listeners(req, res)).toBe(0);
		void request.abortSignal;
		expect(listeners(req, res)).toBe(3);
		void request.abortSignal;
		expect(listeners(req, res)).toBe(3);
	});

	test("is not aborted initially", () => {
		expect(setup().request.aborted).toBe(false);
	});

	test("a response destroyed before it was ended is an abort", () => {
		const { request, res } = setup();
		res.destroyed = true;
		expect(request.aborted).toBe(true);
	});

	test("a response destroyed after it was ended is not an abort", () => {
		const { request, res } = setup();
		res.writableEnded = true;
		res.destroyed = true;
		expect(request.aborted).toBe(false);
	});

	// The order of a real client that leaves: destroyed first, ended after.
	test("an abort that was seen is still one after the response was ended", () => {
		const { request, res } = setup();
		res.destroyed = true;
		expect(request.aborted).toBe(true);
		res.writableEnded = true;
		expect(request.aborted).toBe(true);
		expect(request.abortSignal.aborted).toBe(true);
	});

	test("an HTTP/2 response is read through its stream", () => {
		const stream = { destroyed: false };
		const res = Object.assign(new EventEmitter(), {
			writableEnded: false,
			stream,
		}) as unknown as NodeOutgoing;
		const request = NodeRequest.create(
			mockReq(),
			res,
			mockOwner().owner,
			true,
		)!;
		expect(request.aborted).toBe(false);
		stream.destroyed = true;
		expect(request.aborted).toBe(true);
	});

	test("a signal asked for before the abort fires, with the error as its reason", () => {
		const { request, req } = setup();
		const signal = request.abortSignal;
		expect(signal.aborted).toBe(false);

		const reason = new Error("boom");
		req.emit("error", reason);
		expect(signal.aborted).toBe(true);
		expect(signal.reason).toBe(reason);
		expect(request.aborted).toBe(true);
	});

	test("a signal asked for before the abort fires when the response closes", () => {
		const { request, res } = setup();
		const signal = request.abortSignal;

		res.destroyed = true;
		res.emit("close");
		expect(signal.aborted).toBe(true);
	});

	test("a signal asked for after the abort is aborted, with the default reason", () => {
		const { request, res } = setup();
		res.destroyed = true;

		const signal = request.abortSignal;
		expect(signal.aborted).toBe(true);
		expect((signal.reason as Error).name).toBe("AbortError");
		expect(request.abortSignal).toBe(signal);
	});
});

describe.each([
	["with listeners", false, false],
	["with lazyAbort", true, false],
	["with lazyAbort and a signal", true, true],
])("abort on a real server, %s", (_name, lazyAbort, useSignal) => {
	// `run` is the client. It is told when the server has read the body,
	// which is when the work starts: 60 ms, or with `untilClosed` until the
	// client's connection is gone (two seconds at most), which is what the
	// request is then asked about, however busy the machine is.
	async function withServer(
		run: (port: number, bodyRead: Promise<void>) => Promise<void>,
		untilClosed = false,
	): Promise<{ afterBody: boolean; afterWork: boolean; signal: boolean }> {
		const seen = { afterBody: true, afterWork: false, signal: false };
		let done!: () => void;
		const finished = new Promise<void>((resolve) => (done = resolve));
		let read!: () => void;
		const bodyRead = new Promise<void>((resolve) => (read = resolve));

		const server = createServer((req, res) => {
			const request = NodeRequest.create(
				req,
				res,
				mockOwner().owner,
				lazyAbort,
			)!;
			const signal = useSignal ? request.abortSignal : undefined;
			void Promise.resolve(request.text(0))
				.then(() => {
					seen.afterBody = request.aborted;
					read();
					if (!untilClosed) {
						return new Promise((resolve) => setTimeout(resolve, 60));
					}
					return (async () => {
						for (let n = 0; n < 400 && !req.socket.destroyed; n++) {
							await new Promise((resolve) => setTimeout(resolve, 5));
						}
						// And whoever listens to the connection has heard.
						await new Promise((resolve) => setTimeout(resolve, 5));
					})();
				})
				.then(() => {
					seen.afterWork = request.aborted;
					seen.signal = signal ? signal.aborted : request.aborted;
					if (!res.destroyed) res.end("ok");
					done();
				});
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);

		try {
			await run((server.address() as AddressInfo).port, bodyRead);
			await finished;
		} finally {
			server.close();
		}

		return seen;
	}

	test("reading the body does not abort the request", async () => {
		const seen = await withServer(async (port) => {
			const response = await fetch(`http://127.0.0.1:${port}/`, {
				method: "POST",
				body: "hello",
			});
			await response.text();
		});
		expect(seen).toEqual({
			afterBody: false,
			afterWork: false,
			signal: false,
		});
	});

	test("a client that goes away aborts it", async () => {
		// The client leaves once the server works on its request, and not
		// after some time: on a busy machine the server may not have looked
		// at the request by then, and would never read its body.
		const seen = await withServer(
			(port, bodyRead) =>
				new Promise<void>((resolve) => {
					const socket = connect(port, "127.0.0.1", () => {
						socket.write(
							"POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\n\r\nhello",
						);
						void bodyRead.then(() => socket.destroy());
					});
					socket.once("close", () => resolve());
				}),
			true,
		);
		expect(seen).toEqual({
			afterBody: false,
			afterWork: true,
			signal: true,
		});
	});
});

describe("adapter", () => {
	test("has its name and what Node handed over for the request", () => {
		const req = mockReq();
		const res = mockRes();
		const request = NodeRequest.create(req, res, mockOwner().owner)!;

		expect(request.adapter.name).toBe("node-http");
		expect(request.adapter.req).toBe(req);
		expect(request.adapter.res).toBe(res);
		// The same object each time.
		expect(request.adapter).toBe(request.adapter);
	});

	test("its name tells the type of a request of any adapter", () => {
		const request: BartokRequest = makeRequest();
		const adapter = request.adapter;

		// Every adapter whose module is part of the program, which here is
		// all of them.
		expectTypeOf(adapter.name).toEqualTypeOf<
			| "node-http"
			| "bun"
			| "deno"
			| "fetch"
			| "cloudflare"
			| "fastly"
			| "aws-lambda"
		>();
		if (adapter.name === "node-http") {
			expectTypeOf(adapter.req).toEqualTypeOf<NodeIncoming>();
			expect(adapter.req.url).toBe("/");
		} else if (adapter.name === "bun") {
			expectTypeOf(adapter.server).toEqualTypeOf<BunServer>();
		} else if (adapter.name === "deno") {
			expectTypeOf(adapter.info).toEqualTypeOf<DenoServeInfo>();
		} else if (adapter.name === "aws-lambda") {
			expectTypeOf(adapter.event).toEqualTypeOf<LambdaEvent>();
		} else {
			expectTypeOf(adapter.request).toEqualTypeOf<Request>();
		}
	});
});

describe("remoteAddress", () => {
	test("is the address of the socket", () => {
		expect(makeRequest({ remoteAddress: "203.0.113.7" }).remoteAddress).toBe(
			"203.0.113.7",
		);
	});

	test("is null when the socket has none", () => {
		expect(makeRequest().remoteAddress).toBeNull();
	});

	test.each([
		["::ffff:203.0.113.7", "203.0.113.7"],
		["::1", "::1"],
		["2001:db8::ffff:1", "2001:db8::ffff:1"],
		// Not an address of IPv4 inside: left as it is.
		["::ffff:cb00:7107", "::ffff:cb00:7107"],
	])("%s is given as %s", (address, expected) => {
		expect(makeRequest({ remoteAddress: address }).remoteAddress).toBe(
			expected,
		);
	});
});

describe("waitUntil() and reportError()", () => {
	function setup() {
		const { owner, waiting, errors } = mockOwner();
		const request = NodeRequest.create(mockReq(), mockRes(), owner)!;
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
		const request = makeRequest({
			url: "/en/a?x=1",
			headers: { host: "example.com" },
		});
		expect(request.originalPath).toBe("/en/a");

		request.rewrite("/b/../a");
		expect(request.path).toBe("/a");
		expect(request.originalPath).toBe("/en/a");
		expect(request.queryString).toBe("?x=1");
		expect(request.toURL()?.pathname).toBe("/a");

		request.rewrite("/c");
		expect(request.originalPath).toBe("/en/a");
	});

	test("refuses what is not a path", () => {
		const request = makeRequest({ url: "/a" });
		expect(() => request.rewrite("/b?x=1")).toThrow(TypeError);
		expect(() => request.rewrite("b")).toThrow(TypeError);
		expect(request.path).toBe("/a");
	});
});
