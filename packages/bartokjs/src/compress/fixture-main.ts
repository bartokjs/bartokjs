// What `compress()` does on a runtime other than Node, which has
// `node:zlib` as a module of its own making: the checks that depend on how
// a zlib stream flushes, and on which encodings are there. It prints what
// went wrong as JSON, an empty list when nothing did.
import {
	brotliDecompressSync,
	gunzipSync,
	zstdDecompressSync,
} from "node:zlib";
import { createFetchHandler } from "../adapter-fetch/fetch-handler.ts";
import { bartok } from "../http.ts";
import { BartokResponse, json } from "../response.ts";
import { compress } from "./compress.ts";

const encode = (value: string) => new TextEncoder().encode(value);
const decode = (value: Uint8Array) => new TextDecoder().decode(value);

const DECODERS = {
	gzip: gunzipSync,
	br: brotliDecompressSync,
	zstd: zstdDecompressSync,
};

const rows = (count: number) =>
	Array.from({ length: count }, (_, i) => ({
		id: i,
		title: `Article number ${String(i)}`,
		url: `https://example.com/articles/${String(i)}`,
	}));
const SOME = JSON.stringify(rows(30));
const MANY = JSON.stringify(rows(2000));
const PIECES = [
	"<!doctype html><title>Page</title>",
	"<p>one</p>",
	"<p>two</p>",
];

// The body of `/pieces` makes its next piece when the check lets it.
let allowed = 0;
let waiting: (() => void) | undefined;
function release(): void {
	if (waiting) {
		waiting();
		waiting = undefined;
	} else {
		allowed++;
	}
}
let made = 0;

const app = bartok()
	.use(compress())
	.get("/some", () => json(JSON.parse(SOME)))
	.get("/many", () => json(JSON.parse(MANY)))
	.get(
		"/pieces",
		() =>
			new BartokResponse(
				(async function* () {
					for (const [i, piece] of PIECES.entries()) {
						if (i > 0) {
							made++;
							if (allowed > 0) allowed--;
							else {
								await new Promise<void>((resolve) => {
									waiting = resolve;
								});
							}
						}
						yield encode(piece);
					}
				})(),
				{ headers: { "content-type": "text/html; charset=utf-8" } },
			),
	);
const handle = createFetchHandler(app.createHandler());

const ask = (path: string, encoding: string) =>
	Promise.resolve(
		handle(
			new Request(`http://localhost${path}`, {
				headers: { "accept-encoding": encoding },
			}),
		),
	);

const wrong: string[] = [];
function check(what: string, passed: boolean): void {
	if (!passed) wrong.push(what);
}

function joined(chunks: Uint8Array[]): Uint8Array {
	const all = new Uint8Array(
		chunks.reduce((size, chunk) => size + chunk.byteLength, 0),
	);
	let at = 0;
	for (const chunk of chunks) {
		all.set(chunk, at);
		at += chunk.byteLength;
	}
	return all;
}

for (const encoding of ["gzip", "br", "zstd"] as const) {
	const decoded = (bytes: Uint8Array) => decode(DECODERS[encoding](bytes));

	for (const [path, expected] of [
		["/some", SOME],
		["/many", MANY],
	] as const) {
		const response = await ask(path, encoding);
		const bytes = new Uint8Array(await response.arrayBuffer());

		check(
			`${encoding} ${path}: the encoding`,
			response.headers.get("content-encoding") === encoding,
		);
		check(
			`${encoding} ${path}: smaller`,
			bytes.byteLength < expected.length / 2,
		);
		check(`${encoding} ${path}: the body`, decoded(bytes) === expected);
	}

	allowed = 0;
	made = 0;
	const response = await ask("/pieces", encoding);
	const reader = response.body!.getReader();
	const first = await reader.read();
	check(
		`${encoding} /pieces: the first piece comes before the second is made`,
		!first.done && first.value.byteLength > 0 && made <= 1,
	);

	release();
	release();
	const chunks = first.done ? [] : [first.value];
	for (;;) {
		const next = await reader.read();
		if (next.done) break;
		chunks.push(next.value);
	}

	check(
		`${encoding} /pieces: the encoding`,
		response.headers.get("content-encoding") === encoding,
	);
	check(
		`${encoding} /pieces: the body`,
		decoded(joined(chunks)) === PIECES.join(""),
	);
}

// The browser's header gets the first of the three.
check(
	"zstd is the first choice",
	(await ask("/many", "gzip, deflate, br, zstd")).headers.get(
		"content-encoding",
	) === "zstd",
);

process.stdout.write(`${JSON.stringify(wrong)}\n`);
