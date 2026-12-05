// The handler for any runtime with the Fetch API, on the two runtimes that
// are here to try it on, with everything that their own adapters are
// tested with.
import { describeFetchAdapter } from "./suite.ts";

describeFetchAdapter({
	title: "the Fetch handler on Bun",
	adapter: "fetch",
	command: "bun",
	args: [new URL("fixture-bun.ts", import.meta.url).pathname],
});

describeFetchAdapter({
	title: "the Fetch handler on Deno",
	adapter: "fetch",
	command: "deno",
	args: [
		"run",
		"--allow-net",
		"--allow-read",
		"--allow-write",
		"--allow-env",
		new URL("fixture-deno.ts", import.meta.url).pathname,
	],
});
