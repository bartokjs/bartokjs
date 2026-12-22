import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
	MultipartError,
	multipartBoundary,
	parseHeaderValue,
	readMultipart,
	readMultipartWith,
	type MultipartOptions,
} from "./multipart.ts";
import {
	createBufferSearch,
	createPortableSearch,
	type CreateSearch,
} from "./search.ts";

// The search that `read` reads with, when it is not the runtime's own.
let search: CreateSearch | undefined;

const searches: [string, CreateSearch][] = [
	["the portable search", createPortableSearch],
	["the search of Buffer", createBufferSearch!],
];

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

// The input in chunks that end at the given places.
async function* chunked(
	bytes: Uint8Array,
	cuts: readonly number[],
): AsyncGenerator<Uint8Array> {
	let from = 0;
	for (const cut of [...cuts, bytes.length]) {
		// A copy, so that a view that outlives its chunk would show.
		yield bytes.slice(from, cut);
		from = cut;
	}
}

const whole = (bytes: Uint8Array) => chunked(bytes, []);

const byByte = (bytes: Uint8Array) =>
	chunked(
		bytes,
		Array.from({ length: Math.max(bytes.length - 1, 0) }, (_, i) => i + 1),
	);

interface Read {
	headers: Record<string, string>;
	body: string;
}

async function read(
	input: AsyncIterable<Uint8Array>,
	boundary: string,
	options?: MultipartOptions,
): Promise<Read[]> {
	const parts: Read[] = [];
	const reading = search
		? readMultipartWith(search, input, boundary, options)
		: readMultipart(input, boundary, options);
	for await (const part of reading) {
		parts.push({
			headers: Object.fromEntries(part.headers),
			body: await part.text(0),
		});
	}
	return parts;
}

const readText = (text: string, boundary = "b", options?: MultipartOptions) =>
	read(whole(encoder.encode(text)), boundary, options);

// What a failed read was refused with.
async function codeOf(reading: Promise<unknown>): Promise<string> {
	try {
		await reading;
	} catch (error) {
		if (error instanceof MultipartError) return error.code;
		if (error instanceof RangeError) return "range";
		throw error;
	}
	return "none";
}

const TWO_PARTS = [
	"--b\r\n",
	'Content-Disposition: form-data; name="a"\r\n',
	"\r\n",
	"one\r\n",
	"--b\r\n",
	"Content-Type: text/plain\r\n",
	"X-Other:  spaced \t\r\n",
	"\r\n",
	"two",
	"\r\n--b--\r\n",
].join("");

const TWO_PARTS_READ: Read[] = [
	{
		headers: { "content-disposition": 'form-data; name="a"' },
		body: "one",
	},
	{
		headers: { "content-type": "text/plain", "x-other": "spaced" },
		body: "two",
	},
];

