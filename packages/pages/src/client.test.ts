// The client against the server: the routes that were written for the
// fixture's pages, for the browser and for the server, with the server's
// handler in the place of `fetch`. What the client would render is compared
// with what the server did render.
import { bartok } from "bartokjs";
import { createFetchHandler } from "bartokjs/fetch";
import type { Component } from "@bartokjs/preact";
import { renderer } from "@bartokjs/preact/server";
import { parse, stringify } from "devalue";
import { h } from "preact";
import { describe, expect, test, vi } from "vitest";
import {
	createClient,
	type BeforeLoadContext,
	type ClientBeforeLoadContext,
	type ClientLoadContext,
	type ClientOptions,
	type LoadContext,
	type ClientRoute,
	type Find,
	type LevelModule,
	type Shown,
} from "./client.ts";
import { start } from "./browser.ts";
import { LOADS } from "./call.ts";
import { stillForms } from "./form.ts";
import { stillMarkups } from "./markup.ts";
import { nextMatch } from "./next-match.ts";
import { loaded, NO_MATCH, redirect, refused, rewrite } from "./outcome.ts";
import { stillNavigation } from "./navigation.ts";
import type { PagePayload } from "./payload.ts";
import { plan, type Level } from "./plan.ts";
import { stillRefetch } from "./refetch.ts";
import { find, hooks, routes } from "./vite/fixture/routes.client.gen.ts";
import { pages } from "./vite/fixture/routes.gen.ts";
import { shared } from "./vite/fixture/shared.ts";

const ORIGIN = "http://localhost";
const handle = createFetchHandler(
	bartok().use(shared).use(pages).createHandler(),
);

// A client whose requests go to the server's handler, with the headers of
// a browser that is somebody (or nobody).
function client(
	headers: Record<string, string> = {},
	overrides: Partial<ClientOptions> = {},
) {
	const reloaded: string[] = [];
	const asked: string[] = [];
	const made = createClient({
		routes,
		find,
		origin: ORIGIN,
		// What the documents of the server say.
		buildId: "dev",
		reload: (url) => void reloaded.push(url),
		fetch: (url, init) => {
			asked.push(url);
			return Promise.resolve(
				handle(
					new Request(ORIGIN + url, {
						headers: {
							...(init.headers as Record<string, string>),
							...headers,
						},
						signal: init.signal,
					}),
				),
			);
		},
		...overrides,
	});

	return { client: made, reloaded, asked };
}

// What the browser's side makes of a page, as Preact's renderer does.
const rendered = (shown: Shown) =>
	renderer.render(
		plan(
			shown.layouts as readonly Level<Component>[],
			shown.page as Level<Component>,
			shown.payload,
			renderer.Boundary,
		),
		{
			navigation: stillNavigation(shown.url),
			forms: stillForms(shown.payload.form),
			refetch: stillRefetch(),
			services: {},
			markups: stillMarkups(),
			params: shown.payload.params,
			pattern: "",
			rendered: shown.url,
		},
		{},
		{ take: () => [] },
	) as string;

// What the server rendered for a path: the document, and what is in its
// root.
async function served(path: string, headers: Record<string, string> = {}) {
	const response = await handle(new Request(ORIGIN + path, { headers }));
	const document = await response.text();
	const root =
		/<div id="root">(.*)<\/div><script id="bartok-pages-data" type="application\/json">(.*?)<\/script>/s.exec(
			document,
		);
	return {
		status: response.status,
		root: root![1]!,
		payload: parse(root![2]!) as PagePayload,
	};
}

const ADA = { "x-user": "ada" };
const dataOf = (path: string) => `/_app/data${path}/data.json`;

describe("a page that needs the server", () => {
	test.each([
		["/", "/_app/data/data.json"],
		["/admin/acme", "/_app/data/admin/acme/data.json"],
		["/admin/acme/members/7", "/_app/data/admin/acme/members/7/data.json"],
		["/nothing/here", "/_app/data/nothing/here/data.json"],
		["/admin/acme/?tab=1", "/_app/data/admin/acme/data.json?tab=1"],
	])("%s is put together as the server renders it", async (path, data) => {
		const { client: made, asked, reloaded } = client(ADA);

		const shown = await made.load(path);
		expect(asked).toEqual([data]);
		expect(shown!.url).toBe(ORIGIN + path);
		expect(rendered(shown!)).toBe((await served(path, ADA)).root);
		expect(reloaded).toEqual([]);
		// Put together, and not shown: that is for whoever navigates.
		expect(made.current()).toBeUndefined();
	});

	test("a refusal is rendered as the server renders it, with the boundary", async () => {
		const { client: made, reloaded } = client();

		const shown = await made.load("/admin/acme");
		expect(shown!.payload.failure).toEqual({
			level: 1,
			status: 401,
			data: { site: "fixture" },
		});
		const page = await served("/admin/acme");
		expect(page.status).toBe(401);
		expect(rendered(shown!)).toBe(page.root);
		expect(rendered(shown!)).toContain(
			'<main id="denied">401 at fixture</main>',
		);
		expect(reloaded).toEqual([]);
	});

	test("a redirect is followed, and the page is at the URL that it led to", async () => {
		const { client: made, asked } = client(ADA);

		const shown = await made.load("/admin/gone");
		expect(asked).toEqual([
			"/_app/data/admin/gone/data.json",
			"/_app/data/data.json",
		]);
		expect(shown!.url).toBe(ORIGIN + "/");
		expect(rendered(shown!)).toBe((await served("/", ADA)).root);
	});

	test("the page that the server rewrote to is shown at the URL that was asked for", async () => {
		const { client: made, asked } = client(ADA);

		const shown = await made.load("/admin/moved");
		// One request: the server gave the other page's data.
		expect(asked).toEqual(["/_app/data/admin/moved/data.json"]);
		expect(shown!.url).toBe(ORIGIN + "/admin/moved");
		expect(shown!.payload.route).toBe(0);
		expect(rendered(shown!)).toContain("<main>home</main>");
		expect(rendered(shown!)).toBe((await served("/admin/moved", ADA)).root);
	});

	test("the page that answered for one that declined is shown", async () => {
		const { client: made } = client(ADA);

		const shown = await made.load("/admin/none");
		expect(shown!.payload).toMatchObject({
			route: 3,
			params: { rest: "/admin/none" },
		});
		const page = await served("/admin/none", ADA);
		expect(page.status).toBe(404);
		expect(rendered(shown!)).toBe(page.root);
	});
});

describe("what the client does not do itself is loaded in full", () => {
	test("the data of another build", async () => {
		const { client: made, reloaded } = client(ADA, { buildId: "another" });
		expect(await made.load("/admin/acme")).toBeUndefined();
		expect(reloaded).toEqual([ORIGIN + "/admin/acme"]);
	});

	test.each([
		["a page of HTML", () => new Response("<!DOCTYPE html><p>Log in</p>")],
		["JSON of somebody else", () => Response.json({ error: "no" })],
		["a list", () => Response.json([1, 2, 3])],
		["nothing", () => new Response(null, { status: 401 })],
	])("%s in the place of the data", async (_name, answer) => {
		const { client: made, reloaded } = client(ADA, {
			fetch: () => Promise.resolve(answer()),
		});
		expect(await made.load("/admin/acme?x=1")).toBeUndefined();
		expect(reloaded).toEqual([ORIGIN + "/admin/acme?x=1"]);
	});

	test("a request that fails", async () => {
		const { client: made, reloaded } = client(ADA, {
			fetch: () => Promise.reject(new TypeError("offline")),
		});
		expect(await made.load("/")).toBeUndefined();
		expect(reloaded).toEqual([ORIGIN + "/"]);
	});

	test("a URL of another origin, also where a redirect leads to one", async () => {
		const { client: made, reloaded, asked } = client(ADA);
		expect(await made.load("https://example.com/x")).toBeUndefined();
		expect(asked).toEqual([]);
		expect(reloaded).toEqual(["https://example.com/x"]);

		const redirecting = client(ADA, {
			fetch: () =>
				Promise.resolve(
					new Response(
						// As devalue writes `{ pages, redirect, status }`.
						'[{"pages":1,"redirect":2,"status":3},"dev","https://example.com/login",302]',
					),
				),
		});
		expect(await redirecting.client.load("/")).toBeUndefined();
		expect(redirecting.reloaded).toEqual(["https://example.com/login"]);
	});

	test("a server that redirects in a circle", async () => {
		let count = 0;
		const { client: made, reloaded } = client(ADA, {
			fetch: () => {
				count++;
				return Promise.resolve(
					new Response('[{"pages":1,"redirect":2,"status":3},"dev","/",302]'),
				);
			},
		});
		expect(await made.load("/")).toBeUndefined();
		expect(count).toBe(11);
		expect(reloaded).toEqual([ORIGIN + "/"]);
	});
});

test("a load that was overtaken gives nothing, and nothing is loaded in full", async () => {
	const controller = new AbortController();
	const { client: made, reloaded } = client(ADA, {
		fetch: (_url, init) =>
			new Promise((_resolve, reject) => {
				init.signal!.addEventListener("abort", () =>
					reject(init.signal!.reason as Error),
				);
			}),
	});

	const loading = made.load("/admin/acme", controller.signal);
	controller.abort();
	expect(await loading).toBeUndefined();
	expect(reloaded).toEqual([]);
});

