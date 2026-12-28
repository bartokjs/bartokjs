import { defineApp, type App, type RoutingProtocol } from "./app.ts";
import {
	BRINGS_META,
	defineComposer,
	type Awaitable,
	type Composer,
	type Kind,
	type MetaKey,
	type MiddlewareNext,
} from "./composer.ts";
import {
	type ErrorHandlers,
	type ErrorKeys,
	type NamedError,
	type ResolveErrors,
} from "./errors.ts";
import {
	errorFallbackResponses,
	errorResponses,
	routeResponses,
	type RouteResponses,
} from "./declared.ts";
import type { BaseContext } from "./request.ts";
import type { ChecksBody, TakesBody } from "./takes.ts";
import {
	empty,
	responseProtocol,
	type BartokResponse,
	type SerializedResponse,
	type TypedResponse,
} from "./response.ts";

/**
 * The kind of Bartok's HTTP chains. When a step adds typed responses to a
 * chain, the built-in errors among them are replaced by the responses of
 * the error map in the context at that step.
 */
export interface HttpKind extends Kind {
	type: Composer<
		this["requires"],
		this["provides"],
		TypedResponse,
		SerializedResponse,
		this["produced"],
		HttpKind
	>;
	resolved: ResolveErrors<this["added"], this["context"]>;
}

/**
 * Starts a chain of HTTP hooks:
 *
 * ```ts
 * const handler = chain()
 * 	.derive("user", (ctx) => findUser(ctx.request))
 * 	.createHandler((ctx) => json({ name: ctx.user.name }));
 * ```
 *
 * A chain has no routes. It can be finished with a handler, used by an app
 * or a plugin for its hooks, or given to a single route.
 */
export const chain = defineComposer<
	TypedResponse,
	SerializedResponse,
	HttpKind,
	BaseContext
>(responseProtocol);

/**
 * Creates a chain that sets a meta entry and does nothing else, for a
 * single route or for `use`:
 *
 * ```ts
 * app.post("/files", meta(bodyLimit, 50_000_000), () => …);
 * ```
 *
 * The same as `chain().meta(key, value)`. Takes a value, or a function that
 * receives the entry's current value and returns the new value. See
 * `defineMeta`.
 */
export function meta<T, D extends T | undefined>(
	key: MetaKey<T, D>,
	value: NoInfer<T> | ((current: NoInfer<T> | D) => NoInfer<T>),
) {
	return chain().meta(key, value);
}

/**
 * The type of an HTTP chain, by the keys that it adds to the context, the
 * context that it requires, and the typed responses that it can return. Use
 * it as the return type of a function that returns a chain:
 *
 * ```ts
 * function locale(fallback: string): Chain<{ locale: string }> {
 * 	return chain().derive(
 * 		"locale",
 * 		(ctx) => ctx.request.headers.get("accept-language") ?? fallback,
 * 	);
 * }
 * ```
 *
 * By default, the required context is `BaseContext`, as for `chain()`. A
 * chain that is created with `chain<BaseContext & { session: Session }>()`
 * has the type
 * `Chain<{ user: User }, BaseContext & { session: Session }>`.
 */
export type Chain<
	Provides = {},
	Requires = BaseContext,
	Produced extends TypedResponse = never,
> = Composer<
	Requires,
	Provides,
	TypedResponse,
	SerializedResponse,
	Produced,
	HttpKind
>;

/**
 * The type of an HTTP plugin, by the keys that it adds to the context, the
 * context that it requires, the typed responses that it can return, and its
 * routes. Use it as the return type of a function that returns a plugin:
 *
 * ```ts
 * function listed(): Plugin {
 * 	return plugin().onRoutesResolved(({ routes }) => {
 * 		for (const route of routes) console.log(route.method, route.pattern);
 * 	});
 * }
 * ```
 *
 * The type arguments are those of `Chain`, in the same order, and then the
 * routes, as `RoutesOf` returns them, for a plugin that has routes which the
 * typed client should know.
 */
export type Plugin<
	Provides = {},
	Requires = BaseContext,
	Produced extends TypedResponse = never,
	Routes = never,
> = App<
	Requires,
	Provides,
	TypedResponse,
	SerializedResponse,
	Produced,
	Routes,
	true,
	HttpKind
>;

/**
 * The type of an HTTP middleware's `next`, for where the type is written
 * out. With a type argument, it is the `next` of `useDerive`, which takes
 * the key's value:
 *
 * ```ts
 * app.useDerive("tx", (ctx, next: Next<Tx>) =>
 * 	db.transaction((tx) => next(tx)),
 * );
 * ```
 */
export type Next<Value = never> = MiddlewareNext<SerializedResponse, Value>;

/**
 * Declares the request body of the routes after it, for the typed client,
 * where no body parser declares it: for a handler that reads the body
 * itself, or a mounted Fetch API handler.
 *
 * ```ts
 * app.post("/users", takes<NewUser>(), hono.handler);
 * ```
 *
 * It is only a claim in the types. No hook runs, and nothing is validated.
 * The typed client sends the body as JSON, unless another content type is
 * given:
 *
 * ```ts
 * app.put("/avatar", takes<SentBytes, "image/*">(), (ctx) => ...);
 * ```
 */
export function takes<Body, Type extends string = "application/json">(): Chain<
	TakesBody<Record<Type, Body>> & ChecksBody<never>,
	{}
> {
	return chain() as any;
}

/**
 * Functions that an app uses to read a request's method and path, and to
 * create the response when no route matches.
 */
export const routingProtocol: RoutingProtocol<
	TypedResponse,
	SerializedResponse
