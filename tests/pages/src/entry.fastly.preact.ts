// Fastly Compute has no `AbortController`. Code that is written for
// anywhere makes one all the same (TanStack Query's client does, for a
// query that it runs), so the app brings one, before anything else is
// loaded. It stops nothing of the platform's: a `fetch` there takes no
// signal.
import "abortcontroller-polyfill/dist/abortcontroller-polyfill-only";
import { createFastlyHandler, type FastlyFetchEvent } from "bartokjs/fastly";
import { command } from "vite-plugin-fastly:environment";
import { app } from "./app.ts";
import { publishedFiles } from "./fastly-files.ts";
import { pages } from "./routes.preact.gen.ts";

declare function addEventListener(
	type: "fetch",
	listener: (event: FastlyFetchEvent) => void,
): void;

const handler = createFastlyHandler(app(pages).createHandler());

// For development, where the plugin's runner calls this with each request
// and wants the response back.
export default handler;

// Built, the service listens by itself, and sends the browser's files
// too, from a KV Store: a file is looked for before the app is asked, as
// `staticFiles()` is before the pages on a server.
if (command === "build") {
	const file = publishedFiles();

	addEventListener("fetch", (event) => {
		event.respondWith(
			file(event.request).then((found) => found ?? handler(event)),
		);
	});
}
