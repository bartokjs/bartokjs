// A server for the tests of the Deno adapter, which run it with Deno and
// talk to it over a socket. It prints its port and stops when its input
// ends.
import { app, reported, untilInputEnds } from "../adapter-fetch/fixture-app.ts";
import { json, text } from "../response.ts";
import { createDenoHandler, type DenoServeInfo } from "./deno-handler.ts";

declare const Deno: {
	serve(
		options: { port: number; onListen(): void },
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
	{ port: 0, onListen() {} },
	createDenoHandler(withAdapter.createHandler({ onUnhandledError: () => {} }), {
		onUnhandledError: (error) => reported.push(String(error)),
	}),
);

untilInputEnds(server.addr.port, () => Deno.exit(0));
