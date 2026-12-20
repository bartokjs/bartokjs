// Fastly Compute has no `AbortController`. Code that is written for
// anywhere makes one all the same (TanStack Query's client does, for a
// query that it runs), so the app brings one, before anything else is
// loaded. It stops nothing of the platform's: a `fetch` there takes no
// signal.
import "abortcontroller-polyfill/dist/abortcontroller-polyfill-only";
import { createFastlyListener, type FastlyFetchEvent } from "bartokjs/fastly";
import { command } from "vite-plugin-fastly:environment";
import { app } from "./app.ts";
import { pages } from "./routes.preact.gen.ts";

declare function addEventListener(
	type: "fetch",
	listener: (event: FastlyFetchEvent) => void,
): void;

const listener = createFastlyListener(app(pages).createHandler());

/**
 * For development, where the plugin's runner calls this with each request
 * and wants the response back: the listener answers the event, so it is
 * given one whose answer comes here.
 */
export default function handler(event: FastlyFetchEvent): Promise<Response> {
	return new Promise((resolve) => {
		listener({
			request: event.request,
			client: event.client,
			waitUntil: (promise) => event.waitUntil(promise),
			respondWith: (response) => resolve(response),
		});
	});
}

// Built, the service listens by itself. (Not tried: see `vite.config.ts`.)
if (command === "build") addEventListener("fetch", listener);
