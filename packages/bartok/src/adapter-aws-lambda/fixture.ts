// A stand-in for a function URL, for the tests of the adapter, which run
// it with Node and talk to it over a socket: a server that makes an event
// of each request, invokes the function with it, and sends what the
// function answers. It serves the app that the other adapters are tested
// with. It prints its port and stops when its input ends.
//
// Its first argument says which of the two handlers the function is:
// `buffered` or `streaming`.
//
// It is what the documentation of Lambda says of a function URL, and what
// the runtime's source does; where they say nothing, it is the plainest
// thing. What the platform does is seen on the platform.
import { Buffer, isUtf8 } from "node:buffer";
import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { app, reported, untilInputEnds } from "../adapter-fetch/fixture-app.ts";
import { json, text } from "../response.ts";
import {
	createPreludeParser,
	fakeAwsLambda,
	FakeResponseStream,
	PRELUDE_TYPE,
} from "./fixture-awslambda.ts";
import type { LambdaContext, LambdaEvent } from "./lambda-event.ts";
import {
	createLambdaHandler,
	createStreamingLambdaHandler,
} from "./lambda-handler.ts";

const streaming = process.argv[2] === "streaming";

const withAdapter = app
	.get("/adapter", ({ request }) => {
		const adapter = request.adapter;
		if (adapter.name !== "aws-lambda") {
			return text("not AWS Lambda", { status: 500 });
		}

		return json({
			rawPath: adapter.event.rawPath,
			requestId: adapter.context.awsRequestId,
			stream: adapter.responseStream !== undefined,
			same: request.adapter === adapter,
			cookie: request.headers.get("cookie"),
		});
	})
	.get("/waits", ({ request }) => {
		request.waitUntil(
			new Promise((resolve) => setTimeout(resolve, 150)).then(() => {
				reported.push("the work is done");
			}),
		);
		return text("answered");
	});

const handler = withAdapter.createHandler({ onUnhandledError: () => {} });
const options = {
	onUnhandledError: (error: unknown) => reported.push(String(error)),
};

(globalThis as { awslambda?: unknown }).awslambda = fakeAwsLambda;
const buffered = createLambdaHandler(handler, options);
const streamed = createStreamingLambdaHandler(handler, options);

const context: LambdaContext = {
	awsRequestId: "request-1",
	functionName: "fixture",
	functionVersion: "$LATEST",
	invokedFunctionArn: "arn:aws:lambda:us-east-1:123456789012:function:fixture",
	memoryLimitInMB: "128",
	logGroupName: "/aws/lambda/fixture",
	logStreamName: "stream",
	getRemainingTimeInMillis: () => 1000,
};

// The content types whose bodies are given as they are, and not in base64.
const TEXT =
	/^(?:text\/|application\/(?:json|javascript|xml|x-www-form-urlencoded)|[^;]*\+(?:json|xml))/i;

async function eventOf(request: IncomingMessage): Promise<LambdaEvent> {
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
			requestId: "request-1",
			stage: "$default",
		},
		...(body.byteLength > 0 && {
			body: asText ? body.toString("utf-8") : body.toString("base64"),
		}),
		isBase64Encoded: body.byteLength > 0 && !asText,
	};
}

async function answerWhole(
	event: LambdaEvent,
	response: ServerResponse,
): Promise<void> {
	const result = await buffered(event, context);

	response.statusCode = result.statusCode;
	for (const [name, value] of Object.entries(result.headers)) {
		response.setHeader(name, value);
	}
	if (result.cookies) response.setHeader("set-cookie", result.cookies);
	response.end(
		Buffer.from(result.body, result.isBase64Encoded ? "base64" : "utf-8"),
	);
}

async function answerStreamed(
	event: LambdaEvent,
	response: ServerResponse,
): Promise<void> {
	const parse = createPreludeParser(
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

	const stream = new FakeResponseStream((chunk, callback) => {
		// What was written without a prelude is the body of a 200.
		if (stream.contentType === PRELUDE_TYPE) parse(chunk);
		else response.write(chunk);
		setImmediate(callback);
	});
	stream.once("finish", () => response.end());

	await streamed(event, stream, context);
}

const server = createServer((request, response) => {
	// What is no path, and what is not written as a path is, is not handed
	// to a function.
	if (!/^\/[\x21-\x7e]*$/.test(request.url ?? "")) {
		response.writeHead(400).end();
		return;
	}

	eventOf(request)
		.then((event) =>
			streaming
				? answerStreamed(event, response)
				: answerWhole(event, response),
		)
		.catch(() => {
			// A function that fails: an answer that has not begun is a 502,
			// and one that has is broken off.
			if (response.headersSent) response.destroy();
			else response.writeHead(502).end();
		});
});

// A request line without a path is not handed to a function either.
server.on("connect", (_request, socket) => {
	socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
});

server.listen(0, "127.0.0.1", () => {
	untilInputEnds((server.address() as AddressInfo).port, () => {
		server.close();
		server.closeAllConnections();
	});
});