> = {
	method: (ctx: BaseContext) => ctx.request.method,
	path: (ctx: BaseContext) => ctx.request.path,
	rewrite: (ctx: BaseContext, path) => ctx.request.rewrite(path),
	createMissResponse(_ctx: BaseContext, status, allow) {
		const response =
			status === 405
				? empty({ status, headers: { allow: (allow ?? []).join(", ") } })
				: empty({ status });
		// For an adapter that has somewhere else to send the request.
		(response as unknown as BartokResponse).noRoute = true;
		return response;
	},
};

const starters = defineApp<
	TypedResponse,
	SerializedResponse,
	HttpKind,
	BaseContext
>(responseProtocol, routingProtocol);

/**
 * Starts an app: a chain of hooks with routes.
 *
 * ```ts
 * const app = bartok()
 * 	.derive("user", (ctx) => findUser(ctx.request))
 * 	.get("/users/{id}", (ctx) => json({ id: ctx.params.id }));
 *
 * const handler = app.createHandler();
 * ```
 *
 * When another app uses this app, its routes are added, and its hooks only
 * apply to its own routes. See `plugin` for the other kind.
 */
export const bartok = starters.app;

/**
 * Starts a plugin: a chain of hooks with routes, like an app. When an app
 * uses a plugin, the plugin's routes are added, and its hooks keep applying
 * to what follows, as if its calls were written in that place.
 *
 * For hooks without routes, a chain is enough, unless one of them is
 * `onRoutesResolved()`, which only an app and a plugin have.
 */
export const plugin = starters.plugin;

/**
 * Defines the responses for errors by name, in place of an empty response
 * with the error's status:
 *
 * ```ts
 * app.use(
 * 	errorMap({
 * 		invalidJson: () => json({ message: "Not JSON" }, { status: 400 }),
 * 		schemaMismatch: ({ issues }) => json({ issues }, { status: 422 }),
 * 	}),
 * );
 * ```
 *
 * Like a hook, it applies to what comes after it in the chain. A subapp or
 * a group can add its own entries, to change the responses for some names.
 * The other entries still apply. A route that can fail with an error has
 * the entry's response among its response types.
 *
 * See `BuiltinErrors` for the names that Bartok itself fails with. Other
 * names belong to plugins or apps, which pass them to `fail`.
 *
 * A function as the second argument is the fallback: it defines the
 * response for every error that has no entry, in this map or in a map
 * before it. It receives the error's name, status, details, and headers:
 *
 * ```ts
 * app.use(
 * 	errorMap(
 * 		{ schemaMismatch: ({ issues }) => json({ issues }, { status: 422 }) },
 * 		({ name, status, headers }) => json({ error: name }, { status, headers }),
 * 	),
 * );
 * ```
 *
 * A route that can fail with such an error has the fallback's response
 * among its response types, with the error's status, and with the error's
 * name where the fallback put the name in a JSON body.
 *
 * The error map does not handle the router's responses to a request that
 * matches no route (404, 405, 400), because no hook runs for such a
 * request. See `onNoRoute`.
 */
export function errorMap<const Map extends ErrorHandlers<Map>>(
	map: Map,
): Chain<ErrorKeys<Map>, {}>;
export function errorMap<
	const Map extends ErrorHandlers<Map>,
	Result extends Awaitable<TypedResponse | SerializedResponse>,
>(
	map: Map,
	fallback: (error: NamedError, ctx: BaseContext) => Result,
): Chain<
	ErrorKeys<Map> & {
		"~errorFallback": (error: NamedError, ctx: BaseContext) => Result;
	},
	{}
>;
export function errorMap(
	map: Record<string, Declaring>,
	fallback?: Declaring,
): unknown {
	// One context key for each name, so that giving a name again replaces
	// that entry alone, by the rule for keys that are defined twice.
	let built: any = chain();
	// What each entry declared that it answers with (`responses(map, fn)`),
	// for tools that describe an app.
	const declared: Record<string, RouteResponses | undefined> = {};
	let any = false;
	for (const name of Object.keys(map)) {
		const entry = map[name]!;
		built = built.decorate(`~error:${name}`, entry);
		declared[name] = saidBy(entry);
		any ||= declared[name] !== undefined;
	}

	// The fallback is a key of its own, which is no error's: a name is asked
	// for first, so an entry of any map answers before the fallback of any.
	const saidByFallback = fallback && saidBy(fallback);
	if (fallback !== undefined) {
		built = built.decorate("~errorFallback", fallback);
	}

	// A map that declares nothing sets no meta, so that the routes after it
	// do not have any on its account. What it leaves standing is what an
	// earlier map declared for a name that it gives again, or for its
	// fallback: `Undeclared` names the routes where that matters.
	if (!any && saidByFallback === undefined) return built;

	if (fallback !== undefined) {
		built = built.meta(errorFallbackResponses, () => saidByFallback);
	}

	return built.meta(
		errorResponses,
		(current: Readonly<Record<string, RouteResponses>>) => {
			const next: Record<string, RouteResponses> = { ...current };
			for (const name of Object.keys(declared)) {
				const said = declared[name];
				if (said === undefined) delete next[name];
				else next[name] = said;
			}
			return next;
		},
	);
}

// An entry or a fallback, with what `responses()` left on it.
type Declaring = ((...args: any[]) => unknown) & {
	[BRINGS_META]?: [unknown, (current: RouteResponses) => RouteResponses][];
};

// What an entry or a fallback declared that it answers with: every
// `responses()` around it, the innermost first.
function saidBy(fn: Declaring): RouteResponses | undefined {
	let said: RouteResponses | undefined;
	for (const [key, set] of fn[BRINGS_META] ?? []) {
		if (key === routeResponses) said = set(said ?? {});
	}
	return said;
}
