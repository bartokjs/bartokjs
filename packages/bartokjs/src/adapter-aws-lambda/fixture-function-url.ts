// What a function URL does with a request and with what a function answers,
// for what stands in for one in the tests: here, with the function in the
// same process, and in the end-to-end tests, with Lambda's own runtime.
//
// It is what the documentation of Lambda says of a function URL, and what
// the runtime's source does; where they say nothing, it is the plainest
// thing. What the platform does is seen on the platform.
import { Buffer, isUtf8 } from "node:buffer";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createPreludeParser } from "./fixture-awslambda.ts";
import type { LambdaEvent, LambdaResult } from "./lambda-event.ts";

// The content types whose bodies are given as they are, and not in base64.
const TEXT =
	/^(?:text\/|application\/(?:json|javascript|xml|x-www-form-urlencoded)|[^;]*\+(?:json|xml))/i;

/**
 * Whether a function URL would hand a request with this target to a
 * function: what is no path, and what is not written as a path is, is
 * answered with a 400 before.
 */
export function isPath(target: string | undefined): boolean {
	return /^\/[\x21-\x7e]*$/.test(target ?? "");
}

/** The event of a request, as a function URL makes it. */
export async function eventOf(
	request: IncomingMessage,
	requestId = "request-1",
): Promise<LambdaEvent> {
	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(chunk as Buffer);
	const body = Buffer.concat(chunks);

	const url = request.url!;
	const at = url.indexOf("?");

	const headers: Record<string, string> = {};
	for (const [name, value] of Object.entries(request.headers)) {
		if (value !== undefined) {
			headers[name] = Array.isArray(value) ? value.join(",") : value;
		}
	}

	// The cookies have a field of their own.
	const cookies = headers.cookie?.split("; ");
	delete headers.cookie;

	const asText = TEXT.test(headers["content-type"] ?? "") && isUtf8(body);

	return {
		version: "2.0",
		rawPath: at === -1 ? url : url.slice(0, at),
		rawQueryString: at === -1 ? "" : url.slice(at + 1),
		...(cookies && { cookies }),
		headers,
		requestContext: {
			domainName: "abcdefg.lambda-url.us-east-1.on.aws",
			http: {
				method: request.method!,
				path: at === -1 ? url : url.slice(0, at),
				protocol: "HTTP/1.1",
				sourceIp: request.socket.remoteAddress,
			},
			requestId,
			stage: "$default",
		},
		...(body.byteLength > 0 && {
			body: asText ? body.toString("utf-8") : body.toString("base64"),
		}),
		isBase64Encoded: body.byteLength > 0 && !asText,
	};
}

/** Sends what a function answered with a whole response. */
export function sendResult(
	result: LambdaResult,
	response: ServerResponse,
): void {
	response.statusCode = result.statusCode;
	for (const [name, value] of Object.entries(result.headers)) {
		response.setHeader(name, value);
	}
	if (result.cookies) response.setHeader("set-cookie", result.cookies);
	response.end(
		Buffer.from(result.body, result.isBase64Encoded ? "base64" : "utf-8"),
	);
}

/**
 * What takes the chunks that a function writes to its stream with a
 * prelude before them, and sends the response that they are.
 */
export function sendStreamed(
	response: ServerResponse,
): (chunk: Buffer) => void {
	return createPreludeParser(
		(prelude) => {
			response.statusCode = prelude.statusCode;
			for (const [name, value] of Object.entries(prelude.headers ?? {})) {
				response.setHeader(name, value);
			}
			if (prelude.cookies) response.setHeader("set-cookie", prelude.cookies);
			response.flushHeaders();
		},
		(chunk) => response.write(chunk),
	);
}
