import type { Awaitable } from "./composer.ts";
import type { Declares, MappedError, Marker } from "./declared.ts";
import type { BaseContext } from "./request.ts";
import {
	EmptyResponse,
	type OtherHeadersInit,
	type SerializedResponse,
	type TypedResponse,
} from "./response.ts";
import type { SchemaMismatch } from "./schema.ts";

/**
 * An error by name: an empty response with a status, which also has the
 * error's name and details. Bartok and its plugins respond with it when
 * something is wrong with a request, unless the app's error map defines
 * another response for the name.
 *
 * In a type, it stands for the error by name. Where it enters a chain, it is
 * replaced by the return type of the error map's entry for the name in that
 * place's context. Without an entry, it stays.
 */
export class ErrorResponse<
	Name extends string,
	const Status extends number,
	Details,
> extends EmptyResponse<Status> {
	/** The error's name, which is also its key in the error map. */
	readonly error: Name;
	/** Details of this occurrence of the error. */
	readonly details: Details;

	constructor(
		error: Name,
		status: Status,
		details: Details,
		headers?: OtherHeadersInit,
	) {
		super({ status, headers });
		this.error = error;
		this.details = details;
	}
}

/**
 * Errors that the plugins shipped with Bartok can fail with.
 *
 * The router's response to a request that matches no route is not one of
 * them. See `onNoRoute`.
 */
export interface BuiltinErrors {
	/** The body is not JSON. */
	invalidJson: ErrorResponse<"invalidJson", 400, undefined>;
	/**
	 * The codec cannot decode the body. `contentType` is the codec's content
	 * type.
	 */
	invalidBody: ErrorResponse<"invalidBody", 400, { contentType: string }>;
	/** The body is not a valid form, or the form is truncated. */
	invalidFormData: ErrorResponse<
		"invalidFormData",
		400,
		{ reason: "malformed" | "truncated" }
	>;
	/**
	 * The body is over a limit. When a parser has several limits, as the
	 * form parser does, `limit` names the limit that was exceeded. `maxSize`
	 * is the limit's value, which is a count for some limits.
	 */
	payloadTooLarge: ErrorResponse<
		"payloadTooLarge",
		413,
		{ maxSize: number; limit?: string }
	>;
	/** The client accepts none of the media types that a route offers. */
	notAcceptable: ErrorResponse<
		"notAcceptable",
		406,
		{ offered: readonly string[] }
	>;
	/** The body's content type is not one that is accepted. */
	unsupportedMediaType: ErrorResponse<
		"unsupportedMediaType",
		415,
		{ accepted: readonly string[] }
	>;
	/** A part of the request does not match its schema. */
	schemaMismatch: ErrorResponse<"schemaMismatch", 422, SchemaMismatch>;
	/**
	 * A page on another site made the browser send the request (`csrf()`).
	 * `site` is the value of `Sec-Fetch-Site`, and `origin` the value of
	 * `Origin`. Each is `null` when the request does not have the header.
	 * `own` is the origin that the request was sent to, when `origin` was
	 * compared with it. `own` is `null` for a request with
	 * `Sec-Fetch-Site`, and for a request without a valid host.
	 */
	crossSiteRequest: ErrorResponse<
		"crossSiteRequest",
		403,
		{ site: string | null; origin: string | null; own: string | null }
	>;
	/**
	 * The request took longer than its time limit (`timeout()`). `ms` is the
	 * limit, in milliseconds.
	 */
	timeout: ErrorResponse<"timeout", 503, { ms: number }>;
	/**
	 * The client sent more requests than a limit allows (`rateLimit()`).
	 * `name` is the limit's name (`""` for the limiter's own limit), and
	 * `limit` is the limit's value for a window. `retryAfter` is the number
	 * of seconds until a request would pass again, as in the response's
	 * `Retry-After` header.
	 */
	tooManyRequests: ErrorResponse<
		"tooManyRequests",
		429,
		{ name: string; limit: number; retryAfter: number }
	>;
}

