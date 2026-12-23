import { bodyParser, isResponse, type UnreadBody } from "../body-parser.ts";
import type { Awaitable } from "../composer.ts";
import { contentTypeCheck } from "../content-type.ts";
import { fail, type BuiltinErrors } from "../errors.ts";
import type { Chain } from "../http.ts";
import type { BartokRequest, BaseContext } from "../request.ts";
import {
	check,
	type SchemaMismatchResponse,
	type StandardSchema,
} from "../schema.ts";
import type { FormTypes, TakesBody } from "../takes.ts";
import { readFormData, type FormDataPart } from "./form-data.ts";
import type { FileStorage } from "./file-storage.ts";
import {
	BodyLimitError,
	MultipartError,
	parseHeaderValue,
} from "./multipart.ts";
import { StoredFile } from "./stored-file.ts";

/** A file of a form as it comes, for an {@link UploadHandler}. */
export interface FileUpload extends FormDataPart {
	/** The name of the file as the client sent it. Not made safe. */
	readonly filename: string;
}

/**
 * Says what becomes of a file of a form while it comes: it reads the file,
 * from `file.stream` for one that is to go somewhere as it comes, and
 * returns what is to be in the form for it.
 *
 * - A `File`, which is a `StoredFile` for one that was stored. Such a
 *   file is temporary: it is removed when the request is done, unless
 *   `keep()` was called on it by then.
 * - A string, such as the key that it was stored under. Nothing is known of
 *   what it names, so nothing removes that.
 * - Nothing, for a file that is not wanted: it is skipped, unread. This is
 *   the answer for a file in a field that is not expected, which would
 *   otherwise be stored for every request that sends one.
 *
 * The form has the fields and the files that came before this one. The file
 * cannot be read any more once the handler has returned: a read that is
 * still going then fails with a `TypeError`, so the handler waits for what
 * reads the file before it returns. A file over
 * `maxFileSize` fails while it is read, with a `FormDataLimitError`, and
 * what the handler had begun to store is for it to take away.
 */
export type UploadHandler = (
	file: FileUpload,
	form: FormData,
) => Awaitable<File | string | undefined | void>;

/**
 * The limits hold while the body is read. `0` is no limit.
 *
 * A form that is `application/x-www-form-urlencoded` has no parts to tell
 * apart while it comes, and is read whole: `maxSize` and `maxParts` are the
 * limits that hold for it.
 */
export interface FormDataOptions {
	/**
	 * The content types that are taken, of the two that a form has. The
	 * default is both. A form of the other one is refused as a body that is
	 * no form is.
	 *
	 * A form that is `application/x-www-form-urlencoded` has no files, so
	 * `files`, `storage` and `upload` are not taken with that type alone.
	 */
	contentTypes?: readonly FormContentType[];
	/**
	 * The largest body, in bytes, with all that is in it: also a file that
	 * is skipped. The default is 1 MiB for a form that is not multipart,
	 * which is held in memory whole. For one that is multipart there is none
	 * by default: the other limits say how much of it is kept.
	 */
	maxSize?: number;
	/**
	 * The fields that may have files. A file in another field is skipped,
	 * unread: it is not in the form, not stored and not counted as a file.
	 * Without it a file is taken in any field, which lets a client have a
	 * file stored for every request by sending it in a field that nobody
	 * looks at: so a `storage` is not taken without it.
	 */
	files?: readonly string[];
	/**
	 * Where the files go, each as it comes: the form has a `StoredFile` for
	 * each, which is temporary until `keep()` is called on it. Without it,
	 * and without `upload`, a file is read into memory, as a plain `File`.
	 *
	 * **It is given with `files`**, and a `TypeError` is thrown without:
	 * what is stored is what was asked for by name. A form whose fields with
	 * files are not known beforehand has an `upload` handler.
	 */
	storage?: FileStorage;
	/**
	 * What becomes of a file, for what `storage` does not say: it is given
	 * each file as it comes. It is given in place of `storage`, and not
	 * with it.
	 */
	upload?: UploadHandler;
	/** The largest file, in bytes. The default is 4 MiB. */
	maxFileSize?: number;
	/** How many files at most. The default is 16. */
	maxFiles?: number;
	/** The largest value of a field, in bytes. The default is 64 KiB. */
	maxFieldSize?: number;
	/**
	 * The largest sum of the values of all fields, in bytes, and of what is
	 * kept beside them: the names of the fields and of the files. The
	 * default is 1 MiB.
	 */
	maxFieldsSize?: number;
	/**
	 * How many fields and files at most. The default is 1024. For a form
	 * that is not multipart, how many pairs of a name and a value.
	 */
	maxParts?: number;
}

