import { bartok } from "bartokjs";
import { createFastlyListener, type FastlyFetchEvent } from "bartokjs/fastly";
import { PublisherServer } from "@fastly/compute-js-static-publish";
import { command } from "vite-plugin-fastly:environment";
import rc from "../static-publish.rc.js";
import { pages } from "./routes.gen.ts";

declare function addEventListener(
	type: "fetch",
	listener: (event: FastlyFetchEvent) => void,
): void;

// The pages are the files in `src/routes`. The plugin in `vite.config.ts`
// generates `routes.gen.ts` from them.
const listener = createFastlyListener(bartok().use(pages).createHandler());

// The app's response to an event. In development, the plugin's module
// runner calls this function for every request.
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

// The built service has no file system. The client build's files are in a
// KV Store, where `compute-js-static-publish` put them, and the service
// looks for a file there before it runs the app. In development, Vite
// serves those files.
if (command === "build") {
	const files = PublisherServer.fromStaticPublishRc(rc);

	addEventListener("fetch", (event) => {
		event.respondWith(
			files
				.serveRequest(event.request, { fallback: false, healthCheck: false })
				.then((file) => {
					if (!file) return handler(event);

					const { pathname } = new URL(event.request.url);
					file.headers.set(
						"cache-control",
						pathname.startsWith("/_app/assets/")
							? // Vite's files have a hash of their content in their names.
								"public, max-age=31536000, immutable"
							: pathname.startsWith("/_app/data/") ||
								  file.headers.get("content-type")?.startsWith("text/html")
								? // A prerendered page and its data.
									"public, max-age=0, must-revalidate"
								: // A file of the `public` folder.
									"public, max-age=3600",
					);
					// The publisher sends a compressed copy to a client that accepts one.
					file.headers.append("vary", "accept-encoding");
					return file;
				}),
		);
	});
}
