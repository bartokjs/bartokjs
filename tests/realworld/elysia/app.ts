import { node } from "@elysia/node";
import { Elysia, status } from "elysia";
import { UniqueViolation, type ConduitStore } from "../src/conduit.ts";
import { articles } from "./articles.ts";
import { auth } from "./auth.ts";
import { comments } from "./comments.ts";
import { errors, notFound } from "./errors.ts";
import { load } from "./load.ts";
import { profiles } from "./profiles.ts";
import { users } from "./users.ts";

// How large a body may be: what the app on Bartok takes.
const BODY_LIMIT = 1024 * 1024;

const onBun = "bun" in process.versions;

/**
 * The RealWorld API on Elysia, on a store and with a secret for the tokens.
 * It is not listening yet. On Bun it is for Bun's own server, and anywhere
 * else for Node's, with Elysia's adapter for it.
 *
 * Each part of the API is a module with a plugin of its own, and they are
 * put together here, under `/api`. What applies to all of them is said
 * here too: how large a body may be, and what errors look like.
 */
export function createConduitApp(conduit: ConduitStore, jwtSecret: string) {
	const guards = load(conduit, auth(conduit, jwtSecret));

	const api = new Elysia({ prefix: "/api" })
		.use(users(conduit, guards))
		.use(profiles(conduit, guards))
		.use(articles(conduit, guards))
		.use(comments(conduit, guards))
		.get("/tags", async () => ({
			tags: await conduit.tags.popularityOrdered(),
		}));

	const app = new Elysia({
		adapter: onBun ? undefined : node(),
		// Bun's server refuses a larger body by itself.
		serve: { maxRequestBodySize: BODY_LIMIT },
	});

	// Node's server has no such limit, and neither has Elysia. There the
	// length that a request says it has is looked at, which is not a limit
	// for a body that is sent in chunks.
	if (!onBun) {
		app.onRequest(({ request }) => {
			if (Number(request.headers.get("content-length")) > BODY_LIMIT) {
				return errors(413, { body: ["is too large"] });
			}
		});
	}

	// The errors that Elysia and the store raise, in the envelope of the
	// RealWorld API: `{ errors: { field: ["message", ...] } }`. The errors
	// of single routes (a wrong password) are answered by the routes
	// themselves.
	return app
		.error({ UNIQUE_VIOLATION: UniqueViolation })
		.onError(({ code, error }) => {
			switch (code) {
				// The store rejects when a name, an address or a slug is
				// taken.
				case "UNIQUE_VIOLATION":
					return errors(
						422,
						Object.fromEntries(
							error.fields.map((field) => [field, ["is already taken"]]),
						),
					);

				// A part of the request did not fit its schema.
				case "VALIDATION": {
					const fields: Record<string, string[]> = {};
					for (const issue of error.all) {
						// The last key on the way to what is wrong, or the
						// part of the request.
						const field =
							("path" in issue && issue.path.split("/").at(-1)) || error.type;
						(fields[field] ??= []).push(issue.summary ?? "is invalid");
					}
					return errors(422, fields);
				}

				// A body that is not JSON.
				case "PARSE":
					return errors(400, { body: ["is not valid JSON"] });

				// No such route.
				case "NOT_FOUND":
					return notFound();
			}

			console.error(error);
			return status(500, "");
		})
		.use(api);
}
