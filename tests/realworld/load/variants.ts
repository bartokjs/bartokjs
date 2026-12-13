// What makes the variants of three of the apps that the load is run against.
// Here, and not in the servers of the load, so that the API tests can run
// against the same apps: a variant that answers wrongly is fast for the
// wrong reason.
import { createVerifier } from "fast-jwt";
import { tokens as elysiaTokens } from "../elysia/auth.ts";
import type { createConduitApp } from "../fastify/app.ts";
import { tokens } from "../hono/auth.ts";
import { signToken } from "../src/auth.ts";

/**
 * Fastify writes a response from its schema, with fast-json-stringify. This
 * takes the schemas of the responses away, so that it uses JSON.stringify
 * like the app on Bartok does, to see what the schemas cost or save. To be
 * called before the app listens.
 */
export function withoutResponseSchemas(
	app: ReturnType<typeof createConduitApp>,
): void {
	app.addHook("onRoute", (route) => {
		if (route.schema) route.schema = { ...route.schema, response: undefined };
	});
}

/**
 * Hono's helpers check a token with Web Crypto, which is asynchronous and
 * costs several times what fast-jwt does. This takes them out of the
 * picture, to see what is left: the app on Hono makes and checks its tokens
 * with the library that the other two apps use.
 */
export function useFastJwt(secret: string): void {
	const check = createVerifier({ key: secret }) as (token: string) => {
		sub?: unknown;
	};
	tokens.sign = signToken;
	tokens.verify = (token) => check(token);
}

/**
 * The same for the app on Elysia: `@elysia/jwt` makes and checks a token
 * with `jose`, which goes through Web Crypto as Hono's helpers do.
 */
export function useFastJwtOnElysia(secret: string): void {
	const check = createVerifier({ key: secret }) as (token: string) => {
		sub?: unknown;
	};
	elysiaTokens.sign = (_jwt, user) => signToken(secret, user);
	elysiaTokens.verify = (_jwt, token) => {
		try {
			return check(token);
		} catch {
			return false;
		}
	};
}
