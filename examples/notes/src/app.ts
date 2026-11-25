import { bartok, compose, json, type BaseContext } from "@bartokjs/bartok";
import { createDb } from "./db.ts";
import { apiErrors } from "./errors.ts";
import { notes } from "./notes.ts";

/** Writes a line for every request, with how long it took. */
const requestLog = compose().wrap((ctx) => {
	const started = performance.now();
	return {
		afterSerialization(response) {
			const ms = (performance.now() - started).toFixed(1);
			console.log(
				`${ctx.request.method} ${ctx.request.path} ${response.status} ${ms} ms`,
			);
		},
	};
});

export const app = bartok()
	.use(requestLog)
	.use(apiErrors)
	// What no route answers. It stands after the log, so these requests are
	// logged too; without it they would get an empty response and no hook
	// would run for them.
	.onNoRoute((miss, ctx) => {
		if (miss.status === 404) {
			return json(
				{ error: "not_found", message: `Nothing at ${ctx.request.path}` },
				{ status: 404 },
			);
		}

		if (miss.status === 405) {
			return json(
				{ error: "method_not_allowed", allow: miss.allow },
				{ status: 405, headers: { allow: miss.allow.join(", ") } },
			);
		}
	})
	.decorate("db", createDb())
	.use("/notes", notes)
	.get("/health", () => json({ ok: true }));
