import type { Awaitable, ResponseProtocol } from "./composer.ts";
import {
	BartokHeaders,
	type HeadersInit,
	type ResponseHeaders,
} from "./headers.ts";
import {
	isClientAbort,
	type BartokRequest,
	type BaseContext,
} from "./request.ts";

export type ResponseBody =
	| string
	| Uint8Array
	| AsyncIterable<Uint8Array>
	| null;

/**
 * Marks a body that is a file, or a part of a file. Such a body is an async
 * iterable like any other, which opens the file when it is first read, so
 * a hook reads it as it reads any stream. An adapter that finds the mark
 * can send the file with its platform's own way of sending files, without
 * reading it through the iterable. Created with `Symbol.for`, so it also
 * works across two copies of the package.
 */
export const FILE: unique symbol = Symbol.for("bartok.file");

/** Value of the `FILE` mark: the file and the bytes to send. */
export interface FileSource {
	/** Path of the file in the file system. */
	readonly path: string;
	/**
	 * Offsets of the first and the last byte to send, inclusive. The
	 * response has already declared its length, so an adapter must not send
	 * a byte after `end`, even if the file has grown since.
	 */
	readonly start: number;
	readonly end: number;
	/**
	 * Whether the range was the whole file when the response was created. If
	 * so, an adapter can pass the file to its platform as a file, and the
	 * platform makes sure that the length and the bytes match.
	 */
	readonly whole: boolean;
}

/** A body that is a file, or a part of one. */
export interface FileBody extends AsyncIterable<Uint8Array> {
	readonly [FILE]: FileSource;
}

/**
 * Marks a body that takes over the connection for another protocol, as a
 * WebSocket does. An adapter that finds the mark does not send the
 * response. It calls the mark's function, which takes over the connection
 * with the platform's own API, through the request's `adapter`. The
 * response passes through every hook like any other, and the function is
 * responsible for sending its headers. Created with `Symbol.for`, so it
 * also works across two copies of the package.
 *
 * The body is an empty async iterable. A hook that reads it gets no bytes,
 * and an adapter that does not support the mark sends an empty body.
 */
export const UPGRADE: unique symbol = Symbol.for("bartok.upgrade");

/**
 * Value of the `UPGRADE` mark: a function that an adapter calls with the
 * request and the response, in place of sending the response.
 *
 * The adapter decides what to do with the return value. An adapter for a
 * Fetch API platform returns it to the platform as the response: the
 * platform's upgrade response, or nothing on a platform that has already
 * taken over the connection, such as Bun. Other adapters ignore the return
 * value, except for a rejected promise, which they report as they report an
 * error that the function throws.
 */
export type Upgrade = (
	request: BartokRequest,
	response: SerializedResponse,
) => unknown;

/** A body that takes the connection over. */
export interface UpgradeBody extends AsyncIterable<Uint8Array> {
	readonly [UPGRADE]: Upgrade;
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
}

/**
 * Marks Bartok's own responses. A hook that defines a context key (`derive`
 * and the like) treats a returned value as a response when it carries this
 * mark or is a Fetch API `Response`, and never because of its shape. An
 * object that only has a `serialize` method or a `status` stays a value.
 * Created with `Symbol.for`, so it also works across two copies of the
 * package.
 *
 * Known limitation: a Fetch `Response` that `derive` returns ends the
 * chain. To use a `Response` as a value, wrap it in an object.
 */
export const RESPONSE: unique symbol = Symbol.for("bartok.response");

/** Marks a typed response, whose type reaches the typed client. */
export const TYPED_RESPONSE: unique symbol = Symbol.for(
	"bartok.typed-response",
);

export interface ResponseOptions<Status extends number> {
	status?: Status;
	statusText?: string;
	headers?: HeadersInit;
}

/**
 * Headers that a typed response accepts: any header except `content-type`.
 * The content type is part of the response's type, so only the helper sets
 * it, with its `contentType` option where it has one.
 *
 * In an object literal, the type rejects the two usual spellings of the
 * name. In any other form, creating the response throws.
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
	 * Content type in place of the helper's default. It is part of the
	 * response's type.
	 */
	contentType?: ContentType;
}

/** A text content type, which `text()` accepts. */
export type TextType = `text/${string}`;

