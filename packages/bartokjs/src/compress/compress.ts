// Compression of response bodies, with Node's zlib: on Node, and on Bun and
// Deno, which have the module too. It is the zlib of each that was measured
// (2026-12-29), against the web's `CompressionStream`, which has no setting
// for a quality (its Brotli is the slowest one), nothing that flushes, so a
// piece of a body waits inside it for the next, and on Bun no thread but
// the main one.
import * as zlib from "node:zlib";
import { parseHeaderList } from "../header-value.ts";
import { chain } from "../http.ts";
import type { BaseContext } from "../request.ts";
import {
	BartokResponse,
	FILE,
	UPGRADE,
	type ResponseBody,
	type SerializedResponse,
} from "../response.ts";
import { vary } from "../vary.ts";

/** A content encoding that `compress()` can apply. */
export type CompressEncoding = "zstd" | "br" | "gzip";

export interface CompressOptions {
	/**
	 * Encodings to use, in the server's order of preference. The client's
	 * `Accept-Encoding` decides among them, and this order decides among the
	 * encodings that the client accepts equally. Zstandard is left out on a
	 * runtime whose `node:zlib` does not have it (Node before 22.15).
	 * @default ["zstd", "br", "gzip"]
	 */
	encodings?: readonly CompressEncoding[];
	/**
	 * Compression level of each encoding: 1 to 22 for Zstandard, 0 to 11 for
	 * Brotli, 1 to 9 for gzip.
	 * @default { zstd: 3, br: 4, gzip: 6 }
	 */
	levels?: { readonly [Encoding in CompressEncoding]?: number };
	/**
	 * Minimum size of a body that is compressed, in bytes. A string is
	 * measured by its length. A streamed body has no size to compare, and is
	 * compressed unless the response has a `Content-Length` below the
	 * threshold.
	 * @default 1024
	 */
	threshold?: number;
	/**
	 * How a streamed body is compressed.
	 *
	 * - `"flush"` compresses each chunk when it arrives and sends it on, so
	 *   the client receives the body piece by piece.
	 * - `"buffer"` reads the body to its end and compresses it once, which
	 *   takes less time and produces fewer bytes. For a platform that
	 *   receives the complete response before it sends anything, such as AWS
	 *   Lambda without response streaming.
	 *
	 * @default "flush"
	 */
	streams?: "flush" | "buffer";
	/**
	 * Decides whether a response is compressed, in place of the default,
	 * which is `compressible()` of the response's content type. The function
	 * is only called for a response that could be compressed: one with a
	 * body, without a `Content-Encoding`, and without `no-transform`.
	 */
	filter?: (response: SerializedResponse, ctx: BaseContext) => boolean;
}

// Text, and the formats that are text or compress like it. Not
// `text/event-stream`: a stream of events says `no-transform` itself.
const COMPRESSIBLE =
	/^(?:text\/(?!event-stream)[^;\s]+|application\/(?:json|javascript|xml|wasm|x-ndjson|x-www-form-urlencoded)|[^;\s]+\+(?:json|xml)|font\/(?:ttf|otf)|image\/(?:bmp|x-icon|vnd\.microsoft\.icon))\s*(?:;|$)/i;

/**
 * Returns whether a content type is one that `compress()` compresses by
 * default: text, JSON, JavaScript, XML, WebAssembly, the types that end in
 * `+json` or `+xml` (SVG among them), and the font and image formats that
 * are not compressed already. For a `filter` that adds to the default:
 *
 * ```ts
 * compress({
 * 	filter: (response) => {
 * 		const type = response.headers.get("content-type");
 * 		return compressible(type) || type === "application/x-protobuf";
 * 	},
 * });
 * ```
 */
export function compressible(contentType: string | null | undefined): boolean {
	return contentType != null && COMPRESSIBLE.test(contentType);
}

