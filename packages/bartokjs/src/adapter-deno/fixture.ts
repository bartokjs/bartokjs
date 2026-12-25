// A server for the tests of the Deno adapter, which run it with Deno and
// talk to it over a socket. It prints its port and stops when its input
// ends.
import {
	app,
	reported,
	unhandled,
	untilInputEnds,
} from "../adapter-fetch/fixture-app.ts";
import { json, text } from "../response.ts";
import { createDenoHandler, type DenoServeInfo } from "./deno-handler.ts";

declare const Deno: {
	serve(
		options: { port: number; onListen(): void; onError(): Response },
		handler: (
			request: Request,
			info: DenoServeInfo,
		) => Response | Promise<Response>,
	): { addr: { port: number }; shutdown(): Promise<void> };
	exit(code: number): never;
};

const withAdapter = app.get("/adapter", ({ request }) => {
	const adapter = request.adapter;
	if (adapter.name !== "deno") return text("not Deno", { status: 500 });
	return json({
		url: adapter.request.url,
		hostname: adapter.info.remoteAddr.hostname,
		same: request.adapter === adapter,
	});
});

const server = Deno.serve(
	{
		port: 0,
		onListen() {},
		// Deno is told of a body that fails while it is sent, after the
		// adapter has reported it, and prints it without this.
		onError: () => new Response(null, { status: 500 }),
	},
	createDenoHandler(
		withAdapter.createHandler({ onUnhandledError: unhandled }),
		{
			// So that a handler that looks late sees a client that has left,
			// which the suite asks of every adapter.
			lazyAbort: false,
			onUnhandledError: (error) => reported.push(String(error)),
		},
	),
);

untilInputEnds(server.addr.port, () => Deno.exit(0));
