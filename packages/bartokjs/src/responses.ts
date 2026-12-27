import type { RouteDef, RoutesOf } from "./app.ts";
import { BRINGS_META } from "./composer.ts";
import {
	declaring,
	failingWith,
	routeErrors,
	routeResponses,
	type AnsweredBy,
	type Declares,
	type MappedError,
	type FailsWith,
	type ResponseSchemas,
} from "./declared.ts";
import type { BuiltinErrors, ErrorResponse } from "./errors.ts";
import { chain, type Chain } from "./http.ts";
import type { BaseContext } from "./request.ts";
import type { TypedResponse } from "./response.ts";

// What of a function's typed responses its declaration does not have. An
// error by name is not among them: what is answered for it is the error
// map's to declare.
type Unfit<Map, Result> = Exclude<
	OfEach<Extract<Awaited<Result>, TypedResponse>, keyof Map & number>,
	AnsweredBy<Map> | ErrorResponse<any, any, any>
>;

// A response whose status is `number`, as that of an error map's fallback
// is, which answers with the status that it was given: it stands for a
// response of each declared status, and has to fit every one of them.
type OfEach<R, Status extends number> =
	R extends ErrorResponse<any, any, any>
		? R
		: R extends TypedResponse<
					infer Body,
					infer Given,
					infer Type,
					infer ClientBody
			  >
			? number extends Given
				? [Status] extends [never]
					? R
					: Status extends number
						? TypedResponse<Body, Status, Type, ClientBody>
						: never
				: R
			: R;

/**
 * Declares a chain's responses by status. A value is a schema for a JSON
 * body, `true` for the status alone, or a `DeclaredResponse` with the
 * bodies by content type, the headers, and a description. A guard that
 * uses `responses()` in its own chain carries the declaration wherever the
 * guard is used:
 *
 * ```ts
 * const membersOnly = chain()
 * 	.use(responses({ 401: Problem }))
 * 	.beforeHandler((ctx) => (signedIn(ctx) ? undefined : notSignedIn()));
 * ```
 *
 * With a function as the second argument, declares the responses on the
 * function and returns it, for a hook or an error map entry. The type
 * checker checks the function's return type against the declaration. The
 * declaration applies where the function is passed. A call to the returned
 * function does not compile, because a call would declare nothing.
 *
 * ```ts
 * chain().beforeHandler(
 * 	responses({ 401: Problem }, (ctx) =>
 * 		signedIn(ctx) ? undefined : notSignedIn(),
 * 	),
 * );
 *
 * errorMap({
 * 	schemaMismatch: responses({ 422: Problem }, ({ issues }) =>
 * 		json({ code: "invalid", issues }, { status: 422 }),
 * 	),
 * });
 * ```
 *
 * Does not validate responses at run time. Writes the `routeResponses` meta
 * entry, which tools that describe an app read. Adds the statuses to the
 * types, where `Undeclared` compares them with the routes' responses.
 *
 * A route declares its own handler's responses with `schema({ response })`.
 */
export function responses<const Map extends ResponseSchemas>(
	map: Map,
): Chain<{}, BaseContext, Declares<keyof Map & number>>;
export function responses<
	const Map extends ResponseSchemas,
	Args extends any[],
	Result,
>(
	map: Map,
	fn: (...args: Args) => Result,
): // The check is in what is returned and not on the parameter: a function
// that reads its arguments would have `Result` inferred from where it is
// given, before its own body is looked at.
[Unfit<Map, Result>] extends [never]
	? (this: NotCalled, ...args: Args) => Result | Declares<keyof Map & number>
	: {
			"The function answers with what its declaration does not have": Unfit<
				Map,
				Result
			>;
		};
export function responses(map: ResponseSchemas, fn?: Bringing): unknown {
	const declare = declaring(map);
	if (fn === undefined) return chain().meta(routeResponses, declare);

	// The function is the one that was given, so that it costs a request
	// nothing: whatever takes it looks for the declaration once.
	(fn[BRINGS_META] ??= []).push([routeResponses, declare]);
	return fn;
}

// The `this` of a function that declares. A hook or an error map takes
// the function whatever its `this` is, and a call of it by its name has no
// `this` and does not compile, with these words in the error: such a call
// would have the declaration in the types of whatever called it, and
// nowhere else.
type NotCalled =
	"The result of responses() or failsWith() must be passed to a hook or to an error map, and cannot be called";

// A function with what it brings to the meta of the routes that it runs
// for: pairs of an entry and what sets it, in the order they were said.
type Bringing = ((...args: any[]) => unknown) & {
	[BRINGS_META]?: [unknown, unknown][];
};

/** Errors that `failsWith()` declares, each name with its status. */
export type Failures = Readonly<Record<string, number>>;

// The errors that a function fails with and that were not declared, or
// were declared with another status.
type UndeclaredBy<Map, Result> = Exclude<
	Extract<Awaited<Result>, ErrorResponse<any, any, any>>,
	{
		[Name in keyof Map & string]: ErrorResponse<Name, Map[Name] & number, any>;
	}[keyof Map & string]
>;

