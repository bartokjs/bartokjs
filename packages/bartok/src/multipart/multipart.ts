import { createSearch, type CreateSearch, type Search } from "./search.ts";

// A reader of multipart bodies (RFC 2046, section 5.1): it is given the
// bytes as they come and a boundary, and gives the parts one by one. It
// knows nothing of forms: `readFormData` is built on it.
//
// What is searched for is the delimiter as a whole, `CRLF--boundary`. A
// boundary has no CR in it, so a delimiter has one, at its start. That keeps
// the search simple: only a CR can start a match, and when a match that was
// begun fails, no other one can have begun inside it.

export interface MultipartOptions {
	/**
	 * The largest headers of one part to accept, in bytes. They are what the
	 * reader keeps of a part by itself: a body is handed on as it comes. The
	 * default is 8 KiB. A whole number above 0: what is kept has a limit,
	 * and `0` does not say that there is none, as it does for `maxSize`.
	 */
	maxHeaderSize?: number;
	/**
	 * The largest input to accept, in bytes, with everything in it: the
	 * bodies that are read, those that are skipped, and what is between
	 * them. `0`, the default, is no limit.
	 */
	maxSize?: number;
}

/** One part of a multipart body. */
export interface MultipartPart {
	/**
	 * The headers of the part, with their names in lower case. A header that
	 * comes more than once has its values joined with a comma.
	 */
	readonly headers: ReadonlyMap<string, string>;

	/** Whether the body of the part has been read. */
	readonly bodyUsed: boolean;

	/**
	 * The body as a stream of byte chunks. A chunk can be a view of what the
	 * input gave: copy what is kept and changed.
	 *
	 * Reading it fails with a `TypeError` once the reader has gone on to the
	 * next part, also for a read that had begun.
	 */
	readonly stream: AsyncIterable<Uint8Array>;

	/**
	 * Reads the whole body into a byte array.
	 *
	 * @param maxSize The largest body to accept, in bytes. `0` means no limit.
	 * @throws {TypeError} If the body has already been read, or the reader
	 * has gone on to the next part: also when it does while this waits.
	 * @throws {RangeError} If the body is larger than `maxSize`. The parts
	 * that follow can still be read.
	 */
	bytes(maxSize: number): Promise<Uint8Array>;

	/**
	 * Reads the whole body and decodes it as UTF-8.
	 *
	 * @param maxSize The largest body to accept, in bytes. `0` means no limit.
	 * @throws {TypeError} If the body has already been read, or the reader
	 * has gone on to the next part.
	 * @throws {RangeError} If the body is larger than `maxSize`. The parts
	 * that follow can still be read.
	 */
	text(maxSize: number): Promise<string>;
}

/**
 * What a multipart body is refused with:
 *
 * - `contentType`: the content type is not the one that was asked for, or
 *   it has no usable boundary.
 * - `malformed`: the body does not follow the format.
 * - `truncated`: the body ends before its closing delimiter, as an upload
 *   that was cut off does.
 *
 * A limit that is exceeded is a `RangeError`, as it is for a request's body.
 */
export class MultipartError extends Error {
	readonly code: "contentType" | "malformed" | "truncated";

	constructor(code: MultipartError["code"], message: string) {
		super(message);
		this.name = "MultipartError";
		this.code = code;
	}
}

/**
 * Reads a multipart body: gives its parts one by one, as they come.
 *
 * ```ts
 * for await (const part of readMultipart(stream, boundary)) {
 * 	console.log(part.headers.get("content-type"), await part.text(65536));
 * }
 * ```
 *
 * A part is to be read before the next one is asked for: what is left of
 * its body then is skipped, and the part cannot be read any more. So the
 * memory that is used does not grow with the body, unless the caller keeps
 * what it reads. A read that is still going when the next part is asked
 * for, because nothing waited for it, fails with a `TypeError` and does
 * not end as if the body were whole.
 *
 * The input is read to its end, also after the closing delimiter, unless
 * the loop is left early.
 *
 * @param input The bytes of the body.
 * @param boundary The boundary, as the `boundary` parameter of the content
 * type has it. `multipartBoundary` gets it from a header.
 * @throws {TypeError} For what cannot be a boundary.
 */