const DEFAULT_MAX_URL_ENCODED_SIZE = 1024 * 1024;
const DEFAULT_MAX_FILE_SIZE = 4 * 1024 * 1024;
const DEFAULT_MAX_FILES = 16;
const DEFAULT_MAX_FIELD_SIZE = 64 * 1024;
const DEFAULT_MAX_FIELDS_SIZE = 1024 * 1024;
const DEFAULT_MAX_PARTS = 1024;

// The options that cannot be meant. The plugin asks when it is made, so
// that a program finds out when it starts and not at its first form.
function refuseOptions(options: FormDataOptions): void {
	const { storage, upload, files, contentTypes } = options;

	if (contentTypes) {
		if (contentTypes.length === 0) {
			throw new TypeError(
				"parseFormData(): `contentTypes` is empty. Omit the option to accept both of a form's content types",
			);
		}

		for (const type of contentTypes) {
			if (!ACCEPTED.includes(type)) {
				throw new TypeError(
					`parseFormData(): "${type}" is not a form's content type. \`contentTypes\` takes "multipart/form-data" and "application/x-www-form-urlencoded"`,
				);
			}
		}

		if (!contentTypes.includes(MULTIPART) && (storage || upload || files)) {
			throw new TypeError(
				"parseFormData(): `files`, `storage`, and `upload` require `multipart/form-data` in `contentTypes`. A form that is `application/x-www-form-urlencoded` has no files",
			);
		}
	}

	if (!storage) return;

	if (upload) {
		throw new TypeError(
			"parseFormData(): `storage` and `upload` cannot be used together. An upload handler stores a file itself: `storage.store(file.stream, { name: file.filename })`",
		);
	}

	if (!files) {
		throw new TypeError(
			'parseFormData(): `storage` requires `files`. List the fields that can have a file, as in `files: ["cover"]`: a file in any other field is skipped and not stored. If the fields with files are not known in advance, use `upload` instead of `storage`',
		);
	}
}

/** A limit of {@link FormDataOptions} that a form is over. */
export class FormDataLimitError extends RangeError {
	/** The option that says the limit, or `maxHeaderSize` of the reader. */
	readonly limit:
		| "maxSize"
		| "maxFileSize"
		| "maxFiles"
		| "maxFieldSize"
		| "maxFieldsSize"
		| "maxParts"
		| "maxHeaderSize";
	/** What the limit is. */
	readonly max: number;

	constructor(limit: FormDataLimitError["limit"], max: number) {
		super(`The form exceeds the ${limit} limit of ${max}`);
		this.name = "FormDataLimitError";
		this.limit = limit;
		this.max = max;
	}
}

/** The content types of a form. */
export type FormContentType = keyof FormTypes;

const MULTIPART = "multipart/form-data";
const URL_ENCODED = "application/x-www-form-urlencoded";
const ACCEPTED: readonly string[] = [MULTIPART, URL_ENCODED];

const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

