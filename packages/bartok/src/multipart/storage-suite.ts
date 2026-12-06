// What every storage of files is to do. Each adaptor runs these against
// itself, and so does the storage in memory that the other tests use.
import { describe, expect, test } from "vitest";
import type { FileStorage } from "./file-storage.ts";
import { StoredFile } from "./stored-file.ts";

export interface StorageUnderTest {
	storage: FileStorage;
	/** How many temporary files there are, with what is half stored. */
	temporary(): Promise<number>;
	/** How many files that were kept. */
	kept(): Promise<number>;
}

export interface StorageSuiteOptions {
	/**
	 * The size of a file that is large for the storage: more than it takes
	 * in one piece.
	 */
	largeSize?: number;
	/**
	 * Whether the age of a file is counted in whole seconds, as by a server
	 * that says when a file was changed without the fractions.
	 */
	coarseClock?: boolean;
}

const encoder = new TextEncoder();

async function* chunksOf(
	bytes: Uint8Array,
	chunkSize = 1000,
): AsyncGenerator<Uint8Array> {
	for (let i = 0; i < bytes.length; i += chunkSize) {
		yield await Promise.resolve(bytes.subarray(i, i + chunkSize));
	}
}

const textOf = (text: string) => chunksOf(encoder.encode(text));

// Bytes that say where they are, so that a range that is off by one, or
// two pieces in the wrong order, do not pass.
function patterned(size: number): Uint8Array {
	const bytes = new Uint8Array(size);
	for (let i = 0; i < size; i++) bytes[i] = (i * 31 + (i >>> 8) * 7) & 0xff;
	return bytes;
}

const sleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

