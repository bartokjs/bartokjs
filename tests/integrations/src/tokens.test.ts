// What the readme says about tokens, as tests: a guard that reads a bearer
// token, looks its hash up and puts the client in the context, the same for
// a key in a header of its own, a second guard for what a token may do, a
// limit that counts by client, and a JWT that is verified with jose.
import {
	bartok,
	compose,
	errorMap,
	fail,
	json,
	type BaseContext,
} from "@bartokjs/bartok";
import { createClient } from "@bartokjs/bartok/client";
import { createFetchHandler } from "@bartokjs/bartok/fetch";
import { memoryRateLimitStore, rateLimit } from "@bartokjs/bartok/rate-limit";
import {
	createLocalJWKSet,
	exportJWK,
	generateKeyPair,
	jwtVerify,
	SignJWT,
	type JWTPayload,
} from "jose";
import { describe, expect, expectTypeOf, it } from "vitest";

interface Client {
	id: string;
	scopes: string[];
}

async function sha256(text: string): Promise<string> {
	const bytes = new TextEncoder().encode(text);
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

// What a database has: the hash of each token, and never the token.
const clients = new Map<string, Client>([
	[await sha256("token-of-one"), { id: "one", scopes: ["notes:read"] }],
	[
		await sha256("token-of-two"),
		{ id: "two", scopes: ["notes:read", "notes:write"] },
	],
]);

const db = {
	clientByTokenHash: (hash: string) =>
		Promise.resolve(clients.get(hash) ?? null),
	notesOf: (id: string) => [{ id: 1, of: id }],
};

/** After it, `ctx.client` is the client of the token. */
const withToken = compose().derive("client", async (ctx) => {
	const said = ctx.request.headers.get("authorization") ?? "";
	const token = /^Bearer +([^ ]+)$/i.exec(said)?.[1];
	const client = token && (await db.clientByTokenHash(await sha256(token)));

	return (
		client ||
		fail(ctx, "unauthorized", 401, undefined, {
			"www-authenticate": "Bearer",
		})
	);
});

const api = bartok()
	.use(withToken)
	.get("/notes", (ctx) => {
		expectTypeOf(ctx.client).toEqualTypeOf<Client>();
		return json(db.notesOf(ctx.client.id));
	});

function asking(app: { createHandler(): unknown }) {
	const handle = createFetchHandler(
		app.createHandler() as Parameters<typeof createFetchHandler>[0],
	);
	return (path: string, headers: Record<string, string> = {}, method = "GET") =>
		handle(new Request(`http://localhost${path}`, { method, headers }));
}

describe("a bearer token", () => {
	const ask = asking(api);

	it("lets the client of a good token through, as `ctx.client`", async () => {
		const response = await ask("/notes", {
			authorization: "Bearer token-of-one",
		});
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual([{ id: 1, of: "one" }]);

		// The name of the scheme is in letters of either case.
		const lower = await ask("/notes", { authorization: "bearer token-of-two" });
		expect(await lower.json()).toEqual([{ id: 1, of: "two" }]);
	});

	it.each([
		["no header", {}],
		["a token that nobody has", { authorization: "Bearer token-of-three" }],
		["another scheme", { authorization: "Basic token-of-one" }],
		["a header that is no token", { authorization: "Bearer" }],
		["two tokens", { authorization: "Bearer token-of-one token-of-two" }],
	])("answers %s with a 401 that says how to ask", async (_, headers) => {
		const response = await ask("/notes", headers);
		expect(response.status).toBe(401);
		expect(response.headers.get("www-authenticate")).toBe("Bearer");
		expect(await response.text()).toBe("");
	});

	it("is looked up by its hash: the token is nowhere in what is kept", () => {
		for (const hash of clients.keys()) expect(hash).not.toContain("token");
	});

	it("an entry of the error map is the answer, and sets the header itself", async () => {
		const mapped = bartok()
			.use(
				errorMap({
					unauthorized: () =>
						json(
							{ error: "unauthorized" },
							{ status: 401, headers: { "www-authenticate": "Bearer" } },
						),
				}),
			)
			.use(api);

		const response = await asking(mapped)("/notes");
		expect(response.status).toBe(401);
		expect(response.headers.get("www-authenticate")).toBe("Bearer");
		expect(await response.json()).toEqual({ error: "unauthorized" });
	});

	it("is what the typed client sends with its `headers` option", async () => {
		const handle = createFetchHandler(api.createHandler());
		let token = "token-of-one";
		const client = createClient<typeof api>({
			baseUrl: "http://localhost",
			headers: () => ({ authorization: `Bearer ${token}` }),
			fetch: async (input, init) => handle(new Request(input, init)),
		});

		const first = await client.get("/notes");
		expect(first.status).toBe(200);

		token = "token-of-nobody";
		const second = await client.get("/notes");
		expect(second.status).toBe(401);
	});
});

describe("a key in a header of its own", () => {
	const withKey = compose().derive("client", async (ctx) => {
		const key = ctx.request.headers.get("x-api-key");
		const client = key && (await db.clientByTokenHash(await sha256(key)));

		return client || fail(ctx, "unauthorized", 401);
	});

	const ask = asking(
		bartok()
			.use(withKey)
			.get("/notes", (ctx) => json(db.notesOf(ctx.client.id))),
	);

	it("is the same guard, with nothing to take apart", async () => {
		const good = await ask("/notes", { "x-api-key": "token-of-one" });
		expect(await good.json()).toEqual([{ id: 1, of: "one" }]);

		expect((await ask("/notes", { "x-api-key": "other" })).status).toBe(401);
		expect((await ask("/notes")).status).toBe(401);
	});
});

describe("what a token may do", () => {
	const canWrite = compose<{ client: Client }>().beforeHandler((ctx) => {
		if (!ctx.client.scopes.includes("notes:write")) {
			return fail(ctx, "forbidden", 403);
		}
	});

	const ask = asking(
		bartok()
			.use(withToken)
			.get("/notes", (ctx) => json(db.notesOf(ctx.client.id)))
			.use(canWrite)
			.post("/notes", (ctx) => json({ by: ctx.client.id })),
	);

	it("is a second guard, which answers 403 and not 401", async () => {
		const one = { authorization: "Bearer token-of-one" };
		const two = { authorization: "Bearer token-of-two" };

		expect((await ask("/notes", one)).status).toBe(200);
		expect((await ask("/notes", one, "POST")).status).toBe(403);

		const written = await ask("/notes", two, "POST");
		expect(await written.json()).toEqual({ by: "two" });

		// Who has no token is not told what a token could do.
		expect((await ask("/notes", {}, "POST")).status).toBe(401);
	});
});

describe("a limit after the guard", () => {
	it("counts by the client, whose type the key has", async () => {
		const ask = asking(
			bartok()
				.use(withToken)
				.use(
					rateLimit<BaseContext & { client: Client }>({
						storage: memoryRateLimitStore(),
						limit: 2,
						window: 60,
						key: (ctx) => ctx.client.id,
					}),
				)
				.get("/notes", (ctx) => json(db.notesOf(ctx.client.id))),
		);

		const one = { authorization: "Bearer token-of-one" };
		const two = { authorization: "Bearer token-of-two" };
		expect((await ask("/notes", one)).status).toBe(200);
		expect((await ask("/notes", one)).status).toBe(200);
		expect((await ask("/notes", one)).status).toBe(429);
		// The other client has a count of its own.
		expect((await ask("/notes", two)).status).toBe(200);
		// And who has no token is refused before anything is counted.
		expect((await ask("/notes")).status).toBe(401);
	});
});

describe("a JWT, verified with jose", async () => {
	const { publicKey, privateKey } = await generateKeyPair("ES256");
	// Where the readme has the keys of an issuer, fetched from it.
	const keys = createLocalJWKSet({ keys: [await exportJWK(publicKey)] });

	const withJwt = compose().derive("claims", async (ctx) => {
		const said = ctx.request.headers.get("authorization") ?? "";
		const token = /^Bearer +([^ ]+)$/i.exec(said)?.[1];
		if (token) {
			try {
				const { payload } = await jwtVerify(token, keys, {
					issuer: "https://issuer.example",
					audience: "notes",
				});
				return payload;
			} catch {
				// Not ours, or no longer good.
			}
		}

		return fail(ctx, "unauthorized", 401, undefined, {
			"www-authenticate": "Bearer",
		});
	});

	const ask = asking(
		bartok()
			.use(withJwt)
			.get("/me", (ctx) => {
				expectTypeOf(ctx.claims).toEqualTypeOf<JWTPayload>();
				return json({ subject: ctx.claims.sub });
			}),
	);

	function signed(
		said: {
			issuer?: string;
			audience?: string;
			expires?: string | number;
		} = {},
		key: Parameters<SignJWT["sign"]>[0] = privateKey,
	): Promise<string> {
		return new SignJWT({})
			.setProtectedHeader({ alg: "ES256" })
			.setSubject("user-7")
			.setIssuer(said.issuer ?? "https://issuer.example")
			.setAudience(said.audience ?? "notes")
			.setExpirationTime(said.expires ?? "5m")
			.sign(key);
	}

	it("lets a token of the issuer for this audience through, with its claims", async () => {
		const response = await ask("/me", {
			authorization: `Bearer ${await signed()}`,
		});
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ subject: "user-7" });
	});

	it("refuses one that was made for another service, or by another issuer", async () => {
		const other = await ask("/me", {
			authorization: `Bearer ${await signed({ audience: "billing" })}`,
		});
		expect(other.status).toBe(401);
		expect(other.headers.get("www-authenticate")).toBe("Bearer");

		const elsewhere = await ask("/me", {
			authorization: `Bearer ${await signed({ issuer: "https://other.example" })}`,
		});
		expect(elsewhere.status).toBe(401);
	});

	it("refuses one whose time is up, one of another key, and what is no token", async () => {
		const late = await signed({ expires: Math.floor(Date.now() / 1000) - 60 });
		expect((await ask("/me", { authorization: `Bearer ${late}` })).status).toBe(
			401,
		);

		const stranger = await generateKeyPair("ES256");
		const forged = await signed({}, stranger.privateKey);
		expect(
			(await ask("/me", { authorization: `Bearer ${forged}` })).status,
		).toBe(401);

		expect(
			(await ask("/me", { authorization: "Bearer not.a.token" })).status,
		).toBe(401);
		expect((await ask("/me")).status).toBe(401);
	});
});

describe("in a test", () => {
	// The routes say what they need, and not where it comes from.
	const routes = bartok<BaseContext & { client: Client }>().get(
		"/notes",
		(ctx) => json(db.notesOf(ctx.client.id)),
	);

	it("a fake client is given in the place of the guard", async () => {
		const ask = asking(
			bartok().decorate("client", { id: "fake", scopes: [] }).use(routes),
		);

		expect(await (await ask("/notes")).json()).toEqual([{ id: 1, of: "fake" }]);
	});

	it("and the app has the guard there", async () => {
		const ask = asking(bartok().use(withToken).use(routes));

		expect((await ask("/notes")).status).toBe(401);
		const response = await ask("/notes", {
			authorization: "Bearer token-of-one",
		});
		expect(await response.json()).toEqual([{ id: 1, of: "one" }]);
	});
});