describe("readMultipart", () => {
	test("gives the parts with their headers and bodies", async () => {
		expect(await readText(TWO_PARTS)).toEqual(TWO_PARTS_READ);
	});

	test("the CRLF before a delimiter is not of the body, and one before it is", async () => {
		expect(
			await readText("--b\r\n\r\nline\r\n\r\n--b\r\n\r\n\r\n--b--"),
		).toEqual([
			{ headers: {}, body: "line\r\n" },
			{ headers: {}, body: "" },
		]);
	});

	test("a delimiter straight after the headers of a part ends the part", async () => {
		// RFC 2046 allows a part without a body to go without the CRLF of
		// one. No browser writes it so, and another reader of the same bytes
		// sees two parts here.
		expect(
			await readText(
				'--b\r\nContent-Disposition: form-data; name="a"\r\n\r\n--b\r\nContent-Disposition: form-data; name="b"; filename="x.png"\r\n\r\npayload\r\n--b--',
			),
		).toEqual([
			{ headers: { "content-disposition": 'form-data; name="a"' }, body: "" },
			{
				headers: {
					"content-disposition": 'form-data; name="b"; filename="x.png"',
				},
				body: "payload",
			},
		]);

		// Without headers too, and before the closing delimiter.
		expect(await readText("--b\r\n\r\n--b\r\nA: 1\r\n\r\n--b--")).toEqual([
			{ headers: {}, body: "" },
			{ headers: { a: "1" }, body: "" },
		]);
	});

	test("a body that starts like a delimiter and is none is whole", async () => {
		expect(
			await readText(
				"--bound\r\n\r\n--boun\r\n--bound\r\n\r\n-\r\n--bound\r\n\r\n--\r\n--bound--",
				"bound",
			),
		).toEqual([
			{ headers: {}, body: "--boun" },
			{ headers: {}, body: "-" },
			{ headers: {}, body: "--" },
		]);
	});

	test("skips what is before the first delimiter and after the last", async () => {
		expect(
			await readText(
				"This is a preamble.\r\nWith --b in a line.\r\n--b\r\n\r\nbody\r\n--b--\r\nAn epilogue\r\n--b\r\n\r\nnot a part\r\n--b--",
			),
		).toEqual([{ headers: {}, body: "body" }]);
	});

	test("a body without parts has none", async () => {
		expect(await readText("--b--\r\n")).toEqual([]);
		expect(await readText("--b--")).toEqual([]);
		expect(await readText("preamble\r\n--b--")).toEqual([]);
	});

	test("spaces and tabs may follow a boundary", async () => {
		expect(
			await readText("--b \t \r\n\r\none\r\n--b\t\r\n\r\ntwo\r\n--b--"),
		).toEqual([
			{ headers: {}, body: "one" },
			{ headers: {}, body: "two" },
		]);
	});

	test("a header that comes twice has its values joined", async () => {
		expect(await readText("--b\r\nX-A: 1\r\nx-a: 2\r\n\r\n\r\n--b--")).toEqual([
			{ headers: { "x-a": "1, 2" }, body: "" },
		]);
	});

	test("headers are read as UTF-8, and a colon in a value stays", async () => {
		expect(
			await readText("--b\r\nX-Name:şöyle: böyle\r\n\r\n\r\n--b--"),
		).toEqual([{ headers: { "x-name": "şöyle: böyle" }, body: "" }]);
	});

	test("what looks like a delimiter and is not stays in the body", async () => {
		const body =
			"\r\r\n--\r\n--a\r\n-\r\n--bx\r\n--B\n--b\r--b\r\n\r\n--\r\n-\r\n\r";
		// `--bx` cannot be in a body with the boundary `b`, so another one.
		expect(
			await readText(`--bound\r\n\r\n${body}\r\n--bound--`, "bound"),
		).toEqual([{ headers: {}, body }]);
	});

	test("a body of every byte comes through as it is", async () => {
		const body = new Uint8Array(256 * 4);
		for (let i = 0; i < body.length; i++) body[i] = (i * 7) % 256;
		const input = new Uint8Array([
			...encoder.encode("--b\r\n\r\n"),
			...body,
			...encoder.encode("\r\n--b--"),
		]);

		for (const feed of [whole, byByte]) {
			const parts = [];
			for await (const part of readMultipart(feed(input), "b")) {
				parts.push(await part.bytes(0));
			}
			expect(parts).toEqual([body]);
		}
	});

	describe.each(searches)("however the input is cut, with %s", (_, create) => {
		beforeAll(() => {
			search = create;
		});
		afterAll(() => {
			search = undefined;
		});

		const tricky = [
			"--bound\r\n",
			"A: 1\r\n",
			"\r\n",
			"\r\r\n--boun\r\n--bound",
			"\r\n--bound  \r\n",
			"\r\n",
			"\r\n--bound \r\n",
			"B: 2\r\nC: 3\r\n",
			"\r\n",
			"\r\n-\r\n--\r",
			"\r\n--bound--\r\nepilogue",
		].join("");

		// A boundary must not occur in a body, so the second line of the
		// first body above ends it, and what follows is refused.
		const bodies: [string, string, Read[] | string][] = [
			["two parts", TWO_PARTS, TWO_PARTS_READ],
			["no parts", "--b--\r\n", []],
			["a boundary inside a body", tricky, "malformed"],
			[
				"delimiters straight after headers, and bodies that start like one",
				"--bound\r\nA: 1\r\n\r\n--bound\r\n\r\n--boun\r\n--bound \r\nB: 2\r\n\r\n--bound\r\n\r\n--\r\n--bound\r\n\r\n--bound--",
				[
					{ headers: { a: "1" }, body: "" },
					{ headers: {}, body: "--boun" },
					{ headers: { b: "2" }, body: "" },
					{ headers: {}, body: "--" },
					{ headers: {}, body: "" },
				],
			],
			[
				"near misses",
				tricky.replace("\r\n--bound\r\n--bound  ", "\r\n--boun\r\n--bound  "),
				[
					{ headers: { a: "1" }, body: "\r\r\n--boun\r\n--boun" },
					{ headers: {}, body: "" },
					{ headers: { b: "2", c: "3" }, body: "\r\n-\r\n--\r" },
				],
			],
		];

		test.each(bodies)("%s", async (_, text, expected) => {
			const bytes = encoder.encode(text);
			const boundary = text.startsWith("--bound") ? "bound" : "b";

			const outcome = async (input: AsyncIterable<Uint8Array>) => {
				try {
					return await read(input, boundary);
				} catch (error) {
					if (error instanceof MultipartError) return error.code;
					throw error;
				}
			};

			expect(await outcome(whole(bytes))).toEqual(expected);
			expect(await outcome(byByte(bytes))).toEqual(expected);

			// In two chunks and in three, cut at every place.
			for (let i = 1; i < bytes.length; i++) {
				expect(await outcome(chunked(bytes, [i])), `cut at ${i}`).toEqual(
					expected,
				);
			}
			for (let i = 1; i < bytes.length; i++) {
				for (let j = i + 1; j < bytes.length; j += 3) {
					expect(
						await outcome(chunked(bytes, [i, j])),
						`cut at ${i} and ${j}`,
					).toEqual(expected);
				}
			}
		});

		test("random bodies in random chunks", async () => {
			// A small generator with a seed, so that a failure comes again.
			let seed = 20261204;
			const random = (below: number) => {
				seed = (seed * 1103515245 + 12345) & 0x7fffffff;
				return seed % below;
			};

			// Bytes that a delimiter is made of come often.
			const alphabet = encoder.encode("\r\n--xy\r\n-\r-yx z");
			const delimiter = "\r\n--xy";

			for (let round = 0; round < 300; round++) {
				const expected: Read[] = [];
				let text = random(2) ? "" : "pre\r\n-amble\r\n";
				const count = random(4);

				for (let p = 0; p < count; p++) {
					let body: string;
					do {
						const bytes = Array.from(
							{ length: random(40) },
							() => alphabet[random(alphabet.length)]!,
						);
						body = decoder.decode(new Uint8Array(bytes));
					} while (
						body.includes(delimiter) ||
						// At the start of a body, the empty line before it is the
						// CRLF of one.
						body.startsWith("--xy") ||
						// With the CRLF that follows a body it must not be one
						// either.
						`${body}\r\n--xy`.indexOf(delimiter) !== body.length
					);

					const headers: Record<string, string> = random(2)
						? {}
						: { "x-n": String(p) };
					text += `--xy${random(2) ? "" : " "}\r\n`;
					for (const [name, value] of Object.entries(headers)) {
						text += `${name}: ${value}\r\n`;
					}
					text += `\r\n${body}\r\n`;
					expected.push({ headers, body });
				}

				text += `--xy--${random(2) ? "" : "\r\nafter"}`;
				// Without a preamble and without parts the text starts with
				// the closing delimiter, which is fine.
				const bytes = encoder.encode(text);

				const cuts: number[] = [];
				for (let at = random(8); at < bytes.length; at += 1 + random(8)) {
					if (at > 0) cuts.push(at);
				}

				expect(
					await read(chunked(bytes, cuts), "xy"),
					`round ${round}: ${JSON.stringify(text)} cut at ${cuts.join(",")}`,
				).toEqual(expected);
			}
		});
	});

	describe("what it refuses", () => {
		test("a body that ends early, wherever it does", async () => {
			const bytes = encoder.encode(TWO_PARTS);
			// With the closing delimiter the body is whole: the CRLF after
			// it is not needed.
			const complete = TWO_PARTS.indexOf("--b--") + 5;

			for (let length = 0; length < complete; length++) {
				expect(
					await codeOf(read(whole(bytes.slice(0, length)), "b")),
					`cut to ${length}`,
				).toBe("truncated");
				expect(
					await codeOf(read(byByte(bytes.slice(0, length)), "b")),
					`cut to ${length}, by byte`,
				).toBe("truncated");
			}

			expect(await read(whole(bytes.slice(0, complete)), "b")).toEqual(
				TWO_PARTS_READ,
			);
		});

		test.each([
			["something after a boundary", "--bx\r\n\r\n\r\n--b--"],
			["one dash after a boundary", "--b-\r\n\r\n\r\n--b--"],
			["a CR alone after a boundary", "--b\rX: 1\r\n\r\n\r\n--b--"],
			["an LF alone after a boundary", "--b\n\r\n\r\n--b--"],
			["a line without a colon", "--b\r\nnot a header\r\n\r\n\r\n--b--"],
			["a header without a name", "--b\r\n: value\r\n\r\n\r\n--b--"],
			["a space before the colon", "--b\r\nX-A : 1\r\n\r\n\r\n--b--"],
			["a header that goes on", "--b\r\nX-A: 1\r\n more\r\n\r\n\r\n--b--"],
			["an LF alone in a header", "--b\r\nX-A: 1\nX-B: 2\r\n\r\n\r\n--b--"],
			["a CR alone in a header", "--b\r\nX-A: 1\rX-B: 2\r\n\r\n\r\n--b--"],
			["a NUL in a header", "--b\r\nX-A: 1\0\r\n\r\n\r\n--b--"],
		])("%s", async (_, text) => {
			expect(await codeOf(readText(text))).toBe("malformed");
		});

		test("headers that are larger than maxHeaderSize", async () => {
			const text = `--b\r\nX-A: ${"a".repeat(100)}\r\n\r\nbody\r\n--b--`;
			// The headers with their lines' ends are 107 bytes, and the
			// empty line after them counts.
			expect(await readText(text, "b", { maxHeaderSize: 109 })).toHaveLength(1);
			expect(await codeOf(readText(text, "b", { maxHeaderSize: 108 }))).toBe(
				"range",
			);
			expect(await readText(text)).toHaveLength(1);
			expect(
				await codeOf(
					readText(`--b\r\nX-A: ${"a".repeat(9000)}\r\n\r\n\r\n--b--`),
				),
			).toBe("range");
		});

		test.each([0, -1, 1.5, NaN, Infinity, "8192" as unknown as number])(
			"a maxHeaderSize of %s is refused when the reader is made",
			(maxHeaderSize) => {
				const input = whole(encoder.encode("--b\r\n\r\nbody\r\n--b--"));
				const make = () =>
					search
						? readMultipartWith(search, input, "b", { maxHeaderSize })
						: readMultipart(input, "b", { maxHeaderSize });
				expect(make).toThrow(TypeError);
				expect(make).toThrow(/maxHeaderSize/);
			},
		);

		test("the smallest maxHeaderSize takes a part without headers", async () => {
			const text = "--b\r\n\r\nbody\r\n--b--";
			expect(await readText(text, "b", { maxHeaderSize: 2 })).toEqual([
				{ headers: {}, body: "body" },
			]);
			expect(await codeOf(readText(text, "b", { maxHeaderSize: 1 }))).toBe(
				"range",
			);
		});

		test("an input that is larger than maxSize, also in what is skipped", async () => {
			const bytes = encoder.encode(TWO_PARTS);
			expect(
				await read(whole(bytes), "b", { maxSize: bytes.length }),
			).toHaveLength(2);
			expect(
				await codeOf(read(whole(bytes), "b", { maxSize: bytes.length - 1 })),
			).toBe("range");
			expect(
				await codeOf(read(byByte(bytes), "b", { maxSize: bytes.length - 1 })),
			).toBe("range");

			const skipping = async () => {
				for await (const part of readMultipart(byByte(bytes), "b", {
					maxSize: 60,
				})) {
					void part;
				}
			};
			expect(await codeOf(skipping())).toBe("range");
		});

		test.each([
			"",
			"a".repeat(71),
			"ends with a space ",
			"new\nline",
			"cr\rhere",
			'quo"te',
			"semi;colon",
		])("the boundary %j", (boundary) => {
			expect(() => readMultipart(whole(new Uint8Array(0)), boundary)).toThrow(
				TypeError,
			);
		});

		test("and it takes the longest boundary there is", async () => {
			const boundary = "a".repeat(70);
			expect(
				await readText(
					`--${boundary}\r\n\r\nbody\r\n--${boundary}--`,
					boundary,
				),
			).toEqual([{ headers: {}, body: "body" }]);
		});
	});

	describe("a part", () => {
		const input = () => byByte(encoder.encode(TWO_PARTS));

		test("that is not read is skipped", async () => {
			const names = [];
			for await (const part of readMultipart(input(), "b")) {
				names.push([...part.headers.keys()][0]);
				expect(part.bodyUsed).toBe(false);
			}
			expect(names).toEqual(["content-disposition", "content-type"]);
		});

		test("is read once", async () => {
			for await (const part of readMultipart(input(), "b")) {
				await part.text(0);
				expect(part.bodyUsed).toBe(true);
				await expect(part.text(0)).rejects.toThrow(TypeError);
				await expect(part.bytes(0)).rejects.toThrow(TypeError);
				expect(() => part.stream[Symbol.asyncIterator]()).toThrow(TypeError);
			}
		});

		test("cannot be read after the next one was asked for", async () => {
			const parts = readMultipart(input(), "b");
			const first = (await parts.next()).value!;
			const second = (await parts.next()).value!;

			await expect(first.text(0)).rejects.toThrow(/next part/);
			expect(first.bodyUsed).toBe(false);
			expect(await second.text(0)).toBe("two");
			expect((await parts.next()).done).toBe(true);
			await expect(second.text(0)).rejects.toThrow(TypeError);
		});

		// A network: each chunk comes a moment after it is asked for.
		async function* slowly(
			bytes: Uint8Array,
			cuts: readonly number[],
		): AsyncGenerator<Uint8Array> {
			for await (const chunk of chunked(bytes, cuts)) {
				await new Promise((resolve) => setTimeout(resolve, 5));
				yield chunk;
			}
		}

		const reader = (input: AsyncIterable<Uint8Array>) =>
			search
				? readMultipartWith(search, input, "b")
				: readMultipart(input, "b");

		// A body of 300 bytes that comes in three chunks, and two parts
		// after it.
		const THREE =
			`--b\r\nX-Name: file\r\n\r\n${"A".repeat(300)}\r\n` +
			"--b\r\nX-Name: second\r\n\r\n2\r\n" +
			"--b\r\nX-Name: third\r\n\r\n3\r\n--b--\r\n";
		const THREE_CUTS = [120, 240];

		test.each(["bytes()", "stream"])(
			"a read that is still going when the next one is asked for fails, and the parts after it are whole (%s)",
			async (how) => {
				const parts = reader(slowly(encoder.encode(THREE), THREE_CUTS));
				const first = (await parts.next()).value!;

				// Nothing waits for it.
				const reading: Promise<Uint8Array | number> =
					how === "bytes()"
						? first.bytes(0)
						: (async () => {
								let size = 0;
								for await (const chunk of first.stream) size += chunk.length;
								return size;
							})();
				const outcome = reading.then(
					(got) =>
						`resolved with ${typeof got === "number" ? got : got.length}`,
					(error: unknown) => error,
				);
				await new Promise((resolve) => setTimeout(resolve, 1));

				const rest = [];
				for await (const part of parts) {
					rest.push(`${part.headers.get("x-name")}=${await part.text(0)}`);
				}

				expect(rest).toEqual(["second=2", "third=3"]);
				const error = await outcome;
				expect(error).toBeInstanceOf(TypeError);
				expect((error as Error).message).toMatch(/next part/);
			},
		);

		test("a stream that was begun cannot be read on after the next one was asked for", async () => {
			const parts = reader(slowly(encoder.encode(THREE), THREE_CUTS));
			const first = (await parts.next()).value!;
			const body = first.stream[Symbol.asyncIterator]();
			expect((await body.next()).done).toBe(false);

			const second = (await parts.next()).value!;
			await expect(body.next()).rejects.toThrow(TypeError);
			expect(await second.text(0)).toBe("2");
		});

		test("a read that is still going when the input fails is told, and so is who asks for the next part", async () => {
			// The body ends in the middle of the first part, a moment after
			// its last chunk.
			const parts = reader(
				(async function* () {
					yield encoder.encode(THREE).slice(0, 120);
					await new Promise((resolve) => setTimeout(resolve, 5));
				})(),
			);
			const first = (await parts.next()).value!;
			const reading = codeOf(first.bytes(0));
			await new Promise((resolve) => setTimeout(resolve, 1));

			expect(await codeOf(parts.next())).toBe("truncated");
			expect(await reading).toBe("truncated");
		});

		test("that is larger than was asked for leaves the next one readable", async () => {
			const parts = readMultipart(input(), "b");
			const first = (await parts.next()).value!;
			await expect(first.text(2)).rejects.toThrow(RangeError);

			const second = (await parts.next()).value!;
			expect(await second.text(3)).toBe("two");
			await expect(
				readMultipart(input(), "b")
					.next()
					.then(({ value }) => value!.bytes(3)),
			).resolves.toEqual(encoder.encode("one"));
		});

		test("gives its body as a stream, in chunks", async () => {
			const body = "x".repeat(1000);
			const bytes = encoder.encode(`--b\r\n\r\n${body}\r\n--b--`);
			const cuts = [100, 300, 600, 900];

			for await (const part of readMultipart(chunked(bytes, cuts), "b")) {
				const sizes = [];
				for await (const chunk of part.stream) sizes.push(chunk.length);
				// The first chunk has the headers before the body, and the
				// last one the delimiter after it.
				expect(sizes).toEqual([93, 200, 300, 300, 107]);
				expect(part.bodyUsed).toBe(true);
			}
		});

		test("whose stream is left early is skipped from there", async () => {
			const bytes = encoder.encode(TWO_PARTS);
			const seen = [];

			for await (const part of readMultipart(byByte(bytes), "b")) {
				for await (const chunk of part.stream) {
					seen.push(decoder.decode(chunk));
					break;
				}
			}

			expect(seen).toEqual(["o", "t"]);
		});
	});

	test("a loop that is left early gives up the input", async () => {
		let returned = false;
		let asked = 0;
		const bytes = encoder.encode(TWO_PARTS);
		const input: AsyncIterable<Uint8Array> = {
			[Symbol.asyncIterator]: () => ({
				next: () =>
					Promise.resolve(
						asked < bytes.length
							? { done: false, value: bytes.subarray(asked, ++asked) }
							: { done: true, value: undefined },
					),
				return: () => {
					returned = true;
					return Promise.resolve({ done: true, value: undefined });
				},
			}),
		};

		for await (const part of readMultipart(input, "b")) {
			void part;
			break;
		}

		expect(returned).toBe(true);
		expect(asked).toBeLessThan(bytes.length);
	});

	test("an input that fails gives up the input and fails the read", async () => {
		async function* failing(): AsyncGenerator<Uint8Array> {
			yield encoder.encode("--b\r\n\r\nstart");
			throw new Error("connection lost");
		}

		const parts = readMultipart(failing(), "b");
		const part = (await parts.next()).value!;
		await expect(part.text(0)).rejects.toThrow("connection lost");
		expect((await parts.next()).done).toBe(true);
	});

	test("the input is read to its end after the closing delimiter", async () => {
		let ended = false;
		async function* input(): AsyncGenerator<Uint8Array> {
			yield encoder.encode("--b--\r\n");
			yield encoder.encode("more");
			ended = true;
		}

		expect(await read(input(), "b")).toEqual([]);
		expect(ended).toBe(true);
	});

	test("a part can be multipart itself", async () => {
		const text = [
			"--outer\r\n",
			"Content-Type: multipart/mixed; boundary=inner\r\n",
			"\r\n",
			"--inner\r\n\r\none\r\n--inner\r\n\r\ntwo\r\n--inner--\r\n",
			"\r\n--outer\r\n",
			"\r\n",
			"last",
			"\r\n--outer--",
		].join("");

		const seen = [];
		for await (const part of readMultipart(
			byByte(encoder.encode(text)),
			"outer",
		)) {
			const inner = multipartBoundary(part.headers.get("content-type"));
			if (inner === undefined) {
				seen.push(await part.text(0));
			} else {
				for await (const nested of readMultipart(part.stream, inner)) {
					seen.push(`inner ${await nested.text(0)}`);
				}
			}
		}

		expect(seen).toEqual(["inner one", "inner two", "last"]);
	});
});

