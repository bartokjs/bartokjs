import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
	BartokResponse,
	FILE,
	UPGRADE,
	empty,
	json,
	text,
	type SerializedResponse,
} from "../response.ts";
import type { OwnWays } from "../request.ts";
import { reportedErrors, toWebResponse } from "./fetch-response.ts";

// What a handler's response is when the composer hands it over.
function serialized(response: {
	serialize(ctx: never): unknown;
}): SerializedResponse {
	return response.serialize(undefined as never) as SerializedResponse;
}

const encode = (value: string) => new TextEncoder().encode(value);

// What was reported, for the test that asks.
let reported: unknown[] = [];
const report = (error: unknown) => void reported.push(error);
beforeEach(() => {
	reported = [];
});

// A response that is there at once.
function now(response: SerializedResponse, method: string): Response {
	const result = toWebResponse(response, method, report, undefined);
	if (result instanceof Promise) throw new Error("Not there at once");
	return result;
}

// One that waits for the first chunk of its body.
function streamed(
	response: SerializedResponse,
	method: string,
): Promise<Response> {
	const result = toWebResponse(response, method, report, undefined);
	if (!(result instanceof Promise)) throw new Error("There at once");
	return result;
}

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
		const response = await streamed(new BartokResponse(body()), "GET");
		expect(await response.text()).toBe("read as a stream");
	});

	// What a runtime has of its own is said by its adapter (`OwnWays`):
	// Bun's and Deno's are tested with their adapters.
	test("is given to the runtime's own way, which may leave it to the stream", async () => {
		const asked: unknown[] = [];
		const own: OwnWays = {
			file(source, init) {
				asked.push([source.path, source.whole, init.status]);
				return source.whole
					? new Response("the runtime's own", init)
					: undefined;
			},
		};
		const made = (response: SerializedResponse, method: string) =>
			toWebResponse(response, method, report, undefined, own);

		const whole = (await made(
			new BartokResponse(body(), { status: 206 }),
			"GET",
		)) as Response;
		expect(whole.status).toBe(206);
		expect(await whole.text()).toBe("the runtime's own");

		const part = await made(new BartokResponse(body(4, 7)), "GET");
		expect(await part.text()).toBe("read as a stream");
		expect(asked).toEqual([
			["/the/file", true, 206],
			["/the/file", false, 200],
		]);

		// Not for a HEAD, and not for a stream that is no file.
		const head = (await made(new BartokResponse(body()), "HEAD")) as Response;
		expect(head.body).toBeNull();
		const stream = await made(
			new BartokResponse(
				(async function* () {
					yield encode("no file");
				})(),
			),
			"GET",
		);
		expect(await stream.text()).toBe("no file");
		expect(asked).toHaveLength(2);
	});

	test("what the runtime's own way throws is the caller's to answer", () => {
		const own: OwnWays = {
			file() {
				throw new TypeError("refused");
			},
		};
		expect(() =>
			toWebResponse(new BartokResponse(body()), "GET", report, undefined, own),
		).toThrow("refused");
	});
});

describe("a body that takes the connection over", () => {
	const request = { path: "/socket" };
	const seen: unknown[] = [];
	const body = (answer: unknown) => ({
		[UPGRADE]: (...args: unknown[]) => {
			seen.push(...args);
			return answer;
		},
		// oxlint-disable-next-line require-yield
		async *[Symbol.asyncIterator]() {
			throw new Error("read as a stream");
		},
	});

	test("is asked in place of a response being made, and its answer is the platform's", () => {
		seen.length = 0;
		const answer = new Response(null, { status: 200 });
		const response = new BartokResponse(body(answer), { status: 101 });
		response.headers.set("x-from", "the handler");

		// A `Response` with the status 101 cannot be made, and none is.
		const result = toWebResponse(response, "GET", report, { request });

		expect(result).toBe(answer);
		expect(seen).toEqual([request, response]);
		expect(reported).toEqual([]);
	});

	test("may answer with nothing, for a platform that has the connection by then", () => {
		const response = new BartokResponse(body(undefined), { status: 101 });

		expect(toWebResponse(response, "GET", report, { request })).toBe(undefined);
	});
});

