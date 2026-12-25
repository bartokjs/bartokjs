// A stand-in for Azure Functions, for the tests of the adapter, which run
// it with Node and talk to it over a socket: a server that makes Azure's
// request of each request, invokes the function with it, and sends what
// the function answers. It serves the app that the other adapters are
// tested with. It prints its port and stops when its input ends.
//
// Its first argument says how the function's responses are sent: `whole`
// or `streaming`.
//
// What Azure Functions does is in `fixture-functions-host.ts`.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
	app,
	reported,
	unhandled,
	untilInputEnds,
} from "../adapter-fetch/fixture-app.ts";
import { BartokResponse, json, text } from "../response.ts";
import { createAzureHandler } from "./azure-handler.ts";
import {
	contextOf,
	isHandedOn,
	requestOf,
	sendStreamed,
	sendWhole,
} from "./fixture-functions-host.ts";

const streaming = process.argv[2] === "streaming";

const withAdapter = app
	.get("/adapter{+rest}", ({ request }) => {
		const adapter = request.adapter;
		if (adapter.name !== "azure-functions") {
			return text("not Azure Functions", { status: 500 });
		}

		return json({
			url: adapter.request.url,
			params: (adapter.request as { params?: unknown }).params,
			invocationId: adapter.context.invocationId,
			same: request.adapter === adapter,
			signal: request.abortSignal === undefined,
			aborted: request.aborted,
		});
	})
	.get("/cookies/{count}", ({ params }) => {
		const response = new BartokResponse("cookies");
		const all = [
			"session=a%20b; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=60",
			"plain=a+b/c==; Domain=example.com; Expires=Fri, 02 Jan 1970 00:00:00 GMT",
			"chips=1; Path=/; Secure; SameSite=None; Partitioned",
		];
		for (const cookie of all.slice(0, Number(params.count))) {
			response.headers.append("set-cookie", cookie);
		}
		return response;
	})
	.get("/waits", ({ request }) => {
		request.waitUntil(
			new Promise((resolve) => setTimeout(resolve, 150)).then(() => {
				reported.push("the work is done");
			}),
		);
		return text("answered");
	});

const handle = createAzureHandler(
	withAdapter.createHandler({ onUnhandledError: unhandled }),
	{ onUnhandledError: (error: unknown) => reported.push(String(error)) },
);

let invocations = 0;

const server = createServer((request, response) => {
	if (!isHandedOn(request.url, request.headers.host)) {
		response.writeHead(400).end();
		return;
	}

	const invocationId = `invocation-${++invocations}`;

	requestOf(request, streaming)
		.then((azureRequest) => handle(azureRequest, contextOf(invocationId)))
		.then((result) =>
			streaming
				? sendStreamed(result, response, invocationId)
				: sendWhole(result, response),
		)
		.catch(() => {
			// A function that fails: an answer that has not begun is a 500,
			// and one that has is broken off.
			if (response.headersSent) response.destroy();
			else response.writeHead(500).end();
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
