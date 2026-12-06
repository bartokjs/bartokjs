// The form reader against busboy, which most servers on Node have read
// their forms with: forms that are made here by chance are read by both,
// and the two have to find the same parts. And a list of forms that are
// not as they should be, with what each of the two makes of them, so that
// where this reader is stricter is written down and does not change by
// accident.
import busboy from "busboy";
import { describe, expect, test } from "vitest";
import type { BartokRequest } from "../request.ts";
import { readFormData } from "./form-data.ts";
import { MultipartError } from "./multipart.ts";

interface Part {
	name: string;
	filename: string | undefined;
	// Without its parameters, and `text/plain` for a part without one, which
	// is what the standard says and what busboy gives.
	type: string;
	// The bytes, each as a character.
	body: string;
}

// The parts, or the reason for none.
type Outcome = Part[] | string;

const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

async function ours(contentType: string, chunks: Uint8Array[]) {
	const request = {
		headers: new Headers({ "content-type": contentType }),
		stream: (async function* () {
			yield* chunks;
		})(),
	} as unknown as BartokRequest;

	const parts: Part[] = [];
	try {
		for await (const part of readFormData(request)) {
			parts.push({
				name: part.name,
				filename: part.filename,
				type:
					part.contentType?.split(";")[0]!.trim().toLowerCase() ?? "text/plain",
				body: latin1(await part.bytes(0)),
			});
		}
	} catch (error) {
		if (error instanceof MultipartError) return error.code;
		throw error;
	}

	return parts satisfies Outcome;
}

function theirs(contentType: string, chunks: Uint8Array[]): Promise<Outcome> {
	return new Promise((resolve) => {
		const parts: Part[] = [];
		const reader = busboy({
			headers: { "content-type": contentType },
			// Names as UTF-8 and with their paths, which is how they are read
			// here. Busboy's own defaults are Latin-1 and the last segment.
			defParamCharset: "utf8",
			preservePath: true,
			limits: { fieldNameSize: 10_000 },
		});

		reader.on("field", (name, value, info) => {
			parts.push({
				name,
				filename: undefined,
				type: info.mimeType,
				body: latin1(Buffer.from(value, "utf8")),
			});
		});
		reader.on("file", (name, stream, info) => {
			const part: Part = {
				name,
				filename: info.filename,
				type: info.mimeType,
				body: "",
			};
			parts.push(part);
			const data: Buffer[] = [];
			stream.on("data", (chunk: Buffer) => data.push(chunk));
			stream.on("close", () => (part.body = latin1(Buffer.concat(data))));
		});
		reader.on("error", () => resolve("error"));
		reader.on("close", () => resolve(parts));

		for (const chunk of chunks) reader.write(chunk);
		reader.end();
	});
}

// Numbers that are the same in every run (mulberry32).
function random(seed: number) {
	let state = seed >>> 0;
	const next = () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const below = (n: number) => Math.floor(next() * n);
	const pick = <T>(list: readonly T[] | string): T | string =>
		list[below(list.length)]!;
	const chance = (p: number) => next() < p;
	const textOf = (alphabet: string[], min: number, max: number) => {
		let text = "";
		for (let n = min + below(max - min + 1); n > 0; n--) {
			text += alphabet[below(alphabet.length)];
		}
		return text;
	};
	return { below, pick, chance, textOf };
}

// What a name is made of. Not a quote, a backslash or a percent sign:
// how those are written is where clients, and the two readers, differ.
const NAME = [..."abcXYZ019 -_.[];=,'()şé☃😀"];
const BOUNDARY = [
	..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'()+_,-./:=?",
];
const TEXT = [...'abc xyz 123 \r\n\t-şé☃😀&=+%"'];
const TYPES = [
	"text/plain",
	"image/png",
	"application/pdf",
	"Text/CSV",
	"application/x-www-form-urlencoded",
	"text/plain; charset=utf-8",
];

