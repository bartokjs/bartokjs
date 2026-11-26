import type { Context, Next } from "hono";
import { sign, verify } from "hono/jwt";
import type { ConduitStore, UserRow } from "../src/conduit.ts";
import type { Env } from "./env.ts";

const THIRTY_DAYS = 30 * 24 * 60 * 60;

// What is read of a token's claims.
type Claims = Record<string, unknown>;

/**
 * What makes and checks the tokens: the helpers of `hono/jwt`.
 *
 * They are in an object so that the load test can put the library that
 * the other two apps use in their place, to tell what the helpers
 * themselves cost. Nothing else changes them.
 */
export const tokens = {
	sign(secret: string, user: UserRow): string | Promise<string> {
		const now = Math.floor(Date.now() / 1000);
		return sign(
			{ sub: user.id, email: user.email, iat: now, exp: now + THIRTY_DAYS },
			secret,
			"HS256",
		);
	},

	/** The claims of a token that checks out. Throws or rejects otherwise. */
	verify(token: string, secret: string): Claims | Promise<Claims> {
		return verify(token, secret, "HS256");
	},
};

/** Makes the token that a user sends to say who they are. */
export function signToken(
	secret: string,
	user: UserRow,
): string | Promise<string> {
	return tokens.sign(secret, user);
}

// The user that a request's `Authorization` header is for, or `null`:
// without a token, with one that is not valid, or with one for a user that
// is gone.
//
// Hono's own `jwt` middleware is not used: it takes `Bearer` alone, the
// RealWorld API says `Token`, and it has no way to let a request without a
// token through.
//
// It takes what it needs and not the context: a context that has more
// variables than `Env` says is not one that a function for `Context<Env>`
// accepts.
async function viewerOf(
	header: string | undefined,
	secret: string,
	conduit: ConduitStore,
): Promise<UserRow | null> {
	const token = /^Token\s+(.+)$/.exec(header ?? "")?.[1];
	if (!token) return null;

	// A token that does not check out is no token. A store that fails is
	// another matter, and is not caught here.
	let sub: unknown;
	try {
		({ sub } = await tokens.verify(token, secret));
	} catch {
		return null;
	}

	return typeof sub === "string" ? conduit.users.findById(sub) : null;
}

// The two below are plain functions and not made with `createMiddleware`:
// that way what they answer (the 401) is in the type of each route that
// lists them, and Hono's client knows of it. `createMiddleware` would have
// it written out as a type argument. Their context is one for any path
// (`string`): with the `any` that `Context` has when nothing is said, the
// handler that follows would no longer know the parameters of its path.

/** Who is asking, if they say: `c.var.viewer` is a user or `null`. */
export const optionalAuth = async (
	c: Context<Env & { Variables: { viewer: UserRow | null } }, string>,
	next: Next,
) => {
	c.set(
		"viewer",
		await viewerOf(
			c.req.header("authorization"),
			c.var.jwtSecret,
			c.var.conduit,
		),
	);
	await next();
};

/** Lets only a user through: `c.var.viewer` is a user. */
export const requireAuth = async (
	c: Context<Env & { Variables: { viewer: UserRow } }, string>,
	next: Next,
) => {
	const viewer = await viewerOf(
		c.req.header("authorization"),
		c.var.jwtSecret,
		c.var.conduit,
	);
	if (!viewer) return c.json({ errors: { auth: ["unauthenticated"] } }, 401);

	c.set("viewer", viewer);
	await next();
};
