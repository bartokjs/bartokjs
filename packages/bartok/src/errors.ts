import type { Awaitable } from "./composer.ts";
import type { HeadersInit } from "./headers.ts";
import type { BaseContext } from "./request.ts";
import {
	EmptyResponse,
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
		headers?: HeadersInit,
	) {
		super({ status, headers });
		this.error = error;
		this.details = details;
	}
}

/** The errors that Bartok itself and the plugins it ships can raise. */
export interface BuiltinErrors {
	/** No route has the path. */
	routeNotFound: ErrorResponse<"routeNotFound", 404, undefined>;
	/** Routes have the path, but none of them for the method. */
	methodNotAllowed: ErrorResponse<
		"methodNotAllowed",
		405,
		{ allow: readonly string[] }
	>;
	/** A parameter of the path is not valid percent-encoded UTF-8. */
	invalidParameter: ErrorResponse<"invalidParameter", 400, undefined>;
	/** The body is not JSON. */
	invalidJson: ErrorResponse<"invalidJson", 400, undefined>;
	/** The body is over the limit. */
	payloadTooLarge: ErrorResponse<"payloadTooLarge", 413, { maxSize: number }>;
	/** The body's content type is not one that is accepted. */
	unsupportedMediaType: ErrorResponse<
		"unsupportedMediaType",
		415,
		{ accepted: readonly string[] }
	>;
	/** A part of the request does not fit its schema. */
	schemaMismatch: ErrorResponse<"schemaMismatch", 422, SchemaMismatch>;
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
	[Name in keyof Map & string as `error:${Name}`]: Map[Name];
};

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
 * Answers with an error by name: with what the error map in the context
 * says for it, or else with an empty response of the given status.
 *
 * The framework's own errors go through this, and an app can use it for its
 * own: `return fail(ctx, "articleNotFound", 404, { slug })`. An error map
 * then decides in one place what such an answer looks like.
 *
 * An error that has nothing to say beyond its name leaves the details out:
 * `fail(ctx, "unauthenticated", 401)`.
 */
export function fail<Name extends string, const Status extends number>(
	ctx: object,
	error: Name,
	status: Status,
): ErrorResponse<Name, Status, undefined>;
export function fail<Name extends string, const Status extends number, Details>(
	ctx: object,
	error: Name,
	status: Status,
	details: Details,
	headers?: HeadersInit,
): ErrorResponse<Name, Status, Details>;
export function fail<Name extends string, const Status extends number, Details>(
	ctx: object,
	error: Name,
	status: Status,
	details?: Details,
	headers?: HeadersInit,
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
