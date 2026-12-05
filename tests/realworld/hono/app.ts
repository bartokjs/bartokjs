import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { UniqueViolation, type ConduitStore } from "../src/conduit.ts";
import { articles } from "./articles.ts";
import { comments } from "./comments.ts";
import type { Env } from "./env.ts";
import { profiles } from "./profiles.ts";
import { users } from "./users.ts";

/**
 * The RealWorld API on Hono, on a store and with a secret for the tokens.
 *
 * Each part of the API is a module with an app of its own, and they are
 * put together here, under `/api`. What applies to all of them is said
 * here too: where they find the store and the secret, how large a body may
 * be, and what errors look like.
 */
export function createConduitApp(conduit: ConduitStore, jwtSecret: string) {
	const api = new Hono<Env>()
		.use(async (c, next) => {
			c.set("conduit", conduit);
			c.set("jwtSecret", jwtSecret);
			await next();
		})
		// For the requests that have a body to limit, as Hono's own pages
		// have it. For every request, it makes the server for Node build a
		// `Request` for a GET too, which it otherwise does without.
		.on(
			["POST", "PUT"],
			"*",
			bodyLimit({
				maxSize: 1024 * 1024,
				onError: (c) => c.json({ errors: { body: ["is too large"] } }, 413),
			}),
		)
		.route("/", users)
		.route("/", profiles)
		.route("/", articles)
		.route("/", comments)
		.get("/tags", async (c) =>
			c.json({ tags: await c.var.conduit.tags.popularityOrdered() }, 200),
		);

	const app = new Hono().route("/api", api);

	// The errors that Hono and the store raise, in the envelope of the
	// RealWorld API: `{ errors: { field: ["message", ...] } }`. The errors
	// of single routes (a wrong password) are answered by the routes
	// themselves.
	app.onError((error, c) => {
		// The store rejects when a name, an address or a slug is taken.
		if (error instanceof UniqueViolation) {
			return c.json(
				{
					errors: Object.fromEntries(
						error.fields.map((field) => [field, ["is already taken"]]),
					),
				},
				422,
			);
		}

		// Hono's own: a body that is not JSON, and so on.
		if (error instanceof HTTPException) {
			return c.json({ errors: { body: [error.message] } }, error.status);
		}

		console.error(error);
		return c.body(null, 500);
	});

	// No such route; and no such article, user or comment, where a route
	// calls `c.notFound()`.
	app.notFound((c) => c.body(null, 404));

	return app;
}