describe("a page that needs nothing of the server", () => {
	const Page = () => h("main", null, "static");
	const made = (page: ClientRoute["page"]) => {
		const asked: string[] = [];
		const reloaded: string[] = [];
		const client = createClient({
			routes: [
				{
					layouts: [() => Promise.resolve({ common: { title: "T", a: 1 } })],
					page,
					data: false,
				},
			],
			find: (_method, path) =>
				path.startsWith("/static/")
					? { found: true, data: 0, params: { name: path.slice(8) } }
					: { found: false },
			origin: ORIGIN,
			buildId: "dev",
			reload: (url) => void reloaded.push(url),
			fetch: (url) => {
				asked.push(url);
				return Promise.reject(new Error("not to be asked"));
			},
		});
		return { client, asked, reloaded };
	};

	test("is put together without a request, with what its levels say of the common part", async () => {
		const { client, asked } = made(() =>
			Promise.resolve({ default: Page, common: { title: "Page" } }),
		);

		const shown = await client.load("/static/x");
		expect(asked).toEqual([]);
		expect(shown!.payload).toEqual({
			pages: "dev",
			route: 0,
			params: { name: "x" },
			data: [{}, {}],
			common: { title: "Page", a: 1 },
		});
	});

	test("each module is what the client is told it is by now, in development", async () => {
		const layout = { common: { title: "T", a: 1 } };
		const page = { default: Page, common: { title: "Page" } };
		const seen: unknown[] = [];
		const client = createClient({
			routes: [
				{
					layouts: [() => Promise.resolve(layout)],
					page: () => Promise.resolve(page),
					data: false,
				},
			],
			find: () => ({ found: true, data: 0, params: {} }),
			origin: ORIGIN,
			reload: () => {},
			latest(module) {
				seen.push(module);
				return module === layout
					? { ...module, common: { title: "Edited" } }
					: module;
			},
		});

		const shown = await client.load("/static/x");
		expect(seen).toEqual([layout, page]);
		expect(shown!.layouts).toEqual([{ common: { title: "Edited" } }]);
		expect(shown!.page).toBe(page);
		expect(shown!.payload.common).toEqual({ title: "Page" });

		// The page's own is over the layout's, as ever.
		const { payload } = (await createClient({
			routes: [
				{
					layouts: [() => Promise.resolve(layout)],
					page: () => Promise.resolve({ default: Page }),
					data: false,
				},
			],
			find: () => ({ found: true, data: 0, params: {} }),
			origin: ORIGIN,
			reload: () => {},
			latest: (module) =>
				module === layout ? { common: { title: "Edited" } } : module,
		}).load("/static/x"))!;
		expect(payload.common).toEqual({ title: "Edited" });
	});

	test("a path that no page has, and a module that cannot be imported, are loaded in full", async () => {
		const missing = made(() => Promise.resolve({ default: Page }));
		expect(await missing.client.load("/api/things")).toBeUndefined();
		expect(missing.reloaded).toEqual([ORIGIN + "/api/things"]);

		const gone = made(() => Promise.reject(new Error("404")));
		expect(await gone.client.load("/static/x")).toBeUndefined();
		expect(gone.reloaded).toEqual([ORIGIN + "/static/x"]);
	});
});

describe("the page that the server rendered", () => {
	test("is taken from its payload, whatever the path's first page is", async () => {
		const { client: made, asked } = client(ADA);
		const shows: Shown[] = [];
		const end = made.subscribe((shown) => void shows.push(shown));

		// The server rewrote: the path's first page is another one.
		const page = await served("/admin/moved", ADA);
		const shown = (await made.adopt(
			page.payload,
			ORIGIN + "/admin/moved",
		)) as Shown;

		expect(asked).toEqual([]);
		expect(rendered(shown)).toBe(page.root);
		expect(made.current()).toBe(shown);
		expect(shows).toEqual([shown]);

		end();
		made.show(shown);
		expect(shows).toHaveLength(1);
	});

	test("with a boundary, when a level refused", async () => {
		const { client: made } = client();
		const page = await served("/admin/acme");
		const shown = (await made.adopt(
			page.payload,
			ORIGIN + "/admin/acme",
		)) as Shown;
		expect(rendered(shown)).toBe(page.root);
	});
});

describe("the page of a document that has no payload", () => {
	const REDIRECT = (to: string) =>
		// As devalue writes `{ pages, redirect, status }`.
		`[{"pages":1,"redirect":2,"status":3},"dev",${JSON.stringify(to)},302]`;
	const plain = (status: number, data: unknown = undefined) => ({
		level: -1,
		status,
		data,
	});

	test("is found by its address and shown, with its data asked for", async () => {
		const { client: made, asked, reloaded } = client(ADA);
		const shows: Shown[] = [];
		made.subscribe((shown) => void shows.push(shown));

		const shown = (await made.begin(ORIGIN + "/admin/acme?tab=1")) as Shown;
		expect(asked).toEqual(["/_app/data/admin/acme/data.json?tab=1"]);
		expect(shown.url).toBe(ORIGIN + "/admin/acme?tab=1");
		expect(rendered(shown)).toBe((await served("/admin/acme", ADA)).root);
		expect(made.current()).toBe(shown);
		expect(shows).toEqual([shown]);
		expect(reloaded).toEqual([]);
	});

	test("with a boundary, when a level refused", async () => {
		const { client: made } = client();
		const shown = (await made.begin(ORIGIN + "/admin/acme")) as Shown;
		expect(rendered(shown)).toContain(
			'<main id="denied">401 at fixture</main>',
		);
	});

	test("is at the URL that a redirect led to", async () => {
		const { client: made } = client(ADA);
		const shown = (await made.begin(ORIGIN + "/admin/gone")) as Shown;
		expect(shown.url).toBe(ORIGIN + "/");
		expect(made.current()).toBe(shown);
	});

	test("is left for what a redirect leads to that is no page of the app", async () => {
		const { client: made, reloaded } = client(ADA, {
			fetch: () =>
				Promise.resolve(new Response(REDIRECT("https://example.com/login"))),
		});

		expect(await made.begin(ORIGIN + "/admin/acme")).toEqual({
			leave: "https://example.com/login",
		});
		// Said, and not done: the browser's start does it.
		expect(reloaded).toEqual([]);
		expect(made.current()).toBeUndefined();
	});

	test.each([
		["nothing, with a status", () => new Response(null, { status: 403 }), 403],
		["a page of HTML", () => new Response("<!DOCTYPE html><p>Log in</p>"), 500],
		["JSON of somebody else", () => Response.json({ error: "no" }), 500],
	])(
		"is the plain boundary for %s in the place of its data, and nothing is loaded again",
		async (_name, answer, status) => {
			const { client: made, reloaded } = client(ADA, {
				fetch: () => Promise.resolve(answer()),
			});

			const shown = (await made.begin(ORIGIN + "/admin/acme")) as Shown;
			expect(shown.url).toBe(ORIGIN + "/admin/acme");
			expect(shown.payload.failure).toEqual(plain(status));
			expect(rendered(shown)).toBe(
				renderer.render(
					[
						{
							component: renderer.Boundary,
							props: { status, data: undefined },
						},
					],
					{
						navigation: stillNavigation(shown.url),
						forms: stillForms(undefined),
						refetch: stillRefetch(),
						services: {},
						markups: stillMarkups(),
						params: shown.payload.params,
						pattern: "",
						rendered: shown.url,
					},
					{},
					{ take: () => [] },
				),
			);
			expect(made.current()).toBe(shown);
			expect(reloaded).toEqual([]);
		},
	);

	test("is the plain boundary for a request that fails, and for the data of another build", async () => {
		const offline = client(ADA, {
			fetch: () => Promise.reject(new TypeError("offline")),
		});
		expect(
			((await offline.client.begin(ORIGIN + "/")) as Shown).payload.failure,
		).toEqual(plain(500));

		const other = client(ADA, { buildId: "another" });
		expect(
			((await other.client.begin(ORIGIN + "/")) as Shown).payload.failure,
		).toEqual(plain(500));
	});

	test("is the plain boundary where the server redirects in a circle, wherever that ends", async () => {
		let count = 0;
		const { client: made } = client(ADA, {
			fetch: () =>
				Promise.resolve(
					// Eleven requests end at the other of the two.
					new Response(REDIRECT(count++ % 2 ? "/" : "/admin/acme")),
				),
		});

		const shown = (await made.begin(ORIGIN + "/")) as Shown;
		expect(count).toBe(11);
		expect(shown.url).toBe(ORIGIN + "/");
		expect(shown.payload.failure).toEqual(plain(500));
	});

	test("needs no request for a page that needs nothing of the server, and is not found where the browser knows no page", async () => {
		const asked: string[] = [];
		const made = createClient({
			routes: [
				{
					layouts: [],
					page: () => Promise.resolve({ default: () => h("main", null, "x") }),
					data: false,
				},
				{
					layouts: [],
					page: () => Promise.reject(new Error("gone")),
					data: false,
				},
			],
			find: (_method, path) =>
				path === "/static"
					? { found: true, data: 0, params: {} }
					: path === "/gone"
						? { found: true, data: 1, params: {} }
						: { found: false },
			origin: ORIGIN,
			reload: () => {},
			fetch: (url) => {
				asked.push(url);
				return Promise.reject(new Error("not to be asked"));
			},
		});

		const shown = (await made.begin(ORIGIN + "/static#top")) as Shown;
		expect(shown.url).toBe(ORIGIN + "/static#top");
		expect(shown.payload.failure).toBeUndefined();

		expect(
			((await made.begin(ORIGIN + "/nowhere")) as Shown).payload.failure,
		).toEqual(plain(404));
		// A module that cannot be imported.
		expect(
			((await made.begin(ORIGIN + "/gone")) as Shown).payload.failure,
		).toEqual(plain(500));
		expect(asked).toEqual([]);
	});
});

