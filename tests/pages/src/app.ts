import { bartok, text } from "bartokjs";
import type { pages as reactPages } from "./routes.react.gen.ts";
import { api } from "./api.ts";
import { release } from "./hold.ts";
import { shared } from "./shared.ts";

/**
 * The app, from the pages that were written for a renderer: what every
 * server and the worker answer with.
 */
export function app(pages: typeof reactPages) {
	return (
		bartok()
			// For the tests: lets the loads that wait go on (`hold.ts`).
			.get("/release", () => text(String(release())))
			// And says what the request came through.
			.get("/adapter", (ctx) => text(ctx.request.adapter.name))
			// What a load asks with the `fetch` of its argument.
			.use(api)
			.use(shared)
			.use(pages)
	);
}