export function readMultipart(
	input: AsyncIterable<Uint8Array>,
	boundary: string,
	options: MultipartOptions = {},
): AsyncIterableIterator<MultipartPart> {
	if (!BOUNDARY.test(boundary)) {
		throw new TypeError(
			`Not a multipart boundary: ${JSON.stringify(boundary)}`,
		);
	}

	return new Reader(input, boundary, options, createSearch);
}

/**
 * `readMultipart` with the search that it is given, for the tests to try
 * each one with.
 */
export function readMultipartWith(
	search: CreateSearch,
	input: AsyncIterable<Uint8Array>,
	boundary: string,
	options: MultipartOptions = {},
): AsyncIterableIterator<MultipartPart> {
	return new Reader(input, boundary, options, search);
}

// RFC 2046: 1 to 70 characters of a small set, and no space at the end.
const BOUNDARY = /^[0-9A-Za-z'()+_,\-./:=? ]{0,69}[0-9A-Za-z'()+_,\-./:=?]$/;

const DEFAULT_MAX_HEADER_SIZE = 8 * 1024;

const EMPTY = new Uint8Array(0);

const CR = 13;
const LF = 10;
const DASH = 45;
const SPACE = 32;
const TAB = 9;

// Where the reader is on the line of a delimiter and in the headers after
// it.
const AFTER_BOUNDARY = 0;
const AFTER_DASH = 1;
const PADDING = 2;
const AFTER_CR = 3;
const HEADERS = 4;

// The `RangeError` for a whole body over `maxSize`, for what is to tell it
// from the other limits. Not exported from the package.
export class BodyLimitError extends RangeError {}

class Reader implements AsyncIterableIterator<MultipartPart> {
	#input: AsyncIterator<Uint8Array>;
	#delimiter: Uint8Array;
	// Finds a delimiter that is whole in a chunk.
	#find: Search;
	#maxHeaderSize: number;
	#maxSize: number;
	#total = 0;

	// What the input gave last, and how far it has been looked at.
	#chunk: Uint8Array = EMPTY;
	#pos = 0;

	// How many bytes of the delimiter the chunks before ended with: they are
	// held back until the next chunk tells whether they are one. The input
	// starts as if a CRLF came before it, so that the first delimiter, which
	// has none of its own, is found like the others. So does a body: a
	// delimiter straight after the headers of a part has the CRLF of the
	// empty line for its own, and the part has no body (RFC 2046).
	#held = 2;
	// How many of those bytes were not in the input, and are no part of a
	// body if what follows is no delimiter.
	#lent = 2;
	// The delimiter was found, behind bytes that were given first.
	#atDelimiter = false;

	// Where the reader is behind a delimiter, kept here because a chunk can
	// end anywhere.
	#state = AFTER_BOUNDARY;
	#headerBuffer: Uint8Array | undefined;
	#headerLength = 0;
	#lineStart = 0;

	// What is before the first delimiter is skipped like a body that nobody
	// read.
	#skipping = true;
	#done = false;
	// The part whose body is being read, until the delimiter after it.
	#current: Part | undefined;
	// The input is being asked for more of a part's body. The input is asked
	// by one at a time, so `next()` waits for this before it goes on.
	#filling: Promise<void> | undefined;

	constructor(
		input: AsyncIterable<Uint8Array>,
		boundary: string,
		options: MultipartOptions,
		search: CreateSearch,
	) {
		this.#input = input[Symbol.asyncIterator]();
		const maxHeaderSize = options.maxHeaderSize ?? DEFAULT_MAX_HEADER_SIZE;
		if (!(Number.isInteger(maxHeaderSize) && maxHeaderSize > 0)) {
			// Not left to the first part, which a limit of 0 would refuse
			// as too large, with every part after it.
			throw new TypeError(
				`maxHeaderSize has to be a whole number above 0, not ${maxHeaderSize}: the headers of a part are kept, so there is no reading them without a limit`,
			);
		}
		this.#maxHeaderSize = maxHeaderSize;
		this.#maxSize = options.maxSize ?? 0;

		this.#delimiter = new TextEncoder().encode(`\r\n--${boundary}`);
		this.#find = search(this.#delimiter);
	}

