// What Azure Functions does with a request and with what a function
// answers, for what stands in for it in the tests: the Functions host, and
// the library that a function of the Node.js programming model v4 is
// written with (`@azure/functions`), which calls the function.
//
// It is what the library's source does (4.17.1: `HttpRequest.ts`,
// `HttpResponse.ts`, `toRpcHttp.ts`, `httpProxy.ts`), in its two ways: with
// a response that is whole, which goes to the host as one message, and
// with HTTP streams (`app.setup({ enableHttpStream: true })`), where the
// host forwards the request to a server inside the library and the
// response is written to that. Of the host it is the plainest thing. What
// the host does is seen with the host, in `tests/e2e`.
import { Buffer } from "node:buffer";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isValidHost } from "../request-target.ts";
import type { AzureCookie } from "./azure-cookie.ts";
import type {
	AzureHttpRequest,
	AzureInvocationContext,
} from "./azure-handler.ts";
import type { AzureHttpResponse } from "./azure-response.ts";

/**
 * Whether the host would hand a request with this target and this `Host`
 * header to a function: what is no path, what is not written as a path is,
 * and a header that is no host are answered with a 400 before.
 */
export function isHandedOn(
	target: string | undefined,
	host: string | undefined,
): boolean {
	return /^\/[\x21-\x7e]*$/.test(target ?? "") && isValidHost(host ?? "");
}

/** The library's request: it has a `Request` inside it and shows some of it. */
export class HttpRequest implements AzureHttpRequest {
	#native: Request;
	readonly params: Record<string, string>;

	constructor(native: Request, params: Record<string, string> = {}) {
		this.#native = native;
		this.params = params;
	}

	get method(): string {
		return this.#native.method;
	}

	get url(): string {
		return this.#native.url;
	}

	get headers(): Headers {
		return this.#native.headers;
	}

	get body(): ReadableStream<Uint8Array> | null {
		return this.#native.body;
	}

	get bodyUsed(): boolean {
		return this.#native.bodyUsed;
	}

	arrayBuffer(): Promise<ArrayBuffer> {
		return this.#native.arrayBuffer();
	}

	text(): Promise<string> {
		return this.#native.text();
	}
}

/**
 * The library's request of a request, with a body that was read whole or,
 * with HTTP streams, with the body that is still coming.
 */
export async function requestOf(
	request: IncomingMessage,
	streaming: boolean,
): Promise<AzureHttpRequest> {
	const method = request.method!;
	const url = `http://${request.headers.host}${request.url}`;

	const headers: Record<string, string> = {};
	for (const [name, value] of Object.entries(request.headers)) {
		if (value !== undefined) {
			headers[name] = Array.isArray(value) ? value.join(",") : value;
		}
	}

	const at = request.url!.indexOf("?");
	const path = at === -1 ? request.url! : request.url!.slice(0, at);
	// The parameter of a route that takes every path.
	let rest = path.slice(1);
	try {
		rest = decodeURI(rest);
	} catch {
		// An escape that is none stays as it is.
	}
	const params = { path: rest };

	const bodiless = method === "GET" || method === "HEAD";

	if (streaming) {
		return new HttpRequest(
			new Request(url, {
				method,
				headers,
				body: bodiless ? undefined : request,
				duplex: "half",
			} as RequestInit),
			params,
		);
	}

	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(chunk as Buffer);
	const body = Buffer.concat(chunks);

	return new HttpRequest(
		new Request(url, {
			method,
			headers,
			body: bodiless || body.byteLength === 0 ? undefined : body,
		}),
		params,
	);
}

/** The context of an invocation, of which the adapter names little. */
export function contextOf(invocationId: string): AzureInvocationContext {
	return { invocationId };
}

// The library makes a response of its own of whatever a function returns.
function responseOf(result: AzureHttpResponse): Response {
	const bodiless =
		result.status === 204 || result.status === 205 || result.status === 304;

	return new Response(bodiless ? undefined : result.body, {
		status: result.status,
		headers: result.headers,
	});
}

/**
 * Sends what a function answered as a response that is whole: the headers
 * go to the host in a map, where a second header of a name replaces the
 * first, the cookies beside them, and the body in one piece.
 */
export async function sendWhole(
	result: AzureHttpResponse,
	response: ServerResponse,
): Promise<void> {
	const made = responseOf(result);

	const headers: Record<string, string> = {};
	for (const [name, value] of made.headers.entries()) headers[name] = value;

	const body = Buffer.from(await made.arrayBuffer());

	response.statusCode = made.status;
	for (const [name, value] of Object.entries(headers)) {
		response.setHeader(name, value);
	}
	// The host writes the cookies, beside the headers.
	for (const cookie of result.cookies ?? []) {
		response.appendHeader("set-cookie", serializeCookie(cookie));
	}
	response.end(body);
}

// The headers that the library does not copy to the host's request.
const BLOCKED = new Set([
	"connection",
	"keep-alive",
	"proxy-authenticate",
	"proxy-authorization",
	"te",
	"trailer",
	"trailers",
	"transfer-encoding",
	"upgrade",
]);

/**
 * Sends what a function answered with HTTP streams: each header is set
 * over the last of its name, the cookies replace every `set-cookie`
 * header, and the body is written piece by piece.
 */
export async function sendStreamed(
	result: AzureHttpResponse,
	response: ServerResponse,
	invocationId: string,
): Promise<void> {
	const made = responseOf(result);

	for (const [name, value] of made.headers.entries()) {
		if (!BLOCKED.has(name)) response.setHeader(name, value);
	}
	response.setHeader("x-ms-invocation-id", invocationId);
	response.statusCode = made.status;

	const cookies = result.cookies ?? [];
	if (cookies.length > 0) {
		response.setHeader("set-cookie", cookies.map(serializeCookie));
	}

	if (made.body) {
		for await (const chunk of made.body) response.write(chunk);
	}
	response.end();
}

// As the `cookie` package writes one, which the library writes its cookies
// with: the value is encoded.
function serializeCookie(cookie: AzureCookie): string {
	let header = `${cookie.name}=${encodeURIComponent(cookie.value)}`;

	if (cookie.maxAge !== undefined) header += `; Max-Age=${cookie.maxAge}`;
	if (cookie.domain) header += `; Domain=${cookie.domain}`;
	if (cookie.path) header += `; Path=${cookie.path}`;
	if (cookie.expires) header += `; Expires=${cookie.expires.toUTCString()}`;
	if (cookie.httpOnly) header += "; HttpOnly";
	if (cookie.secure) header += "; Secure";
	if (cookie.sameSite) header += `; SameSite=${cookie.sameSite}`;

	return header;
}
