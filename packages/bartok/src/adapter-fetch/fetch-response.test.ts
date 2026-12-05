import { describe, expect, test } from "vitest";
import {
	BartokResponse,
	FILE,
	empty,
	json,
	text,
	type SerializedResponse,
} from "../response.ts";
import { toWebResponse } from "./fetch-response.ts";

// What a handler's response is when the composer hands it over.
function serialized(response: {
	serialize(ctx: never): unknown;
}): SerializedResponse {
	return response.serialize(undefined as never) as SerializedResponse;
}

const encode = (value: string) => new TextEncoder().encode(value);

describe("a body that is a file", () => {
	// Read as a stream it gives this; a platform's own way gives the file.
	// Without a part it is the whole file, of fifteen bytes.
	const body = (start?: number, end?: number) => ({
		[FILE]: {
			path: "/the/file",
			start: start ?? 0,
			end: end ?? 14,
			whole: start === undefined,
		},
		async *[Symbol.asyncIterator]() {
			yield encode("read as a stream");
		},
	});

	test("is read as a stream where the platform has no better way", async () => {
		const response = toWebResponse(new BartokResponse(body()), "GET");
		expect(await response.text()).toBe("read as a stream");
	});

	test("is given to Bun as a file of Bun's, or a part of one", async () => {
		const asked: string[] = [];
		(globalThis as { Bun?: unknown }).Bun = {
			file(path: string) {
				asked.push(path);
				return new Blob(["the file of Bun"]);
			},
		};
		try {
			const whole = toWebResponse(new BartokResponse(body()), "GET");
			expect(await whole.text()).toBe("the file of Bun");
			const part = toWebResponse(new BartokResponse(body(4, 7)), "GET");
			expect(await part.text()).toBe("file");
			expect(asked).toEqual(["/the/file", "/the/file"]);

			// Not for a HEAD, and not for a stream that is no file.
			const head = toWebResponse(new BartokResponse(body()), "HEAD");
			expect(head.body).toBeNull();
			expect(asked).toHaveLength(2);
		} finally {
			delete (globalThis as { Bun?: unknown }).Bun;
		}
	});

	test("is opened on Deno when it is whole, and closed when no response is made", async () => {
		const opened: string[] = [];
		let closed = 0;
		(globalThis as { Deno?: unknown }).Deno = {
			openSync(path: string) {
				opened.push(path);
				return {
					readable: new Blob(["the file of Deno"]).stream(),
					close: () => closed++,
				};
			},
		};
		try {
			const whole = toWebResponse(new BartokResponse(body()), "GET");
			expect(await whole.text()).toBe("the file of Deno");
			expect(opened).toEqual(["/the/file"]);

			// A part is read as a stream, and a HEAD opens nothing.
			const part = toWebResponse(new BartokResponse(body(4, 7)), "GET");
			expect(await part.text()).toBe("read as a stream");
			const head = toWebResponse(new BartokResponse(body()), "HEAD");
			expect(head.body).toBeNull();
			expect(opened).toHaveLength(1);
			expect(closed).toBe(0);

			// A header that the platform refuses: the file does not stay open.
			const refused = new BartokResponse(body());
			refused.headers.set("x-bad", "line\nbreak");
			expect(() => toWebResponse(refused, "GET")).toThrow();
			expect(opened).toHaveLength(2);
			expect(closed).toBe(1);
		} finally {
			delete (globalThis as { Deno?: unknown }).Deno;
		}
	});
});

