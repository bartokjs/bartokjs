import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { httpDate, unchanged } from "../etag/conditional.ts";
import type { HeadersInit } from "../headers.ts";
import type { BartokRequest } from "../request.ts";
import {
	BartokResponse,
	FILE,
	type FileBody,
	type FileSource,
	type ResponseBody,
} from "../response.ts";

/** Options of `file()`. */
export interface FileOptions {
	/**
	 * The file's size in bytes. With `size`, `file()` does not query the
	 * file system, and returns the response directly instead of a promise.
	 * Without `lastModified` or `etag` next to it, the response has neither
	 * `etag` nor `last-modified`, so a cached copy cannot be revalidated.
	 */
	size?: number;
	/**
	 * The time of the file's last change, as a `Date` or in milliseconds
	 * since the epoch.
	 */
	lastModified?: Date | number;
	/**
	 * The entity tag, with its quotes, such as `'"5d41402a"'`. By default, a
	 * weak tag created from the size and the time of the last change.
	 */
	etag?: string;
	/**
	 * The content type. By default, it is derived from the file extension,
	 * and is `application/octet-stream` for an unknown extension.
	 */
	contentType?: string;
	/**
	 * Additional response headers, such as `cache-control`. A 416 response
	 * does not get them.
	 */
	headers?: HeadersInit;
}

/**
 * Creates a response that sends a file. The body is a stream that is marked
 * as a file, and the file is only opened when the body is first read. An
 * adapter sends the file in the most efficient way that its runtime has,
 * which on Bun is a `Bun.file`. A hook that reads the body reads it like
 * any other stream.
 *
 * ```ts
 * app.get("/robots.txt", (ctx) => file(ctx.request, "public/robots.txt"));
 * ```
 *
 * It responds as a file server does. A conditional request whose copy is
 * still fresh (`If-None-Match`, `If-Modified-Since`) gets a 304 without the
 * file. A range request (`Range` with a single range) gets that part with a
 * 206, or a 416 when the range is outside of the file. A `HEAD` request
 * gets the headers, and the file is not opened.
 *
 * The path is used as it is. A value from the request must not become part
 * of it without validation. Without `size`, a missing file rejects with the
 * file system's error, and a path that is not a file rejects with an
 * `Error`.
 */
export function file(
	request: Pick<BartokRequest, "method" | "headers">,
	path: string,
	options: FileOptions & { size: number },
): BartokResponse;
export function file(
	request: Pick<BartokRequest, "method" | "headers">,
	path: string,
	options?: FileOptions,
): Promise<BartokResponse>;
export function file(
	request: Pick<BartokRequest, "method" | "headers">,
	path: string,
	options: FileOptions = {},
): BartokResponse | Promise<BartokResponse> {
	if (options.size !== undefined) {
		return respond(request, path, options, options.size, options.lastModified);
	}

	return stat(path).then((stats) => {
		if (!stats.isFile()) throw new Error(`Not a file: ${path}`);
		return respond(
			request,
			path,
			options,
			stats.size,
			options.lastModified ?? stats.mtimeMs,
		);
	});
}

function respond(
	request: Pick<BartokRequest, "method" | "headers">,
	path: string,
	options: FileOptions,
	size: number,
	lastModified: Date | number | undefined,
): BartokResponse {
	// HTTP dates have whole seconds.
	const modified =
		lastModified === undefined
			? undefined
			: Math.floor(Number(lastModified) / 1000) * 1000;
	const etag =
		options.etag ??
		(lastModified === undefined
			? undefined
			: `W/"${size.toString(16)}-${Math.floor(Number(lastModified)).toString(16)}"`);

	const asked = request.headers;
	const method = request.method;
	const reading = method === "GET" || method === "HEAD";
	let status: 200 | 206 | 304 | 416 = 200;
	let start = 0;
	let end = size - 1;

	if (reading) {
		if (unchanged(asked, etag, modified)) status = 304;

		const range = status === 200 ? asked.get("range") : null;
		if (range !== null && sameAsBefore(asked.get("if-range"), etag, modified)) {
			const part = parseRange(range, size);
			if (part === false) {
				status = 416;
			} else if (part) {
				status = 206;
				[start, end] = part;
			}
		}
	}

	const length = end - start + 1;
	let body: ResponseBody = null;
	if (status < 300 && method !== "HEAD" && length > 0) {
		body = new FileStream(path, start, end, status === 200);
	}

	const response = new BartokResponse(body, {
		status,
		// What is said of the file is not said of the answer that it has no
		// such part: a `cache-control` that lets the file be kept for a year
		// would let that answer be kept for one.
		headers: status === 416 ? undefined : options.headers,
	});
	const headers = response.headers;
	if (etag !== undefined) headers.set("etag", etag);
	if (modified !== undefined) {
		headers.set("last-modified", new Date(modified).toUTCString());
	}
	if (status === 304) return response;

	headers.set("accept-ranges", "bytes");
	if (status === 416) {
		headers.set("content-range", `bytes */${size}`);
		return response;
	}

	if (!headers.has("content-type")) {
		headers.set("content-type", options.contentType ?? contentTypeOf(path));
	}
	headers.set("content-length", String(length));
	if (status === 206) {
		headers.set("content-range", `bytes ${start}-${end}/${size}`);
	}
	return response;
}

