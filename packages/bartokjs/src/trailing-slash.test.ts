import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, expectTypeOf, test } from "vitest";
import { createFetchHandler } from "./adapter-fetch/fetch-handler.ts";
import type { RoutesOf } from "./app.ts";
import { rewrite } from "./composer.ts";
import { bartok, meta } from "./http.ts";
import { empty, json, text } from "./response.ts";
import { serveStatic } from "./static/index.ts";
import {
	trailingSlash,
	trailingSlashPolicy,
	type TrailingSlashPolicy,
} from "./trailing-slash.ts";

const dir = mkdtempSync(join(tmpdir(), "bartok-trailing-slash-"));
mkdirSync(join(dir, "docs"));
writeFileSync(join(dir, "docs", "index.html"), "the docs");
writeFileSync(join(dir, "pricing.html"), "the pricing");

afterAll(() => {
	rmSync(dir, { recursive: true, force: true });
});

const routes = (policy: TrailingSlashPolicy) =>
	bartok()
		.get("/before", () => text("before"))
		.use(trailingSlash(policy))
		.get("/", () => text("home"))
		.get("/about", () => text("about"))
		.post("/about", () => text("posted"))
		.post("/only-post", () => text("posted"))
		.get("/users/{id}", (ctx) => text(ctx.params.id))
		.use(
			"/blog",
			bartok().get("/", () => text("blog")),
		)
		.get("/files{+rest}", (ctx) => text(ctx.params.rest))
		.get("{+rest}.json", (ctx) => json(ctx.params.rest))
		.get("/moved", () => rewrite("/about"))
		.get("/en{+rest}", (ctx) => rewrite(ctx.params.rest || "/"))
		.get("/own", meta(trailingSlashPolicy, "ignore"), (ctx) =>
			text(ctx.request.path),
		)
		.get("/gone", () => empty({ status: 410 }))
		.get("/linked", () =>
			text("linked", {
				headers: { link: '<https://example.com/a>; rel="canonical"' },
			}),
		)
		.get("/preloads", () =>
			text("preloads", { headers: { link: "</a.css>; rel=preload" } }),
		)
		.onNoRoute((miss) => text("nothing", { status: miss.status }));

const handlers = {
	redirect: createFetchHandler(routes("redirect").createHandler()),
	canonical: createFetchHandler(routes("canonical").createHandler()),
	ignore: createFetchHandler(routes("ignore").createHandler()),
};

const ask = (
	policy: TrailingSlashPolicy,
	path: string,
	init?: RequestInit,
): Promise<Response> =>
	Promise.resolve(
		handlers[policy](new Request(`http://localhost${path}`, init)),
	);

// The requests that neither policy does anything to, with their status.
const LEFT_ALONE: [string, string, RequestInit?][] = [
	["the root", "/"],
	["a path without a slash at the end", "/about"],
	["a route before the plugin", "/before/"],
	["another method", "/about/", { method: "POST" }],
	["a route that takes the rest of the path", "/files/a/"],
	["a route with a policy of its own", "/own/"],
	["an upgrade request", "/about/", { headers: { upgrade: "websocket" } }],
	["a path that is another host as an address", "//evil.test/a.json/"],
];

describe('trailingSlash("redirect")', () => {
	test.each([
		["/about/", "/about"],
		["/about///", "/about"],
		["/about/?a=1&b=/", "/about?a=1&b=/"],
		["/users/a%2Fb/", "/users/a%2Fb"],
		["/blog/", "/blog"],
		["/data.json/", "/data.json"],
		["//", "/"],
		["///?a", "/?a"],
		// The path that the client sent, not the one that answers.
		["/moved/", "/moved"],
		["/en/about/", "/en/about"],
	])("%s goes to %s", async (path, to) => {
		for (const method of ["GET", "HEAD"]) {
			const response = await ask("redirect", path, { method });
			expect(response.status).toBe(308);
			expect(response.headers.get("location")).toBe(to);
			expect(response.headers.get("link")).toBeNull();
		}
	});

	test.each(LEFT_ALONE)("%s is left alone", async (_, path, init) => {
		const response = await ask("redirect", path, init);
		expect(response.status).toBe(200);
		expect(response.headers.get("location")).toBeNull();
	});

	test("what no route matches is not redirected", async () => {
		expect((await ask("redirect", "/nowhere/")).status).toBe(404);
		expect((await ask("redirect", "/only-post/")).status).toBe(405);
	});
});