describe("the data of the page that is shown, asked for again", () => {
	test("is shown in the place of what the page had, as the same page", async () => {
		let user = "ada";
		const { client: made, asked } = client(
			{},
			{
				fetch: (url, init) => {
					asked.push(url);
					return Promise.resolve(
						handle(
							new Request(ORIGIN + url, {
								headers: {
									...(init.headers as Record<string, string>),
									"x-user": user,
								},
							}),
						),
					);
				},
			},
		);
		const first = (await made.load("/admin/acme"))!;
		made.show(first);
		const shows: [Shown, boolean][] = [];
		made.subscribe((shown, again) => void shows.push([shown, again]));

		user = "bob";
		expect(await made.refetch()).toEqual({ ok: true });
		expect(asked).toEqual([
			"/_app/data/admin/acme/data.json",
			"/_app/data/admin/acme/data.json",
		]);

		const shown = made.current()!;
		expect(shows).toEqual([[shown, true]]);
		expect(shown.url).toBe(first.url);
		expect(shown.page).toBe(first.page);
		expect(shown.layouts).toBe(first.layouts);
		expect(rendered(shown)).toBe(
			(await served("/admin/acme", { "x-user": "bob" })).root,
		);
		expect(rendered(shown)).not.toBe(rendered(first));
	});

	test("shows a refusal as a navigation to the page would", async () => {
		let headers: Record<string, string> = ADA;
		const { client: made, reloaded } = client(
			{},
			{
				fetch: (url) =>
					Promise.resolve(handle(new Request(ORIGIN + url, { headers }))),
			},
		);
		const first = (await made.load("/admin/acme"))!;
		made.show(first);
		const shows: [Shown, boolean][] = [];
		made.subscribe((shown, again) => void shows.push([shown, again]));

		// The session ended.
		headers = {};
		expect(await made.refetch()).toBeUndefined();
		const shown = made.current()!;
		// Another thing to show than the page with other data.
		expect(shows).toEqual([[shown, false]]);
		expect(shown.payload.failure).toMatchObject({ status: 401 });
		expect(rendered(shown)).toBe((await served("/admin/acme", {})).root);
		expect(reloaded).toEqual([]);

		// And the page again, once it is there again.
		headers = ADA;
		expect(await made.refetch()).toEqual({ ok: true });
		expect(rendered(made.current()!)).toBe(
			(await served("/admin/acme", ADA)).root,
		);
	});

	test("leaves the page as it is for a refusal where it stays, and says what came", async () => {
		let headers: Record<string, string> = ADA;
		const { client: made, reloaded } = client(
			{},
			{
				fetch: (url) =>
					Promise.resolve(handle(new Request(ORIGIN + url, { headers }))),
			},
		);
		const first = (await made.load("/admin/acme"))!;
		made.show(first);

		// The session ended.
		headers = {};
		expect(await made.refetch(true)).toEqual({
			ok: false,
			status: 401,
			data: { site: "fixture" },
		});
		expect(made.current()).toBe(first);
		expect(reloaded).toEqual([]);
	});

	test.each([
		[
			"a redirect, which is not followed",
			() =>
				new Response(
					'[{"pages":1,"redirect":2,"status":3},"dev","/login?from=x",303]',
				),
			{ ok: false, status: 303, redirect: ORIGIN + "/login?from=x" },
		],
		[
			"a page of HTML",
			() => new Response("<!DOCTYPE html><p>Log in</p>", { status: 200 }),
			{ ok: false, status: 200 },
		],
		[
			"a hook's own answer",
			() => new Response(null, { status: 429 }),
			{ ok: false, status: 429 },
		],
		[
			"nothing",
			() => Promise.reject(new TypeError("offline")),
			{ ok: false, status: 0 },
		],
	])("leaves the page as it is for %s", async (_name, answer, expected) => {
		let later = false;
		const { client: made, reloaded } = client(ADA, {
			fetch: (url, init) =>
				later
					? Promise.resolve(answer())
					: Promise.resolve(
							handle(
								new Request(ORIGIN + url, {
									headers: { ...(init.headers as object), ...ADA },
								}),
							),
						),
		});
		const first = (await made.load("/admin/acme"))!;
		made.show(first);

		later = true;
		// Whether the page stays or not: a redirect is the caller's to
		// follow, and the rest is nothing to show.
		expect(await made.refetch()).toEqual(expected);
		expect(await made.refetch(true)).toEqual(expected);
		expect(made.current()).toBe(first);
		expect(reloaded).toEqual([]);
	});

	test("shows another page that answered, or leaves the page as it is where it stays", async () => {
		let path = "/admin/acme";
		const { client: made } = client(ADA, {
			fetch: (_url, init) =>
				Promise.resolve(
					handle(
						new Request(ORIGIN + dataOf(path), {
							headers: { ...(init.headers as object), ...ADA },
						}),
					),
				),
		});
		const first = (await made.load("/admin/acme"))!;
		made.show(first);

		// A level declines now, and the page that is not found answers.
		path = "/admin/none";
		expect(await made.refetch(true)).toEqual({ ok: false, status: 404 });
		expect(made.current()).toBe(first);

		expect(await made.refetch()).toBeUndefined();
		const shown = made.current()!;
		expect(shown.url).toBe(first.url);
		expect(shown.page).not.toBe(first.page);
		expect(rendered(shown)).toBe((await served("/admin/none", ADA)).root);
	});

	test("is one request at a time, and nothing once another page is shown", async () => {
		const waiting: ((response: Response) => void)[] = [];
		let hold = false;
		const { client: made, asked } = client(ADA, {
			fetch: (url, init) => {
				asked.push(url);
				const response = () =>
					handle(
						new Request(ORIGIN + url, {
							headers: { ...(init.headers as object), ...ADA },
						}),
					);
				return hold
					? new Promise<Response>(
							(resolve) =>
								void waiting.push(
									() => void Promise.resolve(response()).then(resolve),
								),
						)
					: Promise.resolve(response());
			},
		});
		expect(await made.refetch()).toBeUndefined();

		const first = (await made.load("/admin/acme"))!;
		const other = (await made.load("/"))!;
		made.show(first);

		hold = true;
		const one = made.refetch();
		const two = made.refetch();
		expect(two).toBe(one);
		expect(asked).toHaveLength(3);

		made.show(other);
		waiting[0]!(new Response());
		expect(await one).toBeUndefined();
		expect(made.current()).toBe(other);
	});

	test("asks nothing for a page that has nothing of the server, and keeps what became of a form", async () => {
		const made = createClient({
			routes: [
				{
					layouts: [],
					page: () => Promise.resolve({ default: () => h("main", null, "x") }),
					data: false,
				},
			],
			find: () => ({ found: true, data: 0, params: {} }),
			origin: ORIGIN,
			reload: () => {},
			fetch: () => Promise.reject(new Error("not to be asked")),
		});
		made.show((await made.load("/static"))!);
		const shown = made.current();
		expect(await made.refetch()).toEqual({ ok: true });
		expect(made.current()).toBe(shown);

		// With data: the form's answer stays in what is shown.
		const { client: withData } = client(ADA);
		const page = (await withData.load("/admin/acme"))!;
		const form = { id: "save", ok: true, status: 200, data: "saved" };
		withData.show({ ...page, payload: { ...page.payload, form } });
		expect(await withData.refetch()).toEqual({ ok: true });
		expect(withData.current()!.payload.form).toBe(form);
	});
});

test("the written finder finds what the server's routes do", () => {
	expect(find("GET", "/")).toEqual({ found: true, data: 0, params: {} });
	expect(find("GET", "/admin/a%20b/")).toEqual({
		found: true,
		data: 1,
		params: { org: "a b" },
	});
	expect(find("GET", "/admin/acme/members/7")).toMatchObject({
		data: 2,
		params: { org: "acme", id: "7" },
	});
	expect(find("GET", "/admin")).toMatchObject({
		data: 3,
		params: { rest: "/admin" },
	});
});

