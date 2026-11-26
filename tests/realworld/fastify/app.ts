import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import Fastify, { type FastifyInstance } from "fastify";
import type { ConduitStore } from "../src/conduit.ts";
import { articles } from "./articles.ts";
import { auth } from "./auth.ts";
import { comments } from "./comments.ts";
import { errors } from "./errors.ts";
import { load } from "./load.ts";
import { profiles } from "./profiles.ts";
import { TagsResponse } from "./schemas.ts";
import { users } from "./users.ts";

declare module "fastify" {
	interface FastifyInstance {
		/** The store. */
		conduit: ConduitStore;
	}
}

/**
 * The RealWorld API on Fastify, on a store and with a secret for the tokens.
 * It is not listening yet.
 */
export function createConduitApp(
	conduit: ConduitStore,
	jwtSecret: string,
): FastifyInstance {
	const app = Fastify({
		ajv: {
			customOptions: {
				// The API reports all the fields that are wrong, not the first.
				allErrors: true,
			},
		},
	});

	app.decorate("conduit", conduit);
	app.register(errors);
	app.register(auth, { secret: jwtSecret });
	app.register(load);

	app.register(
		(api, _options, done) => {
			api.register(users);
			api.register(profiles);
			api.register(articles);
			api.register(comments);

			api
				.withTypeProvider<TypeBoxTypeProvider>()
				.get(
					"/tags",
					{ schema: { response: { 200: TagsResponse } } },
					async () => ({ tags: await conduit.tags.popularityOrdered() }),
				);

			done();
		},
		{ prefix: "/api" },
	);

	return app;
}
