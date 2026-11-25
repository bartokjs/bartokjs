import type { AddressInfo } from "node:net";
import { expect } from "vitest";
import { Conduit } from "../src/conduit.ts";
import { createConduitServer } from "../src/server.ts";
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

export async function startApp(): Promise<TestApp> {
	const conduit = new Conduit();
	const server = createConduitServer(conduit, TEST_SECRET);
	await new Promise<void>((resolve) => server.listen(0, resolve));
	const origin = `http://localhost:${(server.address() as AddressInfo).port}`;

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

		close: () =>
			new Promise<void>((resolve, reject) => {
				server.close((error) => (error ? reject(error) : resolve()));
			}),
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
