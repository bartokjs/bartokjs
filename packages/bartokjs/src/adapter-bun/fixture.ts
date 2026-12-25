// A server for the tests of the Bun adapter, which run it with Bun and
// talk to it over a socket. It prints its port and stops when its input
// ends.
import {
	SERVER_LIMIT,
	app,
	reported,
	unhandled,
	untilInputEnds,
} from "../adapter-fetch/fixture-app.ts";
import { json, text } from "../response.ts";
import { createBunHandler, type BunServer } from "./bun-handler.ts";

declare const Bun: {
	serve(options: {
		port: number;
		maxRequestBodySize?: number;
		fetch(request: Request, server: BunServer): Response | Promise<Response>;
		error?(error: unknown): Response;
	}): BunServer & { port: number; stop(force?: boolean): Promise<void> };
};

const withAdapter = app.get("/adapter", ({ request }) => {
	const adapter = request.adapter;
	if (adapter.name !== "bun") return text("not Bun", { status: 500 });
	return json({
		url: adapter.request.url,
		protocol: adapter.server.protocol,
		same: request.adapter === adapter,
	});
});

const server = Bun.serve({
	port: 0,
	maxRequestBodySize: SERVER_LIMIT,
	fetch: createBunHandler(
		withAdapter.createHandler({ onUnhandledError: unhandled }),
		{
			maxRequestBodySize: SERVER_LIMIT,
			onUnhandledError: (error) => reported.push(String(error)),
		},
	),
	error: () => new Response("from the error function", { status: 500 }),
});

untilInputEnds(server.port, () => void server.stop(true));
