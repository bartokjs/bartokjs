import type { Awaitable } from "./composer.ts";
import type { Declares, MappedError } from "./declared.ts";
import type { BaseContext } from "./request.ts";
import {
	EmptyResponse,
	type OtherHeadersInit,
	type SerializedResponse,
	type TypedResponse,
} from "./response.ts";
import type { SchemaMismatch } from "./schema.ts";

/**
 * What the framework and its plugins answer with when something is wrong
 * with a request, unless the app has said otherwise in its error map: an
 * empty response with a status, which also carries the error's name and what
 * is known about it.
 *
 * In a type, it stands for the error by name. Where it enters a chain, it is
 * replaced by what the error map in the context at that place returns for
 * that name; without an entry there, it stays.
 */
export class ErrorResponse<
	Name extends string,
	const Status extends number,
	Details,
> extends EmptyResponse<Status> {
	/** The name of the error, which is also its key in the error map. */
	readonly error: Name;
	/** What is known about this occurrence. */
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
 * The errors that the plugins that Bartok ships can fail with.
 *
 * What the router answers when no route does is not among them: see
 * `onNoRoute`.
 */
export interface BuiltinErrors {
	/** The body is not JSON. */
	invalidJson: ErrorResponse<"invalidJson", 400, undefined>;
	/** The body is not what its codec reads: `contentType` is the codec's. */
	invalidBody: ErrorResponse<"invalidBody", 400, { contentType: string }>;
	/** The body is not a form, or not a whole one. */
	invalidFormData: ErrorResponse<
		"invalidFormData",
		400,
		{ reason: "malformed" | "truncated" }
	>;
	/**
	 * The body is over a limit. Where there is more than one, as for a form,
	 * `limit` names the one, and `maxSize` is what it is, which for some is
	 * a count.
	 */
	payloadTooLarge: ErrorResponse<
		"payloadTooLarge",
		413,
		{ maxSize: number; limit?: string }
	>;
	/** The client takes none of the media types that a route offers. */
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
	/** A part of the request does not fit its schema. */
	schemaMismatch: ErrorResponse<"schemaMismatch", 422, SchemaMismatch>;
	/**
	 * A page of another site made the browser send the request (`csrf()`).
	 * `site` is what `Sec-Fetch-Site` said and `origin` what `Origin`
	 * did, each `null` where the request had none. `own` is the origin
	 * that the request was made to, when `origin` was compared with it:
	 * `null` when `site` settled it, and for a request without a host
	 * that is one.
	 */
	crossSiteRequest: ErrorResponse<
		"crossSiteRequest",
		403,
		{ site: string | null; origin: string | null; own: string | null }
	>;
	/** The request took longer than it has (`timeout()`): `ms` is its time. */
	timeout: ErrorResponse<"timeout", 503, { ms: number }>;
	/**
	 * The client asked more often than it may (`rateLimit()`). `limit` is
	 * what passes in a window, of the limit that is named `name` (`""` for
	 * the limiter's own), and `retryAfter` in how many seconds a request
	 * would pass again, as the `Retry-After` of the answer says.
	 */
	tooManyRequests: ErrorResponse<
		"tooManyRequests",
		429,
		{ name: string; limit: number; retryAfter: number }
	>;
}

/**
 * An entry of an error map: what to answer for one error. It gets what is
 * known about the occurrence, and the context of the request.
 */
export type ErrorHandler<Details> = (
	details: Details,
	ctx: BaseContext,
) => Awaitable<TypedResponse | SerializedResponse>;

/**
 * An error map: entries by error name. A built-in name has to fit that
 * error's details; any other name is an error of the app or of a plugin.
 */
export type ErrorHandlers<Map> = {
	[Name in keyof Map]: Name extends keyof BuiltinErrors
		? ErrorHandler<BuiltinErrors[Name]["details"]>
		: ErrorHandler<any>;
};

/** The context keys that an error map sets: one for each name. */
export type ErrorKeys<Map> = {
	[Name in keyof Map & string as `error:${Name}`]: Named<Map[Name], Name>;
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

/**
 * What a typed response becomes in a context: an error is replaced by what
 * the error map in that context returns for its name, if it has an entry.
 * An entry that returns a response without a type takes the error out of the
 * types.
 */
export type ResolveErrors<Response, Ctx> =
	Response extends ErrorResponse<infer Name, any, any>
		? `error:${Name}` extends keyof Ctx
			? Ctx[`error:${Name}`] extends (...args: any[]) => infer Result
				? Extract<Awaited<Result>, TypedResponse>
				: Response
			: Response
		: Response;

/**
 * What can be given to {@link fail} as the details of an error, by the
 * context that the failure is in: what the entry for that name in the error
 * map there takes. For a name without an entry there, it is what the
 * built-in error of that name has, and for a name that is neither, anything.
 */
export type DetailsIn<
	Ctx,
	Name extends string,
> = `error:${Name}` extends keyof Ctx
	? Ctx[`error:${Name}`] extends (details: infer Taken, ...rest: any[]) => any
		? Taken
		: unknown
	: Name extends keyof BuiltinErrors
		? BuiltinErrors[Name]["details"]
		: unknown;

/**
 * Answers with an error by name: with what the error map in the context
 * says for it, or else with an empty response of the given status. So the
 * status is what the answer has when no entry says otherwise: an entry's
 * response has its own.
 *
 * For code that does not know the app's responses: the framework's own
 * errors go through this, and a plugin's should. The app's error map then
 * decides what such an answer looks like. An app returns its own errors as
 * responses, from functions of its own, which its map's entries can call.
 *
 * The details have to be what the entry for the name takes, where the
 * context has one: see {@link DetailsIn}. The name is not checked: one
 * that no map has an entry for is an empty response of the given status.
 *
 * An error that has nothing to say beyond its name leaves the details out:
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
	const handler = (ctx as Record<string, unknown>)[`error:${error}`];
	if (typeof handler === "function") {
		// The type says what stands for this error; the chain that this is
		// returned into turns it into the type of what the handler returns.
		return (handler as ErrorHandler<Details | undefined>)(
			details,
			ctx as BaseContext,
		) as unknown as ErrorResponse<Name, Status, Details>;
	}

	return new ErrorResponse(error, status, details, headers);
}