/**
 * Compresses the responses of the routes after it, with Zstandard, Brotli,
 * or gzip, by the request's `Accept-Encoding`:
 *
 * ```ts
 * const app = bartok()
 * 	.use(compress())
 * 	.get("/links", () => json(links));
 * ```
 *
 * It requires `node:zlib`, so it runs on Node, Bun, and Deno. Cloudflare,
 * Vercel, and Netlify compress responses themselves: an app does not need
 * it there.
 *
 * **Add `compress()` before the plugins that read the body**, such as
 * `etag()` and `cache()`. The hook that was added first runs last, so they
 * then tag and store the body before it is compressed.
 *
 * After a `cache()`, the cache requires `vary: ["accept-encoding"]`. It
 * then stores the compressed bodies, and a response from the cache is not
 * compressed again. Without the option, it stores nothing, because of the
 * `Vary` header below.
 *
 * A response is compressed when all of these hold:
 *
 * - The body is at least `threshold` bytes.
 * - The content type is compressible (`compressible()`), or `filter`
 *   returned `true`.
 * - The response has no `Content-Encoding` and no `Cache-Control:
 *   no-transform`, and its status is not 206.
 * - The request is not a `HEAD`, and the client accepts one of the
 *   encodings.
 *
 * A response that passes the first three gets `Vary: Accept-Encoding`,
 * compressed or not. A compressed response loses its `Content-Length` and
 * its `Accept-Ranges`, and a strong `ETag` becomes a weak one, because the
 * tag now names more than one sequence of bytes.
 *
 * A streamed body is compressed chunk by chunk, and each chunk is sent on
 * when it arrives (`streams`). A file is compressed as a stream.
 */
export function compress(options: CompressOptions = {}) {
	const threshold = options.threshold ?? 1024;
	const buffers = options.streams === "buffer";
	const filter = options.filter;
	const levels = options.levels ?? {};

	const coders = new Map<CompressEncoding, Coder>();
	for (const encoding of options.encodings ?? ["zstd", "br", "gzip"]) {
		const coder = CODERS[encoding]?.(levels[encoding]);
		// A name that is not one of the three, or Zstandard where zlib has
		// none.
		if (coder) coders.set(encoding, coder);
	}
	const offered = [...coders.keys()];

	// A browser sends the same header with every request.
	const chosen = new Map<string, CompressEncoding | undefined>();
	function choose(header: string): CompressEncoding | undefined {
		if (chosen.has(header)) return chosen.get(header);

		const encoding = preferred(header, offered);
		if (chosen.size < CHOICES_KEPT) chosen.set(header, encoding);
		return encoding;
	}

	return chain().afterSerialization((response, ctx) => {
		const body = response.body;
		if (body === null) return;

		// Most responses of an API end here.
		const whole = typeof body === "string" || body instanceof Uint8Array;
		if (whole && body.length < threshold) return;
		if (!whole && UPGRADE in body) return;

		const status = response.status;
		if (status === 206 || status === 204 || status === 304) return;

		const said =
			response instanceof BartokResponse
				? response.peekHeaders()
				: response.headers;
		if (said) {
			if (said.has("content-encoding")) return;

			const control = said.get("cache-control");
			if (
				control !== null &&
				/(?:^|,)\s*no-transform\s*(?:,|$)/i.test(control)
			) {
				return;
			}

			if (!whole) {
				const length = said.get("content-length");
				if (length !== null && Number(length) < threshold) return;
			}
		}

		if (
			filter
				? !filter(response, ctx)
				: !compressible(response.headers.get("content-type"))
		) {
			return;
		}

		// From here on the response depends on the header, whatever the
		// header says.
		response = vary(response, "Accept-Encoding");

		const { request } = ctx;
		const accepted = request.headers.get("accept-encoding");
		const encoding =
			accepted === null || request.method === "HEAD"
				? undefined
				: choose(accepted);
		if (encoding === undefined) return response;

		const coder = coders.get(encoding)!;

		if (whole) {
			if (body.length < SYNC_BELOW) {
				return encoded(response, coder.sync(body), encoding);
			}

			return coder
				.async(body)
				.then((compressed) => encoded(response, compressed, encoding));
		}

		if (buffers) return buffered(response, body, coder, encoding, threshold);

		return encoded(
			response,
			// A file is not waited for piece by piece, so nothing is gained by
			// flushing after each.
			streamed(body, coder, !(FILE in body)),
			encoding,
		);
	});
}

