import jwt from "@fastify/jwt";
import type { FastifyReply, FastifyRequest } from "fastify";
import fp from "fastify-plugin";
import type { UserRow } from "../src/conduit.ts";

declare module "@fastify/jwt" {
	interface FastifyJWT {
		payload: { sub: string; email: string };
		user: { sub: string; email: string };
	}
}

declare module "fastify" {
	interface FastifyInstance {
		/** Makes the token that a user sends to say who they are. */
		signToken(user: UserRow): string;
		/** A hook that lets only a user through: `request.viewer` is set. */
		authenticate(request: FastifyRequest, reply: FastifyReply): Promise<void>;
		/** A hook that sets `request.viewer` if the request says who asks. */
		authenticateOptionally(request: FastifyRequest): Promise<void>;
	}

	interface FastifyRequest {
		/** Who is asking, once one of the two hooks has run. */
		viewer: UserRow | null;
	}
}

export interface AuthOptions {
	/** The secret that tokens are signed with. */
	secret: string;
}

/** Tokens, and the hooks that tell who is asking. Needs the store. */
export const auth = fp<AuthOptions>(async (fastify, options) => {
	await fastify.register(jwt, {
		secret: options.secret,
		sign: { expiresIn: "30d" },
		verify: {
			// The RealWorld API says `Token`, not `Bearer`.
			extractToken: (request) =>
				/^Token\s+(.+)$/.exec(request.headers.authorization ?? "")?.[1],
		},
	});

	fastify.decorate("signToken", (user) =>
		fastify.jwt.sign({ sub: user.id, email: user.email }),
	);

	fastify.decorateRequest("viewer", null);

	// The user that the request's token is for, or `null`: without a token,
	// with one that is not valid, or with one for a user that is gone.
	async function viewerOf(request: FastifyRequest): Promise<UserRow | null> {
		if (!request.headers.authorization) return null;

		// A token that does not check out is no token. A store that fails
		// is another matter, and is not caught here.
		let sub: string;
		try {
			({ sub } = await request.jwtVerify<{ sub: string }>());
		} catch {
			return null;
		}

		return fastify.conduit.users.findById(sub);
	}

	fastify.decorate("authenticate", async (request, reply) => {
		request.viewer = await viewerOf(request);
		if (!request.viewer) {
			return reply.code(401).send({ errors: { auth: ["unauthenticated"] } });
		}
	});

	fastify.decorate("authenticateOptionally", async (request) => {
		request.viewer = await viewerOf(request);
	});
});
