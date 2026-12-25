// The response that sends a file of a storage, as `file()` sends one of
// the file system. It is here and not beside `file()`, whose entry needs a
// file system: a storage is also what a runtime without one has.
import { fileResponse, type FileResponseOptions } from "../file-response.ts";
import type { BartokRequest } from "../request.ts";
import {
	FILE,
	type BartokResponse,
	type FileBody,
	type FileSource,
} from "../response.ts";
import { safeFileName } from "./safe-file-name.ts";
import type { StoredFile } from "./stored-file.ts";

/** Options of `storedFile()`. */
export interface StoredFileOptions extends FileResponseOptions {
	/**
	 * The entity tag, with its quotes, such as `'"5d41402a"'`. By default,
	 * the file's `etag`, which a storage sets when it has one, or else a weak
	 * tag created from the file's `size` and `lastModified`.
	 */
	etag?: string;
	/**
	 * The content type. By default, the file's `type`, which is the type
	 * that the file was stored with, and `application/octet-stream` for a
	 * file without one.
	 */
	contentType?: string;
	/**
	 * Sends the file as a download, with a `Content-Disposition` header that
	 * says `attachment`. A string is the file name that the browser saves the
	 * download under. `true` uses the file's `name`, sanitized by
	 * `safeFileName()`. The header is created by `contentDisposition()`.
	 */
	download?: boolean | string;
}

/**
 * Creates a response that sends a kept file of a storage, as `file()` sends
 * a file of the file system. It works with every storage, on every runtime.
 *
 * ```ts
 * app.get("/covers/{key}", async (ctx) => {
 * 	const cover = await uploads.get(ctx.params.key);
 * 	if (!cover) return empty({ status: 404 });
 * 	return storedFile(ctx.request, cover);
 * });
 * ```
 *
 * A conditional request whose copy is still fresh (`If-None-Match`,
 * `If-Modified-Since`) gets a 304, and the content is not read. A range
 * request (`Range` with a single range) gets that part with a 206, which is
 * the only part that is read from the storage, or a 416 when the range is
 * outside of the file. A `HEAD` request gets the headers.
 *
 * The content type is the file's `type`, which the client chose when it
 * uploaded the file. The response has `x-content-type-options: nosniff`, so
 * that a browser does not guess another one. Check the type when the file is
 * uploaded, or pass `download: true`, before sending files that anybody can
 * upload: a browser runs the scripts of an HTML or SVG file that it displays.
 *
 * The body of a file from `diskStorage()` is marked as a file, as the body
 * of `file()` is, and an adapter sends it in the same way.
 *
 * @throws {TypeError} If the file is not kept. A temporary file is removed
 * when its request ends, before a response could send it.
 */
export function storedFile(
	request: Pick<BartokRequest, "method" | "headers">,
	file: StoredFile,
	options: StoredFileOptions = {},
): BartokResponse {
	if (!file.kept) {
		throw new TypeError(
			"storedFile() requires a kept file. A file from a form is removed when the request ends. Call `await file.keep()` before sending it",
		);
	}

	const response = fileResponse(
		request,
		options,
		file.size,
		file.lastModified,
		options.etag ?? file.etag,
		options.contentType ?? (file.type || "application/octet-stream"),
		options.download === true ? safeFileName(file.name) : "",
		(start, end, whole) => {
			const path = file["~path"];
			return path === undefined
				? contentOf(file, start, end, whole)
				: new StoredFileBody(file, { path, start, end, whole });
		},
	);

	// The type is what a client said when it sent the file.
	const headers = response.headers;
	if (response.status < 300 && !headers.has("x-content-type-options")) {
		headers.set("x-content-type-options", "nosniff");
	}
	return response;
}

// The bytes from `start` to `end`, both inclusive. Nothing is asked of the
// storage until the stream is read.
function contentOf(
	file: StoredFile,
	start: number,
	end: number,
	whole: boolean,
): ReadableStream<Uint8Array> {
	return whole ? file.stream() : file.slice(start, end + 1).stream();
}

// The content of a file that is in the file system, for an adapter to send
// by its path. Whatever else reads the body reads it from the storage.
class StoredFileBody implements FileBody {
	readonly [FILE]: FileSource;
	#file: StoredFile;

	constructor(file: StoredFile, source: FileSource) {
		this[FILE] = source;
		this.#file = file;
	}

	async *[Symbol.asyncIterator](): AsyncGenerator<Uint8Array, void, void> {
		const { start, end, whole } = this[FILE];
		const reader = contentOf(this.#file, start, end, whole).getReader();
		try {
			for (;;) {
				const { done, value } = await reader.read();
				if (done) return;
				yield value;
			}
		} finally {
			// For what stopped reading before the end.
			await reader.cancel().catch(() => {});
		}
	}
}
