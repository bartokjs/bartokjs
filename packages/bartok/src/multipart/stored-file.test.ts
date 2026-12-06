import { describe, expect, expectTypeOf, test } from "vitest";
import { StoredFile, type StoredFileInit } from "./stored-file.ts";

const encoder = new TextEncoder();

// A file whose content is a text, given in chunks of three bytes, with a
// record of what was opened.
function stored(
	content: string,
	init: Partial<StoredFileInit> = {},
): {
	file: StoredFile;
	opened: [number, number][];
	state: { removed: number };
} {
	const bytes = encoder.encode(content);
	const opened: [number, number][] = [];
	const state = { removed: 0 };

	const file = new StoredFile({
		name: "notes.txt",
		type: "text/plain",
		size: bytes.length,
		async *open(start, end) {
			opened.push([start, end]);
			for (let i = start; i < end; i += 3) {
				yield bytes.slice(i, Math.min(i + 3, end));
			}
		},
		remove: () => void state.removed++,
		...init,
	});

	return { file, opened, state };
}

async function read(stream: ReadableStream<Uint8Array>): Promise<string> {
	let text = "";
	const decoder = new TextDecoder();
	// A chunk can end in the middle of a character.
	for await (const chunk of stream) {
		text += decoder.decode(chunk, { stream: true });
	}
	return text;
}

