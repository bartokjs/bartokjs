import { defineApp, type RoutingProtocol } from "./app.ts";
import {
	defineComposer,
	type Awaitable,
	type Composer,
	type ResponseProtocol,
} from "./composer.ts";
import {
	BartokHeaders,
	type HeadersInit,
	type ResponseHeaders,
} from "./headers.ts";
import type { BaseContext } from "./request.ts";

export type ResponseBody =
	string | Uint8Array | AsyncIterable<Uint8Array> | null;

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

	clone(): BartokResponse<Status> {
		const body = this.body;
		if (body !== null && typeof body !== "string" && !isBytes(body)) {
			// TODO: Tee the stream.
			throw new Error("Cloning a streamed response is not implemented yet");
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

/**
 * A JSON response. It is typed and serialized in one object: `serialize()`
 * fills in its own body and returns itself.
 */
export class JsonResponse<Body, const Status extends number = 200>
	extends BartokResponse<Status>
	implements TypedResponse<Body, Status, typeof JSON_TYPE, JsonRoundtrip<Body>>
{
	static {
		(this.prototype as any)[TYPED_RESPONSE] = true;
	}

	declare readonly [TYPED_RESPONSE]: true;
	declare readonly $clientBody?: JsonRoundtrip<Body>;
	declare contentType: typeof JSON_TYPE;

	typedBody: Body;

	constructor(body: Body, options?: ResponseOptions<Status>) {
		super(null, options);
		this.typedBody = body;
		this.contentType = JSON_TYPE;
	}

	serialize(): this {
		// `undefined` has no JSON form. `null` is the nearest valid document.
		this.body = JSON.stringify(this.typedBody) ?? "null";
		return this;
	}
}

/** A plain text response. */
export class TextResponse<
	const Status extends number = 200,
	ContentType extends string = typeof TEXT_TYPE,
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
		options?: ResponseOptions<Status>,
	) {
		super(body, options);
		this.typedBody = body;
		this.contentType = contentType;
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

	constructor(options?: ResponseOptions<Status>) {
		super(null, options);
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

/** Creates a JSON response. */
export function json<Body, const Status extends number = 200>(
	body: Body,
	options?: ResponseOptions<Status>,
): TypedResponse<Body, Status, typeof JSON_TYPE, JsonRoundtrip<Body>> {
	return new JsonResponse(body, options);
}

/** Creates a plain text response. */
export function text<const Status extends number = 200>(
	body: string,
	options?: ResponseOptions<Status>,
): TypedResponse<string, Status, typeof TEXT_TYPE, string> {
	return new TextResponse(body, TEXT_TYPE, options);
}

/** Creates a response with a status and no body. The status is 204 unless given. */
export function empty<const Status extends number = 204>(
	options?: ResponseOptions<Status>,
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
};

/**
 * Starts a middleware chain for HTTP:
 *
 * ```ts
 * const handler = compose<BaseContext>()
 * 	.derive("user", (ctx) => findUser(ctx.request))
 * 	.createHandler((ctx) => json({ name: ctx.user.name }));
 * ```
 */
export const compose = defineComposer(responseProtocol);

/**
 * A chain of hooks for HTTP, by what it adds to the context, what it needs
 * to find there, and what it can answer with. This is the type to give a
 * function that returns a chain from `compose`.
 */
export type Chain<
	Provides = {},
	Requires = {},
	Produced extends TypedResponse = never,
> = Composer<Requires, Provides, TypedResponse, SerializedResponse, Produced>;

/** How an app finds the method and the path, and answers when no route can. */
export const routingProtocol: RoutingProtocol<
	TypedResponse,
	SerializedResponse
> = {
	method: (ctx: BaseContext) => ctx.request.method,
	path: (ctx: BaseContext) => ctx.request.path,
	createMissResponse: (status, allow) =>
		new BartokResponse(
			null,
			allow ? { status, headers: { allow: allow.join(", ") } } : { status },
		),
};

const starters = defineApp(responseProtocol, routingProtocol);

/**
 * Starts an app: a chain of hooks with routes.
 *
 * ```ts
 * const app = bartok<BaseContext>()
 * 	.derive("user", (ctx) => findUser(ctx.request))
 * 	.get("/users/{id}", (ctx) => json({ id: ctx.params.id }));
 *
 * const handler = app.createHandler();
 * ```
 *
 * When another app uses it, it gives its routes and keeps its hooks to
 * them. See `plugin` for the other kind.
 */
export const bartok = starters.app;

/**
 * Starts a plugin: like an app, but when an app uses it, its hooks go on
 * applying to what follows, as if its calls were written in that place.
 *
 * For hooks alone, `compose` is enough.
 */
export const plugin = starters.plugin;
