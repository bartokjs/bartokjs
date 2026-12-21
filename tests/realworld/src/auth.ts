import { chain } from "bartokjs";
import { createSigner, createVerifier } from "fast-jwt";
import type { UserRow } from "./conduit.ts";
import type { ConduitContext } from "./context.ts";
import { unauthenticated } from "./errors.ts";

interface Claims {
	sub: string;
	email: string;
}

interface Tokens {
	sign(claims: Claims): string;
	verify(token: string): Partial<Claims>;
}

// What signs and checks the tokens of a secret. An app has one secret, so
// this stays small.
const tokensBySecret = new Map<string, Tokens>();

function tokensOf(secret: string): Tokens {
	let tokens = tokensBySecret.get(secret);
	if (!tokens) {
		tokens = {
			sign: createSigner({ key: secret, expiresIn: "30d" }),
			verify: createVerifier({ key: secret }),
		};
		tokensBySecret.set(secret, tokens);
	}

	return tokens;
}

/** Makes the token that a user sends to say who they are. */
export function signToken(secret: string, user: UserRow): string {
	return tokensOf(secret).sign({ sub: user.id, email: user.email });
}

// The user that the request's token is for, or `null`: without a token,
// with one that is not valid, or with one for a user that is gone. Only a
// request with a valid token has to wait for the store.
function userOf(ctx: ConduitContext): UserRow | null | Promise<UserRow | null> {
	const header = ctx.request.headers.get("authorization");
	const token = header && /^Token\s+(.+)$/.exec(header)?.[1];
	if (!token) return null;

	// A token that does not check out is no token. A store that fails is
	// another matter, and is not caught here.
	let sub: unknown;
	try {
		({ sub } = tokensOf(ctx.jwtSecret).verify(token));
	} catch {
		return null;
	}

	return typeof sub === "string" ? ctx.conduit.users.findById(sub) : null;
}

/** Who is asking, if they say: `ctx.user` is a user or `null`. */
export const optionalAuth = chain<ConduitContext>().derive("user", userOf);

/** Lets only a user through: `ctx.user` is a user. */
export const requireAuth = chain<ConduitContext>().derive(
	"user",
	async (ctx) => (await userOf(ctx)) ?? unauthenticated(),
);
