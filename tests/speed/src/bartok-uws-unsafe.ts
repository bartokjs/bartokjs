// On uWebSockets.js, which runs on Node alone.
import { createUWebSocketsHandler } from "@bartokjs/uwebsockets";
import uWS from "uWebSockets.js";
import { unsafeApp } from "./bartok-common.ts";

uWS
	.App()
	.any("/*", createUWebSocketsHandler(unsafeApp.createHandler()))
	.listen(3000, () => {});
