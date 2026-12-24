import type { App, RouteDef } from "./app.ts";
import {
	STRIPS_PREFIX,
	type Awaitable,
	type ResolvedRoute,
} from "./composer.ts";
import { bartok, type HttpKind } from "./http.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import { isValidHost } from "./request-target.ts";
import {
	BartokResponse,
	type SerializedResponse,
	type TypedResponse,
} from "./response.ts";

/**
 * A Fetch API handler, such as the one of an authentication library, tRPC,
 * GraphQL Yoga, or another framework. It takes a `Request` and returns a
 * `Response`. `mount()` also passes it the route's context, as its second
 * argument.
 */
export type FetchHandler<Ctx = BaseContext> = (
	request: Request,
	ctx: Ctx & { route: ResolvedRoute },
) => Awaitable<Response>;

export interface MountOptions {
	/**
	 * Whether the handler receives its paths without the prefix that the
	 * route is mounted under, which is what most handlers expect. Under
	 * `/api`, the handler sees `/users` for `/api/users`, and `/` for `/api`.
	 * Defaults to `true`.
	 *
	 * Use `false` for a handler that is configured with the path where it is
	 * served, such as Better Auth with its `basePath`.
	 */
	stripPrefix?: boolean;
	/**
	 * Creates the `Request` that the handler receives, in place of
	 * `request.toWebRequest(path)`. `path` is the path that the handler
	 * should see: the path that the request was routed by, without the
	 * prefix unless `stripPrefix` is `false`. The returned request's URL
	 * should have that path.
	 *
	 * Use it for a `Request` that costs less than the platform's own, where
	 * that matters. On Node, creating the `Request` is the largest part of a
	 * mount's cost. Some objects are compatible with `Request` and only read
	 * Node's request when something accesses them. Whatever such an object
	 * cannot do that a `Request` can is between the object and the handler.
	 *
	 * ```ts
	 * mount(handler, {
	 * 	toRequest: (request, path) =>
	 * 		request.adapter.name === "node-http"
	 * 			? new CheapRequest(request.adapter.req, path)
	 * 			: request.toWebRequest(path),
	 * });
	 * ```
	 */
	toRequest?: (request: BartokRequest, path: string) => Request;
}

// What a route that runs a mounted handler needs of its context.
type Mounted<Ctx> = Ctx & { route: ResolvedRoute };

/**
 * App that `mount()` returns, with a single route that matches every method
 * and every path. Its `handler` is that route's handler, for use in the
 * routes of other apps.
 */
export type Mount<Ctx = BaseContext> = App<
	Ctx,
	{},
	TypedResponse,
	SerializedResponse,
	never,
	RouteDef<"", "{+rest}", never, {}>,
	false,
	HttpKind
> & {
	/**
	 * Handler for a route of an ordinary app, which declares the mounted
	 * handler's routes one by one.
	 */
	handler: (ctx: Mounted<Ctx>) => Promise<Response>;
	/**
	 * Returns the same handler, with a claim about the route's responses for
	 * the typed client. The claim is trusted and not verified.
	 */
	answers<Responses extends TypedResponse>(): (
		ctx: Mounted<Ctx>,
	) => Promise<Responses>;
};

/**
 * Mounts a Fetch API handler. Returns an app that passes every request
 * under the path where it is used to the handler, as a `Request`, and
 * answers with the handler's `Response`.
 *
 * ```ts
 * const app = bartok()
 * 	.use("/api/auth", mount(auth.handler, { stripPrefix: false }))
 * 	.use("/graphql", mount(yoga.fetch));
 * ```
 *
 * The returned app has a single route that matches every method and every
 * path. The outer app's hooks before the `use` run for that route, and a
 * route of the outer app with a more specific pattern matches first.
 *
 * **With routes.** An app cannot know a mounted handler's routes, but they
 * can be declared. The returned `handler` is a handler for a route of an
 * ordinary app. Such a route can have everything that a route can have (its
 * own chain, meta, CORS options), the route hooks receive it, and a method
 * that is not declared gets a 405:
 *
 * ```ts
 * const hono = mount(honoApp.fetch);
 *
 * const api = bartok()
 * 	.get("/users/{id}", hono.handler)
 * 	.post("/users", loggedIn, hono.handler);
 *
 * app.use("/api", api);
 * ```
 *
 * **With types.** `answers<Responses>()` returns the same handler with a
 * claim about the route's responses, and the chain `takes<Body>()` declares
 * what a client has to send. The typed client trusts both claims. Nothing
 * verifies them. The `afterHandler` hooks do not run for such a route,
 * because the handler returns a `Response`, whatever the type declares.
 *
 * ```ts
 * bartok().post(
 * 	"/users",
 * 	takes<NewUser>(),
 * 	hono.answers<JsonResponse<User, 201> | JsonResponse<Problem, 422>>(),
 * );
 * ```
 *
 * **The request** is created from Bartok's request: its scheme, its host,
 * the path that it was routed by (without the prefix, unless `stripPrefix`
 * is `false`), its query string, its headers, and its body. The handler
 * reads the body, so a mount must come before any body parser. A request
 * whose `Host` header is not a valid host has no URL, and gets a 400.
 * `toRequest` creates the `Request` another way.
 */
export function mount<Ctx extends BaseContext = BaseContext>(
	fetchHandler: FetchHandler<Ctx>,
	options: MountOptions = {},
): Mount<Ctx> {
	const stripPrefix = options.stripPrefix !== false;
	const toRequest = options.toRequest;

	const handler = (ctx: Mounted<Ctx>): Awaitable<Response | BartokResponse> => {
		const request = ctx.request;
		if (!isValidHost(request.rawHost)) {
			return new BartokResponse(null, { status: 400 });
		}

		let path = request.path;
		if (stripPrefix) {
			// What the route was put under is the start of every path that it
			// answers, in the same canonical form.
			const prefix = ctx.route.prefix;
			if (prefix !== "/") path = path.slice(prefix.length) || "/";
		}

		let web: Request;
		try {
			web = toRequest ? toRequest(request, path) : request.toWebRequest(path);
		} catch (error) {
			if (error instanceof TypeError && request.bodyUsed) {
				throw new TypeError(
					"mount() cannot give the body of this request to its handler, because it was read already. A body can be read once. Use the mount, or the route of its handler, before any body parser.",
					{ cause: error },
				);
			}

			throw error;
		}

		return fetchHandler(web, ctx);
	};
	// For an alias of a route with this handler.
	(handler as { [STRIPS_PREFIX]?: boolean })[STRIPS_PREFIX] = stripPrefix;

	// The types of a route are worked out from a context that is known,
	// which the one of a function with a type parameter is not: what this
	// is for a context that is known is `Mount`, written out.
	const app = (bartok as any)().all("{+rest}", handler);

	return Object.assign(app, { handler, answers: () => handler });
}
