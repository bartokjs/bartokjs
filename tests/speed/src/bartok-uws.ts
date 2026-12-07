// On uWebSockets.js, which runs on Node alone.
import { createUWebSocketsHandler } from "@bartokjs/uwebsockets";
import uWS from "uWebSockets.js";
import { app } from "./bartok-common.ts";

uWS
	.App()
	.any("/*", createUWebSocketsHandler(app.createHandler()))
	.listen(3000, () => {});