// Under this size a body is compressed where it is, which takes less time
// than handing it to another thread and back: 43 µs against 53 for 10 kB of
// JSON with gzip on Node 26. Above it the thread pool is used, which keeps
// the event loop free and compresses four bodies at once.
const SYNC_BELOW = 8 * 1024;

const CHOICES_KEPT = 64;

interface Coder {
	sync(body: string | Uint8Array): Uint8Array;
	async(body: string | Uint8Array): Promise<Uint8Array>;
	/** A stream of zlib's, and what its `flush()` is given. */
	stream(): zlib.Gzip | zlib.BrotliCompress | zlib.ZstdCompress;
	flush: number;
}

function promised(
	run: (done: (error: Error | null, result: Uint8Array) => void) => void,
): Promise<Uint8Array> {
	return new Promise((resolve, reject) => {
		run((error, result) => {
			if (error) reject(error);
			else resolve(result);
		});
	});
}

const CODERS: {
	[Encoding in CompressEncoding]: (level?: number) => Coder | undefined;
} = {
	gzip(level = 6) {
		const options = { level };
		return {
			sync: (body) => zlib.gzipSync(body, options),
			async: (body) => promised((done) => zlib.gzip(body, options, done)),
			stream: () => zlib.createGzip(options),
			flush: zlib.constants.Z_SYNC_FLUSH,
		};
	},

	br(level = 4) {
		const QUALITY = zlib.constants.BROTLI_PARAM_QUALITY;
		const SIZE = zlib.constants.BROTLI_PARAM_SIZE_HINT;
		// The size is a hint, so the length of a string is close enough.
		const sized = (body: string | Uint8Array) => ({
			params: { [QUALITY]: level, [SIZE]: body.length },
		});
		return {
			sync: (body) => zlib.brotliCompressSync(body, sized(body)),
			async: (body) =>
				promised((done) => zlib.brotliCompress(body, sized(body), done)),
			stream: () => zlib.createBrotliCompress({ params: { [QUALITY]: level } }),
			flush: zlib.constants.BROTLI_OPERATION_FLUSH,
		};
	},

	zstd(level = 3) {
		// Not in every version of Node that the package runs on.
		if (typeof zlib.zstdCompressSync !== "function") return undefined;

		const options = {
			params: { [zlib.constants.ZSTD_c_compressionLevel]: level },
		};
		return {
			sync: (body) => zlib.zstdCompressSync(body, options),
			async: (body) =>
				promised((done) => zlib.zstdCompress(body, options, done)),
			stream: () => zlib.createZstdCompress(options),
			flush: zlib.constants.ZSTD_e_flush,
		};
	},
};

// The encoding that an `Accept-Encoding` header prefers among the offered
// ones: the one with the highest quality, and among equal qualities the
// one that was offered first. RFC 9110, 12.5.3.
function preferred(
	header: string,
	offered: readonly CompressEncoding[],
): CompressEncoding | undefined {
	const qualities = new Map<string, number>();
	for (const item of parseHeaderList(header)) {
		const q = item.parameters.get("q");
		const quality = q === undefined ? 1 : Number(q);
		qualities.set(item.value, quality >= 0 && quality <= 1 ? quality : 0);
	}

	const others = qualities.get("*") ?? 0;

	let best: CompressEncoding | undefined;
	let bestQuality = 0;
	for (const encoding of offered) {
		const quality = qualities.get(encoding) ?? others;
		if (quality > bestQuality) {
			best = encoding;
			bestQuality = quality;
		}
	}

	return best;
}

// The response with a compressed body, and the headers that say so.
function encoded(
	response: SerializedResponse,
	body: ResponseBody,
	encoding: CompressEncoding,
): SerializedResponse {
	if (response instanceof BartokResponse) {
		response.body = body;
	} else {
		// One of the Fetch API is made again: its body cannot be changed.
		response = new BartokResponse(body, {
			status: response.status,
			statusText: response.statusText,
			headers: response.headers.entries(),
		});
	}

	const headers = response.headers;
	headers.set("content-encoding", encoding);
	// The length is the adapter's to say again, for a body that has one, and
	// a range of the compressed body is not what the header promised.
	headers.delete("content-length");
	headers.delete("accept-ranges");

	const tag = headers.get("etag");
	if (tag !== null && !tag.startsWith("W/")) headers.set("etag", `W/${tag}`);

	return response;
}

