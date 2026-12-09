// Node, Bun and Deno, each by `serve()` of the entry that chooses among
// them by the condition of the package that the runtime gives.
import { serve } from "@bartokjs/bartok/serve";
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
