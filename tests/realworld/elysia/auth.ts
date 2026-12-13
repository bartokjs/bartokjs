import { jwt } from "@elysia/jwt";
import { Elysia } from "elysia";
import type { ConduitStore, UserRow } from "../src/conduit.ts";
import { errors } from "./errors.ts";

// What `@elysia/jwt` puts in the context, as far as it is used here.
interface Jwt {
	sign(claims: { sub: string; email: string }): Promise<string>;
	verify(token?: string): Promise<{ sub?: unknown } | false>;
}

/**
 * What makes and checks the tokens: `@elysia/jwt`, which a handler finds
 * in its context.
 *
 * They are in an object so that the load test can put the library that
 * the apps on Bartok and on Fastify use in their place, to tell what the
 * plugin itself costs. Nothing else changes them.
 */
export const tokens = {
	sign(jwt: Jwt, user: UserRow): string | Promise<string> {
		return jwt.sign({ sub: user.id, email: user.email });
	},

	/** The claims of a token that checks out, or `false`. */
	verify(
		jwt: Jwt,
		token: string,
	): { sub?: unknown } | false | Promise<{ sub?: unknown } | false> {
		return jwt.verify(token);
	},
};

/** Makes the token that a user sends to say who they are. */
export function signToken(jwt: Jwt, user: UserRow): string | Promise<string> {
	return tokens.sign(jwt, user);
}

// The user that a request's `Authorization` header is for, or `null`:
// without a token, with one that is not valid, or with one for a user that
// is gone. The RealWorld API says `Token`, not `Bearer`.
async function viewerOf(
	header: string | undefined,
	jwt: Jwt,
	conduit: ConduitStore,
): Promise<UserRow | null> {
	const token = /^Token\s+(.+)$/.exec(header ?? "")?.[1];
	if (!token) return null;

	const claims = await tokens.verify(jwt, token);
	return claims && typeof claims.sub === "string"
		? conduit.users.findById(claims.sub)
		: null;
}

/**
 * Tokens (`jwt` in the context), and the two macros that tell who is
 * asking. A route asks for one of them among its options:
 *
 * - `auth: true` lets only a user through: `viewer` is a user.
 * - `optionalAuth: true`: `viewer` is a user or `null`.
 */
export const auth = (conduit: ConduitStore, jwtSecret: string) =>
	new Elysia({ name: "conduit/auth" })
		.use(jwt({ name: "jwt", secret: jwtSecret, exp: "30d" }))
		.macro("auth", {
			async resolve({ headers, jwt }) {
				const viewer = await viewerOf(headers.authorization, jwt, conduit);
				if (!viewer) return errors(401, { auth: ["unauthenticated"] });

				return { viewer };
			},
		})
		.macro("optionalAuth", {
			async resolve({ headers, jwt }) {
				return {
					viewer: await viewerOf(headers.authorization, jwt, conduit),
				};
			},
		});

export type Auth = ReturnType<typeof auth>;
