// An app as a function of the Fetch API: inside another framework, behind
// the typed client without a server, and mounted in another app.
import { describe, expect, expectTypeOf, test } from "vitest";
import { bartok, json, mount, parseJson, text } from "@bartokjs/bartok";
import { createClient } from "@bartokjs/bartok/client";
import { createFetchHandler } from "@bartokjs/bartok/fetch";
import { Hono } from "hono";
import { mount as honoMount } from "hono/mount";

interface User {
	id: string;
	name: string;
}

const api = bartok()
	.get("/users/{id}", (ctx) =>
		ctx.params.id === "0"
			? json({ title: "No such user" }, { status: 404 })
			: json<User>({ id: ctx.params.id, name: "Ada" }),
	)
	.post("/users", parseJson(), (ctx) =>
		json<User, 201>(
			{ id: "1", name: (ctx.body as { name: string }).name },
			{ status: 201 },
		),
	)
	.get("/where", (ctx) =>
		json({ path: ctx.request.path, url: ctx.request.toURL()?.href ?? null }),
	);

const app = bartok().use("/api", api);

describe("a Bartok app in a Hono app", () => {
	const handle = createFetchHandler(app.createHandler());
	const stripped = createFetchHandler(api.createHandler());

	const hono = new Hono()
		.get("/", (c) => c.text("Hono's own"))
		.all("/api/*", (c) => handle(c.req.raw))
		// Hono's `mount` gives the handler its paths without the prefix.
		.all("/mounted/*", honoMount(stripped));

	test("answers the requests that Hono hands on", async () => {
		expect(await (await hono.request("/")).text()).toBe("Hono's own");

		const found = await hono.request("/api/users/7");
		expect(found.status).toBe(200);
		expect(await found.json()).toEqual({ id: "7", name: "Ada" });

		const made = await hono.request("/api/users", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ name: "Grace" }),
		});
		expect(made.status).toBe(201);
		expect(await made.json()).toEqual({ id: "1", name: "Grace" });

		expect((await hono.request("/api/nothing")).status).toBe(404);
	});

	test("sees the path that it is given", async () => {
		expect(await (await hono.request("/api/where?x=1")).json()).toEqual({
			path: "/api/where",
			url: "http://localhost/api/where?x=1",
		});
		expect(await (await hono.request("/mounted/where")).json()).toEqual({
			path: "/where",
			url: "http://localhost/where",
		});
	});
});

describe("the typed client, without a server", () => {
	const handle = createFetchHandler(app.createHandler());
	const client = createClient<typeof app>({
		baseUrl: "http://localhost",
		fetch: (url, init) => Promise.resolve(handle(new Request(url, init))),
	});

	test("calls the app as a function", async () => {
		const found = await client.get("/api/users/{id}", { params: { id: "7" } });
		expect(found.status).toBe(200);
		if (found.status === 200) {
			expectTypeOf(found.body).toEqualTypeOf<User>();
			expect(found.body).toEqual({ id: "7", name: "Ada" });
		}

		const missing = await client.get("/api/users/{id}", {
			params: { id: "0" },
		});
		expect(missing.status).toBe(404);

		const made = await client.post("/api/users", { body: { name: "Grace" } });
		expect(made.status).toBe(201);
		if (made.status === 201) expect(made.body.name).toBe("Grace");
	});
});

describe("an app in an app, there and back", () => {
	const inner = createFetchHandler(api.createHandler());
	const outer = createFetchHandler(
		bartok()
			.get("/", () => text("the outer app"))
			.use("/inner", mount(inner))
			.createHandler(),
	);

	test("a request goes through both", async () => {
		const response = await outer(
			new Request("https://example.com/inner/where?x=1"),
		);

		expect(await response.json()).toEqual({
			path: "/where",
			url: "https://example.com/where?x=1",
		});
		expect(
			await (await outer(new Request("https://example.com/"))).text(),
		).toBe("the outer app");
	});
});
