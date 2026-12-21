import type { RouteDef, RoutesOf } from "./app.ts";
import { BRINGS_META, type Composer } from "./composer.ts";
import {
	declaring,
	routeResponses,
	type AnsweredBy,
	type Declares,
	type ResponseSchemas,
	type RouteResponses,
} from "./declared.ts";
import type { ErrorResponse } from "./errors.ts";
import { chain, type HttpKind } from "./http.ts";
import type { BaseContext } from "./request.ts";
import type { SerializedResponse, TypedResponse } from "./response.ts";

// What of a function's typed responses its declaration does not have.
type Unfit<Map, Result> = Exclude<
	Extract<Awaited<Result>, TypedResponse>,
	AnsweredBy<Map>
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
export function responses(
	map: ResponseSchemas,
	fn?: ((...args: any[]) => unknown) & {
		[BRINGS_META]?: [
			typeof routeResponses,
			(current: RouteResponses) => RouteResponses,
		];
	},
): unknown {
	const declare = declaring(map);
	if (fn === undefined) return chain().meta(routeResponses, declare);

	// The function is the one that was given, so that it costs a request
	// nothing: whatever takes it looks for the declaration once.
	const before = fn[BRINGS_META]?.[1];
	fn[BRINGS_META] = [
		routeResponses,
		before === undefined ? declare : (current) => declare(before(current)),
	];
	return fn;
}

type StatusOf<R> = R extends { readonly status: infer Status } ? Status : never;
type DeclaredOf<R> = R extends Declares<infer Status> ? Status : never;

// An error that no error map answers is an empty response of the error's
// own status, which is for whatever raises it to say.
type Plain<R> = R extends ErrorResponse<any, any, any> ? never : R;

type Missing<Route> =
	Route extends RouteDef<any, any, infer R, any>
		? Exclude<StatusOf<Plain<R>>, DeclaredOf<R>>
		: never;

/**
 * The routes of an app that answer with a status that nothing declared,
 * each with those statuses, under its method and its pattern:
 *
 * ```ts
 * type Missing = Undeclared<typeof app>;
 * // { "GET /notes/{id}": 404; "POST /notes": 401 | 403 }
 * ```
 *
 * A route's type has every typed response that the route can give: what
 * its handler returns, what the hooks before it answer, and what the app's
 * error map makes of an error. This compares their statuses with those
 * that `responses()` and `schema({ response })` declared for the route.
 *
 * It does not have a response without a type (a `Response` that a handler
 * returns), nor what the router answers when no route does. And an error
 * that is raised by name and that no error map answers is not missing.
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
