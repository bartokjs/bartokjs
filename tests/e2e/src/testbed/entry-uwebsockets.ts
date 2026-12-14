// uWebSockets.js, through the adapter of `@bartokjs/uwebsockets`.
import {
	createUWebSocketsBehavior,
	createUWebSocketsHandler,
} from "@bartokjs/uwebsockets";
import uWS from "uWebSockets.js";
import { report } from "./app.ts";
import { PORT, untilInputEnds } from "./listen.ts";
import { appWithFiles } from "./with-files.ts";

const handle = createUWebSocketsHandler(
	appWithFiles.createHandler({ onUnhandledError: report }),
);

uWS
	.App()
	// The library's own limit for a message is 16 KiB.
	.ws(
		"/*",
		createUWebSocketsBehavior(handle, { maxPayloadLength: 1024 * 1024 }),
	)
	.any("/*", handle)
	.listen("127.0.0.1", PORT, (socket) => {
		if (!socket) throw new Error("uWebSockets.js could not listen");
		untilInputEnds(uWS.us_socket_local_port(socket), () => process.exit(0));
	});
