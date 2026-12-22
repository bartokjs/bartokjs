import type { App, RouteDef } from "./app.ts";
import type { Awaitable, ResolvedRoute } from "./composer.ts";
import { bartok, type HttpKind } from "./http.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import { isValidHost } from "./request-target.ts";
import {
	BartokResponse,
	type SerializedResponse,
	type TypedResponse,
} from "./response.ts";

/**
 * A handler of the Fetch API, as an authentication library, tRPC, GraphQL
 * Yoga or another framework has one: it is given a `Request` and answers
 * with a `Response`. Here it is also given the context of the route, for
 * what it needs of it.
 */
export type FetchHandler<Ctx = BaseContext> = (
	request: Request,
	ctx: Ctx & { route: ResolvedRoute },
) => Awaitable<Response>;

export interface MountOptions {
	/**
	 * Whether the handler is given its paths without the prefix that the
	 * route was put under, which is what most of them expect: used under
	 * `/api`, it sees `/users` for `/api/users`, and `/` for `/api`.
	 * Defaults to `true`.
	 *
	 * `false` is for a handler that is told its whole path itself, as
	 * Better Auth is with its `basePath`.
	 */
	stripPrefix?: boolean;
	/**
	 * Makes the `Request` that the handler is given, in place of
	 * `request.toWebRequest(path)`. `path` is the path that the handler is
	 * to see: the one that the request was routed by, without the prefix
	 * unless `stripPrefix` is `false`. The URL of what is returned should
	 * have it.
	 *
	 * It is for a `Request` that costs less than the platform's own, where
	 * that matters: on Node, making one is the largest part of what a mount
	 * costs, and there are objects that pass for one and are made of
	 * Node's request when something asks. What such an object cannot do
	 * that a `Request` can is between it and the handler.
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
 * What `mount` returns: an app with one route, for every method and every
 * path, and the handler of that route for the routes of other apps.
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
	 * The handler for a route of an ordinary app, where the routes of what
	 * is mounted are said one by one.
	 */
	handler: (ctx: Mounted<Ctx>) => Promise<Response>;
	/**
	 * The same handler, with a claim of what the route answers, for the
	 * typed client. It is trusted and not checked.
	 */
	answers<Responses extends TypedResponse>(): (
		ctx: Mounted<Ctx>,
	) => Promise<Responses>;
};

/**
 * Mounts a handler of the Fetch API: gives an app that hands every request
 * under the place where it is used to the handler, as a `Request`, and
 * answers with the handler's `Response`.
 *
 * ```ts
 * const app = bartok()
 * 	.use("/api/auth", mount(auth.handler, { stripPrefix: false }))
 * 	.use("/graphql", mount(yoga.fetch));
 * ```
 *
 * It is an app with one route, for every method and every path, so the
 * hooks that the using app has before the `use` apply to it, and a route
 * of the using app with a more exact pattern is asked first.
 *
 * **With routes.** An app cannot know the routes of such a handler. Where
 * they are known, they can be said: `handler` of what `mount` returns is
 * the handler for a route of an ordinary app, which can then have what any
 * route has (chains of its own, meta, the options of CORS), is found by the
 * route hooks, and answers a wrong method with a 405:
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
 * **With types.** `answers<Responses>()` is the same handler with a claim
 * of what the route answers, and the chain `takes<Body>()` says what a
 * client has to send. The typed client believes both. Nothing checks them,
 * and the `afterHandler` hooks do not run for such a route: what is
 * answered is a `Response`, whatever the type says.
 *
 * ```ts
 * bartok().post(
 * 	"/users",
 * 	takes<NewUser>(),
 * 	hono.answers<JsonResponse<User, 201> | JsonResponse<Problem, 422>>(),
 * );
 * ```
 *
 * **The request** is made of what Bartok's request says of itself: its
 * scheme, its host, the path that it was routed by (without the prefix,
 * unless told), its query string, its headers, and its body, which the
 * handler is the one to read: a mount comes before any parser of bodies.
 * A request whose `Host` is no host is answered with a 400, since there
 * is no URL to give. `toRequest` makes the `Request` another way.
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

	// The types of a route are worked out from a context that is known,
	// which the one of a function with a type parameter is not: what this
	// is for a context that is known is `Mount`, written out.
	const app = (bartok as any)().all("{+rest}", handler);

	return Object.assign(app, { handler, answers: () => handler });
}