/**
 * A JSON content type, `application/json` or a `+json` type, which `json()`
 * accepts. The typed client parses `application/json` by itself, and
 * another JSON type with a codec (`jsonCodec()`).
 */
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
		// What nearly every response has for these, so that only a response
		// that is marked has a field for it.
		(this.prototype as any).noRoute = false;
		(this.prototype as any).unhandled = false;
		(this.prototype as any).thrown = undefined;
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
	/**
	 * Whether an adapter has taken the response to send it. A response is
	 * for a single request, as a Fetch `Response` with a body is. An adapter
	 * that receives a used response answers with an empty 500 and reports
	 * the error. A hook may have written one client's headers into the
	 * response.
	 */
	used: boolean;
	/**
	 * Whether the response is the app's own empty response to a request that
	 * matches no route: a 404, 405, or 400. An adapter that can pass such a
	 * request on reads it, as the Express middleware does. A response that a
	 * route or a hook returns is never a `noRoute` response, whatever its
	 * status.
	 */
	declare noRoute: boolean;
	/**
	 * Whether the response is the empty 500 for an unhandled error, when
	 * something was thrown and no `onError` hook handled it. `thrown` is the
	 * thrown value. An adapter that can pass such an error on reads it, as
	 * the Express middleware does. A response that an `onError` hook returns
	 * is never an `unhandled` response.
	 */
	declare unhandled: boolean;
	/** The thrown value, for an `unhandled` response. */
	declare thrown: unknown;

	#headers: BartokHeaders | undefined;
	#headersInit: HeadersInit | undefined;

	constructor(body: ResponseBody, options?: ResponseOptions<Status>) {
		this.body = body;
		this.status = (options?.status ?? 200) as Status;
		this.statusText = options?.statusText ?? "";
		this.contentType = undefined;
		this.used = false;
		this.#headersInit = options?.headers;
	}

	/** Response headers. The object is created when `headers` is first read. */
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
	 * Returns the headers if the response has any besides its content type,
	 * without creating the object otherwise. For adapters.
	 */
	peekHeaders(): BartokHeaders | undefined {
		if (this.#headers) return this.#headers;
		return this.#headersInit === undefined ? undefined : this.headers;
	}
}

/**
 * A response whose body type, status, and content type are part of its
 * type, so that they reach the typed client.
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
	 * Body that the typed client receives. Type only, never set. For JSON, it
	 * is the body after a round trip through `JSON.stringify` and
	 * `JSON.parse`.
	 */
	readonly "~clientBody"?: ClientBody;
	serialize(ctx: BaseContext): Awaitable<SerializedResponse>;
}

const JSON_TYPE = "application/json";
const TEXT_TYPE = "text/plain;charset=UTF-8";
const HTML_TYPE = "text/html;charset=UTF-8";

/**
 * Sets a typed response's content type. Throws if the given headers have a
 * `content-type`, because the response's type would not include it.
 *
 * To check the headers, `own()` creates the headers object now, and not
 * when the headers are first read, so the error is thrown where the
 * response is created. This costs nothing, because an adapter creates the
 * headers object of any response that was given headers.
 */
export function own<ContentType extends string | undefined>(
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
					: "A typed response's content type cannot be set in its headers: use the contentType option, or html()",
			);
		}

		if (contentType !== undefined) headers.set("content-type", contentType);
	}

	return contentType;
}

/**
 * A JSON response that is both typed and serialized. `serialize()` fills in
 * the response's body and returns the response.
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
	declare readonly "~clientBody"?: JsonRoundtrip<Body>;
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
	declare readonly "~clientBody"?: string;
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
	implements TypedResponse<null, Status, undefined, undefined>
{
	static {
		(this.prototype as any)[TYPED_RESPONSE] = true;
		// The same for every instance.
		(this.prototype as any).typedBody = null;
	}

	declare readonly [TYPED_RESPONSE]: true;
	declare readonly "~clientBody"?: undefined;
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
// `NoInfer`, here and in the functions below: the status and the content
// type are what the options say, or the defaults. Without it, the type that
// the place of the call expects of a response is a candidate too (the entry
// of an `errorMap()` is such a place), and gives `number` and `JsonType`.
export function json<
	Body,
	const Status extends number = 200,
	const ContentType extends JsonType = typeof JSON_TYPE,
>(
	body: Body,
	options?: ContentTypeOptions<Status, ContentType>,
): TypedResponse<
	Body,
	NoInfer<Status>,
	NoInfer<ContentType>,
	JsonRoundtrip<Body>
> {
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
): TypedResponse<string, NoInfer<Status>, NoInfer<ContentType>, string> {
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
): TypedResponse<string, NoInfer<Status>, typeof HTML_TYPE, string> {
	return new TextResponse(body, HTML_TYPE, options);
}

/**
 * Creates a response with a status and no body. By default, the status is
 * 204.
 */