describe("a level's load of the browser", () => {
	const SERVER: PagePayload = {
		pages: "dev",
		route: 0,
		params: { box: "in" },
		data: [{ user: "ada" }, { messages: 3 }],
		common: {},
	};
	const LOGIN: PagePayload = {
		pages: "dev",
		route: 1,
		params: {},
		data: [{}],
		common: {},
	};

	// A page under a layout, and a page to sign in. The server answers
	// with what the test says, when the test says.
	function made(
		modules: { layout?: LevelModule; page: LevelModule },
		options: {
			data?: boolean | "asked" | "waits";
			answer?: () => unknown;
		} = {},
	) {
		const asked: string[] = [];
		const reported: unknown[] = [];
		const waiting: (() => void)[] = [];
		const state = { hold: false };
		const answer = options.answer ?? (() => SERVER);
		const login: LevelModule = { default: () => null };
		const made = createClient({
			routes: [
				{
					layouts: [() => Promise.resolve(modules.layout ?? {})],
					page: () => Promise.resolve(modules.page),
					data: options.data ?? true,
				},
				{ layouts: [], page: () => Promise.resolve(login), data: true },
			],
			find: (_method, path): ReturnType<Find> =>
				path === "/inbox"
					? { found: true, data: 0, params: { box: "in" } }
					: path === "/login"
						? { found: true, data: 1, params: {} }
						: { found: false },
			origin: ORIGIN,
			reload: () => {},
			report: (error) => void reported.push(error),
			fetch: (url) => {
				asked.push(url);
				const response = () =>
					new Response(stringify(url.includes("/login") ? LOGIN : answer()));
				return state.hold
					? new Promise(
							(resolve) => void waiting.push(() => resolve(response())),
						)
					: Promise.resolve(response());
			},
		});

		return { client: made, asked, reported, waiting, state, login };
	}

	test("gives the level's data in the place of the server's, which it can ask for", async () => {
		const given: ClientLoadContext[] = [];
		const { client, asked } = made({
			page: {
				async clientLoad(context: ClientLoadContext) {
					given.push(context);
					return { ...(await context.serverData()), draft: "kept here" };
				},
			},
		});

		const shown = (await client.load("/inbox?unread"))!;
		// The layout has no load of its own: the server's data as it is.
		expect(shown.payload.data).toEqual([
			{ user: "ada" },
			{ messages: 3, draft: "kept here" },
		]);
		expect(asked).toEqual(["/_app/data/inbox/data.json?unread"]);
		expect(given).toHaveLength(1);
		expect(given[0]!.params).toEqual({ box: "in" });
		expect(given[0]!.url.href).toBe(ORIGIN + "/inbox?unread");
		expect(given[0]!.signal.aborted).toBe(false);
	});

	test("runs beside the request for the server's data, and the page waits for both", async () => {
		const order: string[] = [];
		const { client, waiting, state } = made({
			layout: {
				clientLoad() {
					order.push("layout");
					return { theme: "dark" };
				},
			},
			page: {
				async clientLoad(context: ClientLoadContext) {
					order.push("page");
					const data = await context.serverData();
					order.push("page has the server's");
					return data;
				},
			},
		});

		state.hold = true;
		const loading = client.load("/inbox");
		await new Promise((resolve) => setTimeout(resolve));
		expect(order).toEqual(["layout", "page"]);

		waiting.shift()!();
		const shown = (await loading)!;
		expect(order).toEqual(["layout", "page", "page has the server's"]);
		// What a load gave is the level's, whether it has the server's in
		// it or not.
		expect(shown.payload.data).toEqual([{ theme: "dark" }, { messages: 3 }]);
		// Given back as it was: nothing of the page is another object.
		expect(shown.payload.data[1]).toEqual(SERVER.data[1]);
	});

	test("is all that a page without anything of the server has", async () => {
		const { client, asked } = made(
			{
				page: {
					clientLoad: async (context: ClientLoadContext) => ({
						server: await context.serverData(),
						stored: 1,
					}),
				},
			},
			{ data: false },
		);

		const shown = (await client.load("/inbox"))!;
		expect(shown.payload.data).toEqual([{}, { server: {}, stored: 1 }]);
		expect(asked).toEqual([]);
	});

	test("leaves what the server's page was rendered for, at another address too", async () => {
		// A document of a build, which a host of files sent at another
		// address than the one that it was written for.
		const BUILT: PagePayload = { ...SERVER, rendered: "/inbox?from=build" };
		const { client, asked } = made(
			{ page: { clientLoad: () => ({ stored: 1 }) } },
			{ data: false },
		);

		const adopted = (await client.adopt(BUILT, ORIGIN + "/elsewhere")) as Shown;
		expect(adopted.url).toBe(ORIGIN + "/elsewhere");
		expect(await client.complete()).toBeUndefined();
		expect(client.current()!.payload).toMatchObject({
			params: { box: "in" },
			rendered: "/inbox?from=build",
			data: [{ user: "ada" }, { stored: 1 }],
		});

		// The page's own loads again, for the same page still.
		expect(await client.refetch()).toEqual({ ok: true });
		expect(client.current()!.payload).toMatchObject({
			params: { box: "in" },
			rendered: "/inbox?from=build",
			data: [{}, { stored: 1 }],
		});
		expect(asked).toEqual([]);
	});

	test("says whether the server is asked, where every level of the server has one", async () => {
		let ask = false;
		const { client, asked } = made(
			{
				layout: { clientLoad: () => ({ theme: "dark" }) },
				page: {
					async clientLoad(context: ClientLoadContext) {
						// What it has of its own, as a cache has it.
						if (!ask) return { messages: 2, cached: true };
						// Asked late: the server is asked then.
						await new Promise((resolve) => setTimeout(resolve));
						return context.serverData();
					},
				},
			},
			{ data: "asked" },
		);

		const cached = (await client.load("/inbox"))!;
		expect(cached.payload.data).toEqual([
			{ theme: "dark" },
			{ messages: 2, cached: true },
		]);
		expect(cached.payload.route).toBe(0);
		expect(asked).toEqual([]);

		// Asked again, the same holds.
		client.show(cached);
		expect(await client.refetch()).toEqual({ ok: true });
		expect(asked).toEqual([]);

		ask = true;
		expect(await client.refetch()).toEqual({ ok: true });
		expect(client.current()!.payload.data).toEqual([
			{ theme: "dark" },
			{ messages: 3 },
		]);
		expect(asked).toEqual(["/_app/data/inbox/data.json"]);

		const fresh = (await client.load("/inbox"))!;
		expect(fresh.payload.data[1]).toEqual({ messages: 3 });
		expect(asked).toHaveLength(2);
	});

	test("has what the before-loads of the browser gave, which run first and before the server is asked", async () => {
		const order: string[] = [];
		const given: unknown[] = [];
		const { client, asked, state, waiting } = made(
			{
				layout: {
					async clientBeforeLoad(context: ClientBeforeLoadContext) {
						order.push("before");
						given.push(context.params, context.url.href, context.locals);
						await new Promise((resolve) => setTimeout(resolve));
						order.push("before is done");
						return { cache: "a cache" };
					},
					clientLoad(context: ClientLoadContext) {
						order.push("layout");
						return { has: context.locals };
					},
				},
				page: {
					clientLoad(context: ClientLoadContext) {
						order.push("page");
						return { has: context.locals };
					},
				},
			},
			{ data: "waits" },
		);

		state.hold = true;
		const loading = client.load("/inbox");
		await vi.waitFor(() => expect(asked).toHaveLength(1));
		await vi.waitFor(() => expect(order).toHaveLength(4));
		// The loads did not wait for the server, which was asked after the
		// before-load.
		expect(order).toEqual(["before", "before is done", "layout", "page"]);
		expect(asked).toHaveLength(1);
		expect(given).toEqual([{ box: "in" }, ORIGIN + "/inbox", {}]);

		waiting.shift()!();
		expect((await loading)!.payload.data).toEqual([
			{ has: { cache: "a cache" } },
			{ has: { cache: "a cache" } },
		]);
	});

	test("a before-load of the browser sends the browser elsewhere without the server, or refuses its level", async () => {
		const away = made(
			{
				layout: { clientBeforeLoad: () => redirect("/login") },
				page: {
					clientLoad() {
						throw new Error("not to be run");
					},
				},
			},
			{ data: "waits" },
		);
		const led = (await away.client.load("/inbox"))!;
		expect(led.url).toBe(ORIGIN + "/login");
		// The page's data was not asked for: the other page's alone.
		expect(away.asked).toEqual(["/_app/data/login/data.json"]);
		expect(away.reported).toEqual([]);

		// A page's level is inside the layout's that refused: it loads
		// nothing, and the layouts outside have their data.
		let ran = false;
		const no = made(
			{
				layout: { clientLoad: () => ({ theme: "dark" }) },
				page: {
					clientBeforeLoad: () => refused(403, "Not yours"),
					clientLoad() {
						ran = true;
						return {};
					},
				},
			},
			{ data: "waits" },
		);
		expect((await no.client.load("/inbox"))!.payload).toMatchObject({
			data: [{ theme: "dark" }],
			failure: { level: 1, status: 403, data: "Not yours" },
		});
		expect(ran).toBe(false);

		// What the server refused further out is the server's to say.
		const failed: PagePayload = {
			...SERVER,
			data: [],
			failure: { level: 0, status: 401, data: undefined },
		};
		const outer = made(
			{
				page: { clientBeforeLoad: () => refused(403) },
			},
			{ data: "waits", answer: () => failed },
		);
		expect((await outer.client.load("/inbox"))!.payload).toEqual(failed);

		const boom = new Error("boom");
		const broken = made(
			{
				layout: {
					clientBeforeLoad() {
						throw boom;
					},
				},
				page: {},
			},
			{ data: "waits" },
		);
		expect((await broken.client.load("/inbox"))!.payload).toMatchObject({
			data: [],
			failure: { level: 0, status: 500 },
		});
		expect(broken.reported).toEqual([boom]);
	});

	test("a before-load of the browser runs for the server's page once it is taken over", async () => {
		let signedIn = true;
		const { client } = made({
			layout: {
				clientBeforeLoad: () =>
					signedIn ? { cache: "a cache" } : redirect("/login"),
			},
			page: {
				clientLoad: async (context: ClientLoadContext) => ({
					...(await context.serverData()),
					has: context.locals,
				}),
			},
		});

		await client.adopt(SERVER, ORIGIN + "/inbox");
		expect(await client.complete()).toBeUndefined();
		expect(client.current()!.payload.data[1]).toEqual({
			messages: 3,
			has: { cache: "a cache" },
		});

		signedIn = false;
		await client.adopt(SERVER, ORIGIN + "/inbox");
		expect(await client.complete()).toEqual({ redirect: ORIGIN + "/login" });
	});

	test("can redirect, refuse and throw, as a load of the server can", async () => {
		const away = made({ page: { clientLoad: () => redirect("/login") } });
		const led = (await away.client.load("/inbox"))!;
		expect(led.url).toBe(ORIGIN + "/login");
		expect(led.page).toBe(away.login);

		const no = made({
			layout: { clientLoad: () => ({ theme: "dark" }) },
			page: { clientLoad: () => refused(403, "Not yours") },
		});
		expect((await no.client.load("/inbox"))!.payload).toMatchObject({
			// The levels outside have their data, as the server says it.
			data: [{ theme: "dark" }],
			failure: { level: 1, status: 403, data: "Not yours" },
		});

		const boom = new Error("boom");
		const broken = made({
			layout: {
				clientLoad() {
					throw boom;
				},
			},
			page: { clientLoad: () => refused(403) },
		});
		// The outermost that failed is the one that is shown.
		expect((await broken.client.load("/inbox"))!.payload).toMatchObject({
			data: [],
			failure: { level: 0, status: 500 },
		});
		expect(broken.reported).toEqual([boom]);
	});

	test("is for nothing where the server answers with something else", async () => {
		let signal: AbortSignal | undefined;
		let asked: unknown;
		const failed: PagePayload = {
			...SERVER,
			data: [],
			failure: { level: 0, status: 401, data: undefined },
		};
		const { client, reported } = made(
			{
				page: {
					async clientLoad(context: ClientLoadContext) {
						signal = context.signal;
						asked = await context.serverData().catch(() => "nothing came");
						throw new Error("after it was called off");
					},
				},
			},
			{ answer: () => failed },
		);

		const shown = (await client.load("/inbox"))!;
		expect(shown.payload).toEqual(failed);
		await new Promise((resolve) => setTimeout(resolve));
		expect(signal!.aborted).toBe(true);
		expect(asked).toBe("nothing came");
		// Nobody is told what a load did after it was called off.
		expect(reported).toEqual([]);
	});

	test("runs for the server's page once it is taken over, and not before", async () => {
		let extra: object | undefined = { draft: "kept here" };
		let calls = 0;
		const { client, asked } = made({
			page: {
				async clientLoad(context: ClientLoadContext) {
					calls++;
					const data = await context.serverData();
					return extra ? { ...data, ...extra } : data;
				},
			},
		});
		const shows: [Shown, boolean][] = [];
		client.subscribe((shown, again) => void shows.push([shown, again]));

		const adopted = (await client.adopt(SERVER, ORIGIN + "/inbox")) as Shown;
		// What the server rendered is taken over with what it was
		// rendered with.
		expect(adopted.payload).toBe(SERVER);
		expect(calls).toBe(0);

		expect(await client.complete()).toBeUndefined();
		const shown = client.current()!;
		expect(shown.payload.data).toEqual([
			{ user: "ada" },
			{ messages: 3, draft: "kept here" },
		]);
		// The same page, with other data, and nothing asked of the server.
		expect(shows).toEqual([
			[adopted, false],
			[shown, true],
		]);
		expect(asked).toEqual([]);

		// A load that gives the server's data as it is changes nothing.
		extra = undefined;
		await client.adopt(SERVER, ORIGIN + "/inbox");
		shows.length = 0;
		await client.complete();
		expect(shows).toEqual([]);
	});

	test("is given the server's data where that is here already, and can return it", async () => {
		const served: unknown[] = [];
		let made_ = 0;
		const { client, asked } = made(
			{
				page: {
					// What a load for both sides would be: the server's where
					// there is any, and its own otherwise.
					clientLoad(context: ClientLoadContext) {
						served.push(context.served);
						return context.served ?? { messages: 3, made: ++made_ };
					},
				},
			},
			{ data: "asked" },
		);
		const shows: boolean[] = [];
		client.subscribe((_shown, again) => void shows.push(again));

		// The page that the server rendered: nothing is made again, and
		// nothing is shown again.
		await client.adopt(SERVER, ORIGIN + "/inbox");
		await client.complete();
		expect(served).toEqual([{ messages: 3 }]);
		expect(shows).toEqual([false]);
		expect(client.current()!.payload).toBe(SERVER);

		// A shell with the page's data.
		await client.adopt(SERVER, ORIGIN + "/inbox", false);
		expect(served.at(-1)).toEqual({ messages: 3 });

		// After a form, whose answer has the page's data.
		await client.submit("add", new FormData());
		expect(served.at(-1)).toEqual({ messages: 3 });
		expect(made_).toBe(0);

		// Not for a navigation, nor when the data is asked for again.
		asked.length = 0;
		const loaded = (await client.load("/inbox"))!;
		expect(served.at(-1)).toBeUndefined();
		expect(loaded.payload.data[1]).toEqual({ messages: 3, made: 1 });
		client.show(loaded);
		await client.refetch();
		expect(served.at(-1)).toBeUndefined();
		expect(client.current()!.payload.data[1]).toEqual({ messages: 3, made: 2 });
		expect(asked).toEqual([]);
	});

	test("says where it redirected to after the page was taken over", async () => {
		const { client } = made({ page: { clientLoad: () => redirect("/login") } });
		const adopted = await client.adopt(SERVER, ORIGIN + "/inbox");
		expect(await client.complete()).toEqual({ redirect: ORIGIN + "/login" });
		expect(client.current()).toBe(adopted);
	});

	test("runs before a shell's page is shown, which nobody takes over", async () => {
		const { client } = made({
			page: { clientLoad: () => ({ stored: 1 }) },
		});
		const shows: boolean[] = [];
		client.subscribe((_shown, again) => void shows.push(again));

		const shown = (await client.adopt(
			SERVER,
			ORIGIN + "/inbox",
			false,
		)) as Shown;
		expect(shown.payload.data).toEqual([{ user: "ada" }, { stored: 1 }]);
		expect(shows).toEqual([false]);

		const away = made({ page: { clientLoad: () => redirect("/login") } });
		const led = (await away.client.adopt(
			SERVER,
			ORIGIN + "/inbox",
			false,
		)) as Shown;
		expect(led.url).toBe(ORIGIN + "/login");
		expect(away.client.current()).toBe(led);
	});

	test("runs again when the page's data is asked for again", async () => {
		let stored = 1;
		let refuse = false;
		const { client, asked } = made({
			page: {
				clientLoad: async (context: ClientLoadContext) =>
					refuse
						? refused(401, "Signed out")
						: { ...(await context.serverData()), stored },
			},
		});
		const first = (await client.load("/inbox"))!;
		client.show(first);

		stored = 2;
		expect(await client.refetch()).toEqual({ ok: true });
		expect(client.current()!.payload.data[1]).toEqual({
			messages: 3,
			stored: 2,
		});
		expect(asked).toHaveLength(2);

		// What it refuses with is as what the server refuses with.
		refuse = true;
		const kept = client.current();
		expect(await client.refetch(true)).toEqual({
			ok: false,
			status: 401,
			data: "Signed out",
		});
		expect(client.current()).toBe(kept);
		expect(await client.refetch()).toBeUndefined();
		expect(client.current()!.payload.failure).toMatchObject({ status: 401 });
	});

	// `load`: the server's for a document, the browser's for everything
	// else. The server's side of it is in `pages.test.ts`.
	describe("a load of both sides", () => {
		// What the server answers for the page's data: nothing of a level
		// with such a load.
		const BARE: PagePayload = { ...SERVER, data: [{ user: "ada" }, {}] };

		test("runs in the browser for a navigation, without the server where nothing else needs it", async () => {
			const given: LoadContext[] = [];
			const { client, asked } = made(
				{
					page: {
						load(c: LoadContext) {
							given.push(c);
							return { messages: 5, at: new Date(0) };
						},
					},
				},
				{ data: false },
			);

			const shown = (await client.load("/inbox?unread"))!;
			expect(shown.payload.data).toEqual([
				{},
				{ messages: 5, at: new Date(0) },
			]);
			expect(asked).toEqual([]);
			expect(given).toHaveLength(1);
			expect(given[0]!.params).toEqual({ box: "in" });
			expect(given[0]!.url.href).toBe(ORIGIN + "/inbox?unread");
			expect(given[0]!.signal!.aborted).toBe(false);
			// The mark of the browser.
			expect("ctx" in given[0]!).toBe(true);
			expect(given[0]!.ctx).toBeUndefined();
			// And the page that it loads, for a query that is given the
			// argument: not the page that is shown, which there is none of.
			expect((given[0] as unknown as { [LOADS]: unknown })[LOADS]).toEqual({
				route: 0,
				params: { box: "in" },
				url: ORIGIN + "/inbox?unread",
			});
		});

		test("`fetch` is the browser's, with an address read against the page that is loaded and the load's signal", async () => {
			const sent: Record<string, RequestInit | undefined> = {};
			vi.stubGlobal("fetch", (input: unknown, init?: RequestInit) => {
				sent[String(input instanceof Request ? input.url : input)] = init;
				return Promise.resolve(new Response("ok"));
			});
			try {
				const signals: Record<string, AbortSignal> = {};
				const own = new AbortController();
				const ask =
					(by: string) =>
					async (c: {
						fetch: LoadContext["fetch"];
						signal: AbortSignal | undefined;
					}) => {
						signals[by] = c.signal!;
						await c.fetch(`/api/who?${by}`);
						await c.fetch(`notes.txt?${by}`, { method: "POST" });
						await c.fetch(`https://api.example.com/x?${by}`, {
							signal: own.signal,
						});
						await c.fetch(new Request(`http://elsewhere.example/whole?${by}`));
						return {};
					};
				const { client, asked } = made(
					{
						layout: {
							beforeLoad: ask("beforeLoad"),
							clientLoad: ask("clientLoad"),
						},
						page: { load: ask("load") },
					},
					{ data: false },
				);

				await client.load("/inbox?unread");
				expect(asked).toEqual([]);
				for (const by of ["beforeLoad", "clientLoad", "load"]) {
					// The load's signal, where the request has none of its own.
					expect(sent[`${ORIGIN}/api/who?${by}`]!.signal, by).toBe(signals[by]);
					// Beside the page that is loaded, wherever the browser is now.
					expect(sent[`${ORIGIN}/notes.txt?${by}`], by).toEqual({
						method: "POST",
						signal: signals[by],
					});
					expect(sent[`https://api.example.com/x?${by}`]!.signal, by).toBe(
						own.signal,
					);
					// A `Request` is sent as it is.
					expect(`http://elsewhere.example/whole?${by}` in sent, by).toBe(true);
					expect(
						sent[`http://elsewhere.example/whole?${by}`],
						by,
					).toBeUndefined();
				}
			} finally {
				vi.unstubAllGlobals();
			}
		});

		test("has the browser's services, as every load and before-load of the browser has", async () => {
			const services = { api: {}, queries: {} };
			const seen: Record<string, unknown> = {};
			const keep = (name: string) => (c: { services: object }) => {
				seen[name] = c.services;
				return {};
			};
			const routes: ClientRoute[] = [
				{
					layouts: [
						() =>
							Promise.resolve({
								beforeLoad: keep("beforeLoad"),
								clientLoad: keep("clientLoad"),
							}),
						() =>
							Promise.resolve({ clientBeforeLoad: keep("clientBeforeLoad") }),
					],
					page: () => Promise.resolve({ load: keep("load") }),
					data: false,
				},
			];
			const find: Find = () => ({ found: true, data: 0, params: {} });
			const options = { routes, find, origin: ORIGIN, reload: () => {} };

			await createClient({ ...options, services }).load("/inbox");
			expect(Object.keys(seen).sort()).toEqual([
				"beforeLoad",
				"clientBeforeLoad",
				"clientLoad",
				"load",
			]);
			for (const [name, given] of Object.entries(seen)) {
				expect(given, name).toBe(services);
			}

			// An app without any has an empty object.
			await createClient(options).load("/inbox");
			expect(seen.load).toEqual({});
		});

		test("gives its value as it is, with what devalue could not have written", async () => {
			class Money {
				constructor(readonly cents: number) {}
			}
			const price = new Money(500);
			const { client } = made(
				{ page: { load: () => ({ price }) } },
				{ data: false },
			);

			const shown = (await client.load("/inbox"))!;
			expect((shown.payload.data[1] as { price: Money }).price).toBe(price);
		});

		test("runs beside the request for the server's data, and the page has both", async () => {
			const order: string[] = [];
			const { client, asked, waiting, state } = made(
				{
					page: {
						load() {
							order.push("load");
							return { messages: 5 };
						},
					},
				},
				{ answer: () => BARE },
			);

			state.hold = true;
			const loading = client.load("/inbox");
			await vi.waitFor(() => expect(waiting).toHaveLength(1));
			// While the server has not answered.
			await vi.waitFor(() => expect(order).toEqual(["load"]));
			waiting[0]!();

			const shown = (await loading)!;
			expect(asked).toEqual(["/_app/data/inbox/data.json"]);
			expect(shown.payload.data).toEqual([{ user: "ada" }, { messages: 5 }]);
		});

		test("is not asked for the document that the server rendered, whose data it gave there", async () => {
			let ran = 0;
			let browsers = 0;
			const { client } = made({
				layout: {
					// A load of the browser, of another level, runs as ever.
					clientLoad: async (context: ClientLoadContext) => {
						browsers++;
						return { ...(await context.serverData()), theme: "dark" };
					},
				},
				page: { load: () => ({ messages: ++ran }) },
			});

			await client.adopt(SERVER, ORIGIN + "/inbox");
			expect(await client.complete()).toBeUndefined();
			expect(ran).toBe(0);
			expect(browsers).toBe(1);
			expect(client.current()!.payload.data).toEqual([
				{ user: "ada", theme: "dark" },
				{ messages: 3 },
			]);
		});

		test("nor for a shell that came with the page's data", async () => {
			let ran = 0;
			const { client } = made({
				page: { load: () => ({ messages: ++ran }) },
			});

			const shown = (await client.adopt(
				SERVER,
				ORIGIN + "/inbox",
				false,
			)) as Shown;
			expect(ran).toBe(0);
			expect(shown.payload.data[1]).toEqual({ messages: 3 });
			// And nothing is left to do once it is on the screen.
			expect(await client.complete()).toBeUndefined();
			expect(ran).toBe(0);
		});

		test("runs for a document that has no payload", async () => {
			const { client, asked } = made(
				{ page: { load: () => ({ messages: 5 }) } },
				{ data: false },
			);

			const shown = (await client.begin(ORIGIN + "/inbox")) as Shown;
			expect(shown.payload.data[1]).toEqual({ messages: 5 });
			expect(asked).toEqual([]);
		});

		test("runs again when the page's data is asked for again", async () => {
			let ran = 0;
			const { client, asked } = made(
				{ page: { load: () => ({ messages: ++ran }) } },
				{ answer: () => BARE },
			);

			await client.adopt(SERVER, ORIGIN + "/inbox");
			expect(await client.refetch()).toEqual({ ok: true });
			expect(ran).toBe(1);
			expect(asked).toEqual(["/_app/data/inbox/data.json"]);
			expect(client.current()!.payload.data).toEqual([
				{ user: "ada" },
				{ messages: 1 },
			]);
		});

		test("runs after a form that the browser sent, whose answer has nothing of its level", async () => {
			let ran = 0;
			const { client } = made(
				{ page: { load: () => ({ messages: ++ran }) } },
				{ answer: () => BARE },
			);

			await client.adopt(SERVER, ORIGIN + "/inbox");
			await client.submit("add", new FormData());
			expect(ran).toBe(1);
			expect(client.current()!.payload.data).toEqual([
				{ user: "ada" },
				{ messages: 1 },
			]);
		});

		test("redirects, refuses and throws as a load of the browser does", async () => {
			let what: "redirect" | "refuse" | "throw" = "redirect";
			const { client, reported } = made(
				{
					page: {
						load() {
							if (what === "redirect") return redirect("/login");
							if (what === "refuse") return refused(403, "Not yours");
							throw new Error("load");
						},
					},
				},
				{ data: false },
			);

			expect((await client.load("/inbox"))!.url).toBe(ORIGIN + "/login");

			what = "refuse";
			expect((await client.load("/inbox"))!.payload.failure).toEqual({
				level: 1,
				status: 403,
				data: "Not yours",
			});

			what = "throw";
			expect((await client.load("/inbox"))!.payload.failure).toEqual({
				level: 1,
				status: 500,
				data: undefined,
			});
			expect(reported).toEqual([new Error("load")]);
		});

		test("is thrown away when the server refuses a level outside it", async () => {
			const { client } = made(
				{ page: { load: () => ({ messages: 5 }) } },
				{
					answer: () => ({
						...SERVER,
						data: [],
						failure: { level: 0, status: 401, data: "login" },
					}),
				},
			);

			const shown = (await client.load("/inbox"))!;
			expect(shown.payload.data).toEqual([]);
			expect(shown.payload.failure).toEqual({
				level: 0,
				status: 401,
				data: "login",
			});
		});
	});

	describe("a before-load of both sides", () => {
		// What the server answers for the page's data: nothing of a level
		// with a load of both sides.
		const BARE: PagePayload = { ...SERVER, data: [{ user: "ada" }, {}] };

		test("runs in the browser for a navigation, before the loads and before the server is asked, and gives what it returns to the loads of both sides", async () => {
			const order: string[] = [];
			const given: BeforeLoadContext[] = [];
			const { client, asked, state, waiting } = made(
				{
					layout: {
						async beforeLoad(c: BeforeLoadContext) {
							order.push("before");
							given.push(c);
							await new Promise((resolve) => setTimeout(resolve));
							order.push("before is done");
							return { user: "ada" };
						},
						load(c: LoadContext) {
							order.push("layout");
							return { has: c.locals };
						},
					},
					page: {
						// A load of the browser has the locals of the browser's
						// own before-loads, which this is none of.
						clientLoad(c: ClientLoadContext) {
							order.push("page");
							return { has: c.locals };
						},
					},
				},
				{ data: "waits" },
			);

			state.hold = true;
			const loading = client.load("/inbox?unread");
			await vi.waitFor(() => expect(asked).toHaveLength(1));
			await vi.waitFor(() => expect(order).toHaveLength(4));
			expect(order).toEqual(["before", "before is done", "layout", "page"]);

			// A load's argument: no context in a browser, and the page that
			// is loaded, for a query that is called with it.
			expect(given).toHaveLength(1);
			expect(given[0]!.params).toEqual({ box: "in" });
			expect(given[0]!.url.href).toBe(ORIGIN + "/inbox?unread");
			expect(given[0]!.signal!.aborted).toBe(false);
			expect("ctx" in given[0]!).toBe(true);
			expect(given[0]!.ctx).toBeUndefined();
			expect(given[0]!.locals).toEqual({});
			expect((given[0] as unknown as { [LOADS]: unknown })[LOADS]).toEqual({
				route: 0,
				params: { box: "in" },
				url: ORIGIN + "/inbox?unread",
			});

			waiting.shift()!();
			expect((await loading)!.payload.data).toEqual([
				{ has: { user: "ada" } },
				{ has: {} },
			]);
		});

		test("the locals of the two kinds are apart, each from its own layouts", async () => {
			const { client } = made(
				{
					layout: {
						clientBeforeLoad: () => ({ cache: "a cache" }),
						load: (c: LoadContext) => ({ has: c.locals }),
					},
					page: {
						clientLoad: (c: ClientLoadContext) => ({ has: c.locals }),
					},
				},
				{ data: false },
			);

			expect((await client.load("/inbox"))!.payload.data).toEqual([
				{ has: {} },
				{ has: { cache: "a cache" } },
			]);
		});

		test("needs nothing of the server where nothing else does", async () => {
			const { client, asked } = made(
				{
					layout: { beforeLoad: () => ({ user: "ada" }) },
					page: { load: (c: LoadContext) => c.locals },
				},
				{ data: false },
			);

			const shown = (await client.load("/inbox"))!;
			expect(shown.payload.data).toEqual([{}, { user: "ada" }]);
			expect(asked).toEqual([]);
		});

		test("does not run for the server's page when it is taken over, and runs when the page's data is asked for again", async () => {
			let ran = 0;
			const { client } = made(
				{
					layout: {
						beforeLoad() {
							ran++;
							return { run: ran };
						},
					},
					page: { load: (c: LoadContext) => ({ ...c.locals }) },
				},
				{ answer: () => BARE },
			);

			await client.adopt(SERVER, ORIGIN + "/inbox");
			expect(await client.complete()).toBeUndefined();
			expect(ran).toBe(0);
			// What the server's run of the load gave stays.
			expect(client.current()!.payload.data[1]).toEqual({ messages: 3 });

			expect(await client.refetch()).toEqual({ ok: true });
			expect(ran).toBe(1);
			expect(client.current()!.payload.data[1]).toEqual({ run: 1 });

			await client.submit("add", new FormData());
			expect(ran).toBe(2);
		});

		test("redirects without the server, refuses its level, and fails it when it throws", async () => {
			let what: "redirect" | "refuse" | "throw" = "redirect";
			let loaded = 0;
			const { client, asked, reported } = made(
				{
					layout: {
						beforeLoad() {
							if (what === "redirect") return redirect("/login");
							if (what === "refuse") return refused(403, "Not yours");
							throw new Error("before");
						},
						load: () => ({ loaded: ++loaded }),
					},
					page: { load: () => ({ loaded: ++loaded }) },
				},
				{ data: "waits" },
			);

			expect((await client.load("/inbox"))!.url).toBe(ORIGIN + "/login");
			// The page's data was not asked for: the other page's alone.
			expect(asked).toEqual(["/_app/data/login/data.json"]);

			what = "refuse";
			expect((await client.load("/inbox"))!.payload).toMatchObject({
				data: [],
				failure: { level: 0, status: 403, data: "Not yours" },
			});

			what = "throw";
			expect((await client.load("/inbox"))!.payload).toMatchObject({
				data: [],
				failure: { level: 0, status: 500 },
			});
			expect(reported).toEqual([new Error("before")]);
			expect(loaded).toBe(0);
		});
	});

	describe("the common data that a load of the browser sets", () => {
		test("a `clientLoad` sets a value, over the default of a level outside", async () => {
			const { client, asked } = made(
				{
					layout: { common: { section: "Home", wide: false } },
					page: {
						clientLoad: () =>
							loaded({ messages: 5 }, { common: { section: "Inbox" } }),
					},
				},
				{ data: false },
			);

			const shown = (await client.load("/inbox"))!;
			expect(shown.payload.data).toEqual([{}, { messages: 5 }]);
			expect(shown.payload.common).toEqual({ section: "Inbox", wide: false });
			expect(asked).toEqual([]);
		});

		test("a `load` sets a value after a navigation, as the server sets it for a document", async () => {
			const { client } = made(
				{
					layout: { common: { section: "Home" } },
					page: {
						load: () => loaded({}, { common: { section: "Inbox" } }),
					},
				},
				{ data: false },
			);

			expect((await client.load("/inbox"))!.payload.common).toEqual({
				section: "Inbox",
			});
		});

		test("of two levels that set a value, the one further in wins", async () => {
			const { client } = made(
				{
					layout: {
						clientLoad: () =>
							loaded({}, { common: { section: "Mail", tone: "plain" } }),
					},
					page: {
						load: () => loaded({}, { common: { section: "Inbox" } }),
					},
				},
				{ data: false },
			);

			expect((await client.load("/inbox"))!.payload.common).toEqual({
				section: "Inbox",
				tone: "plain",
			});
		});

		test("the `common` export of a level further in wins over what a load outside it set", async () => {
			const { client } = made(
				{
					layout: {
						load: () => loaded({}, { common: { section: "Mail" } }),
					},
					page: { common: { section: "Inbox" } },
				},
				{ data: false },
			);

			expect((await client.load("/inbox"))!.payload.common).toEqual({
				section: "Inbox",
			});
		});

		test("a load's value wins over its own level's `common` export", async () => {
			const { client } = made(
				{
					page: {
						common: { section: "Inbox" },
						load: () => loaded({}, { common: { section: "Unread" } }),
					},
				},
				{ data: false },
			);

			expect((await client.load("/inbox"))!.payload.common).toEqual({
				section: "Unread",
			});
		});

		test("is merged with what the server's loads set, level by level", async () => {
			// The server's load of the page set `section`, and that of the
			// layout set `tone` and `user`.
			const answer = (): PagePayload => ({
				...SERVER,
				common: { section: "Inbox", tone: "plain", user: "ada" },
				setAt: { section: 1, tone: 0, user: 0 },
			});
			const { client } = made(
				{
					layout: {
						// Outside the server's `section`, and at the level of its
						// `tone`.
						clientLoad: () =>
							loaded({}, { common: { section: "Mail", tone: "loud" } }),
					},
					page: {},
				},
				{ answer },
			);

			expect((await client.load("/inbox"))!.payload.common).toEqual({
				section: "Inbox",
				tone: "loud",
				user: "ada",
			});
		});

		test("a `clientLoad` sets a value once the server's page was taken over, and again when the data is asked for again", async () => {
			let section = "Unread";
			// What the server says for the document, and for its data again.
			const document: PagePayload = {
				...SERVER,
				common: { section: "Home" },
			};
			const { client } = made(
				{
					layout: { common: { section: "Home" } },
					page: {
						clientLoad: () =>
							section ? loaded({}, { common: { section } }) : {},
					},
				},
				{ answer: () => document },
			);

			const adopted = (await client.adopt(
				document,
				ORIGIN + "/inbox",
			)) as Shown;
			client.show(adopted);
			expect(adopted.payload.common).toEqual({ section: "Home" });

			await client.complete();
			expect(client.current()!.payload.common).toEqual({ section: "Unread" });

			// What the load no longer sets is the default again.
			section = "";
			expect(await client.refetch()).toEqual({ ok: true });
			expect(client.current()!.payload.common).toEqual({ section: "Home" });
		});

		test("a level that is not shown sets nothing", async () => {
			const { client } = made(
				{
					layout: {
						common: { section: "Home" },
						clientLoad: () => refused(403, "Not yours"),
					},
					page: {
						clientLoad: () => loaded({}, { common: { section: "Inbox" } }),
					},
				},
				{ data: false },
			);

			expect((await client.load("/inbox"))!.payload).toMatchObject({
				common: { section: "Home" },
				failure: { level: 0, status: 403 },
			});
		});

		test("the same payload when no load set a value", async () => {
			const { client } = made({
				page: { clientLoad: (c: ClientLoadContext) => c.served },
			});

			const adopted = (await client.adopt(SERVER, ORIGIN + "/inbox")) as Shown;
			client.show(adopted);
			await client.complete();
			expect(client.current()!.payload).toBe(SERVER);
		});
	});
});

