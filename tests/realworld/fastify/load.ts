import type { FastifyReply } from "fastify";
import fp from "fastify-plugin";
import type { ArticleRow, UserRow } from "../src/conduit.ts";

declare module "fastify" {
	interface FastifyInstance {
		/**
		 * A hook for a route with `:slug`: sets `request.article`, or answers
		 * 404.
		 */
		loadArticle(request: FastifyRequest, reply: FastifyReply): Promise<void>;
		/**
		 * The same, and lets only the author of the article through: anybody
		 * else gets a 403. Comes after `authenticate`.
		 */
		loadOwnArticle(request: FastifyRequest, reply: FastifyReply): Promise<void>;
		/**
		 * A hook for a route with `:username`: sets `request.profile`, or
		 * answers 404.
		 */
		loadProfile(request: FastifyRequest, reply: FastifyReply): Promise<void>;
	}

	interface FastifyRequest {
		/** The article of the route, once one of the two hooks has run. */
		article: ArticleRow | null;
		/** The user whose profile the route is about, once the hook has run. */
		profile: UserRow | null;
	}
}

/**
 * Hooks for the routes that are about one article or one user. A route
 * lists the one it needs in `onRequest`, after the hook that says who is
 * asking, so that a request is turned away before its body is read. Needs
 * the store, and for `loadOwnArticle` the hooks of `auth`.
 */
export const load = fp((fastify, _options, done) => {
	const { conduit } = fastify;

	fastify.decorateRequest("article", null);
	fastify.decorateRequest("profile", null);

	fastify.decorate("loadArticle", async (request, reply) => {
		const { slug } = request.params as { slug: string };
		request.article = await conduit.articles.findBySlug(slug);
		if (!request.article) return reply.callNotFound();
	});

	fastify.decorate("loadOwnArticle", async (request, reply) => {
		const { slug } = request.params as { slug: string };
		request.article = await conduit.articles.findBySlug(slug);
		if (!request.article) return reply.callNotFound();
		if (request.article.authorId !== request.viewer!.id) {
			return reply.code(403).send({ errors: { article: ["forbidden"] } });
		}
	});

	fastify.decorate("loadProfile", async (request, reply) => {
		const { username } = request.params as { username: string };
		request.profile = await conduit.users.findByUsername(username);
		if (!request.profile) return reply.callNotFound();
	});

	done();
});