export function empty<const Status extends number = 204>(
	options?: TypedResponseOptions<Status>,
): TypedResponse<null, NoInfer<Status>, undefined, undefined> {
	return new EmptyResponse(options);
}

/** A status code of a redirect whose target is a `location` header. */
export type RedirectStatus = 301 | 302 | 303 | 307 | 308;

/**
 * Creates a redirect: a response with no body and a `location` header. By
 * default, the status is 302.
 *
 * Characters that a header cannot carry are percent-encoded as UTF-8 in
 * the target: any character outside ASCII, a space, and a control
 * character. The rest of the target is sent as it is written, so an escape
 * sequence that it already has is not encoded again.
 *
 * @param to The target, as an absolute URL or relative to the request's
 *   URL.
 *
 * @example
 * app.get("/{slug}", async (ctx) => {
 * 	const link = await findLink(ctx.params.slug);
 * 	return link ? redirect(link.url) : text("No such link", { status: 404 });
 * });
 */
export function redirect<const Status extends RedirectStatus = 302>(
	to: string,
	options?: TypedResponseOptions<Status>,
): TypedResponse<null, NoInfer<Status>, undefined, undefined> {
	const response = new EmptyResponse<Status>({
		...options,
		status: options?.status ?? (302 as Status),
	});
	response.headers.set(
		"location",
		// A lone surrogate has no UTF-8 form, and `encodeURIComponent()` throws
		// for one: it is sent as the replacement character. Written as a range
		// and not as `\p{Cs}`: the engine of Fastly Compute has no such class
		// (see `multipart/safe-file-name.ts`).
		to.replace(/[^\x21-\x7e]+/g, (part) =>
			encodeURIComponent(part.replace(/[\ud800-\udfff]/gu, "\uFFFD")),
		),
	);
	return response;
}

/**
 * Type of a value after `JSON.stringify` and `JSON.parse`: a `Date` becomes
 * a string, functions and `undefined` properties are dropped, and so on.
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

// Inside an array, what has no JSON form becomes `null`, where an item may
// be that as well as where it is. An array that is always empty (`[]`, whose
// items are `never`) stays one.
type JsonElement<T> =
	| JsonRoundtrip<Exclude<T, NotInJson>>
	| (T extends NotInJson ? null : never);

function hasMark(value: unknown, mark: symbol): boolean {
	return (
		typeof value === "object" && value !== null && (value as any)[mark] === true
	);
}

/**
 * The composer's protocol for recognizing and serializing Bartok's
 * responses.
 */
export const responseProtocol: ResponseProtocol<
	TypedResponse,
	SerializedResponse
> = {
	isTyped: (value): value is TypedResponse => hasMark(value, TYPED_RESPONSE),
	isSerialized: (value): value is SerializedResponse =>
		hasMark(value, RESPONSE) || value instanceof Response,
	serialize: (response, ctx) => response.serialize(ctx),
	// A run whose client has left failed with nothing that is wrong with
	// the server.
	expected: (error, ctx: Partial<BaseContext>) =>
		ctx.request !== undefined && isClientAbort(error, ctx.request),
	// Empty, as everything is that Bartok answers by itself.
	createErrorResponse: (error, ctx: Partial<BaseContext>) => {
		// Nobody receives the response of a run whose client has left. It
		// is nginx's "client closed request", so that a log or a count by
		// status has no failure of the server for it, and it is not marked
		// as unhandled, so that nothing else is given the error.
		if (ctx.request !== undefined && isClientAbort(error, ctx.request)) {
			return new EmptyResponse({ status: 499 });
		}

		const response = new EmptyResponse({ status: 500 });
		// For an adapter that has somebody else to give the error to.
		response.unhandled = true;
		response.thrown = error;
		return response;
	},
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