describe("a slash at the end of a page's path", () => {
	const redirecting = (headers?: Record<string, string>) =>
		client(headers, { trailingSlash: "redirect" });
	const address = (made: ReturnType<typeof client>["client"], path: string) =>
		made.addressOf(new URL(ORIGIN + path)).href.slice(ORIGIN.length);

	test.each([
		["/admin/acme/", "/admin/acme"],
		["/admin/acme//?tab=1#top", "/admin/acme?tab=1#top"],
		["/admin/a%2F/", "/admin/a%2F"],
		["//", "/"],
		["/", "/"],
		["/admin/acme", "/admin/acme"],
		["/nothing/here/", "/nothing/here"],
		// Another host, where the server would write it.
		["//evil.test/", "//evil.test/"],
	])("with a redirect, %s is at %s", (path, expected) => {
		expect(address(redirecting().client, path)).toBe(expected);
	});

	test("without one, and on another origin, a URL is as it is", () => {
		const url = "/admin/acme/";
		expect(address(client().client, url)).toBe(url);
		expect(
			address(client({}, { trailingSlash: "canonical" }).client, url),
		).toBe(url);
		const other = new URL("https://other.test/admin/acme/");
		expect(redirecting().client.addressOf(other)).toBe(other);
	});

	test("a page is loaded, begun and adopted at the URL without it", async () => {
		const { client: made } = redirecting(ADA);
		expect((await made.load("/admin/acme/?tab=1"))!.url).toBe(
			ORIGIN + "/admin/acme?tab=1",
		);
		expect(await made.begin(ORIGIN + "/admin/acme/")).toMatchObject({
			url: ORIGIN + "/admin/acme",
		});
		const { payload } = await served("/admin/acme", ADA);
		const adopted = (await made.adopt(
			payload,
			ORIGIN + "/admin/acme/#part",
		)) as Shown;
		expect(adopted.url).toBe(ORIGIN + "/admin/acme#part");
	});

	test("a catch-all's parameter does not have it, on either side", async () => {
		for (const path of ["/nothing/here", "/nothing/here/", "/nothing/here//"]) {
			const expected = { rest: "/nothing/here" };
			expect((await served(path)).payload.params).toEqual(expected);
			expect(find("GET", path)).toMatchObject({ params: expected });
			const shown = await client().client.load(path);
			expect(shown!.payload.params).toEqual(expected);
		}
	});

	test("what was asked for early with the slash is used without it", async () => {
		const { client: made, asked } = redirecting(ADA);
		made.prefetch("/admin/acme/", true);
		await made.load("/admin/acme");
		expect(asked).toEqual([dataOf("/admin/acme")]);
	});
});