// A form as a client may write one, and how it is cut into chunks.
function makeForm(seed: number) {
	const { below, pick, chance, textOf } = random(seed);
	const encoder = new TextEncoder();

	const boundary = textOf(BOUNDARY, 1, 70);
	const delimiter = `\r\n--${boundary}`;
	const pieces: Uint8Array[] = [];
	const expected: Part[] = [];
	const push = (text: string) => pieces.push(encoder.encode(text));

	// What comes before the first boundary is not part of the form.
	if (chance(0.2)) push("a preamble\r\nof two lines\r\n");

	for (let count = below(7); count > 0; count--) {
		const name = textOf(NAME, 1, 24);
		const isFile = chance(0.5);
		const filename = isFile ? textOf(NAME, 1, 40) : undefined;
		const type = chance(0.6)
			? (pick(isFile ? TYPES : TYPES.slice(0, 1)) as string)
			: undefined;

		let body: Uint8Array;
		for (;;) {
			if (isFile) {
				// Bytes of every kind, with a good deal of what a boundary is
				// made of, and with starts of the boundary itself.
				const size = below(chance(0.1) ? 20_000 : 300);
				body = new Uint8Array(size);
				for (let i = 0; i < size; i++) {
					body[i] = chance(0.3)
						? (pick([13, 10, 45, 45]) as unknown as number)
						: below(256);
				}
				if (size > 80 && chance(0.5)) {
					const start = encoder.encode(
						delimiter.slice(0, 1 + below(delimiter.length - 1)),
					);
					body.set(start, below(size - start.length));
				}
			} else {
				body = encoder.encode(textOf(TEXT, 0, 60));
			}
			// A body with the boundary in a line of its own would be two parts.
			if (!("\r\n" + latin1(body)).includes(delimiter)) break;
		}

		// No spaces after the boundary: busboy does not take them, see below.
		push(`--${boundary}\r\n`);
		const headers = [
			`${pick(["Content-Disposition", "content-disposition", "CONTENT-DISPOSITION"]) as string}: form-data; name="${name}"${
				filename === undefined ? "" : `; filename="${filename}"`
			}`,
		];
		if (type !== undefined) {
			headers.push(
				`${pick(["Content-Type", "content-type"]) as string}: ${type}`,
			);
		}
		if (chance(0.2)) headers.splice(below(headers.length + 1), 0, "X-Other: 1");
		push(headers.join("\r\n") + "\r\n\r\n");
		pieces.push(body);
		push("\r\n");

		expected.push({
			name,
			filename,
			type: type?.split(";")[0]!.toLowerCase() ?? "text/plain",
			body: latin1(body),
		});
	}

	push(`--${boundary}--`);
	if (chance(0.8)) push("\r\n");
	if (chance(0.2)) push("an epilogue");

	// Cut anew, wherever.
	const whole = Buffer.concat(pieces);
	const chunks: Uint8Array[] = [];
	for (let from = 0; from < whole.length;) {
		const size = 1 + below(chance(0.3) ? 4 : chance(0.5) ? 100 : 5000);
		chunks.push(whole.subarray(from, from + size));
		from += size;
	}

	return {
		contentType: `multipart/form-data; boundary="${boundary}"`,
		chunks,
		expected,
	};
}

describe("forms that are as they should be", () => {
	test("are read as they were written, by both, however they are cut", async () => {
		for (let seed = 1; seed <= 400; seed++) {
			const { contentType, chunks, expected } = makeForm(seed);

			const read = await ours(contentType, chunks);
			if (JSON.stringify(read) !== JSON.stringify(expected)) {
				expect({ seed, read }).toEqual({ seed, read: expected });
			}
			const oracle = await theirs(contentType, chunks);
			if (JSON.stringify(oracle) !== JSON.stringify(expected)) {
				expect({ seed, oracle }).toEqual({ seed, oracle: expected });
			}
		}
	});
});

const FORM = "multipart/form-data; boundary=b";
const field = (name: string, body: string): Part => ({
	name,
	filename: undefined,
	type: "text/plain",
	body,
});
const PART = 'content-disposition: form-data; name="a"\r\n\r\none\r\n';

async function both(text: string, contentType = FORM) {
	const chunks = [Buffer.from(text, "latin1")];
	return [await ours(contentType, chunks), await theirs(contentType, chunks)];
}

describe("forms that are not, where the two agree", () => {
	test.each<[string, string, Outcome, Outcome?]>([
		["a form without parts", "--b--\r\n", []],
		[
			"text before and after",
			`pre\r\n--b\r\n${PART}--b--\r\npost`,
			[field("a", "one")],
		],
		[
			"no line end after the last boundary",
			`--b\r\n${PART}--b--`,
			[field("a", "one")],
		],
		[
			"a part after the end",
			`--b\r\n${PART}--b--\r\n--b\r\n${PART}--b--\r\n`,
			[field("a", "one")],
		],
		[
			"the boundary in a line, with text before it",
			'--b\r\ncontent-disposition: form-data; name="a"\r\n\r\none--b\r\n--b--\r\n',
			[field("a", "one--b")],
		],
		[
			"a name without quotes",
			"--b\r\ncontent-disposition: form-data; name=a\r\n\r\none\r\n--b--\r\n",
			[field("a", "one")],
		],
		[
			"an encoding for the transfer, which is not undone",
			'--b\r\ncontent-disposition: form-data; name="a"\r\ncontent-transfer-encoding: base64\r\n\r\nb25l\r\n--b--\r\n',
			[field("a", "b25l")],
		],
		// Both refuse, each in its words.
		["nothing", "", "truncated", "error"],
		["no last boundary", `--b\r\n${PART}`, "truncated", "error"],
		[
			"an end in a body",
			'--b\r\ncontent-disposition: form-data; name="a"\r\n\r\non',
			"truncated",
			"error",
		],
		[
			"an end in the headers",
			'--b\r\ncontent-disposition: form-data; name="a"\r\n',
			"truncated",
			"error",
		],
		[
			"lines that end with LF alone",
			'--b\ncontent-disposition: form-data; name="a"\n\none\n--b--\n',
			"malformed",
			"error",
		],
		[
			"a header line without a colon",
			'--b\r\ncontent-disposition: form-data; name="a"\r\nnonsense\r\n\r\none\r\n--b--\r\n',
			"malformed",
			"error",
		],
		[
			// What Go's `mime/multipart`, Ruby's `Net::HTTP` and curl before
			// 7.81 write for a quote in what a file is called.
			"a quote behind a backslash in a file name",
			'--b\r\ncontent-disposition: form-data; name="f"; filename="a\\"b.txt"\r\n\r\none\r\n--b--\r\n',
			[{ name: "f", filename: 'a"b.txt', type: "text/plain", body: "one" }],
		],
		[
			// What they write for a backslash there.
			"two backslashes in a file name",
			'--b\r\ncontent-disposition: form-data; name="f"; filename="a\\\\b.txt"\r\n\r\none\r\n--b--\r\n',
			[{ name: "f", filename: "a\\b.txt", type: "text/plain", body: "one" }],
		],
		[
			// What .NET writes for every file.
			"a filename* beside a file name",
			"--b\r\ncontent-disposition: form-data; name=f; filename=\"=?utf-8?B?w7wudHh0?=\"; filename*=utf-8''%C3%BC.txt\r\n\r\none\r\n--b--\r\n",
			[{ name: "f", filename: "ü.txt", type: "text/plain", body: "one" }],
		],
	])("%s", async (_, text, expected, theirWords = expected) => {
		expect(await both(text)).toEqual([expected, theirWords]);
	});
});

