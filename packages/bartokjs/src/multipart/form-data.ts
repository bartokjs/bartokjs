import type { BartokRequest } from "../request.ts";
import {
	MultipartError,
	multipartBoundary,
	parseHeaderValue,
	readMultipart,
	type MultipartOptions,
	type MultipartPart,
} from "./multipart.ts";

/** A part of a `multipart/form-data` body: a form's field or file. */
export interface FormDataPart extends MultipartPart {
	/** The form control's name. */
	readonly name: string;
	/**
	 * The file name that the client sent, or `undefined` for a part that is
	 * not a file. The name is not sanitized. It can contain a path, or
	 * anything else.
	 *
	 * The file name is decoded in each of the ways that clients encode it.
	 * A field's name is only decoded in the standard way, with `%22` for a
	 * quote, as browsers write it. A file name can also have a backslash
	 * before a quote or before another backslash, as Go and Ruby write them,
	 * or a `filename*` next to the `filename`, as .NET writes it. When both
	 * are present, the `filename*` is the name. So another parser of the same
	 * bytes can read a different file name. It never reads a different
	 * field, or a field where this parser reads a file.
	 *
	 * An empty file input is also sent, as a part with the file name `""`
	 * and no content.
	 */
	readonly filename: string | undefined;
	/**
	 * The part's content type as the client sent it, or `undefined` if the
	 * client sent none.
	 */
	readonly contentType: string | undefined;
}

/**
 * Reads a request's `multipart/form-data` body, and yields the form's
 * fields and files one by one, as they arrive. They come in the order that
 * the client sent them. A browser sends them in the order of the form's
 * controls.
 *
 * ```ts
 * const fields: Record<string, string> = {};
 * for await (const part of readFormData(ctx.request)) {
 * 	if (part.filename === undefined) {
 * 		fields[part.name] = await part.text(65536);
 * 	} else {
 * 		await writeFile(pathFor(fields.project, part.name), part.stream);
 * 	}
 * }
 * ```
 *
 * Read a part before requesting the next one. When the next part is
 * requested, the rest of the current part's body is skipped. Only the
 * current part's headers are kept in memory. The only limits are on their
 * size, and on the whole body's size if `maxSize` is given. The caller sees
 * every part, and enforces the limits on the number of parts, on the size
 * of a field or a file, and on the content types.
 *
 * @throws {MultipartError} With the code `contentType` if the request's
 * content type is not `multipart/form-data` with a boundary. While reading,
 * with the code `malformed` or `truncated`.
 * @throws {RangeError} While reading, if a part's headers or the body
 * exceed a limit.
 */
export function readFormData(
	request: BartokRequest,
	options?: MultipartOptions,
): AsyncIterableIterator<FormDataPart> {
	const boundary = multipartBoundary(
		request.headers.get("content-type"),
		"form-data",
	);
	if (boundary === undefined) {
		throw new MultipartError(
			"contentType",
			"The request's content type is not multipart/form-data with a boundary",
		);
	}

	const parts = readMultipart(request.stream, boundary, options);

	return {
		[Symbol.asyncIterator]() {
			return this;
		},
		async next() {
			const result = await parts.next();
			if (result.done) return result;

			try {
				return { done: false, value: new FormPart(result.value) };
			} catch (error) {
				await parts.return!();
				throw error;
			}
		},
		async return() {
			await parts.return!();
			return { done: true, value: undefined };
		},
	};
}

class FormPart implements FormDataPart {
	readonly name: string;
	readonly filename: string | undefined;
	readonly contentType: string | undefined;
	#part: MultipartPart;

