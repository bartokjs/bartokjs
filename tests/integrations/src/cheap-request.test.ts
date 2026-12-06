import { describe, expect, test } from "vitest";
import {
	bartok,
	mount,
	type BartokRequest,
	type BaseContext,
} from "@bartokjs/bartok";
import type {} from "@bartokjs/bartok/node";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import { streamText } from "hono/streaming";
import { NodeRequest } from "srvx/node";
import { cookiesOf, listen } from "./helpers.ts";

// srvx's request for Node in place of Node's own `Request`: an object that
// passes for one and reads Node's request when it is asked. It takes its
// URL from Node's request, so what is mounted is told where it is served
// and the prefix is not stripped. On another runtime the request is the
// platform's own, as without the option.
let cheap = 0;
const toRequest = (request: BartokRequest, path: string): Request => {
	if (request.adapter.name !== "node-http") return request.toWebRequest(path);
	cheap++;
	return new NodeRequest(request.adapter);
};

const onNode = !("bun" in process.versions);

describe("a Hono app, mounted with a request that is not Node's own", async () => {
	const hono = new Hono<{ Bindings: { user?: string } }>()
		.basePath("/hono")
		.get("/users/:id", (c) =>
			c.json({ id: c.req.param("id"), q: c.req.query("q"), url: c.req.url }),
		)
		.post("/users", async (c) => {
			const body = await c.req.json<{ name: string }>();
			return c.json(
				{ name: body.name, type: c.req.header("content-type") },
				201,
			);
		})
		.get("/who", (c) => c.json({ user: c.env.user ?? null }))
		.get("/cookies", (c) => {
			setCookie(c, "a", "1");
			setCookie(c, "b", "2");
			return c.text("set");
		})
		.get("/stream", (c) =>
			streamText(c, async (stream) => {
				await stream.write("one ");
				await stream.write("two");
			}),
		);

	const { origin } = await listen(() =>
		bartok()
			.derive("user", () => "ada")
			.use(
				"/hono",
				mount<BaseContext & { user: string }>(hono.fetch, {
					stripPrefix: false,
					toRequest,
				}),
			),
	);

	test("it is the request that the option made", async () => {
		const before = cheap;
		await fetch(`${origin}/hono/who`);
		expect(cheap - before).toBe(onNode ? 1 : 0);
	});

	test("a path, its parameter and its query", async () => {
		const response = await fetch(`${origin}/hono/users/7?q=a%20b`);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			id: "7",
			q: "a b",
			url: `${origin}/hono/users/7?q=a%20b`,
		});
	});

	test("a body and a header", async () => {
		const response = await fetch(`${origin}/hono/users`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ name: "Ada" }),
		});

		expect(response.status).toBe(201);
		expect(await response.json()).toEqual({
			name: "Ada",
			type: "application/json",
		});
	});

	test("the context of the route, cookies, a stream and its own 404", async () => {
		expect(await (await fetch(`${origin}/hono/who`)).json()).toEqual({
			user: "ada",
		});
		expect(
			(await fetch(`${origin}/hono/cookies`)).headers.getSetCookie(),
		).toEqual(["a=1; Path=/", "b=2; Path=/"]);
		expect(await (await fetch(`${origin}/hono/stream`)).text()).toBe("one two");
		expect((await fetch(`${origin}/hono/nothing`)).status).toBe(404);
	});
});

describe("Better Auth, mounted with a request that is not Node's own", async () => {
	const { origin } = await listen((origin) => {
		const auth = betterAuth({
			baseURL: origin,
			secret: "a-secret-for-the-tests-that-is-long-enough-0123456789",
			database: memoryAdapter({
				user: [],
				session: [],
				account: [],
				verification: [],
			}),
			emailAndPassword: { enabled: true },
		});

		return bartok().use(
			"/api/auth",
			mount(auth.handler, { stripPrefix: false, toRequest }),
		);
	});

	test("a user signs up, and the session is read from the cookie", async () => {
		const signedUp = await fetch(`${origin}/api/auth/sign-up/email`, {
			method: "POST",
			headers: { "content-type": "application/json", origin },
			body: JSON.stringify({
				name: "Ada",
				email: "ada@example.com",
				password: "correct horse battery staple",
			}),
		});
		expect(signedUp.status).toBe(200);

		const session = await fetch(`${origin}/api/auth/get-session`, {
			headers: { cookie: cookiesOf(signedUp) },
		});
		expect(await session.json()).toMatchObject({
			user: { email: "ada@example.com" },
		});
	});
});
