// The adapter for Node by its name, whatever runs it: Bun and Deno have
// `node:http` too, and a program that was written for Node is run on them
// with it.
import { serve } from "@bartokjs/bartok/node";
import { report } from "./app.ts";
import { PORT, untilInputEnds } from "./listen.ts";
import { appWithFiles } from "./with-files.ts";

const server = serve(appWithFiles, {
	hostname: "127.0.0.1",
	port: PORT,
	silent: true,
	gracefulShutdown: false,
	onUnhandledError: report,
});

await server.ready;

untilInputEnds(server.address!.port, () => {
	void server.close({ force: true }).then(() => process.exit(0));
});