/** What {@link collectFormData} gives. */
export interface CollectedFormData {
	form: FormData;
	/**
	 * Removes every `StoredFile` that an upload handler returned and that
	 * was not kept by then. **It is the caller's to call**, when the request
	 * is done, however it ends. A second call does nothing.
	 *
	 * It tries them all, and then throws what a removal threw: the error, or
	 * an `AggregateError` of them when there are several.
	 */
	cleanup(): Promise<void>;
}

/**
 * Reads the form that a request has as its body into a `FormData`: one
 * that is `multipart/form-data`, with or without files, or one that is
 * `application/x-www-form-urlencoded`.
 *
 * **Use `parseFormData` unless you know why not.** That is this as a plugin,
 * and it does what this leaves to the caller: the stored files of a form
 * are temporary, and `cleanup()` is what removes the ones that were not
 * kept. A caller that does not call it, on every way out, leaves a file
 * behind for each upload that nobody kept: when validation refuses the form,
 * when the code after it throws, and when a file came in a field that
 * nobody looks at.
 *
 * The limits hold while the body is read, so a file that is too large is
 * refused when it passes the limit, and not after it was stored. When the
 * form fails while it is read, by a limit or because the body ends early,
 * the files that were stored by then are removed here, but for one that its
 * upload handler kept, and there is nothing to clean up. The error of the form is thrown without waiting for that:
 * the removals are given to `request.waitUntil()`, and what one of them
 * throws is reported as that reports it.
 *
 * @throws {MultipartError} For a body that is not a form or not a whole one.
 * @throws {FormDataLimitError} For a form over a limit.
 */
