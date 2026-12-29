import {
	FetchRequest,
	hostOfUrl,
	targetOfCheckedUrl,
} from "../adapter-fetch/fetch-request.ts";
import {
	fail,
	handOn,
	toWebResponse,
} from "../adapter-fetch/fetch-response.ts";
import { printError, type Awaitable } from "../composer.ts";
import {
	clientAddress,
	handlerOf,
	type BaseContext,
	type OwnWays,
	type RequestOwner,
	type Servable,
} from "../request.ts";
import { BartokResponse, type SerializedResponse } from "../response.ts";

/**
 * Execution context that Cloudflare passes to a worker with each request,
 * as far as the adapter uses it. The `ExecutionContext` of Cloudflare's own
 * types is compatible with it, and so is a Durable Object's state, for a
 * handler that is called in a Durable Object.
 */
export interface CloudflareExecutionContext {
	waitUntil(promise: Promise<unknown>): void;
	/** Not available in a Durable Object. */
	passThroughOnException?(): void;
}

/** The `adapter` of a request of the Cloudflare adapter. */
export interface CloudflareAdapter {
	readonly name: "cloudflare";
	/**
	 * The worker's own request, with Cloudflare's `cf` property. Reading its
	 * body takes the body away from Bartok.
	 */
	readonly request: Request;
	/**
	 * The worker's bindings: its variables, secrets, stores, and services. The
	 * program declares their types (`adapter.env as Env`), such as with the
	 * `Env` that `cf workers types` generates.
	 */
	readonly env: unknown;
	/**
	 * Execution context of this request. Its `waitUntil` belongs to this
	 * request.
	 */
	readonly ctx: CloudflareExecutionContext;
}

// By the package's name: see the note in the Node adapter.
declare module "bartokjs" {
	interface Adapters {
		cloudflare: CloudflareAdapter;
	}
}

export interface CloudflareHandlerOptions<Env = unknown> {
	/**
	 * Passes on a request that no route handles, in place of the plain 404,
	 * 405, or 400 that the app sends by default: to the worker's static
	 * assets, or to an origin behind the worker.
	 *
	 * ```ts
	 * createCloudflareHandler(app.createHandler(), {
	 * 	onNoRoute: (request, env: Env) => env.ASSETS.fetch(request),
	 * });
	 * ```
	 *
	 * Receives the worker's own arguments: the original request, the
	 * bindings, and the execution context. The request's body is unread,
	 * unless one of the app's hooks read it. Must return a `Response`,
	 * because a worker must respond.
	 *
	 * The last argument is the plain response, for when the assets have no
	 * file either. This keeps the app's 405 with its `allow` header, for a
	 * method that the path's routes do not handle:
	 *
	 * ```ts
	 * onNoRoute: async (request, env: Env, _ctx, plain) => {
	 * 	const asset = await env.ASSETS.fetch(request);
	 * 	return plain.status === 405 && asset.status >= 400 ? plain : asset;
	 * },
	 * ```
	 *
	 * Not called for a route's response, whatever its status, or for the
	 * response of the app's own `onNoRoute`. An error that it throws is
	 * reported, and the client gets a bare 500.
	 */
	onNoRoute?: (
		request: Request,
		env: Env,
		ctx: CloudflareExecutionContext,
		plain: Response,
	) => Awaitable<Response>;
	/**
	 * Receives the errors that happen while a response is being sent, such
	 * as a header that the platform rejected, and the errors that a request
	 * reports, with the request context.
	 *
	 * Without this option, those errors go to the handler's
	 * `onUnhandledError`, and are printed with `console.error` if the handler
	 * has none. If the handler has no `onUnhandledError`, this function also
	 * receives the errors that happen while the handler runs. Setting one of
	 * the two is enough to receive every error.
	 */
	onUnhandledError?: (error: unknown, ctx: BaseContext) => void;
}

// A worker's response with a `content-encoding` header is compressed by
// the runtime with that encoding, unless the response says that its body is
// encoded already.
const WAYS: OwnWays = { encodesBodies: true };

/**
 * Creates the `fetch` handler of a Cloudflare Worker from an app or a
 * handler:
 *
 * ```ts
 * export default {
 * 	fetch: createCloudflareHandler(app),
 * };
 * ```
 *
 * - The client's address is the `cf-connecting-ip` header, which
 *   Cloudflare sets, or `null` if the header is missing.
 * - The scheme is the scheme of the request's URL, which Cloudflare
 *   creates.
 * - `request.waitUntil()` calls the `waitUntil` of the request's execution
 *   context. The response is not delayed, and the work continues for as
 *   long as Cloudflare lets a worker run.
 * - The request's `adapter` has the bindings as `env`, and the execution
 *   context as `ctx`.
 * - There is no `closingSignal`. Cloudflare does not notify a worker
 *   before it stops the worker.
 */
