import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { afterAll } from "vitest";
import { serve, type Servable, type Server } from "@bartokjs/bartok/serve";

const servers: Server[] = [];

afterAll(async () => {
	await Promise.all(servers.map((server) => server.close({ force: true })));
});

// A port that is free now. Some of the libraries are told where they are
// served when they are made, which is before the app that mounts them is.
async function freePort(): Promise<number> {
	const probe = createServer();
	await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
	const port = (probe.address() as AddressInfo).port;
	await new Promise((resolve) => probe.close(resolve));
	return port;
}

/**
 * Serves the app that `make` returns for the origin that it is given, with
 * `serve()`: on the runtime that the tests run on.
 */
export async function listen<App extends Servable>(
	make: (origin: string) => App,
): Promise<{ origin: string; app: App }> {
	const port = await freePort();
	const origin = `http://127.0.0.1:${port}`;
	const app = make(origin);
	const server = serve(app, {
		hostname: "127.0.0.1",
		port,
		silent: true,
		gracefulShutdown: false,
	});
	servers.push(server);
	await server.ready;

	// The tests are to say something about the runtime that they run on, and
	// not about how well it acts as Node: see vitest.config.ts.
	const runtime = "bun" in process.versions ? "bun" : "node";
	if (server.runtime !== runtime) {
		throw new Error(
			`The server is the one for ${server.runtime}, on ${runtime}`,
		);
	}

	return { origin, app };
}

/** The cookies that a response sets, as a `Cookie` header. */
export const cookiesOf = (response: Response): string =>
	response.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.join("; ");