/**
 * An error map entry: a function that creates the response for an error.
 * It receives the error's details and the request context.
 */
export type ErrorHandler<Details> = (
	details: Details,
	ctx: BaseContext,
) => Awaitable<TypedResponse | SerializedResponse>;

/**
 * An error map: entries by error name. An entry for a built-in name must
 * accept that error's details. Any other name is an app's or a plugin's
 * error.
 */
export type ErrorHandlers<Map> = {
	[Name in keyof Map]: Name extends keyof BuiltinErrors
		? ErrorHandler<BuiltinErrors[Name]["details"]>
		: ErrorHandler<any>;
};

/**
 * The type of an error's name in an error map's fallback. It is a string.
 * In the type of a response that the fallback returns with the name in its
 * JSON body, as in `json({ error: error.name })`, the name of each error
 * replaces it: a route that fails with `invalidJson` has
 * `{ error: "invalidJson" }` for the typed client. A string that is made of
 * the name, such as `error.name.toUpperCase()`, is a `string` there.
 */
export type ErrorName = string & { readonly "~errorName": true };

/**
 * An error by name, as an error map's fallback receives it: what `fail()`
 * was called with.
 */
export interface NamedError {
	/**
	 * The error's name. A string, whose type stands for the name of each
	 * error in a route's type: see {@link ErrorName}.
	 */
	readonly name: ErrorName;
	/** The status that the error's response has without an error map. */
	readonly status: number;
	/** Details of this occurrence of the error. Their type depends on the name. */
	readonly details: unknown;
	/**
	 * Headers that the error's response has without an error map, such as
	 * the `Retry-After` header of `tooManyRequests`.
	 */
	readonly headers: OtherHeadersInit | undefined;
}

/**
 * An error map's fallback: a function that creates the response for every
 * error that has no entry of its own. It receives the error and the request
 * context.
 */
export type ErrorFallback = (
	error: NamedError,
	ctx: BaseContext,
) => Awaitable<TypedResponse | SerializedResponse>;

/** The context keys that an error map sets: one for each name. */
export type ErrorKeys<Map> = {
	[Name in keyof Map & string as `~error:${Name}`]: Named<Map[Name], Name>;
};

// What an entry declares that it answers with (`responses(map, fn)`) is
// declared for an error, not for a route: it is put under the error's
// name, so that `Undeclared` counts it for the routes that say that they
// fail with the error (`failsWith()`), which is where a tool has it too. An entry
// that declares nothing is as it was given: a route's type is then what
// it was before there was anything to declare.
type Named<Entry, Name extends string> = Entry extends (
	...args: infer Args
) => infer Result
	? [Extract<Result, Declares<number>>] extends [never]
		? Entry
		: Extract<Result, Declares<number>> extends Declares<infer Status>
			? (
					...args: Args
				) => Exclude<Result, Declares<number>> | MappedError<Name, Status>
			: Entry
	: Entry;

// What a fallback's typed responses are for one error. A fallback answers
// with the status that it was given, which is `number` in its own type: the
// error's status stands for it. So does the error's name for the name that
// it was given, wherever a client has it in the body. What the fallback
// declares that it answers with (`responses(map, fn)`) is declared for the
// errors of each status.
type ByFallback<R, Name extends string, Status extends number> =
	R extends Declares<infer Declared>
		? [Extract<Declared, Status>] extends [never]
			? never
			: MappedError<Name, Extract<Declared, Status>>
		: R extends Marker
			? R
			: R extends TypedResponse<
						infer Body,
						infer Given,
						infer Type,
						infer ClientBody
				  >
				? TypedResponse<
						Body,
						number extends Given ? Status : Given,
						Type,
						Renamed<ClientBody, Name>
					>
				: R;

// A body as a client has it, with an error's name where the fallback put
// the name that it was given. A client's body is what JSON left of the
// server's (`JsonRoundtrip`), so there is nothing in it but values, arrays
// and plain objects to go through. The server's own body is left as it is:
// it can have anything in it.
type Renamed<Body, Name extends string> = Body extends ErrorName
	? Name
	: Body extends object
		? { [Key in keyof Body]: Renamed<Body[Key], Name> }
		: Body;

