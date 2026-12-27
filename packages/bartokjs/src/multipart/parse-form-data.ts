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

/** A form's file as it arrives, which an {@link UploadHandler} receives. */
export interface FileUpload extends FormDataPart {
	/** The file name that the client sent. It is not sanitized. */
	readonly filename: string;
}

/**
 * A function that handles each file of a form as it arrives. It reads the
 * file, from `file.stream` to store it as it arrives, and returns the
 * form's value for the file:
 *
 * - A `File`, which is a `StoredFile` for a stored file. A `StoredFile` is
 *   temporary. It is removed when the request ends, unless `keep()` was
 *   called on it by then.
 * - A string, such as the key that the file was stored under. The string
 *   goes into the form as it is, and nothing is ever removed for it.
 * - Nothing, to reject the file, which is then skipped without being read.
 *   Return nothing for a file in an unexpected field. Otherwise, such a
 *   file is stored for every request that sends one.
 *
 * The `form` has the fields and the files that came before this file. The
 * file can no longer be read once the handler has returned. A read that is
 * still in progress then fails with a `TypeError`, so the handler must
 * await its reads before it returns. A file over `maxFileSize` fails while
 * it is read, with a `FormDataLimitError`. The handler must remove the part
 * of the file that it had already stored.
 */
export type UploadHandler = (
	file: FileUpload,
	form: FormData,
) => Awaitable<File | string | undefined | void>;

/**
 * Options of `parseFormData()` and `collectFormData()`. The limits are
 * enforced while the body is read. A limit of `0` disables that limit.
 *
 * An `application/x-www-form-urlencoded` form cannot be split into parts as
 * it arrives, and is read as a whole. Only `maxSize` and `maxParts` apply
 * to it.
 */
