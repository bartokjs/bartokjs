import type { Awaitable, ResponseProtocol } from "./composer.ts";
import {
	BartokHeaders,
	type HeadersInit,
	type ResponseHeaders,
} from "./headers.ts";
import type { BaseContext } from "./request.ts";

export type ResponseBody =
	string | Uint8Array | AsyncIterable<Uint8Array> | null;

/**
 * Marks a body that is a file, or a part of one. Such a body is an async
 * iterable like any other, which opens the file when it is first read. So
 * a hook reads it as it reads any stream. An adapter that finds the mark
 * may send the file the way its platform is best at, without reading it
 * here. Made with `Symbol.for`, so it also works across two copies of the
 * package.
 */
export const FILE: unique symbol = Symbol.for("bartok.file");

/** What the mark of a body that is a file says. */
export interface FileSource {
	/** The path of the file in the file system. */
	readonly path: string;
	/**
	 * The first and the last byte to send. The response has said how many
	 * bytes come, so no byte after `end` is to be sent, also when the file
	 * has more by then.
	 */
	readonly start: number;
	readonly end: number;
	/**
	 * Whether that was the whole file when the response was made. An adapter
	 * may then give the file to its platform as a file, where the platform
	 * itself sees to it that the length and the bytes agree.
	 */
	readonly whole: boolean;
}

/** A body that is a file, or a part of one. */
export interface FileBody extends AsyncIterable<Uint8Array> {
	readonly [FILE]: FileSource;
}

/**
 * A response in the form an adapter writes. The body is already one of a few
 * shapes that can be sent as they are.
 *
 * A Fetch API `Response` satisfies this interface, so a handler can return
 * one. That works but gives up the fast path.
 */
export interface SerializedResponse {
	readonly status: number;
	readonly statusText: string;
	readonly headers: ResponseHeaders;
	readonly body: ResponseBody;
	/** Returns an independent copy of this response. */
	clone(): SerializedResponse;
}

/**
 * Marks Bartok's own responses. A hook that defines a context key (`derive`
 * and the like) treats a returned value as a response when it carries this
 * mark or is a Fetch API `Response`, and never because of its shape: an
 * object that merely has a `serialize` method or a `status` stays a value.
 * Made with `Symbol.for`, so it also works across two copies of the package.
 *
 * A known gap: a Fetch `Response` returned from `derive` ends the chain, so
 * one that is meant as a value has to be wrapped in an object.
 */
export const RESPONSE: unique symbol = Symbol.for("bartok.response");

/** Marks a response whose type the client can see. */
export const TYPED_RESPONSE: unique symbol = Symbol.for(
	"bartok.typed-response",
);

export interface ResponseOptions<Status extends number> {
	status?: Status;
	statusText?: string;
	headers?: HeadersInit;
}

/**
 * The headers that a typed response can be given: any but `content-type`.
 * The content type is part of the response's type, so it has one source,
 * which is the helper and its `contentType` option where it has one.
 *
 * In an object that is written in place, the two usual spellings of the name
 * are refused by the type. In any other form, the response throws when it is
 * created.
 */
export type OtherHeadersInit =
	| (Record<string, string> & {
			"content-type"?: never;
			"Content-Type"?: never;
	  })
	| Iterable<readonly [string, string]>;

/** The options of a typed response. */
export interface TypedResponseOptions<Status extends number> {
	status?: Status;
	statusText?: string;
	/** Any header but `content-type`. */
	headers?: OtherHeadersInit;
}

/** The options of a typed response whose content type can be chosen. */
export interface ContentTypeOptions<
	Status extends number,
	ContentType extends string,
> extends TypedResponseOptions<Status> {
	/**
	 * The content type, in place of the usual one. It is part of the
	 * response's type.
	 */
	contentType?: ContentType;
}

/** A content type that a client reads as text. */
export type TextType = `text/${string}`;

/** A content type that a client reads as JSON. */
export type JsonType =
	| "application/json"
	| `application/json;${string}`
	| `${string}+json`
	| `${string}+json;${string}`;

/** Bartok's own serialized response. */
export class BartokResponse<
	const Status extends number = number,
