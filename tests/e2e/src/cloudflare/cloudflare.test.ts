// The Cloudflare adapter in workerd, with everything that the adapters for
// runtimes with the Fetch API are tested with.
import { expect, test } from "vitest";
import { describeFetchAdapter } from "../../../../packages/bartokjs/src/adapter-fetch/suite.ts";

describeFetchAdapter({
	title: "the Cloudflare adapter on workerd",
	adapter: "cloudflare",
	command: "node",
	args: [new URL("./runner.ts", import.meta.url).pathname],
	// A worker has no disk: files are the platform's to serve.
	noFiles: true,
	// Through Miniflare a client that goes away is not seen.
	noAbort: true,
	keepsConnections: true,
	// workerd fails on what it cannot make a URL of, before the worker is
	// asked. In front of a worker that is deployed stands Cloudflare's
	// edge, which is not here.
	refuses: ["an absolute target", "a Host header that is no host"],
	refusesWith: 500,
	takes: ["a fragment in the target"],
	// Miniflare's worker in front ends the body of a stream that failed,
	// and then closes the connection.
	endsABrokenBody: true,
	more({ origin, seen }) {
		test("a request has the bindings and the context of the worker, and its work goes on after the response", async () => {
			await seen();
			const response = await fetch(`${origin()}/worker`);

			expect(await response.json()).toEqual({
				adapter: "cloudflare",
				greeting: "Hello from a binding",
				colo: "object",
				waitUntil: "function",
				codeFromStrings: false,
			});

			// The response came before the work was done, which takes long
			// enough for this to be asked first on a machine that is busy.
			expect((await seen()).log).toEqual([]);

			// And however long it then takes there.
			let log: string[] = [];
			for (let tries = 0; log.length === 0 && tries < 100; tries++) {
				await new Promise((resolve) => setTimeout(resolve, 50));
				({ log } = await seen());
			}
			expect(log).toEqual(["the work after the response is done"]);
		});

		test("the address of the client is the header that Cloudflare sets", async () => {
			const response = await fetch(`${origin()}/request/a`);

			// Miniflare sets it as Cloudflare does. (It also lets through one
			// that the client sent, which is Miniflare's affair: what
			// Cloudflare's edge does with such a header is not seen here.)
			expect(await response.json()).toMatchObject({
				remoteAddress: "127.0.0.1",
			});
		});
	},
});
