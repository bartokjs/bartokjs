// A server for the tests of the handler for any runtime with the Fetch
// API, on Deno. It prints its port and stops when its input ends.
import { createFetchHandler } from "./fetch-handler.ts";
import { app, reported, untilInputEnds } from "./fixture-app.ts";

interface Info {
	remoteAddr: { hostname?: string };
}

declare const Deno: {
	serve(
		options: { port: number; onListen(): void; onError(): Response },
		handler: (request: Request, info: Info) => Response | Promise<Response>,
	): { addr: { port: number } };
	exit(code: number): never;
};

// What Deno says of a request beside it, for the handler to ask about.
const infos = new WeakMap<Request, Info>();

const handle = createFetchHandler(
	app.createHandler({ onUnhandledError: () => {} }),
	{
		// Deno makes the URL of what the client wrote, so the URL does not
		// say how the server listens.
		scheme: "http",
		remoteAddress: (request) => infos.get(request)?.remoteAddr.hostname ?? null,
		onUnhandledError: (error) => reported.push(String(error)),
	},
);

const server = Deno.serve(
	{
		port: 0,
		onListen() {},
		onError: () => new Response(null, { status: 500 }),
	},
	(request, info) => {
		infos.set(request, info);
		// Deno makes the signal of a request when it is first read, and one
		// that is made after the client left does not say so. Deno's own
		// adapter reads it for every request when it is told to, and its
		// fixture tells it; this does the same.
		void request.signal;
		return handle(request);
	},
);

untilInputEnds(server.addr.port, () => Deno.exit(0));