/**
 * Declares the errors by name that a chain fails with, each with the status
 * that `fail()` is called with. A guard uses `failsWith()` in its own
 * chain, and a route whose handler fails with an error uses it before the
 * handler:
 *
 * ```ts
 * app.get("/notes/{id}", failsWith({ noteNotFound: 404 }), (ctx) =>
 * 	fail(ctx, "noteNotFound", 404, { id: ctx.params.id }),
 * );
 * ```
 *
 * With a function as the second argument, declares the errors on the
 * function and returns it, for a hook. The type checker checks the errors
 * that the function returns against the declaration. A call to the
 * returned function does not compile, because a call would declare
 * nothing.
 *
 * ```ts
 * chain().beforeHandler(
 * 	failsWith({ unauthenticated: 401 }, (ctx) =>
 * 		signedIn(ctx) ? undefined : fail(ctx, "unauthenticated", 401),
 * 	),
 * );
 * ```
 *
 * Does not change what is sent. Writes the `routeErrors` meta entry, which
 * tools that describe an app read. Such a tool adds an error map entry's
 * response only to the routes that fail with the error. Adds the names to
 * the types, where `Undeclared` compares them with the errors that the
 * routes fail with.
 *
 * Bartok's own parsers and plugins declare their errors themselves.
 */
export function failsWith<const Map extends Failures>(
	map: Map,
): Chain<{}, BaseContext, FailsWith<keyof Map & string>>;
export function failsWith<
	const Map extends Failures,
	Args extends any[],
	Result,
>(
	map: Map,
	fn: (...args: Args) => Result,
): [UndeclaredBy<Map, Result>] extends [never]
	? (this: NotCalled, ...args: Args) => Result | FailsWith<keyof Map & string>
	: {
			"The function fails with what was not declared, or with another status": UndeclaredBy<
				Map,
				Result
			>;
		};
export function failsWith(map: Failures, fn?: Bringing): unknown {
	const declare = failingWith(map);
	if (fn === undefined) return chain().meta(routeErrors, declare);

	(fn[BRINGS_META] ??= []).push([routeErrors, declare]);
	return fn;
}

type StatusOf<R> = R extends { readonly status: infer Status } ? Status : never;
type DeclaredOf<R> = R extends Declares<infer Status> ? Status : never;

// An error that no error map answers is an empty response of the error's
// own status, which is for whatever fails with it to declare.
type Plain<R> = R extends ErrorResponse<any, any, any> ? never : R;

type SaidBy<R> = R extends FailsWith<infer Name> ? Name : never;

// The statuses that the entries of the error map declared for the errors
// that were declared with `failsWith()`.
type AnsweredFor<R, Said> =
	R extends MappedError<infer Name, infer Status>
		? Name extends Said
			? Status
			: never
		: never;

// The errors that no error map answers, by name: such a one is its own
// empty response, which is declared by saying the error, or by declaring
// its status as any other.
type Unsaid<R, Declared, Said> =
	R extends ErrorResponse<infer Name, infer Status, any>
		? Name extends Said
			? never
			: Status extends Declared
				? never
				: Name
		: never;

// What Bartok's own parsers and plugins fail with, they declare themselves when
// the program runs, and it is not asked of the types again. `negotiate()`
// is a function that a handler calls, which can say nothing.
type SaidByItself = Exclude<keyof BuiltinErrors, "notAcceptable">;

type Missing<Route> =
	Route extends RouteDef<any, any, infer R, any>
		? MissingIn<R, DeclaredOf<R>, SaidBy<R> | SaidByItself>
		: never;

type MissingIn<R, Declared, Said> =
	| Exclude<StatusOf<Plain<R>>, Declared | AnsweredFor<R, Said>>
	| Unsaid<R, Declared, Said>;

/**
 * Routes of an app that return an undeclared status or fail with an
 * undeclared error by name, each with those statuses and names, keyed by
 * its method and pattern:
 *
 * ```ts
 * type Missing = Undeclared<typeof app>;
 * // { "GET /notes/{id}": 404; "POST /notes": 401 | "noteNotFound" }
 * ```
 *
 * A route's type includes every typed response that the route can return:
 * the handler's responses, the responses of the hooks before it, and the
 * error map's responses for its errors. `Undeclared` compares their
 * statuses with the statuses that `responses()` and `schema({ response })`
 * declare for the route.
 *
 * `Undeclared` also accepts an error by name that is declared with
 * `failsWith()`, in two cases: when no error map entry handles the error,
 * and when the entry that handles it declares its response. In the first
 * case, `Undeclared` lists the error by its name and not by its status.
 * Bartok's own parsers and plugins declare their errors themselves, so
 * `Undeclared` does not list them.
 *
 * Does not list responses that are not typed (a `Response` that a handler
 * returns), or the router's responses to requests that match no route.
 */
export type Undeclared<A> = {
	[
		Route in RoutesOf<A> as [Missing<Route>] extends [never]
			? never
			: Route extends {
						method: infer Method extends string;
						pattern: infer Pattern extends string;
				  }
				? `${Method} ${Pattern}`
				: never
	]: Missing<Route>;
};

/**
 * `true` when every status that an app's routes return is declared.
 * Assigning `true` to a constant of this type next to the app makes the app
 * fail to compile until every response is declared:
 *
 * ```ts
 * const documented: Documented<typeof app> = true;
 * ```
 *
 * The type error names the undeclared responses, as `Undeclared` lists
 * them.
 */
export type Documented<A> = keyof Undeclared<A> extends never
	? true
	: { "Responses that nothing declares": Undeclared<A> };
