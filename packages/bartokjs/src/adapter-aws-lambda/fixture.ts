// A stand-in for a function URL, for the tests of the adapter, which run
// it with Node and talk to it over a socket: a server that makes an event
// of each request, invokes the function with it, and sends what the
// function answers. It serves the app that the other adapters are tested
// with. It prints its port and stops when its input ends.
//
// Its first argument says which of the two handlers the function is:
// `buffered` or `streaming`.
//
// What a function URL does is in `fixture-function-url.ts`.
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
	app,
	reported,
	unhandled,
	untilInputEnds,
} from "../adapter-fetch/fixture-app.ts";
import { json, text } from "../response.ts";
import {
	fakeAwsLambda,
	FakeResponseStream,
	PRELUDE_TYPE,
} from "./fixture-awslambda.ts";
import {
	eventOf,
	isPath,
	sendResult,
	sendStreamed,
} from "./fixture-function-url.ts";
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

const handler = withAdapter.createHandler({ onUnhandledError: unhandled });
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

async function answerWhole(
	event: LambdaEvent,
	response: ServerResponse,
): Promise<void> {
	sendResult(await buffered(event, context), response);
}

async function answerStreamed(
	event: LambdaEvent,
	response: ServerResponse,
): Promise<void> {
	const parse = sendStreamed(response);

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
	if (!isPath(request.url)) {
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
