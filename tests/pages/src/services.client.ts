import { createClient } from "bartokjs/client";
import type { api } from "./api.ts";

// How often the browser's services were made, for the tests: once for a
// document.
let made = 0;

/**
 * The app's services for the browser (`clientServices` in
 * `vite.config.ts`): the typed client of the app's API over the network,
 * by the name that the server's has.
 */
export default function services() {
	return {
		api: createClient<typeof api>(),
		side: "browser" as const,
		made: ++made,
	};
}