describe("the plugins' hooks for the browser", () => {
	test("are what the browser's generated routes export, and `start()` throws when the entry does not pass them on", async () => {
		// The fixture has a plugin with hooks for the browser.
		expect(hooks).toHaveLength(1);
		await expect(
			start({ routes, find, renderer: {} as never }),
		).rejects.toThrow(
			"Plugins have hooks for the browser, and `start()` was not given them. Pass `hooks` from the browser's generated routes: `start({ routes, find, renderer, hooks })`",
		);
	});
});

// What a load or a before-load of the browser sends on, as a route of the
// server does: to the next page at the path, or to another path.
describe("a page that declines or rewrites in the browser", () => {
	const PATTERNS = ["/things/{id}", "/new", "{+rest}", "/things/{id}/more"];
	const [THING, NEW, REST] = [0, 1, 2];

	function made(
		pages: {
			thing?: LevelModule;
			fresh?: LevelModule;
			rest?: LevelModule;
			layout?: LevelModule;
		},
		options: {
			// Which pages have something on the server, and what it answers.
			data?: Partial<Record<number, ClientRoute["data"]>>;
			answer?: (url: string) => unknown;
			find?: Find;
		} = {},
	) {
		const asked: string[] = [];
		const reported: unknown[] = [];
		const reloaded: string[] = [];
		const modules = [pages.thing ?? {}, pages.fresh ?? {}, pages.rest ?? {}];
		const first = nextMatch(PATTERNS);
		const made = createClient({
			routes: PATTERNS.map((pattern, index) => ({
				pattern,
				layouts:
					index === THING && pages.layout
						? [() => Promise.resolve(pages.layout!)]
						: [],
				page: () => Promise.resolve(modules[index] ?? {}),
				data: options.data?.[index] ?? false,
			})),
			// The first page alone, as the generated finder knows it.
			find: options.find ?? ((_method, path) => first(path, new Set())),
			origin: ORIGIN,
			buildId: "dev",
			reload: (url) => void reloaded.push(url),
			report: (error) => void reported.push(error),
			fetch: (url) => {
				asked.push(url);
				const value = options.answer?.(url);
				return Promise.resolve(
					value === undefined
						? new Response("<h1>Not here</h1>", { status: 404 })
						: new Response(stringify(value)),
				);
			},
		});

		return { client: made, asked, reported, reloaded };
	}

	const payload = (
		route: number,
		params: Record<string, string>,
		data: object[],
	): PagePayload => ({ pages: "dev", route, params, data, common: {} });

	test("a load that declines leaves the page to the next one at the path, at the same address", async () => {
		const given: ClientLoadContext[] = [];
		const { client, asked, reloaded } = made({
			thing: { clientLoad: () => NO_MATCH },
			rest: {
				clientLoad(context: ClientLoadContext) {
					given.push(context);
					return { missing: context.params.rest };
				},
			},
		});

		const shown = (await client.load("/things/7?color=red"))!;
		expect(shown.url).toBe(ORIGIN + "/things/7?color=red");
		expect(shown.payload.route).toBe(REST);
		expect(shown.payload.params).toEqual({ rest: "/things/7" });
		expect(shown.payload.data).toEqual([{ missing: "/things/7" }]);
		// Where it was found, for when its data is asked for again.
		expect(shown.place).toEqual({ path: "/things/7", declined: [THING] });
		// The same path: nothing to say of the URL that it is rendered for.
		expect(shown.payload.rendered).toBeUndefined();
		expect(given[0]!.url.href).toBe(ORIGIN + "/things/7?color=red");
		expect(asked).toEqual([]);
		expect(reloaded).toEqual([]);
	});

	test("a load of both sides and a before-load decline as well, and a before-load before the server is asked", async () => {
		const both = made({
			thing: { load: () => NO_MATCH },
			rest: { load: () => ({ missing: true }) },
		});
		const loaded = (await both.client.load("/things/7"))!;
		expect(loaded.payload.route).toBe(REST);
		expect(loaded.payload.data).toEqual([{ missing: true }]);

		for (const name of ["clientBeforeLoad", "beforeLoad"]) {
			const before = made(
				{ thing: {}, layout: { [name]: () => NO_MATCH } },
				{
					data: { [THING]: "waits" },
					answer: () => payload(THING, { id: "7" }, [{}, {}]),
				},
			);
			const guarded = (await before.client.load("/things/7"))!;
			expect(guarded.payload.route).toBe(REST);
			expect(before.asked).toEqual([]);
		}

		// One of both sides rewrites too.
		const rewritten = made({
			thing: {},
			layout: { beforeLoad: () => rewrite("/new") },
			fresh: { load: () => ({ fresh: true }) },
		});
		const shown = (await rewritten.client.load("/things/7"))!;
		expect(shown.payload.route).toBe(NEW);
		expect(shown.payload.rendered).toBe("/new");
	});

	test("a rewrite shows the page of another path at the same address, with the URL that it is rendered for", async () => {
		const given: LoadContext[] = [];
		const { client, asked } = made({
			thing: {
				load: (c: LoadContext<{ id: string }>) =>
					c.params.id === "7" ? rewrite("/new") : {},
			},
			fresh: {
				load(c: LoadContext) {
					given.push(c);
					return { fresh: true };
				},
			},
		});

		const shown = (await client.load("/things/7?color=red#top"))!;
		expect(shown.url).toBe(ORIGIN + "/things/7?color=red#top");
		expect(shown.payload.route).toBe(NEW);
		expect(shown.payload.data).toEqual([{ fresh: true }]);
		expect(shown.payload.rendered).toBe("/new?color=red");
		expect(shown.place).toEqual({ path: "/new", declined: [] });
		// The load of the other page has the address, as on the server.
		expect(given[0]!.url.href).toBe(ORIGIN + "/things/7?color=red#top");
		expect(given[0]!.params).toEqual({});
		expect(asked).toEqual([]);
	});

	test("the server is asked for the data of the page that the lookup went on to, and told which pages declined", async () => {
		const { client, asked } = made(
			{
				thing: {
					load: (c: LoadContext<{ id: string }>) =>
						c.params.id === "7"
							? NO_MATCH
							: c.params.id === "8"
								? rewrite("/new")
								: {},
				},
			},
			{
				data: { [THING]: true, [NEW]: true, [REST]: true },
				answer: (url) =>
					url.startsWith("/_app/data/new/")
						? payload(NEW, {}, [{ fresh: "server" }])
						: url.includes("_declined=0")
							? payload(REST, { rest: "/things/7" }, [{ missing: "server" }])
							: payload(THING, { id: "7" }, [{}]),
			},
		);

		const declined = (await client.load("/things/7?color=red"))!;
		expect(declined.payload.route).toBe(REST);
		expect(declined.payload.data).toEqual([{ missing: "server" }]);
		expect(asked).toEqual([
			// For the page that the browser found, before its load declined.
			"/_app/data/things/7/data.json?color=red",
			"/_app/data/things/7/data.json?color=red&_declined=0",
		]);

		asked.length = 0;
		const rewritten = (await client.load("/things/8"))!;
		expect(rewritten.payload.route).toBe(NEW);
		expect(rewritten.payload.data).toEqual([{ fresh: "server" }]);
		// The server was asked for that page itself, and rewrote nothing.
		expect(rewritten.payload.rendered).toBe("/new");
		expect(asked).toEqual([
			"/_app/data/things/8/data.json",
			"/_app/data/new/data.json",
		]);

		// Asked for again from where the page was found.
		asked.length = 0;
		client.show(declined);
		expect(await client.refetch()).toEqual({ ok: true });
		expect(asked).toEqual([
			"/_app/data/things/7/data.json?color=red&_declined=0",
		]);
		expect(client.current()!.place).toEqual(declined.place);

		asked.length = 0;
		client.show(rewritten);
		expect(await client.refetch()).toEqual({ ok: true });
		expect(asked).toEqual(["/_app/data/new/data.json"]);
		expect(client.current()!.payload.rendered).toBe("/new");
	});

	test("where no page is left, or a rewrite leads nowhere, the plain boundary is shown with a 404, without a document", async () => {
		const { client, reloaded, asked } = made({
			thing: {
				load: (c: LoadContext<{ id: string }>) =>
					c.params.id === "7" ? NO_MATCH : rewrite("/not/a/page"),
			},
			rest: { load: () => NO_MATCH },
		});

		for (const path of ["/things/7", "/things/8"]) {
			const shown = (await client.load(path))!;
			expect(shown.url).toBe(ORIGIN + path);
			expect(shown.layouts).toEqual([]);
			expect(shown.payload.failure).toEqual({
				level: -1,
				status: 404,
				data: undefined,
			});
		}

		// The server would send the page that declined again.
		expect(reloaded).toEqual([]);
		expect(asked).toEqual([]);
	});

	test("a host that sends the data of the page that declined is not asked twice", async () => {
		// A host of files has one file for the path, whatever the request
		// names.
		const { client, asked, reloaded } = made(
			{ thing: { load: () => NO_MATCH } },
			{
				data: { [REST]: true },
				answer: () => payload(THING, { id: "7" }, [{}]),
			},
		);

		const shown = (await client.load("/things/7"))!;
		expect(shown.payload.failure).toMatchObject({ level: -1, status: 404 });
		expect(asked).toEqual(["/_app/data/things/7/data.json?_declined=0"]);
		expect(reloaded).toEqual([]);

		// Where nothing answers at all, the failure is no missing page.
		const offline = made(
			{ thing: { load: () => NO_MATCH } },
			{
				data: { [REST]: true },
				answer() {
					throw new TypeError("Failed to fetch");
				},
			},
		);
		expect(
			(await offline.client.load("/things/7"))!.payload.failure,
		).toMatchObject({ level: -1, status: 500 });
		expect(offline.reloaded).toEqual([]);
	});

	test("rewrites in a circle end with a failure that is reported", async () => {
		const { client, reported, reloaded } = made({
			thing: { load: () => rewrite("/new") },
			fresh: { load: () => rewrite("/things/7") },
		});

		const shown = (await client.load("/things/7"))!;
		expect(shown.payload.failure).toMatchObject({ level: -1, status: 500 });
		expect((reported[0] as Error).message).toBe(
			"The page at /things/7 was rewritten or declined more than 10 times in the browser, last at /new",
		);
		expect(reloaded).toEqual([]);
	});

	test("a redirect after it begins the lookup again", async () => {
		const { client } = made({
			thing: { load: () => NO_MATCH },
			rest: { load: () => redirect("/new") },
			fresh: { load: () => ({ fresh: true }) },
		});

		const shown = (await client.load("/things/7"))!;
		expect(shown.url).toBe(ORIGIN + "/new");
		expect(shown.payload.route).toBe(NEW);
		expect(shown.place).toBeUndefined();
		expect(shown.payload.rendered).toBeUndefined();
	});

	test("a load of the browser that declines after the server's page was taken over has the next page shown in its place", async () => {
		const { client } = made({
			thing: { clientLoad: () => NO_MATCH },
			rest: { clientLoad: () => ({ missing: true }) },
		});
		const shows: number[] = [];
		client.subscribe((shown) => void shows.push(shown.payload.route as number));

		await client.adopt(
			{ ...payload(THING, { id: "7" }, [{}]), rendered: "/things/7" },
			ORIGIN + "/things/7",
		);
		expect(await client.complete()).toBeUndefined();
		expect(shows).toEqual([THING, REST]);
		expect(client.current()!.url).toBe(ORIGIN + "/things/7");
		expect(client.current()!.place).toEqual({
			path: "/things/7",
			declined: [THING],
		});
	});

	test("a shell with the page's data whose load of the browser rewrites shows the other page at once", async () => {
		const { client } = made({
			thing: { clientLoad: () => rewrite("/new") },
			fresh: { clientLoad: () => ({ fresh: true }) },
		});

		const adopted = await client.adopt(
			{ ...payload(THING, { id: "7" }, [{}]), rendered: "/things/7" },
			ORIGIN + "/things/7",
			false,
		);
		expect("leave" in adopted).toBe(false);
		expect(client.current()!.payload.route).toBe(NEW);
		expect(client.current()!.payload.rendered).toBe("/new");
	});

	test("a page that declines when its data is asked for again leaves the place to the next one, or stays", async () => {
		let declines = false;
		const { client } = made({
			thing: { load: () => (declines ? NO_MATCH : { thing: true }) },
			rest: { load: () => ({ missing: true }) },
		});

		const shown = (await client.load("/things/7"))!;
		client.show(shown);
		declines = true;
		// Only data takes the place of data, for a page that stays.
		expect(await client.refetch(true)).toEqual({ ok: false, status: 200 });
		expect(client.current()).toBe(shown);

		expect(await client.refetch()).toBeUndefined();
		expect(client.current()!.payload.route).toBe(REST);
		expect(client.current()!.url).toBe(ORIGIN + "/things/7");
	});

	test("a form of the page that the lookup went on to is sent to where that page was found", async () => {
		const { client, asked } = made(
			{ thing: { load: () => NO_MATCH } },
			{
				data: { [REST]: true },
				answer: (url) => ({
					...payload(REST, { rest: "/things/7" }, [{ missing: true }]),
					...(url.includes("_action=") && {
						form: { id: "add", ok: true, data: undefined },
					}),
				}),
			},
		);

		client.show((await client.load("/things/7"))!);
		asked.length = 0;
		const sent = await client.submit("add", new FormData());
		expect(asked).toEqual([
			"/_app/data/things/7/data.json?_action=add&_declined=0",
		]);
		expect("shown" in sent && sent.shown.payload.route).toBe(REST);
		expect(client.current()!.place).toEqual({
			path: "/things/7",
			declined: [THING],
		});
	});

	test("a finder that can skip pages is asked for the next one, in the place of the matcher", async () => {
		const first = nextMatch(PATTERNS);
		const skipped: number[][] = [];
		const find: Find = (_method, path) => first(path, new Set());
		find.next = (path, declined) => {
			skipped.push([...declined]);
			// Its own rules: the page of another path.
			return path === "/things/7"
				? { found: true, data: NEW, params: {} }
				: { found: false };
		};
		const { client } = made(
			{
				thing: { load: () => NO_MATCH },
				fresh: { load: () => ({ fresh: true }) },
			},
			{ find },
		);

		const shown = (await client.load("/things/7"))!;
		expect(shown.payload.route).toBe(NEW);
		expect(skipped).toEqual([[THING]]);
	});
});