	[Symbol.asyncIterator](): this {
		return this;
	}

	// Nothing here waits unless the input has to be asked for more, so a
	// body of many small parts in one chunk costs one promise for each.
	async next(): Promise<IteratorResult<MultipartPart, undefined>> {
		if (this.#done) return { done: true, value: undefined };

		try {
			if (this.#current) {
				this.#current = undefined;
				this.#skipping = true;
			}

			// A read of the part that nothing waited for. What the input gives
			// it is skipped here with the rest of that body, and the read fails
			// when it asks for its next bytes. If the input fails, this does
			// too.
			if (this.#filling) await this.#filling;

			while (this.#skipping) {
				const piece = this.#piece();
				if (piece === null) this.#skipping = false;
				else if (piece === undefined) await this.#need();
			}

			let headers;
			while ((headers = this.#headers()) === undefined) await this.#need();

			if (headers === null) {
				this.#done = true;
				// What follows the closing delimiter says nothing.
				while (await this.#more());
				return { done: true, value: undefined };
			}

			const part = new Part(this, headers);
			this.#current = part;
			return { done: false, value: part };
		} catch (error) {
			await this.#stop();
			throw error;
		}
	}

	async return(): Promise<IteratorResult<MultipartPart, undefined>> {
		await this.#stop();
		return { done: true, value: undefined };
	}

	async #stop(): Promise<void> {
		if (this.#done) return;
		this.#done = true;
		this.#current = undefined;
		try {
			await this.#input.return?.();
		} catch {
			// The input is given up: how it ends does not matter.
		}
	}

	// The next chunk of the input, or `false` at its end.
	async #more(): Promise<boolean> {
		for (;;) {
			const { done, value } = await this.#input.next();
			if (done) return false;
			if (value.length === 0) continue;

			this.#total += value.length;
			if (this.#maxSize && this.#total > this.#maxSize) {
				throw new BodyLimitError(
					`The multipart body is larger than ${this.#maxSize} bytes`,
				);
			}

			this.#chunk = value;
			this.#pos = 0;
			return true;
		}
	}

	// The next chunk, for what cannot end here.
	async #need(): Promise<void> {
		if (!(await this.#more())) {
			throw new MultipartError(
				"truncated",
				"The multipart body ends before its closing delimiter",
			);
		}
	}

	// The next bytes of the body that is being read, `null` at the delimiter
	// that ends it, or `undefined` when the chunk has no more to say.
	#piece(): Uint8Array | null | undefined {
		if (this.#atDelimiter) {
			this.#atDelimiter = false;
			return null;
		}

		const chunk = this.#chunk;
		const length = chunk.length;
		const pos = this.#pos;
		if (pos >= length) return undefined;

		const delimiter = this.#delimiter;
		const size = delimiter.length;

		const held = this.#held;
		if (held > 0) {
			// Does the chunk go on as the delimiter does?
			let matched = held;
			let i = pos;
			while (matched < size && i < length && chunk[i] === delimiter[matched]) {
				matched++;
				i++;
			}

			if (matched === size) {
				this.#held = 0;
				this.#lent = 0;
				this.#pos = i;
				return null;
			}

			if (i === length) {
				this.#held = matched;
				this.#pos = i;
				return undefined;
			}

			// It does not, so what was held back is a part of the body, but for
			// what was lent. The chunk is looked at again from where it was: no
			// delimiter can start in what matched, which has no CR in it.
			const lent = this.#lent;
			this.#held = 0;
			this.#lent = 0;
			if (held > lent) return delimiter.slice(lent, held);
		}

		// A delimiter that is whole in the chunk.
		const limit = length - size;
		const found = pos <= limit ? this.#find(chunk, pos) : -1;
		if (found !== -1) {
			this.#pos = found + size;
			if (found === pos) return null;
			this.#atDelimiter = true;
			return chunk.subarray(pos, found);
		}

		// One that the chunk may end in the middle of. It starts at the last
		// CR of the chunk, if anywhere: none follows a delimiter's first byte.
		const tail = limit + 1 > pos ? limit + 1 : pos;
		for (let cr = length - 1; cr >= tail; cr--) {
			if (chunk[cr] !== CR) continue;

			let matched = 1;
			let k = cr + 1;
			while (k < length && chunk[k] === delimiter[matched]) {
				matched++;
				k++;
			}

			if (k === length) {
				this.#held = matched;
				this.#pos = length;
				return cr === pos ? undefined : chunk.subarray(pos, cr);
			}
			break;
		}

		this.#pos = length;
		return pos === 0 ? chunk : chunk.subarray(pos);
	}

	// Reads the rest of the line of a delimiter and the headers of the part
	// that follows: `null` when the delimiter was the closing one, and
	// `undefined` when the chunk ends before the headers do.
	#headers(): Map<string, string> | null | undefined {
		const max = this.#maxHeaderSize;
		const buffer = (this.#headerBuffer ??= new Uint8Array(max));
		const chunk = this.#chunk;
		const end = chunk.length;
		let pos = this.#pos;
		let state = this.#state;
		let length = this.#headerLength;

		// The usual case, without a copy: nothing but a CRLF follows the
		// boundary, and the headers are whole in the chunk.
		if (
			state === AFTER_BOUNDARY &&
			chunk[pos] === CR &&
			chunk[pos + 1] === LF
		) {
			const start = pos + 2;
			let line = start;
			for (;;) {
				const lf = chunk.indexOf(LF, line);
				if (lf === -1) break;

				// An empty line ends the headers.
				if (lf === line + 1 && chunk[line] === CR) {
					if (lf + 1 - start > max) {
						throw new RangeError(
							`The headers of a part are larger than ${max} bytes`,
						);
					}

					this.#pos = lf + 1;
					this.#held = 2;
					this.#lent = 2;
					return parseHeaders(chunk.subarray(start, line));
				}

				line = lf + 1;
			}
		}

		while (pos < end) {
			const byte = chunk[pos++]!;

			if (state === HEADERS) {
				if (length === max) {
					throw new RangeError(
						`The headers of a part are larger than ${max} bytes`,
					);
				}

				buffer[length++] = byte;
				if (byte === LF && length >= 2 && buffer[length - 2] === CR) {
					// An empty line ends the headers.
					if (length - 2 === this.#lineStart) {
						this.#pos = pos;
						this.#state = AFTER_BOUNDARY;
						this.#headerLength = 0;
						this.#lineStart = 0;
						this.#held = 2;
						this.#lent = 2;
						return parseHeaders(buffer.subarray(0, length - 2));
					}
					this.#lineStart = length;
				}
			} else if (state === AFTER_BOUNDARY && byte === DASH) {
				state = AFTER_DASH;
			} else if (state === AFTER_DASH && byte === DASH) {
				this.#pos = pos;
				return null;
			} else if (
				(state === AFTER_BOUNDARY || state === PADDING) &&
				(byte === SPACE || byte === TAB)
			) {
				state = PADDING;
			} else if (
				(state === AFTER_BOUNDARY || state === PADDING) &&
				byte === CR
			) {
				state = AFTER_CR;
			} else if (state === AFTER_CR && byte === LF) {
				state = HEADERS;
			} else {
				throw new MultipartError(
					"malformed",
					"A multipart delimiter is followed by what does not belong there",
				);
			}
		}

		this.#pos = pos;
		this.#state = state;
		this.#headerLength = length;
		return undefined;
	}

	/**
	 * For a part: the next bytes of its body, `null` at its end, or
	 * `undefined` when `fill()` has to be waited for first.
	 *
	 * It throws for a part that the reader has left behind. A part does not
	 * ask again after the end of its body, so this is a read that was begun
	 * and is still going: it must not end as if the body were whole.
	 */
	take(part: Part): Uint8Array | null | undefined {
		if (this.#current !== part) {
			throw new TypeError(
				"The body of a part cannot be read on after the next part was asked for, or the reader was left: wait for the read first",
			);
		}

		const piece = this.#piece();
		if (piece === null) this.#current = undefined;
		return piece;
	}

	/** Asks the input for more of the body of a part. */
	async fill(): Promise<void> {
		const filling = this.#need();
		this.#filling = filling;
		try {
			await filling;
		} catch (error) {
			await this.#stop();
			throw error;
		} finally {
			this.#filling = undefined;
		}
	}

	/** Whether the body of this part can still be read from. */
	has(part: Part): boolean {
		return this.#current === part;
	}
}

const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

class Part implements MultipartPart {
	readonly headers: ReadonlyMap<string, string>;
	#reader: Reader;
	#used = false;

	constructor(reader: Reader, headers: ReadonlyMap<string, string>) {
		this.#reader = reader;
		this.headers = headers;
	}

	get bodyUsed(): boolean {
		return this.#used;
	}

	#use(): void {
		if (this.#used) throw new TypeError("Body already used");
		if (!this.#reader.has(this)) {
			throw new TypeError(
				"The body of a part cannot be read after the next part was asked for",
			);
		}

		this.#used = true;
	}

	get stream(): AsyncIterable<Uint8Array> {
		return {
			[Symbol.asyncIterator]: () => {
				this.#use();
				const reader = this.#reader;
				let ended = false;

				return {
					next: async (): Promise<IteratorResult<Uint8Array, undefined>> => {
						while (!ended) {
							const piece = reader.take(this);
							if (piece === undefined) await reader.fill();
							else if (piece === null) ended = true;
							else return { done: false, value: piece };
						}

						return { done: true, value: undefined };
					},
					// What is left is skipped when the next part is asked for.
					return: (): Promise<IteratorResult<Uint8Array, undefined>> => {
						ended = true;
						return Promise.resolve({ done: true, value: undefined });
					},
				};
			},
		};
	}

	async bytes(maxSize: number): Promise<Uint8Array> {
		this.#use();

		const reader = this.#reader;
		let first: Uint8Array | undefined;
		let pieces: Uint8Array[] | undefined;
		let size = 0;

		for (;;) {
			const piece = reader.take(this);
			if (piece === null) break;
			if (piece === undefined) {
				await reader.fill();
				continue;
			}

			size += piece.length;
			if (maxSize && size > maxSize) {
				throw new RangeError(`The part is larger than ${maxSize} bytes`);
			}

			if (first === undefined) first = piece;
			else (pieces ??= [first]).push(piece);
		}

		if (pieces === undefined) return first ?? EMPTY;

		const bytes = new Uint8Array(size);
		let offset = 0;
		for (const piece of pieces) {
			bytes.set(piece, offset);
			offset += piece.length;
		}

		return bytes;
	}

	async text(maxSize: number): Promise<string> {
		return decoder.decode(await this.bytes(maxSize));
	}
}

// The characters of a header's name: those of a token of RFC 9110.
const TOKEN = new Uint8Array(128);
for (const char of "!#$%&'*+-.^_`|~0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ") {
	TOKEN[char.charCodeAt(0)] = 1;
}

// The headers of a part from their bytes, in which every line ends with
// CRLF.
function parseHeaders(bytes: Uint8Array): Map<string, string> {
	const headers = new Map<string, string>();
	if (bytes.length === 0) return headers;

	// Names and file names are in UTF-8 in practice.
	const text = decoder.decode(bytes);
	const size = text.length;
	let allowed = !text.includes("\0");

	for (let start = 0; start < size;) {
		// A CR or an LF alone does not belong.
		const end = text.indexOf("\r", start);
		if (end === -1 || text.indexOf("\n", start) !== end + 1) allowed = false;
		if (!allowed) {
			throw new MultipartError(
				"malformed",
				"The headers of a part of the multipart body have a character that is not allowed",
			);
		}

		// A line that goes on from the one before (it starts with a space),
		// which MIME allows and no browser sends, is refused here too.
		const colon = text.indexOf(":", start);
		let named = colon > start && colon < end;
		for (let i = start; named && i < colon; i++) {
			named = TOKEN[text.charCodeAt(i)] === 1;
		}
		if (!named) {
			throw new MultipartError(
				"malformed",
				"A part of the multipart body has a line that is not a header",
			);
		}

		let from = colon + 1;
		let to = end;
		while (from < to && isBlank(text.charCodeAt(from))) from++;
		while (to > from && isBlank(text.charCodeAt(to - 1))) to--;

		const key = text.slice(start, colon).toLowerCase();
		const value = text.slice(from, to);
		const before = headers.get(key);
		headers.set(key, before === undefined ? value : `${before}, ${value}`);

		start = end + 2;
	}

	return headers;
}

const isBlank = (code: number) => code === SPACE || code === TAB;

/** A header's value with parameters, such as a content type, taken apart. */
export interface ParsedHeaderValue {
	/** What is before the first `;`, in lower case. */
	value: string;
	/** The parameters, with their names in lower case. The first one wins. */
	parameters: Map<string, string>;
}

/**
 * Takes apart a header's value that has parameters: `Content-Type` and
 * `Content-Disposition`.
 *
 * A value in quotes ends at the next quote, as the Fetch standard reads the
 * names of a form: a backslash escapes nothing.
 *
 * It takes what it can of a value that is not well formed. With `strict`
 * it gives `undefined` for one that another reader could take apart in
 * another way: a parameter that comes twice, text between a closing quote
 * and the next `;`, a quote in a value that does not start with one, a
 * quote that is not closed, and what is between two `;` without a `=`.
 */
export function parseHeaderValue(
	header: string,
	strict?: false,
): ParsedHeaderValue;
export function parseHeaderValue(
	header: string,
	strict: boolean,
): ParsedHeaderValue | undefined;
export function parseHeaderValue(
	header: string,
	strict = false,
): ParsedHeaderValue | undefined {
	const parameters = new Map<string, string>();
	const first = header.indexOf(";");
	const value = (first === -1 ? header : header.slice(0, first))
		.trim()
		.toLowerCase();

	let i = first === -1 ? header.length : first + 1;
	while (i < header.length) {
		const equals = header.indexOf("=", i);
		if (equals === -1) {
			// Blanks after the last `;` say nothing.
			if (strict && header.slice(i).trim() !== "") return undefined;
			break;
		}

		const name = header.slice(i, equals).trim().toLowerCase();
		// The `=` belongs to a later parameter.
		if (strict && name.includes(";")) return undefined;
		let parameter: string;

		if (header[equals + 1] === '"') {
			const close = header.indexOf('"', equals + 2);
			if (close === -1) {
				if (strict) return undefined;
				break;
			}
			parameter = header.slice(equals + 2, close);
			const next = header.indexOf(";", close + 1);
			const end = next === -1 ? header.length : next;
			if (strict && header.slice(close + 1, end).trim() !== "") {
				return undefined;
			}
			i = end + 1;
		} else {
			const next = header.indexOf(";", equals + 1);
			const end = next === -1 ? header.length : next;
			parameter = header.slice(equals + 1, end).trim();
			if (strict && parameter.includes('"')) return undefined;
			i = end + 1;
		}

		if (name === "") continue;
		if (!parameters.has(name)) parameters.set(name, parameter);
		else if (strict) return undefined;
	}

	return { value, parameters };
}

/**
 * The boundary that a content type gives for a multipart body, or
 * `undefined` when it is not multipart, or not of the subtype that is asked
 * for, or has no boundary that can be one.
 *
 * @param contentType The value of the `Content-Type` header.
 * @param subtype The subtype to accept, such as `"form-data"`. Any, when it
 * is left out.
 */
export function multipartBoundary(
	contentType: string | null | undefined,
	subtype?: string,
): string | undefined {
	if (!contentType) return undefined;

	const { value, parameters } = parseHeaderValue(contentType);
	if (subtype === undefined) {
		if (!value.startsWith("multipart/")) return undefined;
	} else if (value !== `multipart/${subtype}`) {
		return undefined;
	}

	const boundary = parameters.get("boundary");
	return boundary !== undefined && BOUNDARY.test(boundary)
		? boundary
		: undefined;
}
