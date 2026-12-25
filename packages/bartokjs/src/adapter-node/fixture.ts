// A server for the suite that every adapter is tested with, which runs it
// with Node and talks to it over a socket. It prints its port and stops
// when its input ends. The adapter's own tests are in the files beside
// this one.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
	app,
	reported,
	unhandled,
	untilInputEnds,
} from "../adapter-fetch/fixture-app.ts";
import { createNodeListener } from "./node-listener.ts";

const server = createServer(
	createNodeListener(app.createHandler({ onUnhandledError: unhandled }), {
		onUnhandledError: (error) => reported.push(String(error)),
	}),
);

server.listen(0, "127.0.0.1", () => {
	untilInputEnds((server.address() as AddressInfo).port, () => {
		server.close();
		server.closeAllConnections();
	});
});