interface Source {
	next(): Promise<IteratorResult<Uint8Array, unknown>>;
	/** Cancels a body that will not be read further. */
	stop(): unknown;
}

// A `ReadableStream` is read by a reader: not every runtime has it as an
// async iterable.
function sourceOf(body: AsyncIterable<Uint8Array>): Source {
	if (typeof ReadableStream === "function" && body instanceof ReadableStream) {
		const reader = (body as ReadableStream<Uint8Array>).getReader();
		return {
			next: () => reader.read() as Promise<IteratorResult<Uint8Array, unknown>>,
			stop: () => reader.cancel(),
		};
	}

	const iterator = body[Symbol.asyncIterator]();
	return {
		next: () => iterator.next(),
		stop: () => iterator.return?.(),
	};
}

// A streamed body read to its end and compressed once. A body that turns
// out to be under the threshold is sent as it is.
async function buffered(
	response: SerializedResponse,
	body: AsyncIterable<Uint8Array>,
	coder: Coder,
	encoding: CompressEncoding,
	threshold: number,
): Promise<SerializedResponse> {
	const source = sourceOf(body);
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const result = await source.next();
		if (result.done) break;

		chunks.push(result.value);
		size += result.value.byteLength;
	}

	const bytes = new Uint8Array(size);
	let at = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.byteLength;
	}

	if (size < threshold) {
		if (response instanceof BartokResponse) {
			response.body = bytes;
			return response;
		}

		return new BartokResponse(bytes, {
			status: response.status,
			statusText: response.statusText,
			headers: response.headers.entries(),
		});
	}

	return encoded(
		response,
		size < SYNC_BELOW ? coder.sync(bytes) : await coder.async(bytes),
		encoding,
	);
}

// A streamed body through a stream of zlib's. With `flushes`, what a chunk
// compressed to is given before the next chunk is asked for: the body may
// take its time with that one, and a compressor holds what it was given
// until it has enough.
async function* streamed(
	body: AsyncIterable<Uint8Array>,
	coder: Coder,
	flushes: boolean,
): AsyncGenerator<Uint8Array, void, undefined> {
	const source = sourceOf(body);
	const stream = coder.stream();

	const out: Uint8Array[] = [];
	let failed = false;
	let failure: unknown;
	let ended = false;
	// What waits for the chunk that was written, and what waits for anything
	// to happen after the last one.
	let written: (() => void) | undefined;
	let woken: (() => void) | undefined;

	stream.on("data", (chunk: Uint8Array) => {
		out.push(chunk);
		woken?.();
	});
	stream.on("end", () => {
		ended = true;
		woken?.();
	});
	stream.on("error", (error) => {
		failed = true;
		failure = error;
		written?.();
		woken?.();
	});

	let read = false;
	try {
		for (;;) {
			const result = await source.next();
			if (result.done) break;

			const chunk = result.value;
			if (chunk.byteLength === 0) continue;

			await new Promise<void>((resolve) => {
				written = resolve;
				if (flushes) {
					stream.write(chunk);
					stream.flush(coder.flush, resolve);
				} else {
					stream.write(chunk, () => resolve());
				}
			});
			if (failed) throw failure;

			// Node gives what was flushed before it says that it flushed. A
			// runtime that says so first is waited for once.
			if (flushes && out.length === 0) {
				await new Promise((resolve) => setImmediate(resolve));
				if (failed) throw failure;
			}

			while (out.length > 0) yield out.shift()!;
		}
		read = true;

		stream.end();
		for (;;) {
			while (out.length > 0) yield out.shift()!;
			if (failed) throw failure;
			if (ended) return;

			await new Promise<void>((resolve) => {
				woken = resolve;
			});
		}
	} finally {
		// For a client that left, and for a body or a compressor that failed:
		// the body hears that it is not read further.
		if (!read) {
			try {
				await source.stop();
			} catch {
				// What a body throws when it is told to stop tells nothing more.
			}
		}
		stream.destroy();
	}
}