export async function collectFormData(
	request: BartokRequest,
	options: FormDataOptions = {},
): Promise<CollectedFormData> {
	const {
		upload,
		storage,
		files: fileFields,
		maxFileSize = DEFAULT_MAX_FILE_SIZE,
		maxFiles = DEFAULT_MAX_FILES,
		maxFieldSize = DEFAULT_MAX_FIELD_SIZE,
		maxFieldsSize = DEFAULT_MAX_FIELDS_SIZE,
		maxParts = DEFAULT_MAX_PARTS,
	} = options;

	refuseOptions(options);

	const form = new FormData();

	const { value: type } = parseHeaderValue(
		request.headers.get("content-type") ?? "",
	);

	const taken = options.contentTypes;

	if (type === URL_ENCODED && (!taken || taken.includes(URL_ENCODED))) {
		// It is read whole, so the limits of a field and of a file have
		// nothing to hold: the size of the whole is its limit, and the number
		// of its pairs.
		const maxSize = options.maxSize ?? DEFAULT_MAX_URL_ENCODED_SIZE;
		let text;
		try {
			text = await request.text(maxSize);
		} catch (error) {
			if (error instanceof RangeError) {
				throw new FormDataLimitError("maxSize", maxSize);
			}
			throw error;
		}

		// The pairs are counted before they are parsed, and not after: on
		// Node 24 and 26 `URLSearchParams` takes seconds for a megabyte of
		// pairs without a `=` (6.4 s for "a&a&…", against 10 ms on Node 22):
		// nodejs/node#67652. With a thousand pairs no body of that size takes
		// long.
		if (maxParts) {
			let pairs = 0;
			let start = 0;
			for (;;) {
				const end = text.indexOf("&", start);
				// What is between two `&` with nothing in it is no pair.
				if ((end === -1 ? text.length : end) > start && ++pairs > maxParts) {
					throw new FormDataLimitError("maxParts", maxParts);
				}
				if (end === -1) break;
				start = end + 1;
			}
		}

		for (const [name, value] of new URLSearchParams(text)) {
			form.append(name, value);
		}

		return { form, cleanup: () => Promise.resolve() };
	}

	if (taken && !taken.includes(MULTIPART)) {
		throw new MultipartError(
			"contentType",
			"The request's content type is not application/x-www-form-urlencoded",
		);
	}

	// This refuses another content type, before it reads.
	const maxSize = options.maxSize ?? 0;
	const parts = readFormData(request, { maxSize });

	let stored: StoredFile[] = [];
	let count = 0;
	let files = 0;
	let fieldsSize = 0;

	try {
		for (;;) {
			let next;
			try {
				next = await parts.next();
			} catch (error) {
				// The reader's own limit: the headers of a part.
				if (error instanceof RangeError && !(error instanceof BodyLimitError)) {
					throw new FormDataLimitError("maxHeaderSize", 8 * 1024);
				}
				throw error;
			}

			if (next.done) break;
			const part = next.value;

			if (maxParts && ++count > maxParts) {
				throw new FormDataLimitError("maxParts", maxParts);
			}

			// What a part is called is kept as its value is, and can be as
			// large as the headers of a part: a thousand names are megabytes.
			fieldsSize += part.name.length + (part.filename?.length ?? 0);
			if (maxFieldsSize && fieldsSize > maxFieldsSize) {
				throw new FormDataLimitError("maxFieldsSize", maxFieldsSize);
			}

			if (part.filename === undefined) {
				const bytes = await limited(part, maxFieldSize, "maxFieldSize");
				fieldsSize += bytes.length;
				if (maxFieldsSize && fieldsSize > maxFieldsSize) {
					throw new FormDataLimitError("maxFieldsSize", maxFieldsSize);
				}

				form.append(part.name, decoder.decode(bytes));
				continue;
			}

			// A file where none is expected is passed over, unread.
			if (fileFields && !fileFields.includes(part.name)) continue;

			// A file input that was left empty is sent as a file without a
			// name and without content, and is one in the form too, as it is
			// in a form that the platform reads. It is no upload.
			//
			// With content it is a file like any other, which a script can
			// send (`new File([…], "")`): counted before it is read, and
			// given to the upload handler. So the body is started, to see.
			let file = part;
			if (part.filename === "") {
				const body = part.stream[Symbol.asyncIterator]();
				let first = await body.next();
				while (!first.done && first.value.length === 0) {
					first = await body.next();
				}

				if (first.done) {
					form.append(part.name, memoryFile(part, new Uint8Array(0)));
					continue;
				}

				file = new StartedPart(part, first.value, body);
			}

			if (maxFiles && ++files > maxFiles) {
				throw new FormDataLimitError("maxFiles", maxFiles);
			}

			if (storage) {
				// What the storage throws is the stream's own error when that
				// failed, so a file over its limit is still that.
				const result = await storage.store(
					new LimitedUpload(file, maxFileSize).stream,
					// The type that a file in memory has, when none was said.
					{ name: part.filename, type: part.contentType ?? "text/plain" },
				);
				stored.push(result);
				form.append(part.name, result);
				continue;
			}

			if (!upload) {
				const bytes = await limited(file, maxFileSize, "maxFileSize");
				form.append(part.name, memoryFile(part, bytes));
				continue;
			}

			const result = await upload(new LimitedUpload(file, maxFileSize), form);
			if (result === undefined) continue;

			if (result instanceof StoredFile) stored.push(result);
			form.append(part.name, result);
		}
	} catch (error) {
		await parts.return!();
		// The error of the form is the answer, and is not kept waiting. What
		// a removal throws could not change it, and is reported. A file that
		// its upload handler kept stays, as it does when the form is whole.
		const unkept = stored.filter((file) => !file.kept);
		if (unkept.length > 0) request.waitUntil(removeAll(unkept));
		// Wherever the whole body passed its limit: between parts, in a
		// field, or in a file that a handler was reading.
		if (error instanceof BodyLimitError) {
			throw new FormDataLimitError("maxSize", maxSize);
		}
		throw error;
	}

	return {
		form,
		cleanup() {
			const unkept = stored.filter((file) => !file.kept);
			stored = [];
			return removeAll(unkept);
		},
	};
}