describe("parseHeaderValue", () => {
	test("takes a value and its parameters apart", () => {
		expect(
			parseHeaderValue('Form-Data; Name="field"; filename=plain.txt ; x="a;b"'),
		).toEqual({
			value: "form-data",
			parameters: new Map([
				["name", "field"],
				["filename", "plain.txt"],
				["x", "a;b"],
			]),
		});
	});

	test("a value alone has no parameters", () => {
		expect(parseHeaderValue(" Text/Plain ")).toEqual({
			value: "text/plain",
			parameters: new Map(),
		});
	});

	test("the first of a name wins, and a quoted value ends at the next quote", () => {
		const { parameters } = parseHeaderValue(
			'form-data; name="a\\"; name="b"; filename="C:\\dir\\file.txt"',
		);
		expect(parameters.get("name")).toBe("a\\");
		expect(parameters.get("filename")).toBe("C:\\dir\\file.txt");
	});

	describe("strictly", () => {
		test("gives what is well formed as it is", () => {
			const header = 'Form-Data; Name="field" ; filename=plain.txt; x="a;b" ';
			expect(parseHeaderValue(header, true)).toEqual(parseHeaderValue(header));
			expect(parseHeaderValue("text/plain; ", true)).toEqual({
				value: "text/plain",
				parameters: new Map(),
			});
			// A backslash escapes nothing, and is no reason to refuse.
			expect(
				parseHeaderValue('form-data; name="a\\"; filename="C:\\dir\\"', true)
					?.parameters,
			).toEqual(
				new Map([
					["name", "a\\"],
					["filename", "C:\\dir\\"],
				]),
			);
		});

		test.each([
			["a parameter that comes twice", 'form-data; name="a"; name="b"'],
			["also in another case", 'form-data; name="a"; NAME="a"'],
			["text after a closing quote", 'form-data; name="a"junk; filename="b"'],
			[
				"two headers that were joined",
				'form-data; name="a", form-data; name="b"',
			],
			[
				"a quote in a value that starts with none",
				'form-data; name="a\\"; filename=\\"b"',
			],
			["a quote behind a blank", 'form-data; name = "a"'],
			["a quote that is not closed", 'form-data; name="a'],
			["what has no =", 'form-data; name; filename="b"'],
			["what has no = at the end", 'form-data; name="a"; junk'],
		])("refuses %s", (_, header) => {
			expect(parseHeaderValue(header, true)).toBeUndefined();
			// Without it, it takes what it can.
			expect(parseHeaderValue(header).value).toBe("form-data");
		});
	});

	test("what is cut off is left out", () => {
		expect(parseHeaderValue('form-data; name="a').parameters.size).toBe(0);
		expect(parseHeaderValue("form-data; name").parameters.size).toBe(0);
		expect(parseHeaderValue("form-data; =x; a=1").parameters).toEqual(
			new Map([["a", "1"]]),
		);
	});
});

describe("multipartBoundary", () => {
	test("gives the boundary of a multipart content type", () => {
		expect(multipartBoundary("multipart/form-data; boundary=abc")).toBe("abc");
		expect(
			multipartBoundary('Multipart/Mixed; charset=utf-8; boundary="a b:c"'),
		).toBe("a b:c");
	});

	test("of the subtype that is asked for", () => {
		const header = "multipart/form-data; boundary=abc";
		expect(multipartBoundary(header, "form-data")).toBe("abc");
		expect(multipartBoundary(header, "mixed")).toBe(undefined);
		expect(
			multipartBoundary("multipart/form-data-x; boundary=abc", "form-data"),
		).toBe(undefined);
	});

	test.each([
		null,
		undefined,
		"",
		"application/json",
		"text/plain; boundary=abc",
		"multipart/form-data",
		"multipart/form-data; boundary=",
		'multipart/form-data; boundary="ends with a space "',
		`multipart/form-data; boundary=${"a".repeat(71)}`,
	])("gives none for %j", (header) => {
		expect(multipartBoundary(header)).toBe(undefined);
	});
});
