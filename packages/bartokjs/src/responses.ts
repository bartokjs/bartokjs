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
	Extract<Awaited<Result>, TypedResponse>,
	AnsweredBy<Map> | ErrorResponse<any, any, any>
>;

/**
 * Declares what a chain answers with, by status: a schema for a body of
 * JSON, `true` for the status alone, or an object with the bodies by
 * content type, the headers and a description (`DeclaredResponse`). A guard
 * has it in its own chain, so the declaration is wherever the guard is used:
 *
 * ```ts
 * const membersOnly = chain()
 * 	.use(responses({ 401: Problem }))
 * 	.beforeHandler((ctx) => (signedIn(ctx) ? undefined : notSignedIn()));
 * ```
 *
 * With a function it returns that function, declared: a hook, or an entry
 * of an error map. What the function returns is then held to the
 * declaration by the types, and the declaration is where the function is
 * put. A call of the returned function does not compile: called, it would
 * declare nothing.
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
 * It checks no response when the program runs. It writes `routeResponses`, the
 * entry of the meta that tools which describe an app read, and it says the
 * statuses in the types, where `Undeclared` compares them with what the
 * routes answer.
 *
 * A route says what its own handler returns with `schema({ response })`.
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
	"A function that declares is given to a hook or to an error map, and is not called";

// A function with what it brings to the meta of the routes that it runs
// for: pairs of an entry and what sets it, in the order they were said.
type Bringing = ((...args: any[]) => unknown) & {
	[BRINGS_META]?: [unknown, unknown][];
};

/** The errors that are declared with `failsWith()`: each name with its status. */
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
 * Declares the errors that a chain fails with by name, each with the
 * status that `fail()` is given for it. A guard has it in its own chain,
 * and a route whose handler fails with an error has it before the handler:
 *
 * ```ts
 * app.get("/notes/{id}", failsWith({ noteNotFound: 404 }), (ctx) =>
 * 	fail(ctx, "noteNotFound", 404, { id: ctx.params.id }),
 * );
 * ```
 *
 * With a function it returns that function, with its errors declared: a
 * hook. The errors that the function returns are then held to the
 * declaration by the types. A call of the returned function does not
 * compile: called, it would declare nothing.
 *
 * ```ts
 * chain().beforeHandler(
 * 	failsWith({ unauthenticated: 401 }, (ctx) =>
 * 		signedIn(ctx) ? undefined : fail(ctx, "unauthenticated", 401),
 * 	),
 * );
 * ```
 *
 * It changes nothing of what is sent. It writes `routeErrors`, the entry
 * of the meta that tools which describe an app read: such a tool has what
 * an error map answers for an error only for the routes that fail with it.
 * And it has the names in the types, where `Undeclared` compares them with
 * the errors that the routes fail with.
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
 * The routes of an app that answer with a status that nothing declared, or
 * fail with an error by name that nothing declared, each with those statuses and
 * names, under its method and its pattern:
 *
 * ```ts
 * type Missing = Undeclared<typeof app>;
 * // { "GET /notes/{id}": 404; "POST /notes": 401 | "noteNotFound" }
 * ```
 *
 * A route's type has every typed response that the route can give: what
 * its handler returns, what the hooks before it answer, and what the app's
 * error map makes of an error. This compares their statuses with those
 * that `responses()` and `schema({ response })` declared for the route.
 *
 * An error is asked for by its name (`failsWith()`) when no error map answers
 * it, in which case its own status is not asked for as well, and when the
 * entry that answers it declares what it answers with. What Bartok's own
 * parsers and plugins fail with is not asked for: they declare it themselves.
 *
 * It does not have a response without a type (a `Response` that a handler
 * returns), nor what the router answers when no route does.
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
 * `true` when every status that the routes of an app answer with is
 * declared, to be written where the app is, so that the app does not
 * compile otherwise:
 *
 * ```ts
 * const documented: Documented<typeof app> = true;
 * ```
 *
 * The error names what is missing, as `Undeclared` has it.
 */
export type Documented<A> = keyof Undeclared<A> extends never
	? true
	: { "Responses that nothing declares": Undeclared<A> };
