import { Readable } from "node:stream";
import { describe, expect, test } from "vitest";
import { record } from "./record.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (bytes: Uint8Array | undefined) =>
	bytes === undefined ? undefined : new TextDecoder().decode(bytes);

// The three kinds of body that are read over time.
const kinds: Record<string, (chunks: string[]) => AsyncIterable<Uint8Array>> = {
	"a generator": async function* (chunks) {
		for (const chunk of chunks) {
			await Promise.resolve();
			yield bytes(chunk);
		}
	},
	"a web stream": (chunks) => {
		const left = [...chunks];
		return new ReadableStream<Uint8Array>({
			pull(controller) {
				const chunk = left.shift();
				if (chunk === undefined) controller.close();
				else controller.enqueue(bytes(chunk));
			},
		});
	},
	"a stream of Node": (chunks) => Readable.from(chunks.map(bytes)),
};

async function readAll(body: AsyncIterable<Uint8Array>): Promise<string> {
	let all = "";
	for await (const chunk of body) all += text(chunk);
	return all;
}

describe.each(Object.keys(kinds))(
	"%s that is kept while it is read",
	(kind) => {
		const make = kinds[kind]!;

		test("is read as it was, and is there whole at its end", async () => {
			const { body, recorded } = record(make(["Hel", "lo, ", "world"]), 100);

			let settled = false;
			void recorded.then(() => {
				settled = true;
			});
			await new Promise((resolve) => setTimeout(resolve, 10));
			// Nothing is kept for good before the reader has read it.
			expect(settled).toBe(false);

			expect(await readAll(body)).toBe("Hello, world");
			expect(text(await recorded)).toBe("Hello, world");
		});

		test("an empty one is there, with nothing in it", async () => {
			const { body, recorded } = record(make([]), 100);

			expect(await readAll(body)).toBe("");
			expect(await recorded).toEqual(new Uint8Array());
		});

		test("one that is larger than the limit is read whole and not kept", async () => {
			const exact = record(make(["12345", "67890"]), 10);
			expect(await readAll(exact.body)).toBe("1234567890");
			expect(text(await exact.recorded)).toBe("1234567890");

			const over = record(make(["12345", "67890", "!"]), 10);
			expect(await readAll(over.body)).toBe("1234567890!");
			expect(await over.recorded).toBeUndefined();
		});

		test("one whose reader leaves is not kept", async () => {
			const { body, recorded } = record(make(["a", "b", "c"]), 100);

			for await (const chunk of body) {
				expect(text(chunk)).toBe("a");
				break;
			}

			expect(await recorded).toBeUndefined();
		});
	},
);

describe("a body that is kept while it is read", () => {
	test("is still a web stream when it was one, and its own iterator otherwise", () => {
		const web = record(kinds["a web stream"]!(["a"]), 10).body;
		expect(web).toBeInstanceOf(ReadableStream);

		const other = record(kinds["a generator"]!(["a"]), 10).body;
		expect(other[Symbol.asyncIterator]()).toBe(other);
		expect(typeof (other as unknown as AsyncIterator<Uint8Array>).return).toBe(
			"function",
		);
	});

	test("one that fails fails for its reader, and is not kept", async () => {
		async function* failing() {
			yield bytes("a");
			throw new Error("broken");
		}

		const generator = record(failing(), 100);
		await expect(readAll(generator.body)).rejects.toThrow("broken");
		expect(await generator.recorded).toBeUndefined();

		const stream = record(
			new ReadableStream<Uint8Array>({
				pull(controller) {
					controller.error(new Error("broken"));
				},
			}),
			100,
		);
		await expect(readAll(stream.body)).rejects.toThrow("broken");
		expect(await stream.recorded).toBeUndefined();
	});

	test("a source hears that nobody is going to read it: one that has not started, and one that waits", async () => {
		// A generator that has not started runs none of its code.
		let ran = false;
		async function* never() {
			ran = true;
			yield bytes("a");
		}
		const unread = record(never(), 100);
		await (unread.body as unknown as AsyncIterator<Uint8Array>).return!();
		expect(ran).toBe(false);
		expect(await unread.recorded).toBeUndefined();

		// A web stream that waits for its next chunk hears at once.
		let cancelled = false;
		const waiting = record(
			new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(bytes("a"));
				},
				cancel() {
					cancelled = true;
				},
			}),
			100,
		);
		const reader = (waiting.body as ReadableStream<Uint8Array>).getReader();
		await reader.read();
		const next = reader.read();
		await reader.cancel();
		await next;
		expect(cancelled).toBe(true);
		expect(await waiting.recorded).toBeUndefined();

		// So does a stream of Node, which is destroyed.
		const node = new Readable({ read() {} });
		node.push(bytes("a"));
		const kept = record(node, 100);
		const iterator = kept.body as unknown as AsyncIterator<Uint8Array>;
		await iterator.next();
		const pending = iterator.next();
		pending.catch(() => {});
		await iterator.return!();
		expect(node.destroyed).toBe(true);
		expect(await kept.recorded).toBeUndefined();
	});

	test("a stream that something else reads fails for its reader", async () => {
		const stream = new ReadableStream<Uint8Array>();
		stream.getReader();

		const { body, recorded } = record(stream, 100);

		await expect(readAll(body)).rejects.toThrow();
		expect(await recorded).toBeUndefined();
	});

	test("nothing is read ahead of the reader but what a stream holds", async () => {
		let pulled = 0;
		const source = new ReadableStream<Uint8Array>(
			{
				pull(controller) {
					pulled++;
					controller.enqueue(bytes("x"));
				},
			},
			{ highWaterMark: 0 },
		);

		const { body } = record(source, 1000);
		await new Promise((resolve) => setTimeout(resolve, 20));
		const before = pulled;
		expect(before).toBeLessThan(4);

		const reader = (body as ReadableStream<Uint8Array>).getReader();
		await reader.read();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(pulled).toBeLessThan(before + 3);
		await reader.cancel();
	});
});
