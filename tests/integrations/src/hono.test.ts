import { describe, expect, expectTypeOf, test } from "vitest";
import {
	bartok,
	mount,
	takes,
	type BaseContext,
	type JsonResponse,
} from "@bartokjs/bartok";
import { createClient } from "@bartokjs/bartok/client";
import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import { streamText } from "hono/streaming";
import { listen } from "./helpers.ts";

interface User {
	id: string;
	name: string;
}

interface NewUser {
	name: string;
}

const hono = new Hono<{ Bindings: { user?: string } }>()
	.get("/", (c) => c.text("the root"))
	.get("/users/:id", (c) =>
		c.req.param("id") === "0"
			? c.json({ title: "No such user" }, 404)
			: c.json({ id: c.req.param("id"), name: "Ada", url: c.req.url }),
	)
	.post("/users", async (c) => {
		const body = await c.req.json<NewUser>();
		return c.json({ id: "1", name: body.name }, 201);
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

describe("a Hono app, mounted whole", async () => {
	const { origin } = await listen(() =>
		bartok()
			.get("/hono/mine", () => new Response("a route of the Bartok app"))
			.derive("user", () => "ada")
			// The context is the handler's second argument, which is where
			// Hono takes its `Bindings`.
			.use("/hono", mount<BaseContext & { user: string }>(hono.fetch))
			.use(
				"/based",
				mount(new Hono().basePath("/based").route("/", hono).fetch, {
					stripPrefix: false,
				}),
			),
	);

	test("is given its paths without the prefix", async () => {
		const response = await fetch(`${origin}/hono/users/7?x=1`);
		expect(await response.json()).toEqual({
			id: "7",
			name: "Ada",
			url: `${origin}/users/7?x=1`,
		});

		expect(await (await fetch(`${origin}/hono`)).text()).toBe("the root");
		expect(await (await fetch(`${origin}/hono/`)).text()).toBe("the root");
	});

	test("reads the body of a request", async () => {
		const response = await fetch(`${origin}/hono/users`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ name: "Grace" }),
		});
		expect(response.status).toBe(201);
		expect(await response.json()).toEqual({ id: "1", name: "Grace" });
	});

	test("answers with its own 404 for what it does not have", async () => {
		const response = await fetch(`${origin}/hono/nothing-here`);
		expect(response.status).toBe(404);
		expect(await response.text()).toBe("404 Not Found");
	});

	test("comes after a route of the app with a more exact pattern", async () => {
		expect(await (await fetch(`${origin}/hono/mine`)).text()).toBe(
			"a route of the Bartok app",
		);
	});

	test("has the context of the route as its bindings", async () => {
		expect(await (await fetch(`${origin}/hono/who`)).json()).toEqual({
			user: "ada",
		});
	});

	test("sets its cookies, and streams", async () => {
		const cookies = await fetch(`${origin}/hono/cookies`);
		expect(cookies.headers.getSetCookie()).toEqual([
			"a=1; Path=/",
			"b=2; Path=/",
		]);

		expect(await (await fetch(`${origin}/hono/stream`)).text()).toBe("one two");
	});

	test("with a base path of its own, it is given the whole path", async () => {
		const response = await fetch(`${origin}/based/users/7`);
		expect(await response.json()).toMatchObject({
			url: `${origin}/based/users/7`,
		});
	});
});

describe("a Hono app whose routes are said one by one", async () => {
	const users = mount(hono.fetch);

	interface Problem {
		title: string;
	}

	const api = bartok()
		.get(
			"/users/{id}",
			users.answers<JsonResponse<User> | JsonResponse<Problem, 404>>(),
		)
		.post("/users", takes<NewUser>(), users.answers<JsonResponse<User, 201>>())
		// Hono has no such route.
		.get("/teams", users.handler);

	const app = bartok().use("/api", api);
	const { origin } = await listen(() => app);
	const client = createClient<typeof app>({ baseUrl: origin });

	test("the client knows what each answers", async () => {
		const found = await client.get("/api/users/{id}", { params: { id: "7" } });
		expect(found.status).toBe(200);
		if (found.status === 200) {
			expectTypeOf(found.body).toEqualTypeOf<User>();
			expect(found.body.name).toBe("Ada");
		}

		const missing = await client.get("/api/users/{id}", {
			params: { id: "0" },
		});
		expect(missing.status).toBe(404);
		if (missing.status === 404) {
			expectTypeOf(missing.body).toEqualTypeOf<Problem>();
			expect(missing.body.title).toBe("No such user");
		}
	});

	test("and what each takes", async () => {
		const made = await client.post("/api/users", { body: { name: "Grace" } });
		expect(made.status).toBe(201);
		if (made.status === 201)
			expect(made.body).toEqual({ id: "1", name: "Grace" });

		// @ts-expect-error A new user has a name.
		void (() => client.post("/api/users", { body: { title: "x" } }));
	});

	test("the app answers for what was not said, and Hono for what it was said to have and has not", async () => {
		// Not a route of the app: Hono is not asked, though it has the path.
		const cookies = await fetch(`${origin}/api/cookies`);
		expect(cookies.status).toBe(404);
		expect(await cookies.text()).toBe("");

		const wrongMethod = await fetch(`${origin}/api/users/7`, {
			method: "DELETE",
		});
		expect(wrongMethod.status).toBe(405);
		expect(wrongMethod.headers.get("allow")).toBe("GET, HEAD");

		const teams = await fetch(`${origin}/api/teams`);
		expect(teams.status).toBe(404);
		expect(await teams.text()).toBe("404 Not Found");
	});
});
