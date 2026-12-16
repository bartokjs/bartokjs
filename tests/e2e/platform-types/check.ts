// Checked with the types of Node, Bun and Deno together (`tsconfig.json`
// beside this file), by `pnpm run test:typecheck-platforms`, against the
// types that were built. Nothing here runs.
import { bartok } from "@bartokjs/bartok";
import { serve as serveOnBun } from "@bartokjs/bartok/bun";
import { serve as serveOnDeno } from "@bartokjs/bartok/deno";
import { serve as serveOnNode } from "@bartokjs/bartok/node";
import { serve } from "@bartokjs/bartok/serve";

const app = bartok();

// The `serve()` of every runtime takes none of the options of one.
// @ts-expect-error: a third argument is of the serve() of one runtime
serve(app, {}, { keepAliveTimeout: 5000 });

// --- Node ---

const onNode = serveOnNode(
	app,
	{ port: 3000 },
	{
		middleware: [],
		lazyAbort: true,
		dropPreRequestSockets: true,
		keepAliveTimeout: 5000,
		maxHeaderSize: 32 * 1024,
		minVersion: "TLSv1.3",
		pfx: "a file",
		backlog: 511,
	},
);
export const ofNode: number = onNode.node.listeners("request").length;

// @ts-expect-error: a wrong value
serveOnNode(app, {}, { keepAliveTimeout: "soon" });
// @ts-expect-error: what serve() says itself
serveOnNode(app, {}, { port: 3000 });
// @ts-expect-error: what serve() says itself
serveOnNode(app, {}, { host: "::1" });
// @ts-expect-error: not an option of the runtime
serveOnNode(app, {}, { notAnOption: true });

// --- Bun, by Bun's own types ---

const onBun = serveOnBun(
	app,
	{ port: 3000 },
	{
		maxRequestBodySize: 1024 * 1024,
		idleTimeout: 30,
		development: false,
		id: "one",
		websocket: { maxPayloadLength: 64 * 1024, idleTimeout: 120 },
		tls: { serverName: "example.com" },
	},
);
export const ofBun: number = onBun.bun.pendingRequests;

// @ts-expect-error: a wrong value
serveOnBun(app, {}, { idleTimeout: "soon" });
// @ts-expect-error: what serve() says itself
serveOnBun(app, {}, { port: 3000 });
// @ts-expect-error: what serve() says itself
serveOnBun(app, {}, { fetch: () => new Response() });
// @ts-expect-error: what serve() says itself
serveOnBun(app, {}, { routes: {} });
// @ts-expect-error: what serve() says itself
serveOnBun(app, {}, { websocket: { message() {} } });
// @ts-expect-error: not an option of the runtime
serveOnBun(app, {}, { notAnOption: true });

// --- Deno, by Deno's own types ---

const onDeno = serveOnDeno(
	app,
	{ port: 3000 },
	{ lazyAbort: true, tcpBacklog: 511, key: "a key", cert: "a certificate" },
);
export const ofDeno: Promise<void> = onDeno.deno.finished;
export const addressOfDeno: number = onDeno.deno.addr.port;

// @ts-expect-error: a wrong value
serveOnDeno(app, {}, { tcpBacklog: "many" });
// @ts-expect-error: what serve() says itself
serveOnDeno(app, {}, { port: 3000 });
// @ts-expect-error: what serve() says itself
serveOnDeno(app, {}, { onListen() {} });
// @ts-expect-error: not an option of the runtime
serveOnDeno(app, {}, { notAnOption: true });