export interface FormDataOptions {
	/**
	 * The form content types to accept. By default, both. A form of the other
	 * content type is rejected in the same way as a body that is not a form.
	 *
	 * An `application/x-www-form-urlencoded` form has no files, so `files`,
	 * `storage`, and `upload` require `multipart/form-data` in the list.
	 */
	contentTypes?: readonly FormContentType[];
	/**
	 * Maximum size of the whole body, in bytes, including the files that are
	 * skipped. By default, 1 MiB for an `application/x-www-form-urlencoded`
	 * form, which is held in memory as a whole. By default, a multipart form
	 * has no such limit, because the other limits bound how much of it is
	 * kept.
	 */
	maxSize?: number;
	/**
	 * Fields that can contain a file. A file in another field is skipped
	 * without being read. It is not in the form, it is not stored, and it
	 * does not count toward `maxFiles`. Without this option, a file is
	 * accepted in any field. A client could then make the server store a
	 * file on every request, by sending it in a field that the app never
	 * reads. So `storage` requires `files`.
	 */
	files?: readonly string[];
	/**
	 * The storage that stores each file as it arrives. The form has a
	 * `StoredFile` for each file, which is temporary until `keep()` is called
	 * on it. Without `storage` and `upload`, a file is read into memory as a
	 * plain `File`.
	 *
	 * **`storage` requires `files`**. Without `files`, the call throws a
	 * `TypeError`. Only the files of the listed fields are stored. If a
	 * form's file fields are not known in advance, use an `upload` handler.
	 */
	storage?: FileStorage;
	/**
	 * A function that handles each file as it arrives, for the cases that a
	 * storage does not cover. It is used instead of `storage`, and cannot be
	 * combined with it.
	 */
	upload?: UploadHandler;
	/** Maximum size of a file, in bytes. By default, 4 MiB. */
	maxFileSize?: number;
	/** Maximum number of files. By default, 16. */
	maxFiles?: number;
	/** Maximum size of a field's value, in bytes. By default, 64 KiB. */
	maxFieldSize?: number;
	/**
	 * Maximum total size of the fields' values, in bytes, including the field
	 * names and the file names, which are kept in memory too. By default,
	 * 1 MiB.
	 */
	maxFieldsSize?: number;
	/**
	 * Maximum number of fields and files. By default, 1024. For an
	 * `application/x-www-form-urlencoded` form, the maximum number of
	 * name-value pairs.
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

/** Error for a form that exceeds a limit of {@link FormDataOptions}. */
export class FormDataLimitError extends RangeError {
	/**
	 * The option that sets the exceeded limit, or the reader's
	 * `maxHeaderSize`.
	 */
	readonly limit:
		| "maxSize"
		| "maxFileSize"
		| "maxFiles"
		| "maxFieldSize"
		| "maxFieldsSize"
		| "maxParts"
		| "maxHeaderSize";
	/** The limit's value. */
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

/** The result of {@link collectFormData}. */
export interface CollectedFormData {
	form: FormData;
	/**
	 * Removes every `StoredFile` of the form that was not kept by then. **The
	 * caller must call it** when the request ends, however it ends. A second
	 * call does nothing.
	 *
	 * It attempts every removal, and then throws the error of the removal
	 * that failed, or an `AggregateError` when several failed.
	 */
	cleanup(): Promise<void>;
}

/**
 * Reads a request's form body into a `FormData`. The body can be
 * `multipart/form-data`, with or without files, or
 * `application/x-www-form-urlencoded`.
 *
 * **Use `parseFormData()` unless there is a reason not to.** It is the
 * plugin version of this function, and it does the cleanup that this
 * function leaves to the caller. A form's stored files are temporary, and
 * `cleanup()` removes the ones that were not kept. A caller that does not
 * call it on every code path leaves a file behind for each upload that was
 * not kept: when validation rejects the form, when the code after it
 * throws, and when a file arrives in a field that the app never reads.
 *
 * The limits are enforced while the body is read, so a file that is too
 * large is rejected when it exceeds the limit, and not after it was stored.
 * If reading the form fails, because of a limit or because the body ends
 * early, `collectFormData()` removes the files that were stored up to that
 * point, except those that their upload handler kept. There is then
 * nothing to clean up. The error is thrown without waiting for the
 * removals. They are passed to `request.waitUntil()`, which reports an
 * error that a removal throws.
 *
 * @throws {MultipartError} For a body that is not a form, or not a complete
 * one.
 * @throws {FormDataLimitError} For a form that exceeds a limit.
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
 * Errors that {@link parseFormData} responds with when it cannot read a
 * form: a body that is not a complete, well-formed form (400), a form that
 * exceeds a limit (413), or a content type that is not a form's (415). An
 * error map defines the responses of these errors.
 */
export type ParseFormDataError = BuiltinErrors[
	| "invalidFormData"
	| "payloadTooLarge"
	| "unsupportedMediaType"];

/** Options of {@link parseFormData}: the form options, and a schema. */
export interface ParseFormDataOptions<
	Schema extends StandardSchema<any, any> | undefined =
		| StandardSchema<any, any>
		| undefined,
	Types extends readonly FormContentType[] = readonly FormContentType[],
> extends FormDataOptions {
	contentTypes?: Types;
	/**
	 * A schema that validates the form. **The schema receives the
	 * `FormData`**, so it must be a schema that takes a form, from a form
	 * validation library or a custom one. The schema's output replaces the
	 * form in the context, with the schema's type. A form that does not match
	 * gets a 422, and the files that were stored for it are removed.
	 */
	schema?: Schema;
}

/**
 * Reads a request's form body, and puts it in the context as `body`. The
 * body is a `FormData`, which form validation libraries take.
 *
 * ```ts
 * app.post("/articles", parseFormData(), (ctx) => {
 * 	const title = ctx.body.get("title");
 * 	const cover = ctx.body.get("cover"); // a File
 * 	...
 * });
 * ```
 *
 * Accepts `multipart/form-data` and `application/x-www-form-urlencoded`. A
 * multipart body is parsed as it arrives, and the limits of the options are
 * enforced during parsing (see {@link FormDataOptions}). An
 * `application/x-www-form-urlencoded` body is read as a whole, and only
 * `maxSize` and `maxParts` apply to it.
 *
 * By default, files are read into memory. `storage` stores them somewhere
 * else:
 *
 * ```ts
 * parseFormData({
 * 	files: ["cover"],
 * 	storage: diskStorage({ directory: "./uploads" }),
 * 	maxFileSize: 100 * 1024 * 1024,
 * });
 * ```
 *
 * `files` lists the fields that can contain a file. A file in another field
 * is skipped without being read. `upload` is a function that handles each
 * file as it arrives, for the cases that a storage does not cover.
 *
 * A `StoredFile`, which a storage returns, is temporary. Unless `keep()` was
 * called on it, it is removed when the chain's run ends (in `onCleanup`),
 * however it ends. So no file is left behind when the form is rejected
 * later, when the handler throws, or when the app never reads the file's
 * field. A file that was not kept cannot be read after the handler returns,
 * not even by a response that streams it.
 *
 * The response does not wait for the removals. They are passed to
 * `request.waitUntil()`, which reports an error that a removal throws.
 *
 * With a schema, as the only argument or as the `schema` option, the form
 * is validated, and `ctx.body` is the schema's output:
 *
 * ```ts
 * app.post("/articles", parseFormData(NewArticleForm), (ctx) =>
 * 	json(create(ctx.body)),
 * );
 * ```
 *
 * The schema receives the `FormData` itself. Converting the form into an
 * object (which fields are numbers, which fields can occur more than once,
 * what an empty field means) is the schema's job.
 *
 * When it cannot read a form, it responds with the error `invalidFormData`
 * (400), `payloadTooLarge` (413), or `unsupportedMediaType` (415). A form
 * that does not match the schema gets `schemaMismatch` (422). An error that
 * an upload handler throws is not caught.
 *
 * For the typed client, a route with this parser accepts a `FormData`,
 * which is sent as `multipart/form-data`, or a `URLSearchParams`, which is
 * sent as `application/x-www-form-urlencoded`.
 *
 * `collectFormData(request, options)` does the same as a plain function,
 * and leaves the cleanup to the caller.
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
