import { defineApp, type RoutingProtocol } from "./app.ts";
import {
	BRINGS_META,
	defineComposer,
	type Composer,
	type Kind,
	type MetaKey,
	type MiddlewareNext,
} from "./composer.ts";
import {
	type ErrorHandlers,
	type ErrorKeys,
	type ResolveErrors,
} from "./errors.ts";
import {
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
 * The kind of Bartok's chains for HTTP. Where a step adds typed responses
 * to a chain, the built-in errors among them are replaced by what the error
 * map in the context at that step makes of them.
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
 * Starts a chain of hooks for HTTP:
 *
 * ```ts
 * const handler = chain()
 * 	.derive("user", (ctx) => findUser(ctx.request))
 * 	.createHandler((ctx) => json({ name: ctx.user.name }));
 * ```
 *
 * A chain has no routes. It can be finished with a handler, used by an app
 * or a plugin for its hooks, or given to one route.
 */
export const chain = defineComposer<
	TypedResponse,
	SerializedResponse,
	HttpKind,
	BaseContext
>(responseProtocol);

/**
 * A chain that sets an entry of the meta and does nothing else, to give to
 * one route or to `use`:
 *
 * ```ts
 * app.post("/files", meta(bodyLimit, 50_000_000), () => …);
 * ```
 *
 * It is `chain().meta(key, value)`, and takes what that takes: a value,
 * or a function that is given what the entry is at that point and returns
 * what it is to be. See `defineMeta`.
 */
export function meta<T, D extends T | undefined>(
	key: MetaKey<T, D>,
	value: NoInfer<T> | ((current: NoInfer<T> | D) => NoInfer<T>),
) {
	return chain().meta(key, value);
}

/**
 * A chain of hooks for HTTP, by what it adds to the context, what it needs
 * to find there, and what it can answer with. This is the type to give a
 * function that returns a chain:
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
 * What it needs is the context of every request unless it is said, which
 * is what `chain()` makes: `Chain<{ user: User }, BaseContext & { session: Session }>`
 * for one that is made with `chain<BaseContext & { session: Session }>()`.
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
 * The `next` of a middleware for HTTP, for where its type is written. With
 * a type argument it is the `next` of `useDerive`, which takes the value of
 * the key:
 *
 * ```ts
 * app.useDerive("tx", (ctx, next: Next<Tx>) =>
 * 	db.transaction((tx) => next(tx)),
 * );
 * ```
 */
export type Next<Value = never> = MiddlewareNext<SerializedResponse, Value>;

/**
 * Says what body the routes after it take, for the typed client, where no
 * parser says it: a handler that reads the body itself, or a mounted
 * handler of the Fetch API.
 *
 * ```ts
 * app.post("/users", takes<NewUser>(), hono.handler);
 * ```
 *
 * It is a claim in the types and nothing else: no hook runs, and nothing
 * is checked. The client sends the body as JSON, unless another content
 * type is named:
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

/** How an app finds the method and the path, and answers when no route can. */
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
 * When another app uses it, it gives its routes and keeps its hooks to
 * them. See `plugin` for the other kind.
 */
export const bartok = starters.app;

/**
 * Starts a plugin: like an app, but when an app uses it, its hooks go on
 * applying to what follows, as if its calls were written in that place.
 *
 * For hooks alone, a chain is enough.
 */
export const plugin = starters.plugin;

/**
 * Says what to answer for errors, by name, in place of an empty response
 * with a status:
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
 * It applies to what comes after it in the chain, like a hook. An app that
 * is used, or a group, can give entries of its own for the names it wants
 * to answer differently; the others stay as they are. The types of a
 * route's responses follow: where an error can occur, the route has the
 * type of what the entry returns.
 *
 * See `BuiltinErrors` for the names that Bartok itself fails with. Other
 * names are a plugin's or an app's own, given to `fail`.
 *
 * What the router answers when no route does (404, 405, 400) is not among
 * them: no hook runs for such a request, so no map is there. See
 * `onNoRoute`.
 */
export function errorMap<const Map extends ErrorHandlers<Map>>(
	map: Map,
): Chain<ErrorKeys<Map>, {}> {
	// One context key for each name, so that giving a name again replaces
	// that entry alone, by the rule for keys that are defined twice.
	let built: any = chain();
	// What each entry declared that it answers with (`responses(map, fn)`),
	// for tools that describe an app.
	const declared: Record<string, RouteResponses | undefined> = {};
	let any = false;
	for (const name of Object.keys(map)) {
		const entry = (map as any)[name];
		built = built.decorate(`error:${name}`, entry);
		// Every `responses()` around the entry, the innermost first.
		let said: RouteResponses | undefined;
		for (const [key, set] of entry[BRINGS_META] ?? []) {
			if (key === routeResponses) said = set(said ?? {});
		}
		declared[name] = said;
		any ||= declared[name] !== undefined;
	}

	// A map that declares nothing sets no meta, so that the routes after it
	// do not have any on its account. What it leaves standing is what an
	// earlier map declared for a name that it gives again: `Undeclared`
	// names the routes where that matters.
	if (!any) return built;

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
