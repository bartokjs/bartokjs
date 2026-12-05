import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { serve as serveOnBun } from "@bartokjs/bartok/bun";
import { serve as serveOnNode } from "@bartokjs/bartok/node";
import { serve } from "@hono/node-server";
import { expect } from "vitest";
import { createConduitApp } from "../fastify/app.ts";
import { createConduitApp as createHonoApp } from "../hono/app.ts";
import { Conduit } from "../src/conduit.ts";
import { useFastJwt, withoutResponseSchemas } from "../load/variants.ts";
import { createConduitHandler } from "../src/server.ts";
import type { ApiErrors, Profile, User } from "../src/types.ts";

/** The secret that the test servers sign their tokens with. */
export const TEST_SECRET = "a secret for the tests";

/** A server on a free port, with a store of its own. */
export interface TestApp {
	conduit: Conduit;
	/** Calls the API and reads the answer as JSON. */
	call<T>(request: ApiCall): Promise<ApiResponse<T>>;
	close(): Promise<void>;
}

export interface ApiCall {
	url: string;
	method?: string;
	data?: unknown;
	token?: string;
}

export type ApiResponse<T> =
	| { ok: true; status: number; data: T; error?: undefined }
	| { ok: false; status: number; data?: undefined; error?: ApiErrors };

// What is used of Bun, which is there when the tests run on it.
declare const Bun: {
	serve(options: {
		port: number;
		fetch(request: Request): Response | Promise<Response>;
	}): { port: number; stop(force?: boolean): Promise<void> };
};

// A server of the tests neither logs nor listens for signals.
const QUIET = { port: 0, silent: true, gracefulShutdown: false };

// The API on a free port: the one on Bartok, or with `IMPL=fastify` or
// `IMPL=hono` the one on Fastify or on Hono, which have to pass the same
// tests. For when the tests run on Bun, `IMPL=bun` is the one on Bartok
// behind the Bun adapter, and `IMPL=hono-bun` the one on Hono on Bun's own
// server. `IMPL=fastify-plain-json` and `IMPL=hono-fast-jwt` are the two
// variants that the load is also run against (load/variants.ts).
//
// An `IMPL` that is none of these is an error: left to mean the app on
// Bartok, a name that is misspelt would pass the tests of another app.
async function listen(
	conduit: Conduit,
): Promise<{ origin: string; close(): Promise<void> }> {
	if (process.env.IMPL === "bun") {
		const server = serveOnBun(
			createConduitHandler(conduit, TEST_SECRET),
			QUIET,
		);
		await server.ready;
		return {
			origin: `http://localhost:${server.address!.port}`,
			close: () => server.close({ force: true }),
		};
	}

	if (process.env.IMPL === "hono-bun") {
		const server = Bun.serve({
			port: 0,
			fetch: createHonoApp(conduit, TEST_SECRET).fetch,
		});
		return {
			origin: `http://localhost:${server.port}`,
			close: () => server.stop(true),
		};
	}

	if (process.env.IMPL === "hono" || process.env.IMPL === "hono-fast-jwt") {
		if (process.env.IMPL === "hono-fast-jwt") useFastJwt(TEST_SECRET);
		const app = createHonoApp(conduit, TEST_SECRET);
		const server = serve({ fetch: app.fetch, port: 0 });
		await once(server, "listening");
		return {
			origin: `http://localhost:${(server.address() as AddressInfo).port}`,
			close: () =>
				new Promise<void>((resolve, reject) => {
					server.close((error) => (error ? reject(error) : resolve()));
				}),
		};
	}

	if (
		process.env.IMPL === "fastify" ||
		process.env.IMPL === "fastify-plain-json"
	) {
		const app = createConduitApp(conduit, TEST_SECRET);
		if (process.env.IMPL === "fastify-plain-json") withoutResponseSchemas(app);
		const origin = await app.listen({ port: 0 });
		return { origin, close: () => app.close() };
	}

	if (process.env.IMPL !== undefined && process.env.IMPL !== "bartok") {
		throw new Error(
			`IMPL=${process.env.IMPL}: there is no such app to run the API tests against`,
		);
	}

	const server = serveOnNode(createConduitHandler(conduit, TEST_SECRET), QUIET);
	await server.ready;
	return {
		origin: `http://localhost:${server.address!.port}`,
		close: () => server.close(),
	};
}

export async function startApp(): Promise<TestApp> {
	const conduit = new Conduit();
	const { origin, close } = await listen(conduit);

	return {
		conduit,

		async call<T>({
			url,
			method = "GET",
			data,
			token,
		}: ApiCall): Promise<ApiResponse<T>> {
			const headers: Record<string, string> = {};
			if (token) headers.authorization = `Token ${token}`;
			// No content type without a body: a parser must not be made to
			// read an empty body as JSON.
			if (data !== undefined) headers["content-type"] = "application/json";

			const response = await fetch(origin + url, {
				method,
				headers,
				body: data === undefined ? undefined : JSON.stringify(data),
			});

			const text = await response.text();
			const body = text === "" ? undefined : (JSON.parse(text) as unknown);
			return response.ok
				? { ok: true, status: response.status, data: body as T }
				: {
						ok: false,
						status: response.status,
						error: body as ApiErrors | undefined,
					};
		},

		close,
	};
}

export const DATE_REGEX =
	/\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d:[0-5]\d\.\d+([+-][0-2]\d:[0-5]\d|Z)/;

/** Registers a user through the API, with the password "topsecret". */
export async function register(app: TestApp, username: string): Promise<User> {
	const r = await app.call<{ user: User }>({
		url: "/api/users",
		method: "POST",
		data: {
			user: {
				username,
				email: `${username.toLowerCase().replace(/\s+/g, ".")}@example.com`,
				password: "topsecret",
			},
		},
	});

	if (!r.ok) {
		throw new Error(`Could not register ${username}: ${JSON.stringify(r)}`);
	}

	return r.data.user;
}

export const registerJohnDoe = (app: TestApp) => register(app, "John Doe");
export const registerJaneFoo = (app: TestApp) => register(app, "Jane Foo");

export function expectUser(subject: unknown, user?: Partial<User>): void {
	expect(subject).toMatchObject({
		email: user?.email ?? "john.doe@example.com",
		username: user?.username ?? "John Doe",
		bio: user?.bio ?? "",
		image: user?.image ?? null,
	});

	expect(typeof (subject as User | undefined)?.token).toBe("string");

	// These must not leak from the store.
	expect(subject).not.toHaveProperty("password");
	expect(subject).not.toHaveProperty("passwordHash");
}

/**
 * Expects the answer to a request that did not pass validation to name the
 * given fields, each with at least one message. What the messages say is
 * left open: it is the validation library's wording, not the API's.
 */
export function expectInvalidFields(
	error: ApiErrors | undefined,
	fields: readonly string[],
): void {
	for (const field of fields) {
		const messages = error?.errors[field];
		expect(messages, `messages for ${field}`).toBeInstanceOf(Array);
		expect(messages?.length, `messages for ${field}`).toBeGreaterThan(0);
		for (const message of messages ?? []) expect(typeof message).toBe("string");
	}
}

export function expectProfile(
	subject: unknown,
	profile?: Partial<Profile>,
): void {
	expect(subject).toMatchObject({
		username: profile?.username ?? "John Doe",
		bio: profile?.bio ?? "",
		image: profile?.image ?? null,
		following: profile?.following ?? false,
	});

	// These must not leak from the store.
	expect(subject).not.toHaveProperty("email");
	expect(subject).not.toHaveProperty("password");
	expect(subject).not.toHaveProperty("passwordHash");
}
