import { Buffer } from "node:buffer";
import { BartokResponse, type SerializedResponse } from "../response.ts";
import { toAzureCookie, type AzureCookie } from "./azure-cookie.ts";

/**
 * Response that the adapter returns to Azure Functions. The
 * `HttpResponseInit` of `@azure/functions` is compatible with it.
 */
export interface AzureHttpResponse {
	status: number;
	/** Without `set-cookie` when the response has `cookies`. */
	headers: [string, string][];
	body?:
		| string
		| Uint8Array
		| ReadableStream<Uint8Array>
		| AsyncIterable<Uint8Array>;
	/** The response's cookies, when it sets two or more. */
	cookies?: AzureCookie[];
}

/**
 * Converts a handler's response into what Azure Functions takes from a
 * function. Azure's library makes a `Response` of it, so none is made
 * here: a string or bytes go as they are.
 *
 * Throws for a status or a header that a `Response` cannot have, which
 * Azure's library would otherwise throw after the function has returned,
 * where nothing of the app is told, and throws for a Bartok response that
 * was already passed to an adapter. The caller responds to those errors
 * with a bare 500.
 *
 * For a body that comes over time, the function reads the first chunk
 * before it returns, so it can return a promise. A body that fails before
 * it produces anything gets a bare 500. The promise never rejects. Errors
 * go to `report`, with `ctx`. That includes an error in a later chunk,
 * where the body then ends: the client gets what was made until then, as
 * a response that is whole. Nothing better can be done with HTTP streams,
 * where Azure's library stops writing when a body throws and never ends
 * the response, so that the client waits for as long as it likes (seen
 * with 4.17.1: two and a half minutes, until the client gave up). And
 * nothing here knows whether HTTP streams are on.
 */
export function toAzureResponse<Ctx>(
	response: SerializedResponse,
	method: string,
	report: (error: unknown, ctx: Ctx) => void,
	ctx: Ctx,
): AzureHttpResponse | Promise<AzureHttpResponse> {
	const status = response.status;
	if (!Number.isInteger(status) || status < 200 || status > 599) {
		throw new RangeError(
			`Invalid status code ${status}: Azure Functions requires a whole number from 200 to 599`,
		);
	}

	const headers: [string, string][] = [];
	let cookies: string[] | undefined;
	let sized = false;

	const put = (name: string, value: string): void => {
		checkHeader(name, value);

		// Azure's library copies the headers one by one, each over the last
		// of its name, so of several cookies only the last would be sent.
		if (name === "set-cookie") {
			(cookies ??= []).push(value);
			return;
		}

		if (name === "content-length") sized = true;
		headers.push([name, value]);
	};

	if (response instanceof BartokResponse) {
		if (response.used) {
			throw new TypeError(
				"The response was already sent. A response can only be sent once: create a new one for each request.",
			);
		}
		response.used = true;

		const given = response.peekHeaders();
		if (given) {
			// Read the storage directly: no sorting and no iterator.
			const flat = given.flat;
			for (let i = 0; i < flat.length; i += 2) put(flat[i]!, flat[i + 1]!);
		} else if (response.contentType !== undefined) {
			headers.push(["content-type", response.contentType]);
		}
	} else {
		// Iteration gives each cookie by itself, under the same name.
		for (const [name, value] of response.headers) put(name, value);
	}

	const result: AzureHttpResponse = { status, headers };

	if (cookies) {
		if (cookies.length === 1) {
			// One cookie stays the header that it is, which nothing changes.
			headers.push(["set-cookie", cookies[0]!]);
		} else {
			result.cookies = cookies.map(toAzureCookie);
		}
	}

	const body = response.body;
	if (body === null) return result;

	// A response with one of these statuses cannot have a body.
	const bodiless =
		method === "HEAD" || status === 204 || status === 205 || status === 304;

	if (typeof body === "string" || body instanceof Uint8Array) {
		if (!bodiless) {
			result.body = body;
		} else if (method === "HEAD" && !sized && status !== 204) {
			// Azure Functions says no length for the response to a `HEAD`,
			// and keeps one that is said: the length that the `GET` would
			// have.
			headers.push([
				"content-length",
				String(
					typeof body === "string" ? Buffer.byteLength(body) : body.byteLength,
				),
			]);
		}

		return result;
	}

	if (bodiless) {
		// Nobody is going to read it.
		discard(body);
		return result;
	}

	// A web stream that the handler created too: Azure's library does no
	// better with one that fails than with an iterable that does.
	return streamed(body, result, report, ctx);
}

