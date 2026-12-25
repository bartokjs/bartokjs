// A server for the tests of the handler for any runtime with the Fetch
// API, on Bun: `Bun.serve` is given the handler as it is. It prints its
// port and stops when its input ends.
import { createFetchHandler } from "./index-bun.ts";
import { app, reported, unhandled, untilInputEnds } from "./fixture-app.ts";

declare const Bun: {
	serve(options: {
		port: number;
		fetch(request: Request): Response | Promise<Response>;
		error?(error: unknown): Response;
	}): {
		port: number;
		requestIP(request: Request): { address: string } | null;
		stop(force?: boolean): Promise<void>;
	};
};

const server = Bun.serve({
	port: 0,
	fetch: createFetchHandler(
		app.createHandler({ onUnhandledError: unhandled }),
		{
			// What only the platform knows is asked of it.
			remoteAddress: (request) => server.requestIP(request)?.address ?? null,
			onUnhandledError: (error) => reported.push(String(error)),
		},
	),
	error: () => new Response("from the error function", { status: 500 }),
});

untilInputEnds(server.port, () => void server.stop(true));
