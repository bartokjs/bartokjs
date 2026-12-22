import type { BartokRequest } from "../request.ts";
import {
	MultipartError,
	multipartBoundary,
	parseHeaderValue,
	readMultipart,
	type MultipartOptions,
	type MultipartPart,
} from "./multipart.ts";

/** One part of a `multipart/form-data` body: a field or a file of a form. */
export interface FormDataPart extends MultipartPart {
	/** The name of the form's control. */
	readonly name: string;
	/**
	 * The name of the file as the client sent it, or `undefined` for a part
	 * that is not a file. It is not made safe in any way: it can have a path
	 * in it, and anything else.
	 *
	 * It is read in the ways that clients write it, where the name of a
	 * field is read in the one way of the standard: `%22` for a quote, as
	 * browsers write it; a backslash before a quote or before another
	 * backslash, as Go and Ruby write them; and a `filename*` beside the
	 * `filename`, as .NET writes it, which is then the name. So another
	 * reader of the same bytes may have another name for the file, and never
	 * another field or a field for a file.
	 *
	 * A file input that was left empty is sent too, as a part with the file
	 * name `""` and no content.
	 */
	readonly filename: string | undefined;
	/** The content type of the part as the client sent it, if it sent one. */
	readonly contentType: string | undefined;
}

/**
 * Reads a request's body as `multipart/form-data`: gives the fields and the
 * files of a form one by one, as they come, in the order that the client
 * sent them, which for a browser is the order of the form's controls.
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
 * A part is to be read before the next one is asked for: what is left of
 * its body then is skipped. Nothing is kept in memory but the headers of
 * the part at hand, and nothing is limited but their size, and the size of
 * the whole body if `maxSize` is given: how many parts, how large a field
 * or a file, and which types are for the caller to say, which sees them all.
 *
 * @throws {MultipartError} With the code `contentType` if the request does
 * not say that it has such a body. While reading: `malformed`, `truncated`.
 * @throws {RangeError} While reading, for what is over a limit.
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
				"A part of the form has no Content-Disposition header that names its field, or one that can be read in more than one way",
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
