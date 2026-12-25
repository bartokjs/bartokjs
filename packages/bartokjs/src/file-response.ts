// The response for a file, whatever the file is in: what `file()` answers
// for a path and `storedFile()` for a file of a storage. Nothing here asks
// a file system, so that the second runs where there is none.
import { contentDisposition } from "./content-disposition.ts";
import { httpDate, unchanged } from "./etag/conditional.ts";
import type { HeadersInit } from "./headers.ts";
import type { BartokRequest } from "./request.ts";
import { BartokResponse, type ResponseBody } from "./response.ts";

/** Options that `file()` and `storedFile()` share. */
export interface FileResponseOptions {
	/** The entity tag, with its quotes, such as `'"5d41402a"'`. */
	etag?: string;
	/** The content type. */
	contentType?: string;
	/**
	 * Additional response headers, such as `cache-control`. A 416 response
	 * does not get them.
	 */
	headers?: HeadersInit;
	/**
	 * Sends the file as a download, with a `Content-Disposition` header that
	 * says `attachment`. A string is the file name that the browser saves the
	 * download under, and `true` uses the file's own name. The header is
	 * created by `contentDisposition()`.
	 */
	download?: boolean | string;
}

/**
 * Creates the response for a file of a known size: a 304 for a copy that is
 * still fresh, a 206 or a 416 for a range, and the whole file otherwise.
 *
 * @param etag The entity tag. Without one, the response has a weak tag
 * created from the size and the time of the last change.
 * @param type The content type, unless the options' headers have one.
 * @param name The file's own name, for `download: true`.
 * @param bodyOf Creates the body for the bytes from `start` to `end`, both
 * inclusive. Not called for a response without a body.
 */
export function fileResponse(
	request: Pick<BartokRequest, "method" | "headers">,
	options: FileResponseOptions,
	size: number,
	lastModified: Date | number | undefined,
	etag: string | undefined,
	type: string,
	name: string,
	bodyOf: (start: number, end: number, whole: boolean) => ResponseBody,
): BartokResponse {
	// HTTP dates have whole seconds.
	const modified =
		lastModified === undefined
			? undefined
			: Math.floor(Number(lastModified) / 1000) * 1000;
	if (etag === undefined && lastModified !== undefined) {
		etag = `W/"${size.toString(16)}-${Math.floor(Number(lastModified)).toString(16)}"`;
	}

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
		body = bodyOf(start, end, status === 200);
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
		headers.set("content-type", type);
	}
	const download = options.download;
	if (download !== undefined && download !== false) {
		headers.set(
			"content-disposition",
			contentDisposition(download === true ? name : download),
		);
	}
	headers.set("content-length", String(length));
	if (status === 206) {
		headers.set("content-range", `bytes ${start}-${end}/${size}`);
	}
	return response;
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