describe('trailingSlash("canonical")', () => {
	test.each([
		["/about/", "/about"],
		["/about//?a=1", "/about?a=1"],
		["//", "/"],
		["/en/about/", "/en/about"],
		// Would end the address, and begin another link.
		["/about/?a=>;rel=x,<b", "/about?a=%3E;rel=x,"],
	])("%s is handled, and names %s", async (path, to) => {
		const response = await ask("canonical", path);
		expect(response.status).toBe(200);
		expect(response.headers.get("link")).toContain(`<${to}`);
		expect(response.headers.get("link")).toMatch(/^<[^>]*>; rel="canonical"$/);
	});

	test.each(LEFT_ALONE)("%s is left alone", async (_, path, init) => {
		const response = await ask("canonical", path, init);
		expect(response.status).toBe(200);
		expect(response.headers.get("link")).toBeNull();
	});

	test("only a 200 has the link", async () => {
		const response = await ask("canonical", "/gone/");
		expect(response.status).toBe(410);
		expect(response.headers.get("link")).toBeNull();
	});

	test("a canonical link of the route stays, and other links are added to", async () => {
		expect((await ask("canonical", "/linked/")).headers.get("link")).toBe(
			'<https://example.com/a>; rel="canonical"',
		);
		expect((await ask("canonical", "/preloads/")).headers.get("link")).toBe(
			'</a.css>; rel=preload, </preloads>; rel="canonical"',
		);
	});
});

test('"ignore" does nothing, but for a route that says otherwise', async () => {
	const response = await ask("ignore", "/about/");
	expect(response.status).toBe(200);
	expect(response.headers.get("link")).toBeNull();

	const handle = createFetchHandler(
		bartok()
			.use(trailingSlash("ignore"))
			.get("/a", meta(trailingSlashPolicy, "redirect"), () => text("a"))
			.createHandler(),
	);
	const redirected = await handle(new Request("http://localhost/a/"));
	expect(redirected.headers.get("location")).toBe("/a");
});

test("a route that takes the rest of the path is redirected where it says so", async () => {
	const handle = createFetchHandler(
		bartok()
			.use(trailingSlash("redirect"))
			.get("/docs{+path}", meta(trailingSlashPolicy, "redirect"), (ctx) =>
				text(ctx.params.path),
			)
			.createHandler(),
	);
	const response = await handle(new Request("http://localhost/docs/a/"));
	expect(response.headers.get("location")).toBe("/docs/a");
});

test("the innermost trailingSlash() decides", async () => {
	const handle = createFetchHandler(
		bartok()
			.use(trailingSlash("redirect"))
			.use(
				"/api",
				bartok()
					.use(trailingSlash("ignore"))
					.get("/a", () => text("a")),
			)
			.createHandler(),
	);
	const response = await handle(new Request("http://localhost/api/a/"));
	expect(response.status).toBe(200);
});

test("a directory of serveStatic() keeps its slash, with `exact` and without", async () => {
	for (const exact of [false, true]) {
		const handle = createFetchHandler(
			bartok()
				.use(trailingSlash("redirect"))
				.use(serveStatic(dir, { prescan: true, cleanUrls: true, exact }))
				.createHandler(),
		);
		const get = (path: string) =>
			handle(new Request(`http://localhost${path}`));

		const bare = await get("/docs");
		expect(bare.status).toBe(301);
		expect(bare.headers.get("location")).toBe("/docs/");
		expect(await (await get("/docs/")).text()).toBe("the docs");
		expect(await (await get("/pricing")).text()).toBe("the pricing");
	}
});

test("a route's types do not have the redirect", () => {
	const app = bartok()
		.use(trailingSlash("redirect"))
		.get("/a", () => text("a"));
	const plain = bartok().get("/a", () => text("a"));
	const routesOf = <App>(app: App) => app as unknown as RoutesOf<App>;
	expectTypeOf(routesOf(app)).toEqualTypeOf(routesOf(plain));
});
