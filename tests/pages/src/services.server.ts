import type { BaseContext } from "bartokjs";
import { createClient } from "bartokjs/client";
import { selfFetch } from "bartokjs/fetch";
import type { api } from "./api.ts";

// How many requests had services made for them, for the tests.
let made = 0;

/**
 * The app's services for a request (`serverServices` in `vite.config.ts`):
 * a typed client of the app's own API that asks the app itself, for the
 * visitor of the request, and which side made them.
 */
export default function services(ctx: BaseContext) {
	return {
		api: createClient<typeof api>({ fetch: selfFetch(ctx) }),
		side: "server" as const,
		made: ++made,
	};
}
