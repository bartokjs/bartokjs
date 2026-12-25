import {
	FetchRequest,
	hostOfUrl,
	targetOfCheckedUrl,
} from "../adapter-fetch/fetch-request.ts";
import { printError, type Handler } from "../composer.ts";
import {
	behindProxy,
	createForwarding,
	type ForwardingOptions,
} from "../forwarding.ts";
import { isValidHost } from "../request-target.ts";
import type { BaseContext, RequestOwner } from "../request.ts";
import type { SerializedResponse } from "../response.ts";
import {
	failed,
	toAzureResponse,
	type AzureHttpResponse,
} from "./azure-response.ts";

/**
 * Request that Azure Functions passes to an HTTP function, as far as the
 * adapter reads it. The `HttpRequest` of `@azure/functions` is compatible
 * with it.
 */
export interface AzureHttpRequest {
	readonly method: string;
	readonly url: string;
	readonly headers: Headers;
	/** A `ReadableStream`, or `null` for a request without a body. */
	readonly body: object | null;
	readonly bodyUsed: boolean;
	arrayBuffer(): Promise<ArrayBuffer>;
	text(): Promise<string>;
}

/**
 * Context that Azure Functions passes to a function with each invocation,
 * as far as the adapter names it. The `InvocationContext` of
 * `@azure/functions` is compatible with it.
 */
export interface AzureInvocationContext {
	readonly invocationId: string;
}

/** The `adapter` of a request of the Azure Functions adapter. */
export interface AzureFunctionsAdapter {
	readonly name: "azure-functions";
	/**
	 * Request that the function was invoked with, which has the parameters
	 * of the function's route (`params`) and the user that App Service
	 * signed in (`user`): `adapter.request as HttpRequest`. Reading its
	 * body takes the body away from Bartok.
	 */
	readonly request: AzureHttpRequest;
	/**
	 * Context of this invocation, which has the invocation's log and the
	 * function's other inputs and outputs:
	 * `adapter.context as InvocationContext`.
	 */
	readonly context: AzureInvocationContext;
}

// By the package's name: see the note in the Node adapter.
declare module "bartokjs" {
	interface Adapters {
		"azure-functions": AzureFunctionsAdapter;
	}
}

export interface AzureHandlerOptions extends ForwardingOptions {
	/**
	 * Receives the errors that happen while a response is being created,
	 * such as a header that the platform rejects, and the errors that a
	 * request reports, with the request context.
	 *
	 * Without this option, those errors go to the handler's
	 * `onUnhandledError`, and are printed with `console.error` if the handler
	 * has none. If the handler has no `onUnhandledError`, this function also
	 * receives the errors that happen while the handler runs. Setting one of
	 * the two is enough to receive every error.
	 */
	onUnhandledError?: (error: unknown, ctx: BaseContext) => void;
}

/**
 * Creates the handler of an HTTP function of Azure Functions from a
 * handler, for the Node.js programming model v4 (`@azure/functions`):
 *
 * ```ts
 * app.http("app", {
 * 	methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
 * 	authLevel: "anonymous",
 * 	route: "{*path}",
 * 	handler: createAzureHandler(bartokApp.createHandler()),
 * });
 * ```
 *
 * - The path and the query string come from the request's URL, which Azure
 *   Functions creates, and the scheme is the scheme of that URL.
 * - The client's address is `null`, unless `proxy` says how many proxies
 *   to trust. Azure Functions gives a function no address beside a
 *   request.
 * - The request's body is read from Azure's request. No `Request` is
 *   created, unless the app asks for one (`toWebRequest()`, `mount()`).
 * - The response is the object that Azure Functions takes from a
 *   function, and no `Response`. A body that is a string or bytes is
 *   passed on as it is.
 * - A response that sets two or more cookies has them in `cookies`, parsed
 *   from its `Set-Cookie` headers, because Azure's library sends only the
 *   last of several headers with one name. Azure writes those cookies
 *   itself: it encodes each value, and it sends the attributes that its
 *   `Cookie` has a property for, which leaves out `Partitioned`. A
 *   response that sets one cookie keeps its header unchanged.
 * - Azure Functions sends a body as it is written only with
 *   `app.setup({ enableHttpStream: true })`, and collects it otherwise.
 * - `request.waitUntil()` does not delay the response, and nothing waits
 *   for the work.
 * - There is no `abortSignal` and no `closingSignal`: a function is not
 *   notified when the client disconnects or before its process stops.
 */
