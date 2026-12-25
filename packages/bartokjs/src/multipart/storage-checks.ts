// What every storage of files is to do, as checks that need no test runner:
// the tests run them on Node, and the fixtures of an adaptor run them
// inside Bun and Deno. The storage in memory that the tests of the form use
// passes them too. They are an entry of the package
// (`bartokjs/store-checks`), for a storage of another kind.
import assert from "node:assert/strict";
import type { FileStorage } from "./file-storage.ts";
import { StoredFile } from "./stored-file.ts";

/** A file storage under test, with counts of its files. */
export interface StorageUnderTest {
	/** An empty storage, in which no earlier check has stored a file. */
	storage: FileStorage;
	/** Returns the number of temporary files, including partly stored ones. */
	temporary(): Promise<number>;
	/** Returns the number of kept files. */
	kept(): Promise<number>;
}

/** Options of `storageChecks()`, which describe the storage. */
export interface StorageChecksOptions {
	/**
	 * Size of a large file for the storage, in bytes, larger than the storage
	 * stores in a single piece. By default, 300,000.
	 */
	largeSize?: number;
	/**
	 * Whether the storage counts a file's age in whole seconds, as a server
	 * does that reports modification times without fractions of a second.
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
export function patterned(size: number): Uint8Array {
	const bytes = new Uint8Array(size);
	for (let i = 0; i < size; i++) bytes[i] = (i * 31 + (i >>> 8) * 7) & 0xff;
	return bytes;
}

function same(a: Uint8Array, b: Uint8Array, what: string): void {
	assert.equal(a.length, b.length, `${what}: the length`);
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) assert.fail(`${what}: the byte at ${i}`);
	}
}

const sleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Keys that no storage generates. */
export const FOREIGN_KEYS: readonly string[] = [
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
	"?uploads",
	"a&b=c",
];

/**
 * Returns the checks that a file storage must pass, by name. Each check is
 * a function that rejects with an `AssertionError` from `node:assert` when
 * the storage behaves differently. Each check calls `make` for a storage of
 * its own, which must be empty, with functions that count its temporary
 * and its kept files.
 *
 * ```ts
 * for (const [name, check] of Object.entries(
 * 	fileStorageChecks(async () => {
 * 		const storage = myStorage(await emptyBucket());
 * 		return { storage, temporary: () => ..., kept: () => ... };
 * 	}),
 * )) {
 * 	test(name, check);
 * }
 * ```
 */
export function storageChecks(
	make: () => Promise<StorageUnderTest>,
	options: StorageChecksOptions = {},
): Record<string, () => Promise<void>> {
	const { largeSize = 300_000, coarseClock = false } = options;

	// What a storage with a clock of whole seconds needs for a file to be
	// older than nothing.
	const aged = () => sleep(coarseClock ? 1100 : 15);

	return {
		"a file that is stored has its name, type, size and a key, and is read back":
			async () => {
				const { storage } = await make();

				const file = await storage.store(textOf("Hello, storage"), {
					name: "hello.txt",
					type: "text/plain",
				});

				assert.ok(file instanceof StoredFile);
				assert.deepEqual(
					[file.name, file.type, file.size],
					["hello.txt", "text/plain", 14],
				);
				assert.notEqual(file.key, "");
				assert.equal(file.kept, false);
				assert.equal(await file.text(), "Hello, storage");
				assert.equal(await file.slice(7, 10).text(), "sto");
				assert.equal(await file.slice(-7).text(), "storage");
				assert.equal(
					await new Response(file.stream()).text(),
					"Hello, storage",
				);
			},

		"a file has no type when none was given": async () => {
			const { storage } = await make();

			const file = await storage.store(textOf("x"), { name: "x" });
			assert.equal(file.type, "");
			await file.keep();
			assert.equal((await storage.get(file.key))!.type, "");
		},

		"a large file is the same when it is read back, whole and by ranges":
			async () => {
				const { storage } = await make();
				const content = patterned(largeSize);

				const file = await storage.store(chunksOf(content, 64 * 1024 - 1), {
					name: "large.bin",
					type: "application/octet-stream",
				});

				assert.equal(file.size, largeSize);
				same(await file.bytes(), content, "the whole");
				const from = Math.floor(largeSize / 3);
				same(
					await file.slice(from, from + 70_001).bytes(),
					content.subarray(from, from + 70_001),
					"a range",
				);
				same(
					await file.slice(-5).bytes(),
					content.subarray(largeSize - 5),
					"the end",
				);

				// Read as a stream, in the pieces that the storage gives.
				let offset = 0;
				for await (const chunk of file.stream()) {
					same(
						chunk,
						content.subarray(offset, offset + chunk.length),
						`the piece at ${offset}`,
					);
					offset += chunk.length;
				}
				assert.equal(offset, largeSize);

				await file.keep();
				const again = (await storage.get(file.key))!;
				assert.equal(again.size, largeSize);
				same(await again.bytes(), content, "the whole, kept");
			},

		"an empty file is an empty file": async () => {
			const { storage } = await make();

			const file = await storage.store(textOf(""), { name: "empty" });
			assert.equal(file.size, 0);
			assert.equal(await file.text(), "");

			await file.keep();
			const again = (await storage.get(file.key))!;
			assert.deepEqual([again.name, again.size], ["empty", 0]);
			assert.equal(await again.text(), "");
		},

		"a file that came in chunks of nothing and of one byte is whole":
			async () => {
				const { storage } = await make();
				const chunks = async function* () {
					yield new Uint8Array(0);
					yield encoder.encode("a");
					yield new Uint8Array(0);
					yield await Promise.resolve(encoder.encode("b"));
				};

				const file = await storage.store(chunks(), { name: "ab" });
				assert.equal(file.size, 2);
				assert.equal(await file.text(), "ab");
			},

		"a file is not changed by what happens to the chunks afterwards":
			async () => {
				const { storage } = await make();
				// One buffer that is written over for each chunk, as a reader
				// may.
				const chunks = async function* () {
					const buffer = new Uint8Array(4);
					for (const text of ["abcd", "efgh", "ijkl"]) {
						buffer.set(encoder.encode(text));
						yield await Promise.resolve(buffer);
					}
				};

				const file = await storage.store(chunks(), { name: "reused" });
				assert.equal(await file.text(), "abcdefghijkl");
			},

		"two files that are stored at a time have keys of their own": async () => {
			const { storage } = await make();

			const [a, b] = await Promise.all([
				storage.store(textOf("a"), { name: "same.txt" }),
				storage.store(textOf("b"), { name: "same.txt" }),
			]);

			assert.notEqual(a.key, b.key);
			assert.deepEqual([await a.text(), await b.text()], ["a", "b"]);
		},

		"the storage does not give a file by its key before it is kept, and does after":
			async () => {
				const { storage, temporary, kept } = await make();
				const file = await storage.store(textOf("cover"), {
					name: "cover.png",
					type: "image/png",
				});
				const key = file.key;

				assert.equal(await storage.get(key), undefined);
				assert.deepEqual([await temporary(), await kept()], [1, 0]);

				await file.keep();

				assert.equal(file.kept, true);
				assert.equal(file.key, key);
				assert.deepEqual([await temporary(), await kept()], [0, 1]);
				// The same object reads on.
				assert.equal(await file.text(), "cover");

				const again = (await storage.get(key))!;
				assert.ok(again instanceof StoredFile);
				assert.deepEqual(
					[again.key, again.name, again.type, again.size],
					[key, "cover.png", "image/png", 5],
				);
				assert.equal(again.kept, true);
				assert.equal(await again.text(), "cover");
				assert.equal(await again.slice(1, 3).text(), "ov");
				// Keeping what is kept does nothing.
				await again.keep();
				await file.keep();
				assert.equal(await kept(), 1);
			},

		"a name is kept as it came, whatever is in it": async () => {
			const { storage } = await make();
			const names = [
				'../../ünïcode "名前" \\ <b>.tar.gz\r\nx: y',
				"%41 %zz + plus & amp; = 🎉",
				" leading and trailing ",
				"",
				"x".repeat(700),
			];

			for (const name of names) {
				const file = await storage.store(textOf("x"), {
					name,
					type: 'text/plain; charset="utf-8"',
				});
				assert.equal(file.name, name);
				await file.keep();
				const again = (await storage.get(file.key))!;
				assert.equal(again.name, name);
				assert.equal(again.type, 'text/plain; charset="utf-8"');
			}
		},

		"when a file was changed is said, stays when it is kept, and is the same each time the file is found":
			async () => {
				const { storage } = await make();
				const before = Date.now();

				const file = await storage.store(textOf("x"), { name: "x" });
				const after = Date.now();
				// A second each way, for a storage that counts in whole ones.
				assert.ok(
					file.lastModified >= before - 1000,
					"not before it was stored",
				);
				assert.ok(file.lastModified <= after + 1000, "not after it was stored");

				await file.keep();
				const again = (await storage.get(file.key))!;
				assert.ok(Math.abs(again.lastModified - file.lastModified) < 2000);

				// A client's copy of the file is compared by it.
				await aged();
				assert.equal(
					(await storage.get(file.key))!.lastModified,
					again.lastModified,
					"the same when the file is found again",
				);
			},

		"a temporary file that is removed is gone": async () => {
			const { storage, temporary } = await make();
			const file = await storage.store(textOf("x"), { name: "x" });

			await file.remove();

			assert.equal(await temporary(), 0);
			await assert.rejects(file.text());
			// A second removal does nothing.
			await file.remove();
		},

		"a kept file that is removed is gone, by the file and by its key":
			async () => {
				const { storage, kept } = await make();
				const one = await storage.store(textOf("1"), { name: "one" });
				const two = await storage.store(textOf("2"), { name: "two" });
				await one.keep();
				await two.keep();
				assert.equal(await kept(), 2);

				await one.remove();
				assert.equal(await storage.get(one.key), undefined);
				assert.equal(await kept(), 1);

				await storage.remove(two.key);
				assert.equal(await storage.get(two.key), undefined);
				assert.equal(await kept(), 0);

				// What is not there is not an error.
				await storage.remove(two.key);
			},

		"a file that the storage gave by its key is removed by it": async () => {
			const { storage, kept } = await make();
			const file = await storage.store(textOf("x"), { name: "x" });
			await file.keep();

			await (await storage.get(file.key))!.remove();

			assert.equal(await kept(), 0);
			assert.equal(await storage.get(file.key), undefined);
		},

		"a temporary file is not removed by its key": async () => {
			const { storage, temporary } = await make();
			const file = await storage.store(textOf("x"), { name: "x" });

			await storage.remove(file.key);

			assert.equal(await temporary(), 1);
			assert.equal(await file.text(), "x");
		},

		"a key that the storage did not make names nothing": async () => {
			const { storage, temporary, kept } = await make();
			const file = await storage.store(textOf("x"), { name: "x" });
			const keptFile = await storage.store(textOf("y"), { name: "y" });
			await keptFile.keep();

			for (const key of [
				...FOREIGN_KEYS,
				`${keptFile.key}/`,
				`./${keptFile.key}`,
				`${keptFile.key}.json`,
				keptFile.key.toUpperCase(),
				` ${keptFile.key}`,
			]) {
				assert.equal(await storage.get(key), undefined, JSON.stringify(key));
				await storage.remove(key);
			}

			assert.deepEqual([await temporary(), await kept()], [1, 1]);
			assert.equal(await file.text(), "x");
			assert.equal(await (await storage.get(keptFile.key))!.text(), "y");
		},

		"a stream that fails halfway leaves nothing, and its error is what is thrown":
			async () => {
				const { storage, temporary, kept } = await make();
				const failure = new RangeError("The stream failed");
				const failing = async function* () {
					yield* chunksOf(patterned(largeSize), 64 * 1024);
					throw failure;
				};

				await assert.rejects(
					storage.store(failing(), { name: "half.bin" }),
					(error) => error === failure,
				);

				assert.deepEqual([await temporary(), await kept()], [0, 0]);
			},

		"a stream that fails before it gave anything leaves nothing": async () => {
			const { storage, temporary } = await make();
			const failure = new Error("Nothing came");
			// eslint-disable-next-line require-yield
			const failing = async function* (): AsyncGenerator<Uint8Array> {
				await Promise.resolve();
				throw failure;
			};

			await assert.rejects(
				storage.store(failing(), { name: "none" }),
				(error) => error === failure,
			);
			assert.equal(await temporary(), 0);
		},

		"sweep() removes the temporary files that are old enough, and no others":
			async () => {
				const { storage, temporary, kept } = await make();
				const old = await storage.store(textOf("old"), { name: "old" });
				const oldKept = await storage.store(textOf("kept"), { name: "kept" });
				await oldKept.keep();
				await aged();

				// Nothing is an hour old.
				assert.equal(await storage.sweep(), 0);
				assert.equal(await storage.sweep(60_000), 0);
				assert.equal(await temporary(), 1);

				assert.equal(await storage.sweep(0), 1);
				assert.deepEqual([await temporary(), await kept()], [0, 1]);
				assert.equal(await (await storage.get(oldKept.key))!.text(), "kept");

				// What was swept cannot be kept, and removing it is no error.
				await assert.rejects(old.keep());
				assert.equal(old.kept, false);
				assert.equal(await storage.get(old.key), undefined);
				assert.equal(await kept(), 1);
				await old.remove();

				assert.equal(await storage.sweep(0), 0);
			},

		"sweep() takes many": async () => {
			const { storage, temporary } = await make();
			await Promise.all(
				Array.from({ length: 12 }, (_, i) =>
					storage.store(textOf(String(i)), { name: `${i}.txt` }),
				),
			);
			await aged();

			assert.equal(await storage.sweep(0), 12);
			assert.equal(await temporary(), 0);
		},
	};
}
