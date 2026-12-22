// Runs the function of AWS Lambda that was built for a renderer behind a
// stand-in for a function URL, on `PORT`: a server that makes an event of
// each request, invokes the function with it, and sends what the function
// answers. `STREAMED=1` invokes the handler that streams its response. Run
// with Node, after `vite build --app`.
//
// The stand-in is the one of the core's own tests of the adapter, with
// what stands in for the `awslambda` of Lambda's runtime: nothing of AWS
// runs here. Unlike Lambda it gives the one function a request while
// another is not answered yet, which the tests of the pages need: a load
// that waits there is let go on by another request.
import { createServer } from "node:http";
import {
	fakeAwsLambda,
	FakeResponseStream,
	PRELUDE_TYPE,
} from "../../packages/bartokjs/src/adapter-aws-lambda/fixture-awslambda.ts";
import {
	eventOf,
	isPath,
	sendResult,
	sendStreamed,
} from "../../packages/bartokjs/src/adapter-aws-lambda/fixture-function-url.ts";
import type {
	LambdaContext,
	LambdaEvent,
	LambdaResponseStream,
	LambdaResult,
} from "bartokjs/aws-lambda";

const renderer = process.env.RENDERER === "preact" ? "preact" : "react";
const streaming = process.env.STREAMED === "1";

// The runtime has it before the function's module is loaded.
(globalThis as { awslambda?: unknown }).awslambda = fakeAwsLambda;

const { handler, streamed } = (await import(
	new URL(
		`dist/${renderer}/server/entry.lambda.${renderer}.js`,
		import.meta.url,
	).href
)) as {
	handler(event: LambdaEvent, context: LambdaContext): Promise<LambdaResult>;
	streamed(
		event: LambdaEvent,
		stream: LambdaResponseStream,
		context: LambdaContext,
	): Promise<void>;
};

let requests = 0;
const contextOf = (awsRequestId: string): LambdaContext => ({
	awsRequestId,
	functionName: "pages",
	functionVersion: "$LATEST",
	invokedFunctionArn: "arn:aws:lambda:us-east-1:123456789012:function:pages",
	memoryLimitInMB: "128",
	logGroupName: "/aws/lambda/pages",
	logStreamName: "stream",
	getRemainingTimeInMillis: () => 1000,
});

const server = createServer((request, response) => {
	if (!isPath(request.url)) {
		response.writeHead(400).end();
		return;
	}

	const id = `request-${++requests}`;
	eventOf(request, id)
		.then(async (event) => {
			if (!streaming) {
				sendResult(await handler(event, contextOf(id)), response);
				return;
			}

			const parse = sendStreamed(response);
			const stream = new FakeResponseStream((chunk, callback) => {
				// What was written without a prelude is the body of a 200.
				if (stream.contentType === PRELUDE_TYPE) parse(chunk);
				else response.write(chunk);
				setImmediate(callback);
			});
			stream.once("finish", () => response.end());
			await streamed(event, stream, contextOf(id));
		})
		.catch((error: unknown) => {
			// A function that fails: an answer that has not begun is a 502,
			// and one that has is broken off.
			console.error(error);
			if (response.headersSent) response.destroy();
			else response.writeHead(502).end();
		});
});

server.listen(Number(process.env.PORT ?? 3000), "localhost");

for (const signal of ["SIGTERM", "SIGINT"] as const) {
	process.on(signal, () => {
		server.close();
		server.closeAllConnections();
		process.exit(0);
	});
}
