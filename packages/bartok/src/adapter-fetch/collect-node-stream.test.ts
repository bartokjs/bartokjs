import { describe, expect, test } from "vitest";
import { collectWithNodeStream } from "./collect-node-stream.ts";

const encode = (value: string) => new TextEncoder().encode(value);
const decode = (value: Uint8Array) => new TextDecoder().decode(value);

function chunked(...chunks: string[]): ReadableStream<Uint8Array> {
	return new ReadableStream({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(encode(chunk));
			controller.close();
		},
	});
}

describe("collectWithNodeStream()", () => {
	test("gives the chunks as one", async () => {
		expect(decode(await collectWithNodeStream(chunked("hel", "lo"), 10))).toBe(
			"hello",
		);
	});

	test("one chunk, and none", async () => {
		expect(decode(await collectWithNodeStream(chunked("hello"), 10))).toBe(
			"hello",
		);
		expect((await collectWithNodeStream(chunked(), 10)).byteLength).toBe(0);
	});

	test("a body of exactly the limit is taken", async () => {
		expect(decode(await collectWithNodeStream(chunked("hel", "lo"), 5))).toBe(
			"hello",
		);
	});

	test("with a size for the buffers that it reads into", async () => {
		const body = chunked("x".repeat(5000), "y".repeat(5000));
		const bytes = await collectWithNodeStream(body, 20_000, 1024);

		expect(decode(bytes)).toBe("x".repeat(5000) + "y".repeat(5000));
	});

	test("no limit", async () => {
		const body = chunked("x".repeat(1000), "y".repeat(1000));

		expect((await collectWithNodeStream(body, 0)).byteLength).toBe(2000);
	});

	test("a body over the limit is refused while it is read, and its source is told", async () => {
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

		await expect(collectWithNodeStream(body, 10)).rejects.toThrow(
			new RangeError("Max size exceeded"),
		);
		await new Promise((resolve) => setTimeout(resolve, 10));

		// It stopped soon after the limit: the source is not read to an end
		// that it does not have.
		expect(pulled).toBeLessThan(40);
		expect(cancelled).toBe(true);
	});

	test("an error of the body is the error of the read", async () => {
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				controller.error(new Error("the client went away"));
			},
		});

		await expect(collectWithNodeStream(body, 10)).rejects.toThrow(
			"the client went away",
		);
	});
});