	constructor(part: MultipartPart) {
		const disposition = part.headers.get("content-disposition");
		// Strictly: what decides whether a part is a field or a file, and
		// which, must not be open to two readings. Another reader of the same
		// bytes (a proxy, a scanner, the storage behind this) takes the last
		// of two names where this would take the first, and reads a backslash
		// before a quote as an escape. A header that comes twice arrives here
		// as one, joined with a comma, and is refused with these.
		//
		// What a file is called is another matter: nothing is to rely on
		// it, and clients write it in more ways than the standard has. So
		// its text alone is read more freely, below.
		let parsed =
			disposition === undefined
				? undefined
				: parseHeaderValue(disposition, true);
		let name = parsed?.parameters.get("name");
		let filename = parsed?.parameters.get("filename");

		if (parsed) {
			// Go, Ruby and some of Python write a backslash as two. Where
			// every backslash of a file name is one of a pair, it is taken
			// for that: a name from a browser with two in a row is rarer.
			if (
				filename !== undefined &&
				filename.includes("\\\\") &&
				!filename.replaceAll("\\\\", "").includes("\\")
			) {
				filename = filename.replaceAll("\\\\", "\\");
			}
		} else if (disposition !== undefined && disposition.includes('\\"')) {
			// It cannot be read as the standard reads it. Go, Ruby and old
			// curl write a quote as a backslash and a quote, and then it can.
			// Taken only where that changes what the file is called and
			// nothing else: the field, and that it is a file, are what a
			// reader without escapes makes of the same header.
			const escaped = parseHeaderValue(
				disposition.replace(/\\([\\"])/g, (_, character: string) =>
					character === '"' ? "\0q" : "\0b",
				),
				true,
			);
			const plain = parseHeaderValue(disposition);
			const field = plain.parameters.get("name");
			const marked = escaped?.parameters.get("filename");
			if (
				escaped &&
				marked !== undefined &&
				field !== undefined &&
				plain.parameters.has("filename") &&
				escaped.parameters.get("name")?.replaceAll("\0b", "\\\\") === field &&
				escaped.parameters.has("filename*") ===
					plain.parameters.has("filename*")
			) {
				parsed = escaped;
				name = field;
				filename = marked.replace(/\0([qb])/g, (_, mark: string) =>
					mark === "q" ? '"' : "\\",
				);
			}
		}

		// The name of RFC 8187, which a form is not to have (RFC 7578) and
		// which .NET writes beside the other for every file. With the other
		// it is the name, as where the two come from has it (RFC 6266).
		// Alone it is refused: a file to some readers and a field to others.
		const extended = parsed?.parameters.get("filename*");
		const decoded =
			extended === undefined || filename === undefined
				? undefined
				: decodeExtended(extended);
		if (
			parsed?.value !== "form-data" ||
			name === undefined ||
			(extended !== undefined && decoded === undefined)
		) {
			throw new MultipartError(
				"malformed",
				"A part of the form has no Content-Disposition header with a field name, or has an ambiguous one",
			);
		}

		this.#part = part;
		this.name = unescape(name);
		this.filename =
			decoded ?? (filename === undefined ? undefined : unescape(filename));
		this.contentType = part.headers.get("content-type");
	}

	get headers(): ReadonlyMap<string, string> {
		return this.#part.headers;
	}

	get bodyUsed(): boolean {
		return this.#part.bodyUsed;
	}

	get stream(): AsyncIterable<Uint8Array> {
		return this.#part.stream;
	}

	bytes(maxSize: number): Promise<Uint8Array> {
		return this.#part.bytes(maxSize);
	}

	text(maxSize: number): Promise<string> {
		return this.#part.text(maxSize);
	}
}

// A value of RFC 8187, `UTF-8''na%C3%AFve.txt`, or nothing for one that is
// not that: another charset, a `%` that is not followed by two digits, bytes
// that are not UTF-8.
function decodeExtended(value: string): string | undefined {
	const charset = value.indexOf("'");
	const language = value.indexOf("'", charset + 1);
	if (
		language === -1 ||
		value.slice(0, charset).toLowerCase() !== "utf-8" ||
		// What stands for an escape that was read, of which it has none.
		value.includes("\0")
	) {
		return undefined;
	}

	try {
		return decodeURIComponent(value.slice(language + 1));
	} catch {
		return undefined;
	}
}

// The three characters that a browser escapes in a name and in a file name,
// which the Fetch standard has a reader turn back. A name with `%22`
// written out in it cannot be told from one with a quote.
function unescape(value: string): string {
	return value.includes("%")
		? value.replace(/%(22|0A|0D)/gi, (_, code: string) =>
				code === "22" ? '"' : code.toUpperCase() === "0A" ? "\n" : "\r",
			)
		: value;
}