// Removes them all, also when some fail, and then throws what those threw:
// the error, or all of them in one.
async function removeAll(files: StoredFile[]): Promise<void> {
	const results = await Promise.allSettled(files.map((file) => file.remove()));
	const errors = results.flatMap((result) =>
		result.status === "rejected" ? [result.reason as unknown] : [],
	);

	if (errors.length === 1) throw errors[0];
	if (errors.length > 1) {
		throw new AggregateError(
			errors,
			"Stored files of a form could not be removed",
		);
	}
}

// A file that is in memory. A part that does not say its type is text, by
// the standard.
function memoryFile(part: FormDataPart, bytes: Uint8Array): File {
	return new File([bytes as Uint8Array<ArrayBuffer>], part.filename!, {
		type: part.contentType ?? "text/plain",
	});
}

// The body of a part under one of the limits.
async function limited(
	part: FormDataPart,
	max: number,
	limit: FormDataLimitError["limit"],
): Promise<Uint8Array> {
	try {
		return await part.bytes(max);
	} catch (error) {
		if (error instanceof RangeError && !(error instanceof BodyLimitError)) {
			throw new FormDataLimitError(limit, max);
		}
		throw error;
	}
}

// A part whose body was started, to see whether it has one. What was read
// is given first.
class StartedPart implements FormDataPart {
	readonly name: string;
	readonly filename: string | undefined;
	readonly contentType: string | undefined;
	readonly headers: ReadonlyMap<string, string>;
	#first: Uint8Array;
	#rest: AsyncIterator<Uint8Array>;
	#used = false;

	constructor(
		part: FormDataPart,
		first: Uint8Array,
		rest: AsyncIterator<Uint8Array>,
	) {
		this.name = part.name;
		this.filename = part.filename;
		this.contentType = part.contentType;
		this.headers = part.headers;
		this.#first = first;
		this.#rest = rest;
	}

	get bodyUsed(): boolean {
		return this.#used;
	}

