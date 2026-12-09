// uWebSockets.js, through the adapter of `@bartokjs/uwebsockets`.
import { createUWebSocketsHandler } from "@bartokjs/uwebsockets";
import uWS from "uWebSockets.js";
import { report } from "./app.ts";
import { PORT, untilInputEnds } from "./listen.ts";
import { appWithFiles } from "./with-files.ts";

uWS
	.App()
	.any(
		"/*",
		createUWebSocketsHandler(
			appWithFiles.createHandler({ onUnhandledError: report }),
		),
	)
	.listen("127.0.0.1", PORT, (socket) => {
		if (!socket) throw new Error("uWebSockets.js could not listen");
		untilInputEnds(uWS.us_socket_local_port(socket), () => process.exit(0));
	});
