import { compose, fail, type BaseContext } from "@bartokjs/bartok";
import { jwtVerify, SignJWT } from "jose";
import type { Conduit, UserRow } from "./conduit.ts";

/** What the chains below need from the app that uses them. */
export interface AuthContext extends BaseContext {
	conduit: Conduit;
	/** The secret that tokens are signed with. */
	jwtSecret: string;
}

// The secrets as keys. An app has one, so this stays small.
const keys = new Map<string, Uint8Array>();

function keyOf(secret: string): Uint8Array {
	let key = keys.get(secret);
	if (!key) keys.set(secret, (key = new TextEncoder().encode(secret)));
	return key;
}

/** Makes the token that a user sends to say who they are. */
export function signToken(secret: string, user: UserRow): Promise<string> {
	return new SignJWT({ email: user.email })
		.setProtectedHeader({ alg: "HS256" })
		.setSubject(user.id)
		.setIssuedAt()
		.setExpirationTime("30d")
		.sign(keyOf(secret));
}

// The user that the request's token is for, or `null`: without a token,
// with one that is not valid, or with one for a user that is gone.
async function userOf(ctx: AuthContext): Promise<UserRow | null> {
	const header = ctx.request.headers.get("authorization");
	const token = header && /^Token\s+(.+)$/.exec(header)?.[1];
	if (!token) return null;

	try {
		const { payload } = await jwtVerify(token, keyOf(ctx.jwtSecret));
		return typeof payload.sub === "string"
			? ctx.conduit.users.findById(payload.sub)
			: null;
	} catch {
		return null;
	}
}

/** Who is asking, if they say: `ctx.user` is a user or `null`. */
export const optionalAuth = compose<AuthContext>().derive("user", userOf);

/** Lets only a user through: `ctx.user` is a user. */
export const requireAuth = compose<AuthContext>().derive(
	"user",
	async (ctx) =>
		(await userOf(ctx)) ?? fail(ctx, "unauthenticated", 401, undefined),
);