describe("toWebResponse()", () => {
	test("a JSON response", async () => {
		const response = toWebResponse(
			serialized(json({ a: 1 }, { status: 201 })),
			"GET",
		);

		expect(response.status).toBe(201);
		expect([...response.headers]).toEqual([
			["content-type", "application/json"],
		]);
		expect(await response.json()).toEqual({ a: 1 });
	});

	test("a text response", async () => {
		const response = toWebResponse(serialized(text("Hello")), "GET");

		expect(response.headers.get("content-type")).toBe(
			"text/plain;charset=UTF-8",
		);
		expect(await response.text()).toBe("Hello");
	});

	test("a response without a body or a content type", () => {
		const response = toWebResponse(serialized(empty()), "GET");

		expect(response.status).toBe(204);
		expect(response.body).toBeNull();
		expect([...response.headers]).toEqual([]);
	});

	test("responses with a content type alone do not share their headers", () => {
		const first = toWebResponse(serialized(text("one")), "GET");
		first.headers.set("x-first", "1");
		first.headers.set("content-type", "text/html");
		const second = toWebResponse(serialized(text("two")), "GET");

		expect([...second.headers]).toEqual([
			["content-type", "text/plain;charset=UTF-8"],
		]);
		expect(first.headers.get("x-first")).toBe("1");
	});

	test("content types that are made up for each response all arrive", () => {
		for (let i = 0; i < 200; i++) {
			const typed = new BartokResponse("x");
			typed.contentType = `application/x-test-${i}`;
			expect(toWebResponse(typed, "GET").headers.get("content-type")).toBe(
				`application/x-test-${i}`,
			);
		}
	});

	test("the status text", () => {
		const response = toWebResponse(
			new BartokResponse(null, { status: 200, statusText: "Fine" }),
			"GET",
		);

		expect(response.statusText).toBe("Fine");
	});

	test("headers that were touched, with each cookie by itself", () => {
		const source = text("with headers");
		source.headers.set("x-a", "1");
		source.headers.append("set-cookie", "a=1");
		source.headers.append("set-cookie", "b=2");
		const response = toWebResponse(serialized(source), "GET");

		expect(response.headers.get("x-a")).toBe("1");
		expect(response.headers.get("content-type")).toBe(
			"text/plain;charset=UTF-8",
		);
		expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
	});

	test("a Fetch Response is given back as it is", () => {
		const response = new Response("from fetch");

		expect(
			toWebResponse(response as unknown as SerializedResponse, "GET"),
		).toBe(response);
	});

	test("a response of another kind, by its headers", async () => {
		const headers = new Headers({ "x-a": "1" });
		headers.append("set-cookie", "a=1");
		headers.append("set-cookie", "b=2");
		const other: SerializedResponse = {
			status: 203,
			statusText: "",
			headers,
			body: "other",
			clone: () => other,
		};
		const response = toWebResponse(other, "GET");

		expect(response.status).toBe(203);
		expect(response.headers.get("x-a")).toBe("1");
		expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
		expect(await response.text()).toBe("other");
	});

	test("bytes", async () => {
		const response = toWebResponse(new BartokResponse(encode("bytes")), "GET");

		expect(await response.text()).toBe("bytes");
	});

	test.each([204, 205, 304])(
		"a status of %i gets no body, also for an empty text",
		(status) => {
			const response = toWebResponse(new BartokResponse("", { status }), "GET");

			expect(response.status).toBe(status);
			expect(response.body).toBeNull();
		},
	);

	test("a header that the platform refuses throws", () => {
		const source = text("never sent");
		source.headers.set("x-bad", "line\nbreak");

		expect(() => toWebResponse(serialized(source), "GET")).toThrow(TypeError);
	});

	describe("a body that is streamed", () => {
		test("an async iterable becomes a stream of its chunks", async () => {
			const response = toWebResponse(
				new BartokResponse(
					(async function* () {
						yield encode("one ");
						await Promise.resolve();
						yield encode("two");
					})(),
				),
				"GET",
			);

			expect(await response.text()).toBe("one two");
		});

		test("cancelling the stream ends the iterable", async () => {
			let finished = false;
			const response = toWebResponse(
				new BartokResponse(
					(async function* () {
						try {
							for (;;) yield encode("x");
						} finally {
							finished = true;
						}
					})(),
				),
				"GET",
			);
			const reader = response.body!.getReader();
			await reader.read();
			await reader.cancel();

			expect(finished).toBe(true);
		});

		test("an error in the iterable is the stream's error", async () => {
			const response = toWebResponse(
				new BartokResponse(
					(async function* () {
						yield encode("x");
						throw new Error("broke while streaming");
					})(),
				),
				"GET",
			);

			await expect(response.text()).rejects.toThrow("broke while streaming");
		});

		test("a web stream is handed over as it is", async () => {
			const stream = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(encode("web"));
					controller.close();
				},
			});
			const response = toWebResponse(
				new BartokResponse(stream as unknown as AsyncIterable<Uint8Array>),
				"GET",
			);

			expect(response.body).toBe(stream);
			expect(await response.text()).toBe("web");
		});
	});

	describe("for a HEAD", () => {
		test("a text keeps its body, which the runtime leaves out", async () => {
			const response = toWebResponse(serialized(text("Hello")), "HEAD");

			// The runtime needs it for the length.
			expect(await response.text()).toBe("Hello");
		});

		test("an async iterable is not run, and is told so", async () => {
			let started = false;
			const body = (async function* () {
				started = true;
				yield encode("x");
			})();
			const response = toWebResponse(new BartokResponse(body), "HEAD");

			expect(response.body).toBeNull();
			expect(started).toBe(false);
			// It is finished: asking it gives nothing more.
			expect(await body.next()).toEqual({ done: true, value: undefined });
		});

		test("a web stream is cancelled", async () => {
			let cancelled = false;
			const stream = new ReadableStream<Uint8Array>({
				cancel() {
					cancelled = true;
				},
			});
			const response = toWebResponse(
				new BartokResponse(stream as unknown as AsyncIterable<Uint8Array>),
				"HEAD",
			);
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(response.body).toBeNull();
			expect(cancelled).toBe(true);
		});
	});
});
