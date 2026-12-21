import type { RouteDef, RoutesOf } from "./app.ts";
import { BRINGS_META, type Composer } from "./composer.ts";
import {
	declaring,
	raising,
	routeErrors,
	routeResponses,
	type AnsweredBy,
	type Declares,
	type Raised,
	type Raises,
	type ResponseSchemas,
} from "./declared.ts";
import type { BuiltinErrors, ErrorResponse } from "./errors.ts";
import { chain, type HttpKind } from "./http.ts";
import type { BaseContext } from "./request.ts";
import type { SerializedResponse, TypedResponse } from "./response.ts";

// What of a function's typed responses its declaration does not have. An
// error by name is not among them: what is answered for it is the error
// map's to declare.
type Unfit<Map, Result> = Exclude<
	Extract<Awaited<Result>, TypedResponse>,
	AnsweredBy<Map> | ErrorResponse<any, any, any>
>;

/**
 * Declares what a chain answers with, by status: a schema for the body, or
 * `true` for the status alone. A guard has it in its own chain,
 * so the declaration is wherever the guard is used:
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
 * put.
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
): // A chain, written out. As `Chain<…>` the same type cost the compiler a
// seventh more instantiations for an app of twenty routes that has one
// declaration before them.
Composer<
	BaseContext,
	{},
	TypedResponse,
	SerializedResponse,
	Declares<keyof Map & number>,
	HttpKind
>;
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
	? (...args: Args) => Result | Declares<keyof Map & number>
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

// A function with what it brings to the meta of the routes that it runs
// for: pairs of an entry and what sets it, in the order they were said.
type Bringing = ((...args: any[]) => unknown) & {
	[BRINGS_META]?: [unknown, unknown][];
};

/** The errors that are said to be raised: each name with its status. */
export type RaisedErrors = Readonly<Record<string, number>>;

// What of the errors that a function raises was not said, or was said
// with another status.
type UnsaidBy<Map, Result> = Exclude<
	Extract<Awaited<Result>, ErrorResponse<any, any, any>>,
	{
		[Name in keyof Map & string]: ErrorResponse<Name, Map[Name] & number, any>;
	}[keyof Map & string]
>;

/**
 * Says which errors a chain raises by name, each with the status that
 * `fail()` is given for it. A guard has it in its own chain, and a route
 * whose handler raises an error has it before the handler:
 *
 * ```ts
 * app.get("/notes/{id}", raises({ noteNotFound: 404 }), (ctx) =>
 * 	fail(ctx, "noteNotFound", 404, { id: ctx.params.id }),
 * );
 * ```
 *
 * With a function it returns that function, with what it raises said: a
 * hook. The errors that the function returns are then held to what was
 * said by the types.
 *
 * ```ts
 * chain().beforeHandler(
 * 	raises({ unauthenticated: 401 }, (ctx) =>
 * 		signedIn(ctx) ? undefined : fail(ctx, "unauthenticated", 401),
 * 	),
 * );
 * ```
 *
 * It changes nothing of what is sent. It writes `routeErrors`, the entry
 * of the meta that tools which describe an app read: such a tool has what
 * an error map answers for an error only for the routes that raise it. And
 * it says the names in the types, where `Undeclared` compares them with
 * the errors that the routes raise.
 *
 * What Bartok's own parsers and plugins raise, they say by themselves.
 */
export function raises<const Map extends RaisedErrors>(
	map: Map,
): Composer<
	BaseContext,
	{},
	TypedResponse,
	SerializedResponse,
	Raises<keyof Map & string>,
	HttpKind
>;
export function raises<
	const Map extends RaisedErrors,
	Args extends any[],
	Result,
>(
	map: Map,
	fn: (...args: Args) => Result,
): [UnsaidBy<Map, Result>] extends [never]
	? (...args: Args) => Result | Raises<keyof Map & string>
	: {
			"The function raises what was not said, or with another status": UnsaidBy<
				Map,
				Result
			>;
		};
export function raises(map: RaisedErrors, fn?: Bringing): unknown {
	const say = raising(map);
	if (fn === undefined) return chain().meta(routeErrors, say);

	(fn[BRINGS_META] ??= []).push([routeErrors, say]);
	return fn;
}

type StatusOf<R> = R extends { readonly status: infer Status } ? Status : never;
type DeclaredOf<R> = R extends Declares<infer Status> ? Status : never;

// An error that no error map answers is an empty response of the error's
// own status, which is for whatever raises it to say.
type Plain<R> = R extends ErrorResponse<any, any, any> ? never : R;

type SaidBy<R> = R extends Raises<infer Name> ? Name : never;

// The statuses that the entries of the error map declared for the errors
// that were said to be raised.
type AnsweredFor<R, Said> =
	R extends Raised<infer Name, infer Status>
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

// What Bartok's own parsers and plugins raise, they say by themselves when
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
 * raise an error by name that nothing said, each with those statuses and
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
 * An error is asked for by its name (`raises()`) when no error map answers
 * it, in which case its own status is not asked for as well, and when the
 * entry that answers it declares what it answers with. What Bartok's own
 * parsers and plugins raise is not asked for: they say it themselves.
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