/**
 * Resolves a typed response's type in a context. An error is replaced by
 * the return type of the context's error map entry for its name, if there
 * is one, or else by the return type of the error map's fallback, if there
 * is one. An entry that returns a response that is not typed removes the
 * error from the types.
 *
 * A fallback's response whose status is `number` has the error's status in
 * its place.
 */
export type ResolveErrors<Response, Ctx> =
	Response extends ErrorResponse<infer Name, infer Status, any>
		? `~error:${Name}` extends keyof Ctx
			? Ctx[`~error:${Name}`] extends (...args: any[]) => infer Result
				? Extract<Awaited<Result>, TypedResponse>
				: Response
			: "~errorFallback" extends keyof Ctx
				? Ctx["~errorFallback"] extends (...args: any[]) => infer Result
					? ByFallback<Extract<Awaited<Result>, TypedResponse>, Name, Status>
					: Response
				: Response
		: Response;

/**
 * Details that {@link fail} accepts for an error name, in the context of
 * the failure: the parameter type of the context's error map entry for the
 * name. For a name without an entry, the details of the built-in error of
 * that name. For any other name, anything.
 */
export type DetailsIn<
	Ctx,
	Name extends string,
> = `~error:${Name}` extends keyof Ctx
	? Ctx[`~error:${Name}`] extends (details: infer Taken, ...rest: any[]) => any
		? Taken
		: unknown
	: Name extends keyof BuiltinErrors
		? BuiltinErrors[Name]["details"]
		: unknown;

/**
 * Responds with an error by name. Returns the response of the context's
 * error map entry for the name, or else the response of the error map's
 * fallback, or else an empty response with the given status and headers. An
 * entry's response has its own status and headers. The fallback receives
 * the given status and headers.
 *
 * Meant for code that cannot call the app's response functions. Bartok's
 * own errors use `fail()`, and a plugin's errors should too. The app's
 * error map defines their responses. An app returns its own errors as
 * responses, from its own functions, which its error map entries can call.
 *
 * The details must match the parameter of the context's entry for the
 * name, if there is one. See {@link DetailsIn}. The name is not checked. A
 * name without an entry in any map results in the fallback's response, or
 * in an empty response with the given status.
 *
 * An error that has no details beyond its name leaves them out:
 * `fail(ctx, "maintenance", 503)`.
 */
export function fail<
	Ctx extends object,
	Name extends string,
	const Status extends number,
	Details extends DetailsIn<Ctx, Name> = undefined & DetailsIn<Ctx, Name>,
>(
	ctx: Ctx,
	error: Name,
	status: Status,
	...rest: undefined extends DetailsIn<Ctx, Name>
		? [details?: Details, headers?: OtherHeadersInit]
		: [details: Details, headers?: OtherHeadersInit]
): ErrorResponse<Name, Status, Details>;
export function fail<Name extends string, const Status extends number, Details>(
	ctx: object,
	error: Name,
	status: Status,
	details?: Details,
	headers?: OtherHeadersInit,
): ErrorResponse<Name, Status, Details | undefined> {
	const handler = (ctx as Record<string, unknown>)[`~error:${error}`];
	if (typeof handler === "function") {
		// The type says what stands for this error; the chain that this is
		// returned into turns it into the type of what the handler returns.
		return (handler as ErrorHandler<Details | undefined>)(
			details,
			ctx as BaseContext,
		) as unknown as ErrorResponse<Name, Status, Details>;
	}

	const fallback = (ctx as Record<string, unknown>)["~errorFallback"];
	if (typeof fallback === "function") {
		return (fallback as ErrorFallback)(
			{ name: error as string as ErrorName, status, details, headers },
			ctx as BaseContext,
		) as unknown as ErrorResponse<Name, Status, Details>;
	}

	return new ErrorResponse(error, status, details, headers);
}