// Each of these is a choice of this reader, or of busboy. The ones where
// a client that exists sends such a form are marked.
describe("forms that are not, where the two differ", () => {
	test.each<[string, string, Outcome, Outcome]>([
		[
			"spaces after a boundary, which RFC 2046 allows: busboy finds no part",
			`--b \t\r\n${PART}--b--\r\n`,
			[field("a", "one")],
			[],
		],
		[
			"a part without a content-disposition: busboy leaves it out",
			"--b\r\ncontent-type: text/plain\r\n\r\none\r\n--b--\r\n",
			"malformed",
			[],
		],
		[
			"a part that is not form-data: busboy leaves it out",
			'--b\r\ncontent-disposition: attachment; name="a"\r\n\r\none\r\n--b--\r\n',
			"malformed",
			[],
		],
		[
			"a part without a name: busboy gives it without one",
			"--b\r\ncontent-disposition: form-data\r\n\r\none\r\n--b--\r\n",
			"malformed",
			[{ ...field("a", "one"), name: undefined as unknown as string }],
		],
		[
			"a header that goes on in the next line",
			'--b\r\ncontent-disposition: form-data;\r\n name="a"\r\n\r\none\r\n--b--\r\n',
			"malformed",
			[field("a", "one")],
		],
		[
			// What browsers, curl from 7.81 and undici write for a quote.
			"%22 in a name is a quote here, as the standard for HTML has it",
			'--b\r\ncontent-disposition: form-data; name="a%22b"\r\n\r\none\r\n--b--\r\n',
			[field('a"b', "one")],
			[field("a%22b", "one")],
		],
		[
			// What Go's `mime/multipart`, Ruby's `Net::HTTP` and curl before
			// 7.81 write for a quote.
			"a quote behind a backslash: refused here",
			'--b\r\ncontent-disposition: form-data; name="a\\"b"\r\n\r\none\r\n--b--\r\n',
			"malformed",
			[field('a"b', "one")],
		],
		[
			// What Go and Ruby write for a backslash.
			"two backslashes: two here, one for busboy",
			'--b\r\ncontent-disposition: form-data; name="a\\\\b"\r\n\r\none\r\n--b--\r\n',
			[field("a\\\\b", "one")],
			[field("a\\b", "one")],
		],
		[
			// The form of RFC 5987, which RFC 7578 says not to send, and which
			// some clients send for a name that is not ASCII.
			"filename* alone: refused here, a file for busboy",
			"--b\r\ncontent-disposition: form-data; name=\"f\"; filename*=UTF-8''%C3%BC.txt\r\n\r\none\r\n--b--\r\n",
			"malformed",
			[
				{
					name: "f",
					filename: "ü.txt",
					type: "text/plain",
					body: "one",
				},
			],
		],
		[
			"a file without a name, as an empty file input sends it: a file here, a field for busboy",
			'--b\r\ncontent-disposition: form-data; name="f"; filename=""\r\ncontent-type: application/octet-stream\r\n\r\n\r\n--b--\r\n',
			[
				{
					name: "f",
					filename: "",
					type: "application/octet-stream",
					body: "",
				},
			],
			[
				{
					name: "f",
					filename: undefined,
					type: "application/octet-stream",
					body: "",
				},
			],
		],
	])("%s", async (_, text, expected, theirOutcome) => {
		expect(await both(text)).toEqual([expected, theirOutcome]);
	});
});
