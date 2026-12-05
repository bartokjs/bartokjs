import { describe, expect, test } from "vitest";
import { bartok, json, mount } from "@bartokjs/bartok";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { cookiesOf, listen } from "./helpers.ts";

const SECRET = "a-secret-for-the-tests-that-is-long-enough-0123456789";
const ADA = {
	name: "Ada",
	email: "ada@example.com",
	password: "correct horse battery staple",
};

const makeAuth = (origin: string, basePath?: string) =>
	betterAuth({
		baseURL: origin,
		basePath,
		secret: SECRET,
		database: memoryAdapter({
			user: [],
			session: [],
			account: [],
			verification: [],
		}),
		emailAndPassword: { enabled: true },
	});

const post = (url: string, origin: string, body: unknown, cookie = "") =>
	fetch(url, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie },
		body: JSON.stringify(body),
	});

describe("Better Auth, mounted where its `basePath` says", async () => {
	const { origin } = await listen((origin) => {
		const auth = makeAuth(origin);

		return bartok()
			.afterSerialization((response) => {
				response.headers.set("x-from-a-hook", "yes");
			})
			.use("/api/auth", mount(auth.handler, { stripPrefix: false }))
			.derive("session", (ctx) =>
				// What Better Auth takes as headers is what the Fetch API's
				// `Headers` is made of, and a list of pairs is that.
				auth.api.getSession({ headers: [...ctx.request.headers] }),
			)
			.get("/me", (ctx) =>
				ctx.session
					? json({ email: ctx.session.user.email })
					: json({ message: "Sign in first" }, { status: 401 }),
			);
	});

	let cookie = "";

	test("a user signs up, and is given the cookie of a session", async () => {
		const response = await post(
			`${origin}/api/auth/sign-up/email`,
			origin,
			ADA,
		);

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			user: { name: "Ada", email: "ada@example.com" },
		});

		cookie = cookiesOf(response);
		expect(cookie).toContain("session_token=");
	});

	test("its own route says whose session the cookie is", async () => {
		const response = await fetch(`${origin}/api/auth/get-session`, {
			headers: { cookie },
		});

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			user: { email: "ada@example.com" },
		});
	});

	test("a route of the app reads the session in a hook", async () => {
		const mine = await fetch(`${origin}/me`, { headers: { cookie } });
		expect(mine.status).toBe(200);
		expect(await mine.json()).toEqual({ email: "ada@example.com" });

		expect((await fetch(`${origin}/me`)).status).toBe(401);
	});

	test("the hooks before the mount run for its answers", async () => {
		const response = await fetch(`${origin}/api/auth/ok`);
		expect(response.status).toBe(200);
		expect(response.headers.get("x-from-a-hook")).toBe("yes");
	});

	test("a path that it does not have is its 404", async () => {
		expect((await fetch(`${origin}/api/auth/nothing-here`)).status).toBe(404);
	});

	test("a wrong password is its 401", async () => {
		const response = await post(`${origin}/api/auth/sign-in/email`, origin, {
			email: ADA.email,
			password: "not the password",
		});
		expect(response.status).toBe(401);
	});

	test("signing out takes the cookies back, each in a header of its own", async () => {
		const response = await post(
			`${origin}/api/auth/sign-out`,
			origin,
			{},
			cookie,
		);
		expect(response.status).toBe(200);

		const cleared = response.headers.getSetCookie();
		expect(cleared.length).toBeGreaterThan(1);
		for (const one of cleared) expect(one).toMatch(/Max-Age=0/i);

		expect((await fetch(`${origin}/me`, { headers: { cookie } })).status).toBe(
			401,
		);
	});

	test("and the user signs in again", async () => {
		const response = await post(`${origin}/api/auth/sign-in/email`, origin, {
			email: ADA.email,
			password: ADA.password,
		});
		expect(response.status).toBe(200);

		const mine = await fetch(`${origin}/me`, {
			headers: { cookie: cookiesOf(response) },
		});
		expect(await mine.json()).toEqual({ email: "ada@example.com" });
	});
});

describe("Better Auth with a `basePath` of its own choosing", async () => {
	const { origin } = await listen((origin) =>
		bartok().use(
			"/account",
			mount(makeAuth(origin, "/account").handler, { stripPrefix: false }),
		),
	);

	test("is mounted there", async () => {
		const response = await post(`${origin}/account/sign-up/email`, origin, ADA);
		expect(response.status).toBe(200);

		const session = await fetch(`${origin}/account/get-session`, {
			headers: { cookie: cookiesOf(response) },
		});
		expect(await session.json()).toMatchObject({
			user: { email: "ada@example.com" },
		});
	});
});

describe("Better Auth at the root, under a prefix that the mount strips", async () => {
	const { origin } = await listen((origin) =>
		bartok().use("/api/auth", mount(makeAuth(origin, "/").handler)),
	);

	test("answers", async () => {
		const response = await post(
			`${origin}/api/auth/sign-up/email`,
			origin,
			ADA,
		);
		expect(response.status).toBe(200);

		const session = await fetch(`${origin}/api/auth/get-session`, {
			headers: { cookie: cookiesOf(response) },
		});
		expect(await session.json()).toMatchObject({
			user: { email: "ada@example.com" },
		});
	});
});