> implements SerializedResponse {
	static {
		(this.prototype as any)[RESPONSE] = true;
	}

	declare readonly [RESPONSE]: true;

	status: Status;
	statusText: string;
	body: ResponseBody;
	/**
	 * Sent as the `content-type` header unless the headers already have one.
	 * It lets a response be written without creating a headers object.
	 */
	contentType: string | undefined;

	#headers: BartokHeaders | undefined;
	#headersInit: HeadersInit | undefined;

	constructor(body: ResponseBody, options?: ResponseOptions<Status>) {
		this.body = body;
		this.status = (options?.status ?? 200) as Status;
		this.statusText = options?.statusText ?? "";
		this.contentType = undefined;
		this.#headersInit = options?.headers;
	}

	/** The headers. The object is created the first time this is read. */
	get headers(): BartokHeaders {
		let headers = this.#headers;
		if (!headers) {
			headers = this.#headers = new BartokHeaders(this.#headersInit);
			this.#headersInit = undefined;
			if (this.contentType !== undefined && !headers.has("content-type")) {
				headers.set("content-type", this.contentType);
			}
		}

		return headers;
	}

	/**
	 * For adapters: the headers if the response has any beyond its content
	 * type, without creating the object when it does not.
	 */
	peekHeaders(): BartokHeaders | undefined {
		if (this.#headers) return this.#headers;
		return this.#headersInit === undefined ? undefined : this.headers;
	}

	/**
	 * An independent copy of this response.
	 *
	 * A body that is a stream can be read once, so it is split in two: this
	 * response and its copy each get a stream of what the one gives, which
	 * is read as far as the faster of the two has come. What the slower one
	 * has not read yet is kept in memory, and the two are given the same
	 * chunks, which are therefore not to be written into. The one stream is
	 * told to stop when both have stopped.
	 */
	clone(): BartokResponse<Status> {
		let body = this.body;
		if (
			body !== null &&
			typeof body !== "string" &&
			!isBytes(body) &&
			// A file is opened anew by each one that reads it, and it stays a
			// file for the adapter.
			!(FILE in body)
		) {
			[this.body, body] = tee(body);
		}

		const copy = new BartokResponse(body, {
			status: this.status,
			statusText: this.statusText,
			headers: this.peekHeaders(),
		});
		copy.contentType = this.contentType;

		return copy;
	}
}

function isBytes(value: object): value is Uint8Array {
	return value instanceof Uint8Array;
}

type Chunks = AsyncIterable<Uint8Array>;

// Two streams of one. The one is read when a branch wants a chunk and has
// none waiting, and not before either is read. Each chunk goes to both.
function tee(source: Chunks): [Chunks, Chunks] {
	let iterator: AsyncIterator<Uint8Array> | undefined;
	let pulling: Promise<void> | undefined;
	let ended = false;
	let failed = false;
	let failure: unknown;

	const waiting: [Uint8Array[], Uint8Array[]] = [[], []];
	const stopped: [boolean, boolean] = [false, false];

	// One read of the source at a time, whichever branch asks: both wait for
	// the same one.
	const pull = (): Promise<void> =>
		(pulling ??= (async () => {
			try {
				iterator ??= source[Symbol.asyncIterator]();
				const result = await iterator.next();
				if (result.done) {
					ended = true;
				} else {
					if (!stopped[0]) waiting[0].push(result.value);
					if (!stopped[1]) waiting[1].push(result.value);
				}
			} catch (error) {
				ended = failed = true;
				failure = error;
			} finally {
				pulling = undefined;
			}
		})());

	const branch = (own: 0 | 1): Chunks => ({
		[Symbol.asyncIterator]: () => ({
			async next() {
				for (;;) {
					const chunk = waiting[own].shift();
					if (chunk !== undefined) return { done: false, value: chunk };
					// What came before a failure is given first.
					if (failed) throw failure;
					if (ended || stopped[own]) return { done: true, value: undefined };
					await pull();
				}
			},
			async return() {
				stopped[own] = true;
				waiting[own].length = 0;
				// The other one may still want the rest.
				if (stopped[own === 0 ? 1 : 0] && !ended) {
					ended = true;
					await iterator?.return?.();
				}
				return { done: true, value: undefined };
			},
		}),
	});

	return [branch(0), branch(1)];
}

/**
 * A response whose body type, status and content type are part of its type,
 * so that they can reach a type-safe client.
 */
export interface TypedResponse<
	Body = unknown,
	Status extends number = number,
	// `undefined` for a response without a body
	ContentType extends string | undefined = string | undefined,
	ClientBody = unknown,
> {
	readonly [TYPED_RESPONSE]: true;
	readonly status: Status;
	readonly contentType: ContentType;
	readonly headers: ResponseHeaders;
	readonly typedBody: Body;
	/**
	 * Type only, never set: what a client receives as the body. For JSON it is
	 * the body after a round trip through `JSON.stringify` and `JSON.parse`.
	 */
	readonly $clientBody?: ClientBody;
	serialize(ctx: BaseContext): Awaitable<SerializedResponse>;
}

const JSON_TYPE = "application/json";
const TEXT_TYPE = "text/plain;charset=UTF-8";
const HTML_TYPE = "text/html;charset=UTF-8";

/**
 * Gives a typed response its content type, and refuses one among the
 * headers it was given: the type would not know about it.
 *
 * To look, the headers are created here and not when they are first read,
 * so the error comes from where the response is made. Nothing is lost by
 * that: an adapter creates the headers of a response that was given any.
 */
function own<ContentType extends string | undefined>(
	response: BartokResponse,
	contentType: ContentType,
	headersGiven: boolean,
): ContentType {
	if (headersGiven) {
		const headers = response.headers;
		if (headers.has("content-type")) {
			throw new TypeError(
				contentType === undefined
					? "A response without a body cannot have a content-type header"
					: "The content type of a typed response cannot be among its headers: use the contentType option, or html()",
			);
		}

		if (contentType !== undefined) headers.set("content-type", contentType);
	}

	return contentType;
}

/**
 * A JSON response. It is typed and serialized in one object: `serialize()`
 * fills in its own body and returns itself.
 */
export class JsonResponse<
	Body,
	const Status extends number = 200,
	const ContentType extends JsonType = typeof JSON_TYPE,
>
	extends BartokResponse<Status>
	implements TypedResponse<Body, Status, ContentType, JsonRoundtrip<Body>>
{
	static {
		(this.prototype as any)[TYPED_RESPONSE] = true;
	}

	declare readonly [TYPED_RESPONSE]: true;
	declare readonly $clientBody?: JsonRoundtrip<Body>;
	declare contentType: ContentType;

	typedBody: Body;

	constructor(body: Body, options?: ContentTypeOptions<Status, ContentType>) {
		super(null, options);
		this.typedBody = body;
		this.contentType = own(
			this,
			// Without the option, the type parameter is its default.
			(options?.contentType ?? JSON_TYPE) as ContentType,
			options?.headers !== undefined,
		);
	}

	serialize(): this {
		// `undefined` has no JSON form. `null` is the nearest valid document.
		this.body = JSON.stringify(this.typedBody) ?? "null";
		return this;
	}
}

/** A response whose body is a string and whose content type is a text type. */
export class TextResponse<
	const Status extends number = 200,
	const ContentType extends TextType = typeof TEXT_TYPE,
>
	extends BartokResponse<Status>
	implements TypedResponse<string, Status, ContentType, string>
{
	static {
		(this.prototype as any)[TYPED_RESPONSE] = true;
	}

	declare readonly [TYPED_RESPONSE]: true;
	declare readonly $clientBody?: string;
	declare contentType: ContentType;

	typedBody: string;

	constructor(
		body: string,
		contentType: ContentType,
		options?: TypedResponseOptions<Status>,
	) {
		super(body, options);
		this.typedBody = body;
		this.contentType = own(this, contentType, options?.headers !== undefined);
	}

	serialize(): this {
		return this;
	}
}

/** A response with a status and no body. */
export class EmptyResponse<const Status extends number = 204>
	extends BartokResponse<Status>
	implements TypedResponse<null, Status, undefined, null>
{
	static {
		(this.prototype as any)[TYPED_RESPONSE] = true;
		// The same for every instance.
		(this.prototype as any).typedBody = null;
	}

	declare readonly [TYPED_RESPONSE]: true;
	declare readonly $clientBody?: null;
	declare contentType: undefined;
	declare readonly typedBody: null;

	constructor(options?: TypedResponseOptions<Status>) {
		super(null, options);
		// The type's default status, which the base class does not know.
		if (options?.status === undefined) this.status = 204 as Status;
		if (options?.headers !== undefined) own(this, undefined, true);
	}

	serialize(): this {
		return this;
	}
}

// The status is a `const` type parameter on every response helper and class.
// Without it, a status given in the options loses its exact type whenever the
// call sits where a response is expected, such as a handler's return: the
// expected type says `number` there, and TypeScript then reads the literal
// in `{ status: 403 }` as a number. A client could no longer tell responses
// apart by status.

// The content type is a `const` type parameter for the same reason.

/**
 * Creates a JSON response. Its content type is `application/json` unless
 * another JSON type is given as `contentType`, such as
 * `application/problem+json`.
 */
export function json<
	Body,
	const Status extends number = 200,
	const ContentType extends JsonType = typeof JSON_TYPE,
>(
	body: Body,
	options?: ContentTypeOptions<Status, ContentType>,
): TypedResponse<Body, Status, ContentType, JsonRoundtrip<Body>> {
	return new JsonResponse(body, options);
}

/**
 * Creates a text response. Its content type is `text/plain;charset=UTF-8`
 * unless another text type is given as `contentType`, such as `text/csv`.
 */
export function text<
	const Status extends number = 200,
	const ContentType extends TextType = typeof TEXT_TYPE,
>(
	body: string,
	options?: ContentTypeOptions<Status, ContentType>,
): TypedResponse<string, Status, ContentType, string> {
	return new TextResponse(
		body,
		// Without the option, the type parameter is its default.
		(options?.contentType ?? TEXT_TYPE) as ContentType,
		options,
	);
}

/** Creates an HTML response: `text/html;charset=UTF-8`. */
export function html<const Status extends number = 200>(
	body: string,
	options?: TypedResponseOptions<Status>,
): TypedResponse<string, Status, typeof HTML_TYPE, string> {
	return new TextResponse(body, HTML_TYPE, options);
}

/** Creates a response with a status and no body. The status is 204 unless given. */
export function empty<const Status extends number = 204>(
	options?: TypedResponseOptions<Status>,
): TypedResponse<null, Status, undefined, null> {
	return new EmptyResponse(options);
}

/**
 * What a value becomes after `JSON.stringify` and `JSON.parse`: a `Date` is a
 * string, functions and `undefined` properties are gone, and so on.
 */
export type JsonRoundtrip<T> = unknown extends T
	? unknown
	: T extends string | number | boolean | null
		? T
		: T extends { toJSON(): infer R }
			? JsonRoundtrip<R>
			: T extends NotInJson
				? never
				: T extends Map<any, any> | Set<any>
					? {}
					: T extends readonly unknown[]
						? { [K in keyof T]: JsonElement<T[K]> }
						: T extends object
							? {
									[
										K in keyof T as K extends symbol
											? never
											: [T[K]] extends [NotInJson]
												? never
												: K
									]: JsonRoundtrip<Exclude<T[K], NotInJson>>;
								}
							: never;

type NotInJson = ((...args: any[]) => any) | symbol | undefined;

// Inside an array, what has no JSON form becomes `null`.
type JsonElement<T> = [T] extends [NotInJson] ? null : JsonRoundtrip<T>;

function hasMark(value: unknown, mark: symbol): boolean {
	return (
		typeof value === "object" && value !== null && (value as any)[mark] === true
	);
}

/** How the composer tells Bartok's responses apart and serializes them. */
export const responseProtocol: ResponseProtocol<
	TypedResponse,
	SerializedResponse
> = {
	isTyped: (value): value is TypedResponse => hasMark(value, TYPED_RESPONSE),
	isSerialized: (value): value is SerializedResponse =>
		hasMark(value, RESPONSE) || value instanceof Response,
	serialize: (response, ctx) => response.serialize(ctx),
	createErrorResponse: () =>
		new TextResponse("Internal Server Error", TEXT_TYPE, { status: 500 }),
	// The headers of some Fetch responses cannot be changed, on Node and on
	// Deno: those that `Response.redirect()` and `fetch()` give. A hook that
	// sets a header, as `cors()` does, would throw for a route that answers
	// with one. Such a response is made again, with the same body.
	changeable(response) {
		if (hasMark(response, RESPONSE)) return response;

		try {
			// Nothing has this name, so nothing is deleted: headers that cannot
			// be changed refuse the call itself.
			response.headers.delete("x-bartok-none");
			return response;
		} catch {
			try {
				return new Response((response as Response).body, {
					status: response.status,
					statusText: (response as Response).statusText,
					headers: response.headers as Headers,
				});
			} catch {
				// One that cannot be made again, as `Response.error()`. A hook
				// that changes it throws, as it would have.
				return response;
			}
		}
	},
};