export function createAzureHandler(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: AzureHandlerOptions = {},
): (
	request: AzureHttpRequest,
	context: AzureInvocationContext,
) => AzureHttpResponse | Promise<AzureHttpResponse> {
	// An error goes to one place, as in every adapter: what goes wrong in a
	// run to the handler's own `onUnhandledError`, and to the one here when
	// the handler has none; what goes wrong here, and what a request
	// reports, the other way round.
	const own = options.onUnhandledError;
	const report: (error: unknown, ctx: BaseContext) => void =
		own ?? handler.onUnhandledError ?? printError;

	const owner: RequestOwner = {
		// The work goes on in the function's process, and nothing here keeps
		// track of it: an invocation ends with its response.
		waitUntil: () => {},
		reportError: (error, request) => report(error, { request }),
		handler,
	};

	// Behind a proxy the requests are of a class that says what the proxy
	// says. Which it is is settled here, once.
	const forwarding = createForwarding(options);
	const RequestClass = forwarding
		? behindProxy(AzureRequest, forwarding)
		: AzureRequest;

	// Filling a prepared context is the fastest way in.
	handler.prepare(["request"]);

	return (azureRequest, context) => {
		// Azure's library has made a `Request` of this URL, so its host is
		// one that was parsed.
		const target = targetOfCheckedUrl(azureRequest.url);
		if (!target) return { status: 400, headers: [] };

		const method = azureRequest.method;

		const ctx = handler.createContext();

		// The composer turns every error into a response. What can still throw
		// is making Azure's response of one: the status and the headers are
		// checked there.
		try {
			ctx.request = new RequestClass(
				azureRequest,
				owner,
				target.scheme ?? "https",
				context,
				target.path,
				target.queryString,
			);
			const result = handler.run(ctx, own);

			return result instanceof Promise
				? result
						.then(
							(response) => toAzureResponse(response, method, report, ctx),
							(error: unknown) => failed(error, report, ctx),
						)
						.catch((error: unknown) => failed(error, report, ctx))
				: toAzureResponse(result, method, report, ctx);
		} catch (error) {
			return failed(error, report, ctx);
		}
	};
}

class AzureRequest extends FetchRequest {
	#scheme: "http" | "https";
	#context: AzureInvocationContext;
	#adapter: AzureFunctionsAdapter | undefined;

	constructor(
		azureRequest: AzureHttpRequest,
		owner: RequestOwner,
		scheme: "http" | "https",
		context: AzureInvocationContext,
		path: string,
		queryString: string,
	) {
		// Azure's request is no `Request`: it has one inside it, which it
		// keeps to itself, and shows what is read of a request here (its
		// method, its headers, its body and the ways to read that). So it is
		// read as one, and a second `Request` is not made for every
		// invocation.
		super(azureRequest as unknown as Request, owner, path, queryString);
		this.#scheme = scheme;
		this.#context = context;
	}

	// Accessors, as the host is: behind a proxy a class on top of this one
	// says another.
	get scheme(): "http" | "https" {
		return this.#scheme;
	}

	// Azure Functions says no address beside a request. What its front end
	// writes into a header is a proxy's word, and is read as one (`proxy`).
	get remoteAddress(): string | null {
		return null;
	}

	// Made when it is first asked for: most requests never look.
	get adapter(): AzureFunctionsAdapter {
		return (this.#adapter ??= {
			name: "azure-functions",
			request: this.request as unknown as AzureHttpRequest,
			context: this.#context,
		});
	}

	// A request that a test made may have no `Host` header: the host of its
	// URL is then the one that was asked for.
	override get rawHost(): string {
		return this.request.headers.get("host") ?? hostOfUrl(this.request.url);
	}

	// The one place where a `Request` is needed, which is then made.
	override toWebRequest(path?: string): Request {
		let host: string | undefined;
		if (path !== undefined) {
			host = this.rawHost;
			if (!isValidHost(host)) {
				throw new TypeError("The request has no valid host");
			}
		}

		// Marks the body as used, when there is one.
		const azureRequest = super.toWebRequest() as unknown as AzureHttpRequest;

		const init: RequestInit & { duplex?: "half" } = {
			method: azureRequest.method,
			headers: azureRequest.headers,
		};
		const body = azureRequest.body;
		if (body !== null) {
			init.body = body as ReadableStream<Uint8Array>;
			init.duplex = "half";
		}

		return new Request(
			path === undefined
				? azureRequest.url
				: this.scheme + "://" + host + path + this.queryString,
			init,
		);
	}
}