export function storageSuite(
	make: () => Promise<StorageUnderTest>,
	options: StorageSuiteOptions = {},
): void {
	const { largeSize = 300_000, coarseClock = false } = options;

	describe("a file that is stored", () => {
		test("has its name, type, size and a key, and is read back", async () => {
			const { storage } = await make();

			const file = await storage.store(textOf("Hello, storage"), {
				name: "hello.txt",
				type: "text/plain",
			});

			expect(file).toBeInstanceOf(StoredFile);
			expect([file.name, file.type, file.size]).toEqual([
				"hello.txt",
				"text/plain",
				14,
			]);
			expect(file.key).not.toBe("");
			expect(file.kept).toBe(false);
			expect(await file.text()).toBe("Hello, storage");
			expect(await file.slice(7, 10).text()).toBe("sto");
			expect(await file.slice(-7).text()).toBe("storage");
			expect(await new Response(file.stream()).text()).toBe("Hello, storage");
		});

		test("has no type when none was given", async () => {
			const { storage } = await make();

			const file = await storage.store(textOf("x"), { name: "x" });
			expect(file.type).toBe("");
			await file.keep();
			expect((await storage.get(file.key))!.type).toBe("");
		});

		test("that is large is the same when it is read back, whole and by ranges", async () => {
			const { storage } = await make();
			const content = patterned(largeSize);

			const file = await storage.store(chunksOf(content, 64 * 1024 - 1), {
				name: "large.bin",
				type: "application/octet-stream",
			});

			expect(file.size).toBe(largeSize);
			expect(Buffer.compare(await file.bytes(), content)).toBe(0);
			const from = Math.floor(largeSize / 3);
			expect(
				Buffer.compare(
					await file.slice(from, from + 70_001).bytes(),
					content.subarray(from, from + 70_001),
				),
			).toBe(0);
			expect(
				Buffer.compare(
					await file.slice(-5).bytes(),
					content.subarray(largeSize - 5),
				),
			).toBe(0);

			await file.keep();
			const again = (await storage.get(file.key))!;
			expect(again.size).toBe(largeSize);
			expect(Buffer.compare(await again.bytes(), content)).toBe(0);
		});

		test("that is empty is an empty file", async () => {
			const { storage } = await make();

			const file = await storage.store(textOf(""), { name: "empty" });
			expect(file.size).toBe(0);
			expect(await file.text()).toBe("");

			await file.keep();
			const again = (await storage.get(file.key))!;
			expect([again.name, again.size]).toEqual(["empty", 0]);
		});

		test("that came in chunks of nothing and of one byte is whole", async () => {
			const { storage } = await make();
			const chunks = async function* () {
				yield new Uint8Array(0);
				yield encoder.encode("a");
				yield new Uint8Array(0);
				yield await Promise.resolve(encoder.encode("b"));
			};

			const file = await storage.store(chunks(), { name: "ab" });
			expect(await file.text()).toBe("ab");
		});

		test("is not changed by what happens to the chunks afterwards", async () => {
			const { storage } = await make();
			// One buffer that is written over for each chunk, as a reader may.
			const chunks = async function* () {
				const buffer = new Uint8Array(4);
				for (const text of ["abcd", "efgh", "ijkl"]) {
					buffer.set(encoder.encode(text));
					yield await Promise.resolve(buffer);
				}
			};

			const file = await storage.store(chunks(), { name: "reused" });
			expect(await file.text()).toBe("abcdefghijkl");
		});

		test("two that are stored at a time have keys of their own", async () => {
			const { storage } = await make();

			const [a, b] = await Promise.all([
				storage.store(textOf("a"), { name: "same.txt" }),
				storage.store(textOf("b"), { name: "same.txt" }),
			]);

			expect(a.key).not.toBe(b.key);
			expect([await a.text(), await b.text()]).toEqual(["a", "b"]);
		});
	});

	describe("a file is temporary until it is kept", () => {
		test("the storage does not give it by its key before, and does after", async () => {
			const { storage, temporary, kept } = await make();
			const file = await storage.store(textOf("cover"), {
				name: "cover.png",
				type: "image/png",
			});
			const key = file.key;

			expect(await storage.get(key)).toBeUndefined();
			expect([await temporary(), await kept()]).toEqual([1, 0]);

			await file.keep();

			expect(file.kept).toBe(true);
			expect(file.key).toBe(key);
			expect([await temporary(), await kept()]).toEqual([0, 1]);
			// The same object reads on.
			expect(await file.text()).toBe("cover");

			const again = (await storage.get(key))!;
			expect(again).toBeInstanceOf(StoredFile);
			expect([again.key, again.name, again.type, again.size]).toEqual([
				key,
				"cover.png",
				"image/png",
				5,
			]);
			expect(again.kept).toBe(true);
			expect(await again.text()).toBe("cover");
			expect(await again.slice(1, 3).text()).toBe("ov");
			// Keeping what is kept does nothing.
			await again.keep();
		});

		test("a name is kept as it came, whatever is in it", async () => {
			const { storage } = await make();
			const name = '../../ünïcode "名前" \\ <b>.tar.gz\r\nx: y';

			const file = await storage.store(textOf("x"), { name });
			expect(file.name).toBe(name);
			await file.keep();
			expect((await storage.get(file.key))!.name).toBe(name);
		});

		test("when it was changed is said, and stays when it is kept", async () => {
			const { storage } = await make();
			const before = Date.now();

			const file = await storage.store(textOf("x"), { name: "x" });
			const after = Date.now();
			// Whole seconds, for a storage that counts in them.
			expect(file.lastModified).toBeGreaterThanOrEqual(before - 1000);
			expect(file.lastModified).toBeLessThanOrEqual(after + 1000);

			await file.keep();
			const again = (await storage.get(file.key))!;
			expect(Math.abs(again.lastModified - file.lastModified)).toBeLessThan(
				2000,
			);
		});
	});

	describe("a file that is removed", () => {
		test("is gone when it was temporary", async () => {
			const { storage, temporary } = await make();
			const file = await storage.store(textOf("x"), { name: "x" });

			await file.remove();

			expect(await temporary()).toBe(0);
			await expect(file.text()).rejects.toThrow();
			// A second removal does nothing.
			await file.remove();
		});

		test("is gone when it was kept, by the file and by its key", async () => {
			const { storage, kept } = await make();
			const one = await storage.store(textOf("1"), { name: "one" });
			const two = await storage.store(textOf("2"), { name: "two" });
			await one.keep();
			await two.keep();
			expect(await kept()).toBe(2);

			await one.remove();
			expect(await storage.get(one.key)).toBeUndefined();
			expect(await kept()).toBe(1);

			await storage.remove(two.key);
			expect(await storage.get(two.key)).toBeUndefined();
			expect(await kept()).toBe(0);

			// What is not there is not an error.
			await storage.remove(two.key);
			await (await storage.store(textOf("3"), { name: "three" })).remove();
		});

		test("by its key is not, while it is temporary", async () => {
			const { storage, temporary } = await make();
			const file = await storage.store(textOf("x"), { name: "x" });

			await storage.remove(file.key);

			expect(await temporary()).toBe(1);
			expect(await file.text()).toBe("x");
		});
	});

	describe("a key that the storage did not make", () => {
		const keys = [
			"",
			".",
			"..",
			"../x",
			"a/b",
			"a\\b",
			"/etc/passwd",
			"x".repeat(2000),
			"%2e%2e",
			"00000000-0000-4000-8000-000000000000",
			"tmp",
			".tmp",
			"\0",
			"a b",
			"é",
		];

		test.each(keys)("%j names nothing", async (key) => {
			const { storage } = await make();

			expect(await storage.get(key)).toBeUndefined();
			await storage.remove(key);
		});
	});

	describe("a stream that fails halfway", () => {
		test("leaves nothing, and its error is what is thrown", async () => {
			const { storage, temporary, kept } = await make();
			const failure = new RangeError("The stream failed");
			const failing = async function* () {
				yield* chunksOf(patterned(largeSize));
				throw failure;
			};

			await expect(storage.store(failing(), { name: "half.bin" })).rejects.toBe(
				failure,
			);

			expect([await temporary(), await kept()]).toEqual([0, 0]);
		});

		test("also one that fails before it gave anything", async () => {
			const { storage, temporary } = await make();
			const failure = new Error("Nothing came");
			// eslint-disable-next-line require-yield
			const failing = async function* (): AsyncGenerator<Uint8Array> {
				await Promise.resolve();
				throw failure;
			};

			await expect(storage.store(failing(), { name: "none" })).rejects.toBe(
				failure,
			);
			expect(await temporary()).toBe(0);
		});

		test("the stream is told when the storage stops reading it", async () => {
			const { storage } = await make();
			let finished = false;
			const content = async function* () {
				try {
					yield encoder.encode("whole");
				} finally {
					finished = true;
				}
			};

			await storage.store(content(), { name: "whole" });
			expect(finished).toBe(true);
		});
	});

	describe("sweep()", () => {
		// What a storage with a clock of whole seconds needs for a file to be
		// older than nothing.
		const aged = () => (coarseClock ? sleep(1100) : sleep(15));

		test("removes the temporary files that are old enough, and no others", async () => {
			const { storage, temporary, kept } = await make();
			const old = await storage.store(textOf("old"), { name: "old" });
			const oldKept = await storage.store(textOf("kept"), { name: "kept" });
			await oldKept.keep();
			await aged();

			// Nothing is an hour old.
			expect(await storage.sweep()).toBe(0);
			expect(await storage.sweep(60_000)).toBe(0);
			expect(await temporary()).toBe(1);

			expect(await storage.sweep(0)).toBe(1);
			expect([await temporary(), await kept()]).toEqual([0, 1]);
			expect(await (await storage.get(oldKept.key))!.text()).toBe("kept");

			// What was swept cannot be kept, and removing it is no error.
			await expect(old.keep()).rejects.toThrow();
			expect(await storage.get(old.key)).toBeUndefined();
			await old.remove();

			expect(await storage.sweep(0)).toBe(0);
		});

		test("takes many", async () => {
			const { storage, temporary } = await make();
			await Promise.all(
				Array.from({ length: 12 }, (_, i) =>
					storage.store(textOf(String(i)), { name: `${i}.txt` }),
				),
			);
			await aged();

			expect(await storage.sweep(0)).toBe(12);
			expect(await temporary()).toBe(0);
		});
	});
}