export function createCloudflareHandler<Env = unknown>(
	app: Servable,
	options: CloudflareHandlerOptions<Env> = {},
): (
	request: Request,
	env: Env,
	ctx: CloudflareExecutionContext,
) => Response | Promise<Response> {
	const handler = handlerOf(app);
	// An error goes to one place, as in every adapter: what goes wrong in a
	// run to the handler's own `onUnhandledError`, and to the one here when
	// the handler has none; what goes wrong here, and what a request
	// reports, the other way round.
	const own = options.onUnhandledError;
	const report: (error: unknown, ctx: BaseContext) => void =
		own ?? handler.onUnhandledError ?? printError;

	const owner: RequestOwner = {
		// Never asked: every request has the `waitUntil` of its own context.
		waitUntil: () => {},
		reportError: (error, request) => report(error, { request }),
		handler,
	};

	const onNoRoute = options.onNoRoute;

	// Filling a prepared context is the fastest way in.
	handler.prepare(["request"]);

	return (webRequest, env, executionContext) => {
		// Cloudflare makes the URL of a host that it has parsed.
		const target = targetOfCheckedUrl(webRequest.url);
		if (!target) return new Response(null, { status: 400 });

		const method = webRequest.method;

		const ctx = handler.createContext();

		// The composer turns every error into a response. What can still throw
		// is making a `Response` of one: the platform checks the status and
		// the headers there.
		try {
			ctx.request = new CloudflareRequest(
				webRequest,
				owner,
				target.scheme ?? "https",
				env,
				executionContext,
				target.path,
				target.queryString,
			);
			const result = handler.run(ctx, own);

			// With somewhere else to send what no route took, the plain answer
			// is given to that and not sent: a Fetch `Response` is never one.
			if (onNoRoute !== undefined) {
				const send = (response: SerializedResponse) =>
					(response as { noRoute?: boolean }).noRoute === true
						? handOn(
								method === "HEAD" ? measured(response) : response,
								method,
								(plain) => onNoRoute(webRequest, env, executionContext, plain),
								report,
								ctx,
								WAYS,
							)
						: toWebResponse(
								method === "HEAD" ? measured(response) : response,
								method,
								report,
								ctx,
								WAYS,
							);

				return result instanceof Promise
					? result
							.then(send, (error: unknown) => fail(error, report, ctx))
							.catch((error: unknown) => fail(error, report, ctx))
					: send(result);
			}

			if (method === "HEAD") {
				return result instanceof Promise
					? result
							.then(
								(response) =>
									toWebResponse(measured(response), method, report, ctx, WAYS),
								(error: unknown) => fail(error, report, ctx),
							)
							.catch((error: unknown) => fail(error, report, ctx))
					: toWebResponse(measured(result), method, report, ctx, WAYS);
			}

			return result instanceof Promise
				? result
						.then(
							(response) => toWebResponse(response, method, report, ctx, WAYS),
							(error: unknown) => fail(error, report, ctx),
						)
						.catch((error: unknown) => fail(error, report, ctx))
				: toWebResponse(result, method, report, ctx, WAYS);
		} catch (error) {
			return fail(error, report, ctx);
		}
	};
}

// The response to a `HEAD`, with the length of the body that the `GET`
// would have. The runtime leaves the body of such a response out and does
// not say its length, but a `content-length` that is set stays. For a
// string or bytes alone: a stream has no length to say, and a `Response`
// of the Fetch API is the handler's own.
function measured(response: SerializedResponse): SerializedResponse {
	if (response instanceof BartokResponse) {
		const body = response.body;
		const length =
			typeof body === "string"
				? new TextEncoder().encode(body).byteLength
				: body instanceof Uint8Array
					? body.byteLength
					: undefined;

		if (length !== undefined && !response.headers.has("content-length")) {
			response.headers.set("content-length", String(length));
		}
	}

	return response;
}

class CloudflareRequest extends FetchRequest {
	readonly scheme: "http" | "https";
	#env: unknown;
	#ctx: CloudflareExecutionContext;
	#adapter: CloudflareAdapter | undefined;

	constructor(
		request: Request,
		owner: RequestOwner,
		scheme: "http" | "https",
		env: unknown,
		ctx: CloudflareExecutionContext,
		path: string,
		queryString: string,
	) {
		super(request, owner, path, queryString);
		this.scheme = scheme;
		this.#env = env;
		this.#ctx = ctx;
	}

	// Made when it is first asked for: most requests never look.
	get adapter(): CloudflareAdapter {
		return (this.#adapter ??= {
			name: "cloudflare",
			request: this.request,
			env: this.#env,
			ctx: this.#ctx,
		});
	}

	get remoteAddress(): string | null {
		const address = this.request.headers.get("cf-connecting-ip");
		return address ? clientAddress(address) : null;
	}

	// A request that another worker made, or a test, may have no `Host`
	// header: the host of its URL is then the one that was asked for.
	override get rawHost(): string {
		return this.request.headers.get("host") ?? hostOfUrl(this.request.url);
	}

	protected override keep(promise: Promise<unknown>): void {
		this.#ctx.waitUntil(promise);
	}
}