	get stream(): AsyncIterable<Uint8Array> {
		return {
			[Symbol.asyncIterator]: () => {
				if (this.#used) throw new TypeError("Body already used");
				this.#used = true;

				let first: Uint8Array | undefined = this.#first;
				const rest = this.#rest;
				return {
					next(): Promise<IteratorResult<Uint8Array, undefined>> {
						if (first === undefined) {
							return rest.next() as Promise<
								IteratorResult<Uint8Array, undefined>
							>;
						}

						const value = first;
						first = undefined;
						return Promise.resolve({ done: false, value });
					},
					return: () =>
						rest.return!() as Promise<IteratorResult<Uint8Array, undefined>>,
				};
			},
		};
	}

	async bytes(maxSize: number): Promise<Uint8Array> {
		const pieces: Uint8Array[] = [];
		let size = 0;
		for await (const piece of this.stream) {
			size += piece.length;
			if (maxSize && size > maxSize) {
				throw new RangeError(`The part is larger than ${maxSize} bytes`);
			}
			pieces.push(piece);
		}

		if (pieces.length === 1) return pieces[0]!;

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

// A file for an upload handler: the part, whose body fails when it passes
// the largest size of a file.
class LimitedUpload implements FileUpload {
	#part: FormDataPart;
	#max: number;

	constructor(part: FormDataPart, max: number) {
		this.#part = part;
		this.#max = max;
	}

	get name(): string {
		return this.#part.name;
	}

	get filename(): string {
		return this.#part.filename!;
	}

	get contentType(): string | undefined {
		return this.#part.contentType;
	}

	get headers(): ReadonlyMap<string, string> {
		return this.#part.headers;
	}

	get bodyUsed(): boolean {
		return this.#part.bodyUsed;
	}

	get stream(): AsyncIterable<Uint8Array> {
		const inner = this.#part.stream;
		const max = this.#max;
		if (!max) return inner;

		return {
			[Symbol.asyncIterator]() {
				const iterator = inner[Symbol.asyncIterator]();
				let size = 0;

				return {
					async next() {
						const result = await iterator.next();
						if (!result.done) {
							size += result.value.length;
							if (size > max) throw new FormDataLimitError("maxFileSize", max);
						}
						return result;
					},
					return: () => iterator.return!(),
				};
			},
		};
	}

	async bytes(maxSize: number): Promise<Uint8Array> {
		const own = this.#max;
		// The stricter of the caller's limit and the form's.
		if (!own || (maxSize && maxSize < own)) return this.#part.bytes(maxSize);
		return limited(this.#part, own, "maxFileSize");
	}

	async text(maxSize: number): Promise<string> {
		return decoder.decode(await this.bytes(maxSize));
	}
}

/**
 * What {@link parseFormData} answers with when it cannot give a form: the
 * body is not a form or not a whole one (400), it is over a limit (413), or
 * its content type is not that of a form (415). An error map can say what
 * these look like.
 */
export type ParseFormDataError = BuiltinErrors[
	"invalidFormData" | "payloadTooLarge" | "unsupportedMediaType"];

/** The options of {@link parseFormData}: those of a form, and a schema. */
export interface ParseFormDataOptions<
	Schema extends StandardSchema<any, any> | undefined =
		StandardSchema<any, any> | undefined,
	Types extends readonly FormContentType[] = readonly FormContentType[],
> extends FormDataOptions {
	contentTypes?: Types;
	/**
	 * A schema to check the form against. **It is given the `FormData`**, so
	 * it is one that takes a form: of a library that validates forms, or one
	 * of your own. What it gives back is put in the context in place of the
	 * form, with the schema's type. A form that does not fit is answered
	 * with a 422, and the files that were stored for it are removed.
	 */
	schema?: Schema;
}

/**
 * Reads the form that a request has as its body and puts it in the context
 * as `body`, a `FormData`: what a library that validates forms takes.
 *
 * ```ts
 * app.post("/articles", parseFormData(), (ctx) => {
 * 	const title = ctx.body.get("title");
 * 	const cover = ctx.body.get("cover"); // a File
 * 	...
 * });
 * ```
 *
 * It takes `multipart/form-data` and `application/x-www-form-urlencoded`.
 * A multipart body is read as it comes, and the limits of the options hold
 * while it is: see {@link FormDataOptions}. One that is not is read whole,
 * and `maxSize` and `maxParts` are the limits that hold for it.
 *
 * Files are read into memory unless `storage` says where they go:
 *
 * ```ts
 * parseFormData({
 * 	files: ["cover"],
 * 	storage: diskStorage({ directory: "./uploads" }),
 * 	maxFileSize: 100 * 1024 * 1024,
 * });
 * ```
 *
 * `files` says which fields may have one, and a file in another field is
 * skipped, unread. `upload` is for what a storage does not say: a function
 * that is given each file as it comes.
 *
 * A `StoredFile`, which a storage gives, is temporary: it is removed
 * when the run of the chain is done (in `onCleanup`), however that ends,
 * unless `keep()` was called on it. So a file is not left behind when the
 * form is refused later, when the handler throws, or when nobody looks at
 * the field that it came in. A file that is not kept cannot be read once
 * the handler has returned: not by a response that streams it either.
 *
 * The response does not wait for the removals: they are given to
 * `request.waitUntil()`, and what one of them throws is reported as that
 * reports it.
 *
 * With a schema, as the only argument or as the option `schema`, the form
 * is checked against it, and what comes out is what the schema gives back:
 *
 * ```ts
 * app.post("/articles", parseFormData(NewArticleForm), (ctx) =>
 * 	json(create(ctx.body)),
 * );
 * ```
 *
 * The schema is given the `FormData` itself. Making an object of a form
 * (which fields are numbers, which come more than once, what an empty one
 * means) is left to it.
 *
 * When it cannot give a form, it answers with the errors `invalidFormData`
 * (400), `payloadTooLarge` (413) or `unsupportedMediaType` (415), and for
 * a form that does not fit its schema with `schemaMismatch` (422). What an
 * upload handler throws is not caught.
 *
 * A route with this parser has what it takes in its type, for a typed
 * client: a `FormData`, which is sent as `multipart/form-data`, or a
 * `URLSearchParams`, which is sent as `application/x-www-form-urlencoded`.
 *
 * `collectFormData(request, options)` is the same without the plugin, and
 * leaves the cleanup to the caller.
 */
export function parseFormData<Schema extends StandardSchema<any, any>>(
	schema: Schema,
): Chain<
	{ body: SchemaOutput<Schema> } & TakesBody<FormTypes>,
	UnreadBody,
	ParseFormDataError | SchemaMismatchResponse
>;
export function parseFormData<
	Schema extends StandardSchema<any, any>,
	const Types extends readonly FormContentType[] = readonly FormContentType[],
>(
	options: ParseFormDataOptions<Schema, Types> & { schema: Schema },
): Chain<
	{ body: SchemaOutput<Schema> } & TakesBody<Pick<FormTypes, Types[number]>>,
	UnreadBody,
	ParseFormDataError | SchemaMismatchResponse
>;
export function parseFormData<
	const Types extends readonly FormContentType[] = readonly FormContentType[],
>(
	options?: ParseFormDataOptions<undefined, Types>,
): Chain<
	{ body: FormData } & TakesBody<Pick<FormTypes, Types[number]>>,
	UnreadBody,
	ParseFormDataError
>;
export function parseFormData(
	given: ParseFormDataOptions | StandardSchema<any, any> = {},
): Chain<any, UnreadBody, any> {
	const options: ParseFormDataOptions =
		"~standard" in given ? { schema: given } : given;
	const { schema } = options;
	refuseOptions(options);
	// Without a storage or an upload handler no file is stored, and nothing
	// is to be cleaned up.
	const stores = Boolean(options.storage || options.upload);

	// What a 415 names is given by `parseBody()`, which has other parsers
	// beside this one.
	const types: readonly string[] = options.contentTypes ?? ACCEPTED;

	const read = (ctx: BaseContext, accepted = types) =>
		collectFormData(ctx.request, options).then(
			({ form, cleanup }) => {
				const onCleanup = () => ctx.request.waitUntil(cleanup());
				const given = (value: unknown) =>
					stores ? { value, onCleanup } : { value };

				if (!schema) return given(form);

				// A form that its schema refuses goes no further, so nothing
				// would clean up after it.
				const settled = (value: unknown) => {
					if (!isResponse(value)) return given(value);
					if (stores) onCleanup();
					return value;
				};

				const thrown = (error: unknown): never => {
					if (stores) onCleanup();
					throw error;
				};

				let checked;
				try {
					checked = check(ctx, "body", schema, form);
				} catch (error) {
					return thrown(error);
				}

				return typeof (checked as PromiseLike<unknown> | undefined)?.then ===
					"function"
					? (checked as PromiseLike<unknown>).then(settled, thrown)
					: settled(checked);
			},
			(error: unknown) => {
				if (error instanceof FormDataLimitError) {
					return fail(ctx, "payloadTooLarge", 413, {
						maxSize: error.max,
						limit: error.limit,
					});
				}

				if (error instanceof MultipartError) {
					return error.code === "contentType"
						? fail(ctx, "unsupportedMediaType", 415, { accepted })
						: fail(ctx, "invalidFormData", 400, { reason: error.code });
				}

				throw error;
			},
		);

	return bodyParser(read, {
		contentTypes: types,
		accepts: options.contentTypes ? contentTypeCheck(types) : acceptsForm,
		schema,
		wraps: true,
		failsWith: {
			unsupportedMediaType: 415,
			invalidFormData: 400,
			payloadTooLarge: 413,
		},
	});
}

const acceptsForm = contentTypeCheck(ACCEPTED);

type SchemaOutput<Schema> =
	Schema extends StandardSchema<any, infer Output> ? Output : never;