describe("StoredFile", () => {
	test("is a File with the name, the type and the size that it was given", () => {
		const { file, opened } = stored("Hello, world", { lastModified: 1234 });

		expect(file).toBeInstanceOf(File);
		expect(file).toBeInstanceOf(Blob);
		expect(file.name).toBe("notes.txt");
		expect(file.type).toBe("text/plain");
		expect(file.size).toBe(12);
		expect(file.lastModified).toBe(1234);
		expect(Object.prototype.toString.call(file)).toBe("[object File]");
		// None of this reads the content.
		expect(opened).toEqual([]);
	});

	test("has no type unless it is given one", () => {
		expect(stored("x", { type: undefined }).file.type).toBe("");
	});

	test("reads its content when it is asked for, in each of the four ways", async () => {
		const { file, opened } = stored("Hello, wörld");

		expect(await file.text()).toBe("Hello, wörld");
		expect(new TextDecoder().decode(await file.bytes())).toBe("Hello, wörld");
		expect(new TextDecoder().decode(await file.arrayBuffer())).toBe(
			"Hello, wörld",
		);
		expect(await read(file.stream())).toBe("Hello, wörld");
		expect(opened).toEqual([
			[0, 13],
			[0, 13],
			[0, 13],
			[0, 13],
		]);
	});

	test("a stream that nobody reads opens nothing, and one that is left closes what it opened", async () => {
		let returned = false;
		const { file, opened } = stored("abcdefghi", {
			open: (start, end) => {
				opened.push([start, end]);
				return {
					[Symbol.asyncIterator]: () => ({
						next: () =>
							Promise.resolve({ done: false, value: encoder.encode("abc") }),
						return: () => {
							returned = true;
							return Promise.resolve({ done: true, value: undefined });
						},
					}),
				};
			},
		});

		// Not a moment later either, when a stream that reads ahead would
		// have asked.
		const unread = file.stream();
		const slice = file.slice(2).stream();
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(opened).toEqual([]);
		await unread.cancel();
		await slice.cancel();
		expect(opened).toEqual([]);
		expect(returned).toBe(false);

		const reader = file.stream().getReader();
		await reader.read();
		await reader.cancel();
		expect(opened).toEqual([[0, 9]]);
		expect(returned).toBe(true);
	});

	describe("slice()", () => {
		const text = "0123456789";

		test.each<[number | undefined, number | undefined, string]>([
			[undefined, undefined, "0123456789"],
			[3, undefined, "3456789"],
			[3, 6, "345"],
			[0, 4, "0123"],
			[-3, undefined, "789"],
			[2, -2, "234567"],
			[-4, -1, "678"],
			[6, 3, ""],
			[20, 30, ""],
			[-20, 2, "01"],
			[5, 100, "56789"],
			// What is not a whole number, which the standard makes one of.
			[1.5, 3.7, "23"],
			[2.5, undefined, "23456789"],
			[0.5, 1.5, "01"],
			[-0.5, undefined, "0123456789"],
			[-1.5, undefined, "89"],
			[-2.5, undefined, "89"],
			[2.4, 2.6, "2"],
			[NaN, 5, "01234"],
			[3, NaN, ""],
			[-Infinity, Infinity, "0123456789"],
			[Infinity, undefined, ""],
			[0, -Infinity, ""],
			["2" as unknown as number, "5" as unknown as number, "234"],
			["abc" as unknown as number, 4, "0123"],
			[null as unknown as number, 4, "0123"],
		])("from %s to %s", async (start, end, expected) => {
			const { file, opened } = stored(text);
			const native = new File([text], "native.txt");

			const part = file.slice(start, end);
			expect(part).toBeInstanceOf(Blob);
			expect(part).not.toBeInstanceOf(File);
			expect(part.size).toBe(expected.length);
			expect(opened).toEqual([]);
			expect(await part.text()).toBe(expected);
			// As the platform's own, where that does with an offset what the
			// standard says. Node 22 cuts one off: 1.5 is 1 for it, and
			// `Infinity` is 0.
			if (
				(Number.isInteger(start ?? 0) && Number.isInteger(end ?? 0)) ||
				new Blob(["abc"]).slice(1.5).size === 1
			) {
				expect(await native.slice(start, end).text()).toBe(expected);
				expect(native.slice(start, end).size).toBe(part.size);
			}
			// The storage is asked for whole numbers, and not for -0.
			for (const offset of opened.flat()) {
				expect(Number.isInteger(offset) && !Object.is(offset, -0)).toBe(true);
			}
		});

		test("reads its own range, and nothing for an empty one", async () => {
			const { file, opened } = stored(text);

			await file.slice(2, 8).text();
			await file.slice(4, 4).text();
			await read(file.slice(7).stream());
			expect(opened).toEqual([
				[2, 8],
				[7, 10],
			]);
		});

		test("of a slice counts from the slice", async () => {
			const { file, opened } = stored(text);
			const part = file.slice(2, 9).slice(1, -1);

			expect(part.size).toBe(5);
			expect(await part.text()).toBe("34567");
			expect(new TextDecoder().decode(await part.bytes())).toBe("34567");
			expect(new TextDecoder().decode(await part.arrayBuffer())).toBe("34567");
			expect(await read(part.stream())).toBe("34567");
			expect(opened).toEqual([
				[3, 8],
				[3, 8],
				[3, 8],
				[3, 8],
			]);
		});

		test("has the type that it is given, and none otherwise", () => {
			const { file } = stored(text);
			expect(file.slice(0, 2).type).toBe("");
			expect(file.slice(0, 2, "text/css").type).toBe("text/css");
		});
	});

	test("remove() asks the storage, and is nothing without a way", async () => {
		const { file, state } = stored("x");
		await file.remove();
		expect(state.removed).toBe(1);

		await stored("x", { remove: undefined }).file.remove();
	});

	test("remove() asks the storage once", async () => {
		const { file, state } = stored("x");
		await file.remove();
		await file.remove();
		expect(state.removed).toBe(1);
	});

	describe("keep()", () => {
		test("has the storage do what it takes, once, and the file is kept then", async () => {
			let kept = 0;
			const { file } = stored("x", { keep: () => void kept++ });
			expect(file.kept).toBe(false);

			const keeping = file.keep();
			// Not before the storage is done.
			expect(file.kept).toBe(false);
			await keeping;
			expect(file.kept).toBe(true);

			await file.keep();
			expect(kept).toBe(1);
		});

		test("two calls at a time ask the storage once", async () => {
			let kept = 0;
			let done!: () => void;
			const { file } = stored("x", {
				keep: () => {
					kept++;
					return new Promise<void>((resolve) => (done = resolve));
				},
			});

			const both = Promise.all([file.keep(), file.keep()]);
			await new Promise((resolve) => setTimeout(resolve, 5));
			expect(kept).toBe(1);
			expect(file.kept).toBe(false);

			done();
			await both;
			expect(file.kept).toBe(true);
			expect(kept).toBe(1);
		});

		test("two calls at a time both fail when the storage does", async () => {
			let kept = 0;
			const { file } = stored("x", {
				keep: async () => {
					kept++;
					await new Promise((resolve) => setTimeout(resolve, 1));
					throw new Error("no space");
				},
			});

			const [first, second] = await Promise.allSettled([
				file.keep(),
				file.keep(),
			]);
			expect(first.status).toBe("rejected");
			expect(second.status).toBe("rejected");
			expect(kept).toBe(1);
			expect(file.kept).toBe(false);
		});

		test("a file that was removed is not kept", async () => {
			let kept = 0;
			const { file } = stored("x", { keep: () => void kept++ });
			await file.remove();

			await expect(file.keep()).rejects.toThrow(TypeError);
			await expect(file.keep()).rejects.toThrow(/removed/);
			expect(file.kept).toBe(false);
			expect(kept).toBe(0);
		});

		test("marks the file alone when the storage has nothing to do", async () => {
			const { file } = stored("x");
			await file.keep();
			expect(file.kept).toBe(true);
		});

		test("does not keep a file when the storage fails, and can be tried again", async () => {
			let fails = true;
			const { file } = stored("x", {
				keep: () => {
					if (fails) throw new Error("no space");
				},
			});

			await expect(file.keep()).rejects.toThrow("no space");
			expect(file.kept).toBe(false);

			fails = false;
			await file.keep();
			expect(file.kept).toBe(true);
		});

		test("a file that was kept can still be removed", async () => {
			const { file, state } = stored("x");
			await file.keep();
			await file.remove();
			expect(state.removed).toBe(1);
		});
	});

	test("has the type that it was made with on every runtime, as the standard has it", () => {
		const open = async function* () {};
		const typeOf = (type?: string) =>
			new StoredFile({ name: "a", type, size: 0, open }).type;

		// Bun's own files say `text/plain;charset=utf-8` for this one.
		expect(typeOf("text/plain")).toBe("text/plain");
		expect(typeOf("Image/PNG")).toBe("image/png");
		expect(typeOf('text/plain; charset="utf-8"')).toBe(
			'text/plain; charset="utf-8"',
		);
		expect(typeOf("text/plain\n")).toBe("");
		expect(typeOf("téxt/plain")).toBe("");
		expect(typeOf()).toBe("");
		expect(typeOf("")).toBe("");
	});

	test("has the key that it was made with, or none", () => {
		const open = async function* () {};
		expect(new StoredFile({ name: "a", size: 0, open }).key).toBe("");
		expect(new StoredFile({ key: "k1", name: "a", size: 0, open }).key).toBe(
			"k1",
		);
	});

	test("one that was made as kept is kept, and its storage is not asked", async () => {
		let asked = 0;
		const file = new StoredFile({
			name: "a",
			size: 0,
			open: async function* () {},
			kept: true,
			keep: () => void asked++,
		});

		expect(file.kept).toBe(true);
		await file.keep();
		expect(asked).toBe(0);
	});

	describe("from()", () => {
		class DiskFile extends StoredFile {
			readonly path = "/somewhere";
		}
		const init = { name: "a", size: 0, open: async function* () {} };

		test("gives the same object, as a stored file", () => {
			const { file } = stored("x");
			const plain: File = file;
			const again = StoredFile.from(plain);
			expect(again).toBe(file);
			expectTypeOf(again).toEqualTypeOf<StoredFile>();

			const form = new FormData();
			form.append("file", file);
			expect(StoredFile.from(form.get("file"))).toBe(file);
		});

		test.each([
			["a file in memory", new File(["x"], "x.txt")],
			["a blob", new Blob(["x"])],
			["a string", "key"],
			["nothing", null],
		])("refuses %s", (_, value) => {
			expect(() => StoredFile.from(value)).toThrow(TypeError);
			expect(() => StoredFile.from(value)).toThrow(/not a StoredFile/);
		});

		test("of a class that extends it gives, and asks for, that class", () => {
			const disk = new DiskFile(init);
			const again = DiskFile.from(disk as File);
			expect(again).toBe(disk);
			expectTypeOf(again).toEqualTypeOf<DiskFile>();
			expect(StoredFile.from(disk)).toBe(disk);

			expect(() => DiskFile.from(new StoredFile(init))).toThrow(
				/not a DiskFile/,
			);
		});
	});

	test("a storage that gives another size than it said fails the read", async () => {
		const short = stored("abcdef", { size: 9 });
		await expect(short.file.text()).rejects.toThrow(/9 bytes/);

		const long = stored("abcdef", {
			size: 4,
			async *open() {
				yield encoder.encode("abcdef");
			},
		});
		await expect(long.file.bytes()).rejects.toThrow(/4 bytes/);
	});

	test("and fails a stream of it, which had given what it got", async () => {
		const short = stored("abcdef", { size: 9 });
		const got: number[] = [];
		await expect(
			(async () => {
				for await (const chunk of short.file.stream()) got.push(chunk.length);
			})(),
		).rejects.toThrow(/9 bytes/);
		// The storage of these tests gives an empty chunk for what it lacks.
		expect(got).toEqual([3, 3, 0]);

		// What is too much is not given, and the storage is told to stop.
		let returned = false;
		const long = stored("abcdef", {
			size: 4,
			open: () => ({
				[Symbol.asyncIterator]: () => ({
					next: () =>
						Promise.resolve({ done: false, value: encoder.encode("abc") }),
					return: () => {
						returned = true;
						return Promise.resolve({ done: true, value: undefined });
					},
				}),
			}),
		});
		got.length = 0;
		await expect(
			(async () => {
				for await (const chunk of long.file.stream()) got.push(chunk.length);
			})(),
		).rejects.toThrow(/4 bytes/);
		expect(got).toEqual([3]);
		expect(returned).toBe(true);

		// So is a slice.
		await expect(read(short.file.slice(3).stream())).rejects.toThrow(/6 bytes/);
	});

	test("an empty file reads as nothing, without asking", async () => {
		const { file, opened } = stored("");
		expect(file.size).toBe(0);
		expect(await file.text()).toBe("");
		expect(await read(file.stream())).toBe("");
		expect(opened).toEqual([]);
	});
});
