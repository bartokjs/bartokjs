// A server for the tests of the adapter, which run it with Node and talk
// to it over a socket. It serves the app that the core tests its own
// adapters with. It prints its port and stops when its input ends.
import { json, text } from "bartokjs";
import uWS from "uWebSockets.js";
import {
	app,
	reported,
	unhandled,
	untilInputEnds,
} from "../../bartokjs/src/adapter-fetch/fixture-app.ts";
import { createUWebSocketsHandler } from "./uws-handler.ts";

const withAdapter = app.get("/adapter", ({ request }) => {
	const adapter = request.adapter;
	if (adapter.name !== "uwebsockets") {
		return text("not uWebSockets.js", { status: 500 });
	}

	return json({
		url: adapter.req.getUrl(),
		same: request.adapter === adapter,
	});
});

uWS
	.App()
	.any(
		"/*",
		createUWebSocketsHandler(
			withAdapter.createHandler({ onUnhandledError: unhandled }),
			{ onUnhandledError: (error) => reported.push(String(error)) },
		),
	)
	.listen(0, (socket) => {
		untilInputEnds(uWS.us_socket_local_port(socket), () => process.exit(0));
	});
