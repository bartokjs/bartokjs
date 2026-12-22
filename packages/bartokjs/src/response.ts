import type { Awaitable, ResponseProtocol } from "./composer.ts";
import {
	BartokHeaders,
	type HeadersInit,
	type ResponseHeaders,
} from "./headers.ts";
import type { BartokRequest, BaseContext } from "./request.ts";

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
 * Marks a body that takes the connection over for another protocol, which
 * is how a WebSocket starts. An adapter that finds the mark sends nothing
 * of the response: it calls the function that the mark has, and that does
 * what the platform has for it, with what the request's `adapter` gives.
 * So the response has passed every hook as any other, and its headers are
 * the function's to send along. Made with `Symbol.for`, so it also works
 * across two copies of the package.
 *
 * The body is an async iterable like any other, and an empty one: that is
 * what a hook that reads it finds, and what an adapter that does not know
 * the mark sends.
 */
export const UPGRADE: unique symbol = Symbol.for("bartok.upgrade");

/**
 * What the mark of a body that takes the connection over has: a function
 * that an adapter calls in place of sending the response, with the request
 * and the response.
 *
 * What it returns is for the adapter. One for a platform of the Fetch API
 * gives it to the platform as its own answer: the platform's response to an
 * upgrade, or nothing where the platform has taken the connection by then,
 * as Bun has. The others do nothing with it, but for a promise that
 * rejects, which they report as they report what the function throws.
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

/** A content type that is text, which `text()` can be given. */
export type TextType = `text/${string}`;

/**
 * A content type that is JSON, by that name or another, which `json()` can
 * be given. A client reads the first by itself, and another with a codec
 * (`jsonCodec()`).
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
	 * for one request, as a Fetch `Response` with a body is: an adapter
	 * answers with a bare 500 when it is given one for the second time, and
	 * reports it. A hook may have written one client's headers into it.
	 */
	used: boolean;
	/**
	 * Whether this is the plain answer to a request that no route took: the
	 * empty 404, 405 or 400 that an app gives by itself. An adapter that has
	 * somewhere else to send such a request looks at it, as the middleware
	 * for Express does. What a route or a hook answered is never one,
	 * whatever its status.
	 */
	declare noRoute: boolean;
	/**
	 * Whether this is the plain answer to an error that nothing handled: the
	 * empty 500 that is given when something was thrown and no `onError`
	 * hook answered. `thrown` is what was thrown. An adapter that has
	 * somebody else to give such an error to looks at it, as the middleware
	 * for Express does. What an `onError` hook answered is never one.
	 */
	declare unhandled: boolean;
	/** What was thrown, for a response that is `unhandled`. */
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
	implements TypedResponse<null, Status, undefined, undefined>
{
	static {
		(this.prototype as any)[TYPED_RESPONSE] = true;
		// The same for every instance.
		(this.prototype as any).typedBody = null;
	}

	declare readonly [TYPED_RESPONSE]: true;
	declare readonly $clientBody?: undefined;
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

/** Creates a response with a status and no body. The status is 204 unless given. */
export function empty<const Status extends number = 204>(
	options?: TypedResponseOptions<Status>,
): TypedResponse<null, NoInfer<Status>, undefined, undefined> {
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

// Inside an array, what has no JSON form becomes `null`, where an item may
// be that as well as where it is. An array that is always empty (`[]`, whose
// items are `never`) stays one.
type JsonElement<T> =
	JsonRoundtrip<Exclude<T, NotInJson>> | (T extends NotInJson ? null : never);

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
	// Empty, as everything is that Bartok answers by itself.
	createErrorResponse: (error) => {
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
