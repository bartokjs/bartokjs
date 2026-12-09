// A service of Fastly Compute.
import {
	createFastlyListener,
	type FastlyFetchEvent,
} from "@bartokjs/bartok/fastly";
import { app, report } from "./app.ts";

declare function addEventListener(
	type: "fetch",
	listener: (event: FastlyFetchEvent) => void,
): void;

addEventListener(
	"fetch",
	createFastlyListener(app.createHandler({ onUnhandledError: report })),
);