// The file as a stream that is opened when it is first read, and closed
// when the reading stops. A response is not always sent (a hook may put
// another in its place), and a file that was opened for it would stay open,
// or fail with nobody to tell.
//
// The response has said how many bytes come, by the size that the file had
// or was said to have. So a file that has grown since is read no further
// than that, and one that ends before it is an error: who sends the body
// must not end it as if it were whole.
class FileStream implements FileBody {
	readonly [FILE]: FileSource;

	constructor(path: string, start: number, end: number, whole: boolean) {
		this[FILE] = { path, start, end, whole };
	}

	async *[Symbol.asyncIterator](): AsyncGenerator<Uint8Array, void, void> {
		const { path, start, end } = this[FILE];
		const stream = createReadStream(path, { start, end });
		yield* stream as AsyncIterable<Uint8Array>;

		const length = end - start + 1;
		if (stream.bytesRead !== length) {
			throw new Error(
				`The file ended before all ${length} bytes of its response were read: ${path}`,
			);
		}
	}
}

// Whether the file is still what the request has a part of, as `If-Range`
// says it: by a tag that is not weak, or by the date.
function sameAsBefore(
	condition: string | null,
	etag: string | undefined,
	modified: number | undefined,
): boolean {
	if (condition === null) return true;
	const value = condition.trim();
	if (value.startsWith('"')) return value === etag;
	if (value.startsWith("W/")) return false;
	return modified !== undefined && httpDate(value) === modified;
}

// The first and the last byte that a `Range` header asks for. `false` when
// the file has no such part, nothing when the header is to be ignored: for
// more than one range, which is answered with the whole file, and for what
// is no range.
function parseRange(
	header: string,
	size: number,
): [start: number, end: number] | false | undefined {
	const found = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
	if (!found) return undefined;
	const [, first, last] = found;

	if (first === "") {
		if (last === "") return undefined;
		// The last so many bytes.
		const count = Number(last);
		if (count === 0 || size === 0) return false;
		return [Math.max(0, size - count), size - 1];
	}

	const start = Number(first);
	if (start >= size) return false;
	const end = last === "" ? size - 1 : Math.min(Number(last), size - 1);
	return end < start ? undefined : [start, end];
}

const TEXT = ";charset=UTF-8";

// The usual types of what a web server sends. Not every type there is:
// `contentType` says the rest.
const TYPES: Record<string, string> = {
	html: `text/html${TEXT}`,
	htm: `text/html${TEXT}`,
	css: `text/css${TEXT}`,
	js: `text/javascript${TEXT}`,
	mjs: `text/javascript${TEXT}`,
	json: "application/json",
	map: "application/json",
	webmanifest: "application/manifest+json",
	txt: `text/plain${TEXT}`,
	md: `text/markdown${TEXT}`,
	csv: `text/csv${TEXT}`,
	xml: "application/xml",
	svg: "image/svg+xml",
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	avif: "image/avif",
	ico: "image/x-icon",
	woff: "font/woff",
	woff2: "font/woff2",
	ttf: "font/ttf",
	otf: "font/otf",
	mp3: "audio/mpeg",
	ogg: "audio/ogg",
	wav: "audio/wav",
	mp4: "video/mp4",
	webm: "video/webm",
	pdf: "application/pdf",
	zip: "application/zip",
	gz: "application/gzip",
	wasm: "application/wasm",
};

/**
 * Returns the content type for a file's extension, for the types that web
 * servers commonly send, and `application/octet-stream` for the others.
 */
export function contentTypeOf(path: string): string {
	const dot = path.lastIndexOf(".");
	const extension = dot === -1 ? "" : path.slice(dot + 1).toLowerCase();
	// Its own: `constructor` is the end of a name too, and the table is an
	// object.
	return Object.hasOwn(TYPES, extension)
		? TYPES[extension]!
		: "application/octet-stream";
}