/**
 * Reports the error, and returns a bare 500 in place of a response that
 * could not be created.
 */
export function failed<Ctx>(
	error: unknown,
	report: (error: unknown, ctx: Ctx) => void,
	ctx: Ctx,
): AzureHttpResponse {
	try {
		report(error, ctx);
	} catch {
		// Nothing sensible is left to do with an error from the reporter.
	}

	return { status: 500, headers: [] };
}

// What a `Response` lets a header's name and value be. Azure's library
// makes one of what a function returns.
const VALID_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const INVALID_VALUE = /[^\t\x20-\x7e\x80-\xff]/;

function checkHeader(name: string, value: string): void {
	if (!VALID_NAME.test(name)) {
		throw new TypeError(
			`Invalid character in a header name: ${JSON.stringify(name)}`,
		);
	}
	if (INVALID_VALUE.test(value)) {
		throw new TypeError(`Invalid character in the value of the header ${name}`);
	}
}

// Lets the source of a body know that it will not be read.
function discard(body: AsyncIterable<Uint8Array>): void {
	if (body instanceof ReadableStream) {
		body.cancel().catch(() => {});
	} else {
		// A generator that has not started is finished by this without
		// running any of its code.
		const iterator = body as Partial<AsyncIterator<Uint8Array>>;
		if (typeof iterator.return === "function") {
			iterator.return().catch(() => {});
		}
	}
}

// The response for a body that comes over time, once its first chunk is
// there. Never rejects.
async function streamed<Ctx>(
	body: AsyncIterable<Uint8Array>,
	result: AzureHttpResponse,
	report: (error: unknown, ctx: Ctx) => void,
	ctx: Ctx,
): Promise<AzureHttpResponse> {
	let iterator: AsyncIterator<Uint8Array>;
	let first: IteratorResult<Uint8Array>;
	try {
		iterator = body[Symbol.asyncIterator]();
		first = await iterator.next();
	} catch (error) {
		// Nothing was sent, so this can still be said.
		return failed(error, report, ctx);
	}

	if (!first.done) result.body = rest(iterator, first.value, report, ctx);

	return result;
}

// A chunk that is there, and those that an iterator still has. What the
// iterator throws is reported, and the body ends there: thrown on, it would
// leave the client waiting.
async function* rest<Ctx>(
	iterator: AsyncIterator<Uint8Array>,
	first: Uint8Array,
	report: (error: unknown, ctx: Ctx) => void,
	ctx: Ctx,
): AsyncGenerator<Uint8Array, void, undefined> {
	let ended = false;

	try {
		yield first;

		for (;;) {
			let next: IteratorResult<Uint8Array>;
			try {
				next = await iterator.next();
			} catch (error) {
				ended = true;
				try {
					report(error, ctx);
				} catch {
					// Nothing sensible is left to do with an error from the
					// reporter.
				}
				return;
			}

			if (next.done) {
				ended = true;
				return;
			}

			yield next.value;
		}
	} finally {
		// Azure's library gave up on the response.
		if (!ended) {
			try {
				await iterator.return?.();
			} catch (error) {
				// What a body throws when it is told to stop would go to
				// nobody.
				try {
					report(error, ctx);
				} catch {
					// As above.
				}
			}
		}
	}
}