describe("toWebResponse()", () => {
	test("a JSON response", async () => {
		const response = now(serialized(json({ a: 1 }, { status: 201 })), "GET");

		expect(response.status).toBe(201);
		expect([...response.headers]).toEqual([
			["content-type", "application/json"],
		]);
		expect(await response.json()).toEqual({ a: 1 });
	});

	test("a text response", async () => {
		const response = now(serialized(text("Hello")), "GET");

		expect(response.headers.get("content-type")).toBe(
			"text/plain;charset=UTF-8",
		);
		expect(await response.text()).toBe("Hello");
	});

	test("a response without a body or a content type", () => {
		const response = now(serialized(empty()), "GET");

		expect(response.status).toBe(204);
		expect(response.body).toBeNull();
		expect([...response.headers]).toEqual([]);
	});

	test("responses with a content type alone do not share their headers", () => {
		const first = now(serialized(text("one")), "GET");
		first.headers.set("x-first", "1");
		first.headers.set("content-type", "text/html");
		const second = now(serialized(text("two")), "GET");

		expect([...second.headers]).toEqual([
			["content-type", "text/plain;charset=UTF-8"],
		]);
		expect(first.headers.get("x-first")).toBe("1");
	});

	test("content types that are made up for each response all arrive", () => {
		for (let i = 0; i < 200; i++) {
			const typed = new BartokResponse("x");
			typed.contentType = `application/x-test-${i}`;
			expect(now(typed, "GET").headers.get("content-type")).toBe(
				`application/x-test-${i}`,
			);
		}
	});

	test("the status text", () => {
		const response = now(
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
		const response = now(serialized(source), "GET");

		expect(response.headers.get("x-a")).toBe("1");
		expect(response.headers.get("content-type")).toBe(
			"text/plain;charset=UTF-8",
		);
		expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
	});

	test("a Fetch Response is given back as it is", () => {
		const response = new Response("from fetch");

		expect(now(response as unknown as SerializedResponse, "GET")).toBe(
			response,
		);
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
		};
		const response = now(other, "GET");

		expect(response.status).toBe(203);
		expect(response.headers.get("x-a")).toBe("1");
		expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
		expect(await response.text()).toBe("other");
	});

	test("bytes", async () => {
		const response = now(new BartokResponse(encode("bytes")), "GET");

		expect(await response.text()).toBe("bytes");
	});

	test.each([204, 205, 304])(
		"a status of %i gets no body, also for an empty text",
		(status) => {
			const response = now(new BartokResponse("", { status }), "GET");

			expect(response.status).toBe(status);
			expect(response.body).toBeNull();
		},
	);

	// Node's `Response` takes no `encodeBody`, so the test reads what the
	// constructor was given.
	describe("on a runtime that encodes bodies itself", () => {
		const given: unknown[] = [];
		class Recording extends Response {
			constructor(...args: ConstructorParameters<typeof Response>) {
				super(...args);
				given.push(
					(args[1] as { encodeBody?: string } | undefined)?.encodeBody,
				);
			}
		}

		beforeEach(() => {
			given.length = 0;
			vi.stubGlobal("Response", Recording);
		});
		afterEach(() => {
			vi.unstubAllGlobals();
		});

		const ways: OwnWays = { encodesBodies: true };
		const sent = (response: SerializedResponse, own?: OwnWays) =>
			toWebResponse(response, "GET", report, undefined, own);

		test("a response with a content encoding says that its body is encoded", async () => {
			const compressed = () =>
				new BartokResponse(encode("x"), {
					headers: { "content-encoding": "gzip" },
				});

			await sent(compressed(), ways);
			await sent(
				new BartokResponse(
					(async function* () {
						yield encode("x");
					})(),
					{ headers: { "content-encoding": "gzip" } },
				),
				ways,
			);
			// On another runtime nothing is said.
			await sent(compressed());

			expect(given).toEqual(["manual", "manual", undefined]);
		});

		test("a response without one says nothing", async () => {
			await sent(serialized(text("x")), ways);
			await sent(serialized(empty()), ways);
			await sent(
				new BartokResponse(encode("x"), { headers: { "x-other": "1" } }),
				ways,
			);

			expect(given).toEqual([undefined, undefined, undefined]);
		});
	});

	test("a header that the platform refuses throws", () => {
		const source = text("never sent");
		source.headers.set("x-bad", "line\nbreak");

		expect(() => now(serialized(source), "GET")).toThrow(TypeError);
	});

	describe("a body that is streamed", () => {
		test("an async iterable becomes a stream of its chunks", async () => {
			const response = await streamed(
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
			expect(reported).toEqual([]);
		});

		test("its first chunk is asked for before the response is made, and no other", async () => {
			let given = 0;
			const response = await streamed(
				new BartokResponse(
					(async function* () {
						for (;;) {
							given++;
							yield encode("x");
						}
					})(),
				),
				"GET",
			);
			await new Promise((resolve) => setTimeout(resolve, 5));

			// The next is for whoever reads the first.
			expect(given).toBe(1);
			await response.body!.cancel();
		});

		test("one that fails before its first chunk is a bare 500, and reported", async () => {
			const error = new Error("broke before the first chunk");
			const source = new BartokResponse(
				// oxlint-disable-next-line require-yield
				(async function* (): AsyncGenerator<Uint8Array> {
					await Promise.resolve();
					throw error;
				})(),
				{ status: 201 },
			);
			source.headers.set("x-a", "1");
			const response = await streamed(source, "GET");

			expect(response.status).toBe(500);
			expect(response.body).toBeNull();
			expect([...response.headers]).toEqual([]);
			expect(reported).toEqual([error]);
		});

		test("so is one that cannot be asked at all", async () => {
			const error = new Error("no iterator");
			const response = await streamed(
				new BartokResponse({
					[Symbol.asyncIterator]() {
						throw error;
					},
				}),
				"GET",
			);

			expect(response.status).toBe(500);
			expect(reported).toEqual([error]);
		});

		test("one that ends before its first chunk has no body", async () => {
			const response = await streamed(
				new BartokResponse((async function* () {})(), { status: 201 }),
				"GET",
			);

			expect(response.status).toBe(201);
			expect(response.body).toBeNull();
			expect(reported).toEqual([]);
		});

		test("a header that the platform refuses is a 500, and the iterable is told", async () => {
			let finished = false;
			const source = new BartokResponse(
				(async function* () {
					try {
						for (;;) yield encode("x");
					} finally {
						finished = true;
					}
				})(),
			);
			source.headers.set("x-bad", "line\nbreak");
			const response = await streamed(source, "GET");
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(response.status).toBe(500);
			expect(reported).toHaveLength(1);
			expect(reported[0]).toBeInstanceOf(TypeError);
			expect(finished).toBe(true);
		});

		test("cancelling the stream ends the iterable", async () => {
			let finished = false;
			const response = await streamed(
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

		test("an error after the first chunk is reported, and is the stream's error", async () => {
			const error = new Error("broke while streaming");
			const response = await streamed(
				new BartokResponse(
					(async function* () {
						yield encode("x");
						throw error;
					})(),
				),
				"GET",
			);

			// The status is sent by then.
			expect(response.status).toBe(200);
			await expect(response.text()).rejects.toBe(error);
			expect(reported).toEqual([error]);
			// For a server that the platform tells of it again.
			expect(reportedErrors.has(error)).toBe(true);
		});

		test("the stream ends with no error where the runtime would print it, as its adapter says", async () => {
			const error = new Error("broke while streaming");
			const source = new BartokResponse(
				(async function* () {
					yield encode("x");
					throw error;
				})(),
			);
			const response = await toWebResponse(source, "GET", report, undefined, {
				endsQuietly: true,
			});
			await expect(response.text()).rejects.toBeUndefined();
			expect(reported).toEqual([error]);
			expect(reportedErrors.has(error)).toBe(false);
		});

		test.each([204, 205, 304])(
			"with a status of %i an async iterable is not run, and is told so",
			async (status) => {
				let started = false;
				const body = (async function* () {
					started = true;
					yield encode("x");
				})();
				const response = now(new BartokResponse(body, { status }), "GET");

				expect(response.status).toBe(status);
				expect(response.body).toBeNull();
				expect(started).toBe(false);
				expect(await body.next()).toEqual({ done: true, value: undefined });
			},
		);

		test("a web stream is handed over as it is", async () => {
			const stream = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(encode("web"));
					controller.close();
				},
			});
			const response = now(
				new BartokResponse(stream as unknown as AsyncIterable<Uint8Array>),
				"GET",
			);

			expect(response.body).toBe(stream);
			expect(await response.text()).toBe("web");
		});
	});

	describe("for a HEAD", () => {
		test("a text keeps its body, which the runtime leaves out", async () => {
			const response = now(serialized(text("Hello")), "HEAD");

			// The runtime needs it for the length.
			expect(await response.text()).toBe("Hello");
		});

		test("an async iterable is not run, and is told so", async () => {
			let started = false;
			const body = (async function* () {
				started = true;
				yield encode("x");
			})();
			const response = now(new BartokResponse(body), "HEAD");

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
			const response = now(
				new BartokResponse(stream as unknown as AsyncIterable<Uint8Array>),
				"HEAD",
			);
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(response.body).toBeNull();
			expect(cancelled).toBe(true);
		});
	});
});
