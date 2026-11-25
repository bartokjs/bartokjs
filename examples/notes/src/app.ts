import { bartok, compose, json, type BaseContext } from "@bartokjs/bartok";
import { createDb } from "./db.ts";
import { apiErrors } from "./errors.ts";
import { notes } from "./notes.ts";

/** Writes a line for every request, with how long it took. */
const requestLog = compose<BaseContext>().wrap((ctx) => {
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

export const app = bartok<BaseContext>()
	.use(requestLog)
	.use(apiErrors)
	.decorate("db", createDb())
	.use(notes)
	.get("/health", () => json({ ok: true }));
