// uWebSockets.js, through the `serve()` of `@bartokjs/uwebsockets`.
import { serve } from "@bartokjs/uwebsockets";
import { report } from "./app.ts";
import { PORT, untilInputEnds } from "./listen.ts";
import { appWithFiles } from "./with-files.ts";

const server = serve(appWithFiles, {
	hostname: "127.0.0.1",
	port: PORT,
	silent: true,
	gracefulShutdown: false,
	onUnhandledError: report,
	// The library's own limit for a message is 16 KiB.
	webSocket: { maxPayloadLength: 1024 * 1024 },
});

await server.ready;

untilInputEnds(server.address!.port, () => {
	void server.close({ force: true }).then(() => process.exit(0));
});
