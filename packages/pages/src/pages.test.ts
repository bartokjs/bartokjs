import {
	bartok,
	BartokResponse,
	chain,
	empty,
	errorMap,
	fail,
	json,
	NO_MATCH,
	rewrite,
	text,
	type BaseContext,
} from "bartokjs";
import { createFetchHandler } from "bartokjs/fetch";
import { trailingSlash } from "bartokjs/trailing-slash";
import { parse } from "devalue";
import { h } from "preact";
import { describe, expect, expectTypeOf, test } from "vitest";
import { loaded, redirect, refused, type DataOf } from "./outcome.ts";
import {
	dataPath,
	pagePathOf,
	entering,
	serverBefore,
	type ServerLoadContext,
	page,
	reserved,
	type CtxOf,
	type LayoutModule as AnyLayoutModule,
	type PageModule as AnyPageModule,
	type PageOptions as AnyPageOptions,
	type RenderOptionsOf,
} from "./pages.ts";
import type { BeforeLoadContext, LoadContext } from "./client.ts";
import type { NamedFailure, PagePayload } from "./payload.ts";
import { refusal, RefusalResponse } from "./refusal.ts";
import { useServices, type Component } from "@bartokjs/preact";
import { renderer } from "@bartokjs/preact/server";
import type { ServerRender } from "./plugin.ts";
import type { RenderOptions, ServerRenderer } from "./renderer.ts";

// The pages of these tests are Preact's. Each is given the renderer where
// the app is made.
type LayoutModule = AnyLayoutModule<Component>;
type PageModule = AnyPageModule<Component>;
type PageOptions = Omit<AnyPageOptions<Component>, "renderer">;

// An app of the pages, asked without a server. What was reported is kept.
function app(...pages: PageOptions[]) {
	const reported: unknown[] = [];
	let routes: any = bartok();
	for (const options of pages) {
		routes = routes.use(page({ renderer, ...options }));
	}
	const handle = createFetchHandler(
		routes.createHandler({
			onUnhandledError: (error: unknown) => void reported.push(error),
		}),
	);

	return {
		reported,
		ask: (path: string, headers?: Record<string, string>) =>
			handle(new Request("http://localhost" + path, { headers })),
	};
}

// What the block of data in a page has.
function embedded(document: string): any {
	const block =
		/<script id="bartok-pages-data" type="application\/json">(.*?)<\/script>/s.exec(
			document,
		);
	return parse(block![1]!);
}

const rootHooks: any = chain().derive("session", (ctx) => ({
	name: ctx.request.headers.get("x-user"),
}));

const root: LayoutModule = {
	default: (props) =>
		h(
			"div",
			{
				id: "root",
				"data-title": props.title,
				"data-keys": Object.keys(props).sort().join(","),
			},
			h("header", null, `year ${props.year}`),
			props.children,
		),
	common: { title: "My app", sidebar: true },
	serverHooks: rootHooks,
	serverBeforeLoad: ({ ctx }) => ({
		user: ctx.session.name ? { name: ctx.session.name as string } : null,
	}),
	serverLoad: () => ({ year: 2026 }),
};

const admin: LayoutModule = {
	default: (props) =>
		h(
			"section",
			{ id: "admin" },
			h("p", null, `as ${props.userName}`),
			props.children,
		),
	Boundary: ({ status, data }) =>
		h(
			"p",
			{ id: "admin-boundary" },
			`admin ${status} ${(data as { reason?: string } | undefined)?.reason}`,
		),
	serverBeforeLoad: ({ ctx, locals }) => {
		if (ctx.request.headers.get("x-go")) return redirect("/login");
		if (!locals.user) return refused(401, { reason: "login" });
		if (locals.user.name === "mallory") throw new Error("before-load");
		return { role: "admin" };
	},
	serverLoad: ({ locals }) => ({
		userName: `${locals.user.name}/${locals.role}`,
	}),
};

const userPage: PageModule = {
	default: (props) =>
		h(
			"main",
			null,
			`${props.person.name} for ${props.userName} in ${props.year}`,
		),
	serverLoad: ({ ctx }) => {
		if (ctx.params.id === "0") return NO_MATCH;
		if (ctx.params.id === "9") throw new Error("load");
		return loaded(
			{ person: { name: `user ${ctx.params.id}`, born: new Date(0) } },
			{ common: { title: `User ${ctx.params.id}` } },
		);
	},
};

// The chains, as the generator writes them. A call on a chain changes the
// chain, so a level goes on from a copy of the one outside it.
const h0: any = chain().use(rootHooks);
const c0: any = h0
	.fork()
	.beforeHandler(serverBefore(0, root.serverBeforeLoad!));
const c1: any = c0
	.fork()
	.beforeHandler(serverBefore(1, admin.serverBeforeLoad!));

const userRoute: PageOptions = {
	pattern: "/admin/users/{id}",
	layouts: [root, admin],
	page: () => Promise.resolve(userPage),
	chain: c1,
};

describe("a page with its layouts", () => {
	test("is rendered inside them, with the data of each level and of those outside it", async () => {
		const { ask, reported } = app(userRoute);
		const response = await ask("/admin/users/7", { "x-user": "ada" });
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe(
			"text/html;charset=UTF-8",
		);

		const document = await response.text();
		expect(document).toContain(
			`<!DOCTYPE html><html><head><meta charset="utf-8">` +
				`<meta name="viewport" content="width=device-width, initial-scale=1">` +
				`<meta name="bartok-pages-head-end" content=""></head><body>`,
		);
		expect(document).toContain("<header>year 2026</header>");
		expect(document).toContain("<p>as ada/admin</p>");
		expect(document).toContain("<main>user 7 for ada/admin in 2026</main>");
		// The common part: the page's, over what the layout said.
		expect(document).toContain('data-title="User 7"');
		// The root has its own data and the common part, and nothing of the
		// levels inside.
		expect(document).toContain('data-keys="children,sidebar,title,year"');
		expect(document).not.toContain("<script src");
		expect(reported).toEqual([]);
	});

	test("the data is in the page, and is what the data route answers with", async () => {
		const { ask } = app(userRoute);
		const envelope = {
			// The build, the page that was rendered (its pattern, when it is
			// given no other name) and the parameters of its path.
			pages: "dev",
			route: "/admin/users/{id}",
			params: { id: "7" },
			data: [
				{ year: 2026 },
				{ userName: "ada/admin" },
				{ person: { name: "user 7", born: new Date(0) } },
			],
			common: { title: "User 7", sidebar: true },
			// The level whose load set a value of the common data, for the
			// loads of the browser, which set values too. Nothing of a value
			// that is a level's default.
			setAt: { title: 2 },
		};

		const document = await (
			await ask("/admin/users/7", { "x-user": "ada" })
		).text();
		// A document also says which URL it was rendered for: it can be kept
		// as a file, and sent at another address.
		expect(embedded(document)).toEqual({
			...envelope,
			rendered: "/admin/users/7",
		});

		const response = await ask(dataPath("/admin/users/7"), { "x-user": "ada" });
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("application/json");
		const got = parse(await response.text());
		expect(got).toEqual(envelope);
		expect(got.data[2].person.born).toBeInstanceOf(Date);
	});

	test("a page without layouts or anything of the server has one route", async () => {
		const { ask } = app({
			pattern: "/about",
			page: {
				default: () => h("main", null, "About"),
				common: { title: "About" },
			},
			data: false,
		});

		const document = await (await ask("/about")).text();
		expect(document).toContain("<main>About</main>");
		expect(embedded(document)).toEqual({
			pages: "dev",
			route: "/about",
			params: {},
			rendered: "/about",
			data: [{}],
			common: { title: "About" },
		});
		expect((await ask(dataPath("/about"))).status).toBe(404);
	});

	test("a layout without a component is there for its data", async () => {
		const { ask } = app({
			pattern: "/plain",
			layouts: [
				{ serverLoad: () => ({ from: "layout" }), common: { title: "T" } },
			],
			page: {
				default: (props) => h("main", null, `${props.from} ${props.title}`),
			},
		});

		expect(await (await ask("/plain")).text()).toContain(
			"<main>layout T</main>",
		);
	});

	test("the path of the home page's data", async () => {
		const { ask } = app({
			pattern: "/",
			page: {
				default: () => h("main", null, "Home"),
				serverLoad: () => ({ a: 1 }),
			},
		});

		expect(dataPath("/")).toBe("/_app/data/data.json");
		// And back: the page that a request is for, whichever of the two
		// was asked for.
		for (const path of ["/", "/admin/users/7", "/a.json", "/_app/data"]) {
			expect(pagePathOf({ path })).toBe(path);
			expect(pagePathOf({ path: dataPath(path) })).toBe(path);
		}

		const response = await ask("/_app/data/data.json");
		expect(parse(await response.text())).toEqual({
			pages: "dev",
			route: "/",
			params: {},
			data: [{ a: 1 }],
			common: {},
		});
	});
});

describe("what a load and a before-load of the server are given", () => {
	// A folder with a hook and a before-load at each of two levels, and a
	// page with a load. Each function keeps what it was given.
	function levels() {
		const given: Record<string, ServerLoadContext<any, any, any>[]> = {};
		const keep = (name: string, c: ServerLoadContext<any, any, any>) =>
			void (given[name] ??= []).push(c);
		const outer: LayoutModule = {
			default: (props) => h("div", null, props.children),
			serverBeforeLoad(c) {
				keep("outer before", c);
				return { db: "main", user: "ada" };
			},
			serverLoad(c) {
				keep("outer load", c);
				return {};
			},
		};
		const inner: LayoutModule = {
			default: (props) => h("section", null, props.children),
			serverBeforeLoad(c) {
				keep("inner before", c);
				return { db: "tenant", tenant: c.params.org };
			},
			serverLoad(c) {
				keep("inner load", c);
				return {};
			},
		};
		const options: PageOptions = {
			pattern: "/orgs/{org}",
			layouts: [outer, inner],
			page: {
				default: () => h("main", null, "Org"),
				serverLoad(c) {
					keep("page load", c);
					return {};
				},
			},
			chain: chain<BaseContext>()
				.derive("who", () => "visitor")
				.beforeHandler(serverBefore(0, outer.serverBeforeLoad!))
				.beforeHandler(entering(1))
				.refine("who", () => "member")
				.beforeHandler(serverBefore(1, inner.serverBeforeLoad!)),
		};
		return { given, options };
	}

	test("the request's context, and beside it the page's parameters, its URL, and what the before-loads returned", async () => {
		const { given, options } = levels();
		const { ask } = app(options);

		expect((await ask("/orgs/acme?tab=people")).status).toBe(200);
		for (const [name, [c]] of Object.entries(given)) {
			expect(Object.keys(c!), name).toEqual([
				"ctx",
				"params",
				"url",
				"signal",
				"fetch",
				"services",
				"locals",
			]);
			expect(c!.params, name).toEqual({ org: "acme" });
			expect(c!.params, name).toBe(c!.ctx.params);
			expect(c!.url.href, name).toBe("http://localhost/orgs/acme?tab=people");
			// One URL for a function, which is its own to change.
			expect(c!.url, name).toBe(c!.url);
			expect(c!.signal, name).toBe(c!.ctx.request.abortSignal);
			expect(c!.ctx.request.path, name).toBe("/orgs/acme");
			// What a before-load returns is no part of the context.
			expect("locals" in c!.ctx, name).toBe(false);
		}

		expect(given["outer load"]![0]!.url).not.toBe(given["page load"]![0]!.url);
	});

	test("what a before-load returned is for the before-loads further in and for the loads from its level inward, and a load outside is given none of it", async () => {
		const { given, options } = levels();
		const { ask } = app(options);

		await ask("/orgs/acme");
		expect(given["outer before"]![0]!.locals).toEqual({});
		expect(given["inner before"]![0]!.locals).toEqual({
			db: "main",
			user: "ada",
		});
		// Not what the level further in said for the same key, or beside it.
		expect(given["outer load"]![0]!.locals).toEqual({
			db: "main",
			user: "ada",
		});
		const inside = { db: "tenant", user: "ada", tenant: "acme" };
		expect(given["inner load"]![0]!.locals).toEqual(inside);
		expect(given["page load"]![0]!.locals).toEqual(inside);
	});

	test("the URL of a request for the page's data is the page's, without what the browser's client adds", async () => {
		const { given, options } = levels();
		const { ask } = app(options);

		const response = await ask(
			dataPath("/orgs/acme") + "?tab=people&_declined=7",
		);
		expect(response.status).toBe(200);
		for (const [name, [c]] of Object.entries(given)) {
			expect(c!.url.href, name).toBe("http://localhost/orgs/acme?tab=people");
			expect(c!.params, name).toEqual({ org: "acme" });
		}

		expect(Object.keys(given)).toEqual([
			"outer before",
			"inner before",
			"outer load",
			"inner load",
			"page load",
		]);
	});

	test("after a rewrite, the URL is still the one that the browser requested", async () => {
		const seen: string[] = [];
		const { ask } = app(
			{
				pattern: "/old/{id}",
				page: {
					default: () => null,
					serverLoad: ({ params }) => rewrite(`/new/${params.id}`),
				},
			},
			{
				pattern: "/new/{id}",
				page: {
					default: () => h("main", null, "New"),
					serverLoad: ({ url, params }) =>
						void seen.push(`${url.pathname} ${params.id}`),
				},
			},
		);

		await ask("/old/7");
		await ask(dataPath("/old/7"));
		expect(seen).toEqual(["/old/7 7", "/old/7 7"]);
	});

	test("the page that answers after another declined or rewrote is given nothing of that page's before-loads", async () => {
		const { options } = levels();
		const seen: unknown[] = [];
		const { ask } = app(
			{
				...options,
				page: {
					default: () => null,
					serverLoad: ({ params }) =>
						params.org === "moved" ? rewrite("/teams/moved") : NO_MATCH,
				},
			},
			{
				// The page's own level is where the first page's inner layout
				// was.
				pattern: "/orgs/{name}",
				layouts: [{ default: (props) => h("div", null, props.children) }],
				page: {
					default: () => h("main", null, "Next"),
					serverLoad: ({ locals }) => void seen.push(locals),
				},
			},
			{
				pattern: "/teams/{name}",
				page: {
					default: () => h("main", null, "Team"),
					serverLoad: ({ locals }) => void seen.push(locals),
				},
			},
		);

		expect(await (await ask("/orgs/acme")).text()).toContain("Next");
		expect(await (await ask("/orgs/moved")).text()).toContain("Team");
		await ask(dataPath("/orgs/acme"));
		await ask(dataPath("/orgs/moved"));
		expect(seen).toEqual([{}, {}, {}, {}]);
	});

	test("`fetch` asks the app itself for the visitor, and reads an address against the page's, for a document and for the page's data", async () => {
		const got: Record<string, string[]> = {};
		const ask =
			(name: string) =>
			async ({ fetch }: Pick<ServerLoadContext, "fetch">) => {
				const who = await fetch("/api/who");
				// Without a slash at its start: beside the page.
				const notes = await fetch("notes.txt?of=it");
				(got[name] ??= []).push(
					`${await who.text()}, ${notes.status} ${await notes.text()}`,
				);
				return {};
			};
		const layout: LayoutModule = {
			default: (props) => h("div", null, props.children),
			serverBeforeLoad: ask("serverBeforeLoad"),
			serverLoad: ask("serverLoad"),
		};
		const inner: LayoutModule = {
			default: (props) => h("div", null, props.children),
			beforeLoad: ask("beforeLoad"),
		};
		const handle = createFetchHandler(
			bartok()
				.get("/api/who", (ctx) =>
					text(ctx.request.headers.get("cookie") ?? "nobody"),
				)
				.get("/orgs/{org}/notes.txt", (ctx) =>
					text(`notes of ${ctx.params.org} ${ctx.request.queryString}`),
				)
				.use(
					page({
						renderer,
						pattern: "/orgs/{org}/about",
						layouts: [layout, inner],
						page: {
							default: () => h("main", null, "About"),
							load: ask("load"),
						},
						chain: chain<BaseContext>().beforeHandler(
							serverBefore(0, layout.serverBeforeLoad!),
						),
					}),
				)
				.createHandler(),
		);
		const headers = { cookie: "user=ada" };

		const answer = "user=ada, 200 notes of acme ?of=it";
		const document = await handle(
			new Request("http://localhost/orgs/acme/about", { headers }),
		);
		expect(document.status).toBe(200);
		expect(got).toEqual({
			serverBeforeLoad: [answer],
			beforeLoad: [answer],
			serverLoad: [answer],
			load: [answer],
		});

		// The browser runs the two of both sides itself, for a navigation.
		await handle(
			new Request("http://localhost" + dataPath("/orgs/acme/about"), {
				headers,
			}),
		);
		expect(got).toEqual({
			serverBeforeLoad: [answer, answer],
			beforeLoad: [answer],
			serverLoad: [answer, answer],
			load: [answer],
		});
	});

	test("an inner level's hook that changes a key of the context changes it for the loads outside too: the context is one object for a request", async () => {
		const { given, options } = levels();
		const { ask } = app(options);

		await ask("/orgs/acme");
		expect(given["outer before"]![0]!.ctx.who).toBe("member");
		expect(given["outer load"]![0]!.ctx.who).toBe("member");
	});
});

describe("the services of a request", () => {
	// Two factories, a plugin's and then the app's, which count what they
	// made, and a page whose functions and component keep what they were
	// given.
	function serviced() {
		const made: string[] = [];
		const seen: Record<string, object> = {};
		const keep =
			(name: string) =>
			({ services }: { services: object }) => {
				seen[name] = services;
				return {};
			};
		const layout: LayoutModule = {
			default: (props) => h("div", null, props.children),
			serverBeforeLoad: keep("serverBeforeLoad"),
			serverLoad: keep("serverLoad"),
			beforeLoad: keep("beforeLoad"),
		};
		const options: PageOptions = {
			pattern: "/orgs/{org}",
			layouts: [layout],
			page: {
				default: function Serviced() {
					const services = useServices<{ db: string; cache: string }>();
					seen.component = services;
					return h("main", null, `${services.db}, ${services.cache}`);
				},
				load: keep("load"),
			},
			chain: chain<BaseContext>()
				.derive("tenant", (ctx) => ctx.request.headers.get("x-tenant"))
				.beforeHandler(serverBefore(0, layout.serverBeforeLoad!)),
			services: [
				(ctx) => {
					made.push(`plugin for ${ctx.tenant}`);
					return { db: "the plugin's", cache: `cache of ${ctx.tenant}` };
				},
				(ctx) => {
					made.push(`app for ${ctx.tenant}`);
					// In the place of the plugin's.
					return { db: `db of ${ctx.params.org}` };
				},
			],
			render: [
				(_ctx, info) => {
					if (_ctx.request.headers.has("x-plugged")) {
						seen.render = info.services;
					}
				},
			],
		};
		return { made, seen, options };
	}

	test("are made once for a request, of every factory in its order, and are the same for every function and for the page's components", async () => {
		const { made, seen, options } = serviced();
		const { ask } = app(options);

		const response = await ask("/orgs/acme", {
			"x-tenant": "t1",
			"x-plugged": "1",
		});
		expect(await response.text()).toContain(
			"<main>db of acme, cache of t1</main>",
		);
		expect(made).toEqual(["plugin for t1", "app for t1"]);
		expect(Object.keys(seen).sort()).toEqual([
			"beforeLoad",
			"component",
			"load",
			"render",
			"serverBeforeLoad",
			"serverLoad",
		]);
		for (const [name, services] of Object.entries(seen)) {
			expect(services, name).toBe(seen.serverLoad);
		}

		// Another request has its own.
		const first = seen.serverLoad;
		await ask(dataPath("/orgs/acme"), { "x-tenant": "t2" });
		expect(made).toEqual([
			"plugin for t1",
			"app for t1",
			"plugin for t2",
			"app for t2",
		]);
		expect(seen.serverLoad).not.toBe(first);
		expect(seen.serverLoad).toEqual({ db: "db of acme", cache: "cache of t2" });
	});

	test("are not made for a request that reads none", async () => {
		const { made, options } = serviced();
		const { ask } = app({
			...options,
			layouts: [],
			chain: undefined,
			page: {
				default: () => h("main", null, "Plain"),
				serverLoad: ({ params }) => ({ org: params.org }),
			},
		});

		expect(await (await ask("/orgs/acme")).text()).toContain("Plain");
		expect(made).toEqual([]);
	});

	test("are the same for the page that answers after another declined", async () => {
		const { made, options } = serviced();
		const seen: object[] = [];
		const { ask } = app(
			{
				...options,
				layouts: [],
				chain: undefined,
				page: {
					default: () => null,
					serverLoad({ services }) {
						seen.push(services);
						return NO_MATCH;
					},
				},
			},
			{
				pattern: "/orgs/{name}",
				services: options.services,
				page: {
					default: () => h("main", null, "Next"),
					serverLoad: ({ services }) => void seen.push(services),
				},
			},
		);

		expect(await (await ask("/orgs/acme")).text()).toContain("Next");
		expect(seen).toHaveLength(2);
		expect(seen[1]).toBe(seen[0]);
		expect(made).toHaveLength(2);
	});

	test("are an empty object for an app without any", async () => {
		const seen: object[] = [];
		const { ask } = app({
			pattern: "/plain",
			page: {
				default: function Plain() {
					seen.push(useServices());
					return h("main", null, "Plain");
				},
				serverLoad: ({ services }) => void seen.push(services),
			},
		});

		await ask("/plain");
		expect(seen).toEqual([{}, {}]);
	});
});

describe("a before-load that does not go on", () => {
	test("a redirect is a redirect for the page, and is said in the body of the data", async () => {
		const { ask } = app(userRoute);
		const headers = { "x-user": "ada", "x-go": "1" };

		const response = await ask("/admin/users/7", headers);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe("/login");

		const data = await ask(dataPath("/admin/users/7"), headers);
		expect(data.status).toBe(200);
		expect(parse(await data.text())).toEqual({
			pages: "dev",
			redirect: "/login",
			status: 302,
		});
	});

	test("a refusal shows the level's boundary in its place, inside the layouts outside it", async () => {
		const { ask, reported } = app(userRoute);

		const response = await ask("/admin/users/7");
		expect(response.status).toBe(401);
		const document = await response.text();
		expect(document).toContain("<header>year 2026</header>");
		expect(document).toContain('<p id="admin-boundary">admin 401 login</p>');
		expect(document).not.toContain('<section id="admin">');
		expect(document).not.toContain("<main>");
		// Nothing was set from below, so the common part is as declared.
		expect(document).toContain('data-title="My app"');

		const data = await ask(dataPath("/admin/users/7"));
		expect(data.status).toBe(401);
		expect(parse(await data.text())).toEqual({
			pages: "dev",
			route: "/admin/users/{id}",
			params: { id: "7" },
			data: [{ year: 2026 }],
			common: { title: "My app", sidebar: true },
			failure: { level: 1, status: 401, data: { reason: "login" } },
		});
		expect(reported).toEqual([]);
	});

	test("what it throws is a 500 in the same place, and is reported", async () => {
		const { ask, reported } = app(userRoute);

		const response = await ask("/admin/users/7", { "x-user": "mallory" });
		expect(response.status).toBe(500);
		const document = await response.text();
		expect(document).toContain("<header>year 2026</header>");
		expect(document).toContain(
			'<p id="admin-boundary">admin 500 undefined</p>',
		);
		expect(document).not.toContain("before-load");
		expect(reported).toEqual([new Error("before-load")]);
	});

	test("it can decline and rewrite, as a hook of Bartok can", async () => {
		const { ask } = app(
			{
				pattern: "/old",
				page: { default: () => h("main", null, "Old") },
				chain: chain().beforeHandler(
					serverBefore(0, ({ ctx }) =>
						ctx.request.headers.get("x-rewrite") ? rewrite("/new") : NO_MATCH,
					),
				),
			},
			{ pattern: "/new", page: { default: () => h("main", null, "New") } },
			{
				pattern: "{+rest}",
				page: {
					default: () => h("main", null, "Nothing here"),
					serverLoad: () => loaded({}, { status: 404 }),
				},
			},
		);

		const rewritten = await ask("/old", { "x-rewrite": "1" });
		expect(await rewritten.text()).toContain("<main>New</main>");

		const declined = await ask("/old");
		expect(declined.status).toBe(404);
		expect(await declined.text()).toContain("<main>Nothing here</main>");

		// Asked for its data, the page that answers gives its own, and says
		// which page it is: the browser asked for another.
		const data = await ask(dataPath("/old"), { "x-rewrite": "1" });
		expect(data.status).toBe(200);
		expect(parse(await data.text())).toMatchObject({
			route: "/new",
			data: [{}],
		});

		const declinedData = await ask(dataPath("/old"));
		expect(declinedData.status).toBe(404);
		expect(parse(await declinedData.text())).toMatchObject({
			route: "{+rest}",
			params: { rest: "/old" },
		});
	});

	test("a load that rewrites gives the other page's data to a data request", async () => {
		const { ask } = app(
			{
				pattern: "/old/{id}",
				id: 0,
				page: {
					default: () => h("main", null, "Old"),
					serverLoad: ({ ctx }) => rewrite(`/new/${ctx.params.id}`),
				},
			},
			{
				pattern: "/new/{id}",
				id: 1,
				page: {
					default: (props) => h("main", null, `New ${props.id}`),
					serverLoad: ({ ctx }) => ({ id: ctx.params.id }),
				},
			},
		);

		expect(await (await ask("/old/7")).text()).toContain("<main>New 7</main>");
		expect(parse(await (await ask(dataPath("/old/7"))).text())).toEqual({
			pages: "dev",
			route: 1,
			params: { id: "7" },
			// The browser asked for another page's data.
			rendered: "/new/7",
			data: [{ id: "7" }],
			common: {},
		});
	});

	test("what one returns is for its own level and the levels further in: a load outside has none of it, and what the first one returned is not changed", async () => {
		const shared = { a: 1 };
		const { ask } = app({
			pattern: "/",
			page: {
				default: (props) =>
					h(
						"main",
						null,
						`${Object.entries(props.outside).join(" ")} | ${Object.entries(props.seen).join(" ")}`,
					),
				serverLoad: ({ locals }) => ({ seen: locals }),
			},
			layouts: [{ serverLoad: ({ locals }) => ({ outside: locals }) }, {}],
			chain: chain()
				.beforeHandler(serverBefore(0, () => shared))
				.beforeHandler(
					serverBefore(1, ({ locals }: { locals: { a: number } }) => ({
						b: locals.a + 1,
					})),
				),
		});

		expect(await (await ask("/")).text()).toContain(
			"<main>a,1 | a,1 b,2</main>",
		);
		expect(shared).toEqual({ a: 1 });
	});
});

describe("a hook of a level that throws", () => {
	const guarded: LayoutModule = {
		default: (props) => h("section", { id: "guarded" }, props.children),
		Boundary: ({ status }) =>
			h("p", { id: "guarded-boundary" }, `guarded ${status}`),
		serverHooks: chain().beforeHandler((ctx) => {
			if (ctx.request.headers.get("x-break")) throw new Error("hook");
		}),
	};

	const route: PageOptions = {
		pattern: "/guarded",
		layouts: [root, guarded],
		page: { default: () => h("main", null, "In") },
		chain: c0.fork().beforeHandler(entering(1)).use(guarded.serverHooks),
	};

	test("is that level's failure", async () => {
		const { ask, reported } = app(route);
		expect(await (await ask("/guarded")).text()).toContain(
			'<section id="guarded"><main>In</main></section>',
		);

		const response = await ask("/guarded", { "x-break": "1" });
		expect(response.status).toBe(500);
		const document = await response.text();
		expect(document).toContain("<header>year 2026</header>");
		expect(document).toContain('<p id="guarded-boundary">guarded 500</p>');
		expect(document).not.toContain('<section id="guarded">');
		expect(reported).toEqual([new Error("hook")]);
	});
});

describe("a component that throws while it is rendered", () => {
	// Each level is told by its data whether to throw: `x-throw` names who.
	const told = ({ ctx }: any) => ({
		throwing: (ctx.request.headers.get("x-throw") as string | null) ?? "",
	});
	const unless = (throwing: string, name: string) => {
		if (throwing.split(",").includes(name)) throw new Error(name);
	};

	const outer: LayoutModule = {
		default: (props) => {
			unless(props.throwing, "outer");
			return h("div", { id: "outer" }, props.children);
		},
		serverLoad: told,
	};

	const inner: LayoutModule = {
		default: (props) => {
			unless(props.throwing, "inner");
			// After what is inside it, as a footer is.
			return h(
				"section",
				{ id: "inner" },
				props.children,
				h(() => {
					unless(props.throwing, "footer");
					return h("footer", null);
				}, null),
			);
		},
		Boundary: ({ status, data, error }: any) =>
			h(
				"p",
				{ id: "inner-boundary" },
				`inner ${status} ${String(data)} ${String(error)}`,
			),
		boundaryHead: { title: "Inner failed" },
		common: { title: "Inner", section: "inner" },
		serverLoad: () => loaded({}, { headers: { "x-inner": "1" } }),
	};

	const own: PageModule = {
		default: (props) => {
			unless(props.throwing, "page");
			return h("main", null, "In");
		},
		Boundary: (props: any) => {
			// It has no data of its level: the header is asked through a
			// thing of the test's.
			unless(boundaryThrows.value, "page-boundary");
			return h("p", { id: "page-boundary" }, `page ${props.status}`);
		},
		boundaryHead: { title: "Page failed" },
		head: { title: "The page" },
		serverLoad: () =>
			loaded(
				{ secret: "of the page" },
				{
					status: 201,
					headers: { "cache-control": "public" },
					common: { title: "Page" },
				},
			),
	};
	const boundaryThrows = { value: "" };

	const route: PageOptions = {
		pattern: "/deep",
		layouts: [outer, inner],
		page: own,
	};

	test("is nothing to a page that does not throw", async () => {
		const { ask, reported } = app(route);
		const response = await ask("/deep");
		expect(response.status).toBe(201);
		expect(response.headers.get("cache-control")).toBe("public");
		expect(await response.text()).toContain(
			'<div id="outer"><section id="inner"><main>In</main><footer></footer></section></div>',
		);
		expect(reported).toEqual([]);
	});

	test("in a page, fails the page: its boundary inside the layouts, and nothing of the page is sent", async () => {
		const { ask, reported } = app(route);
		const response = await ask("/deep", { "x-throw": "page" });
		expect(response.status).toBe(500);
		// What the page's load said for the page is not said for this.
		expect(response.headers.get("cache-control")).toBeNull();
		expect(response.headers.get("x-inner")).toBe("1");

		const document = await response.text();
		expect(document).toContain(
			'<div id="outer"><section id="inner"><p id="page-boundary">page 500</p><footer></footer></section></div>',
		);
		expect(document).toContain("<title>Page failed</title>");
		expect(document).not.toContain("of the page");

		const payload = embedded(document);
		expect(payload.failure).toEqual({
			level: 2,
			status: 500,
			data: undefined,
		});
		expect(payload.data).toEqual([{ throwing: "page" }, {}]);
		expect(payload.common).toEqual({ title: "Inner", section: "inner" });
		// And nothing of the level that set it.
		expect(payload.setAt).toBeUndefined();
		// Said once, though it was thrown once only as well.
		expect(reported).toEqual([new Error("page")]);
	});

	test("in a layout, fails the layout: found by trying from the inside out", async () => {
		const { ask, reported } = app(route);
		const response = await ask("/deep", { "x-throw": "inner" });
		expect(response.status).toBe(500);
		expect(response.headers.get("x-inner")).toBeNull();

		const document = await response.text();
		// The boundary is given no error: what was thrown stays on the
		// server.
		expect(document).toContain(
			'<div id="outer"><p id="inner-boundary">inner 500 undefined undefined</p></div>',
		);
		expect(document).toContain("<title>Inner failed</title>");

		const payload = embedded(document);
		expect(payload.failure).toEqual({
			level: 1,
			status: 500,
			data: undefined,
		});
		expect(payload.data).toEqual([{ throwing: "inner" }]);
		expect(payload.common).toEqual({});
		// It threw twice, once with the page and once with the page's
		// boundary inside it, and is said once.
		expect(reported).toEqual([new Error("inner")]);
	});

	test("in a layout after what is inside it has been rendered, fails the layout all the same", async () => {
		const { ask } = app(route);
		const document = await (await ask("/deep", { "x-throw": "footer" })).text();
		expect(document).toContain(
			'<div id="outer"><p id="inner-boundary">inner 500 undefined undefined</p></div>',
		);
	});

	test("in a boundary, is passed to the next boundary outward", async () => {
		const { ask, reported } = app(route);
		boundaryThrows.value = "page-boundary";
		try {
			const response = await ask("/deep", { "x-throw": "page" });
			expect(response.status).toBe(500);
			expect(await response.text()).toContain(
				'<div id="outer"><p id="inner-boundary">inner 500 undefined undefined</p></div>',
			);
			// The first: what the boundary threw is not said.
			expect(reported).toEqual([new Error("page")]);
		} finally {
			boundaryThrows.value = "";
		}
	});

	test("in the outermost layout, leaves the renderer's own boundary and no layout", async () => {
		const { ask, reported } = app(route);
		const response = await ask("/deep", { "x-throw": "outer" });
		expect(response.status).toBe(500);
		const document = await response.text();
		expect(document).not.toContain('id="outer"');
		expect(document).not.toContain("-boundary");
		expect(embedded(document).failure).toEqual({
			level: 0,
			status: 500,
			data: undefined,
		});
		expect(embedded(document).data).toEqual([]);
		expect(reported).toEqual([new Error("outer")]);
	});

	test("is not asked for when a navigation asks for the page's data", async () => {
		const { ask, reported } = app(route);
		const response = await ask(dataPath("/deep"), { "x-throw": "page" });
		expect(response.status).toBe(201);
		expect(parse(await response.text()).failure).toBeUndefined();
		expect(reported).toEqual([]);
	});

	test("after a level was refused, fails what was shown for it", async () => {
		const { ask, reported } = app({
			pattern: "/refused",
			layouts: [
				outer,
				{
					...inner,
					serverLoad: () => refused(403, "no"),
					Boundary: () => {
						throw new Error("inner-boundary");
					},
				},
			],
			page: own,
		});

		const response = await ask("/refused");
		// No longer a refusal: something of the server's went wrong.
		expect(response.status).toBe(500);
		const document = await response.text();
		expect(document).not.toContain('id="outer"');
		expect(embedded(document).failure).toEqual({
			level: 0,
			status: 500,
			data: undefined,
		});
		expect(reported).toEqual([new Error("inner-boundary")]);
	});

	test("everywhere, is Bartok's to answer: the first and the last are said", async () => {
		const tries: string[] = [];
		const reported: unknown[] = [];
		const handle = createFetchHandler(
			bartok()
				.use(
					page({
						pattern: "/nothing",
						renderer: {
							Boundary: "Plain",
							render(parts: readonly { component: string }[]) {
								const names = parts.map((part) => part.component).join(">");
								tries.push(names);
								throw new Error(names);
							},
						},
						layouts: [{ default: "Root" }, { default: "Inner" }],
						page: { default: "Page" },
					}),
				)
				.createHandler({
					onUnhandledError: (error: unknown) => void reported.push(error),
				}),
		);

		const response = await handle(new Request("http://localhost/nothing"));
		expect(response.status).toBe(500);
		expect(tries).toEqual([
			"Root>Inner>Page",
			"Root>Inner>Plain",
			"Root>Plain",
			"Plain",
			"Plain",
		]);
		expect(reported).toEqual([
			new Error("Root>Inner>Page"),
			new Error("Plain"),
		]);
	});
});

describe("a hook of a level that answers", () => {
	const hooks = () =>
		chain().beforeHandler((ctx) => {
			const how = ctx.request.headers.get("x-answer");
			if (how === "fail") {
				return fail(
					ctx,
					"unauthenticated",
					401,
					{ realm: "members" },
					{ "www-authenticate": "Bearer" },
				);
			}
			if (how === "empty") return empty({ status: 429 });
			if (how === "response") return new Response("No.", { status: 403 });
			if (how === "redirect") {
				return empty({
					status: 303,
					headers: { location: "/login", "set-cookie": "from=guarded" },
				});
			}
		});

	const guarded = (serverHooks: unknown): LayoutModule => ({
		default: (props) => h("section", { id: "guarded" }, props.children),
		Boundary: ({ status, data }) => {
			const { name, details } = data as NamedFailure;
			return h(
				"p",
				{ id: "guarded-boundary" },
				`guarded ${status} ${name} ${(details as { realm: string }).realm}`,
			);
		},
		serverHooks,
	});

	const route = (serverHooks: any, before: any = c0): PageOptions => ({
		pattern: "/guarded",
		layouts: [root, guarded(serverHooks)],
		page: { default: () => h("main", null, "In") },
		chain: before.fork().beforeHandler(entering(1)).use(serverHooks),
	});

	const failure = {
		level: 1,
		status: 401,
		data: { name: "unauthenticated", details: { realm: "members" } },
	};

	test("an error with a name is that level's failure, and the boundary is told the name", async () => {
		const { ask, reported } = app(route(hooks()));
		expect(await (await ask("/guarded")).text()).toContain(
			'<section id="guarded"><main>In</main></section>',
		);

		const response = await ask("/guarded", { "x-answer": "fail" });
		expect(response.status).toBe(401);
		expect(response.headers.get("www-authenticate")).toBe("Bearer");
		expect(response.headers.get("content-type")).toBe(
			"text/html;charset=UTF-8",
		);
		const document = await response.text();
		expect(document).toContain("<header>year 2026</header>");
		expect(document).toContain(
			'<p id="guarded-boundary">guarded 401 unauthenticated members</p>',
		);
		expect(document).not.toContain('<section id="guarded">');
		expect(embedded(document).failure).toEqual(failure);
		expect(reported).toEqual([]);
	});

	test("and so it is in the data", async () => {
		const { ask } = app(route(hooks()));

		const response = await ask(dataPath("/guarded"), { "x-answer": "fail" });
		expect(response.status).toBe(401);
		expect(response.headers.get("www-authenticate")).toBe("Bearer");
		expect(response.headers.get("content-type")).toBe("application/json");
		const payload = parse(await response.text());
		expect(payload.failure).toEqual(failure);
		expect(payload.data).toEqual([{ year: 2026 }]);
	});

	test("the outermost level's is the whole page's", async () => {
		const { ask } = app({
			pattern: "/guarded",
			layouts: [{ ...root, serverHooks: undefined }],
			page: { default: () => h("main", null, "In") },
			chain: hooks(),
		});

		const response = await ask("/guarded", { "x-answer": "fail" });
		expect(response.status).toBe(401);
		const document = await response.text();
		expect(document).not.toContain("data-title");
		expect(embedded(document)).toMatchObject({
			data: [],
			failure: { ...failure, level: 0 },
		});
	});

	// A hook that refuses, and a layout whose boundary reads what it refused
	// with.
	const refusing = () =>
		chain().derive("member", (ctx) => {
			const name = ctx.request.headers.get("x-member");
			return name
				? { name }
				: refusal(
						401,
						{ reason: "signedOut" },
						{ "www-authenticate": "Bearer" },
					);
		});
	const members = (serverHooks: any, before: any = c0): PageOptions => ({
		pattern: "/members",
		layouts: [
			root,
			{
				default: (props) => h("section", { id: "members" }, props.children),
				Boundary: ({ status, data }) =>
					h(
						"p",
						{ id: "members-boundary" },
						`members ${status} ${(data as { reason: string }).reason}`,
					),
				serverHooks,
				serverLoad: ({ ctx }) => ({ name: ctx.member.name }),
			},
		],
		page: { default: () => h("main", null, "In") },
		chain: before.fork().beforeHandler(entering(1)).use(serverHooks),
	});
	const refusedAt1 = { level: 1, status: 401, data: { reason: "signedOut" } };

	test("a refusal is that level's failure, with what it refused with and its headers", async () => {
		const { ask, reported } = app(members(refusing()));
		expect(
			await (await ask("/members", { "x-member": "ada" })).text(),
		).toContain('<section id="members"><main>In</main></section>');

		const response = await ask("/members");
		expect(response.status).toBe(401);
		expect(response.headers.get("www-authenticate")).toBe("Bearer");
		expect(response.headers.get("content-type")).toBe(
			"text/html;charset=UTF-8",
		);
		const document = await response.text();
		expect(document).toContain("<header>year 2026</header>");
		expect(document).toContain(
			'<p id="members-boundary">members 401 signedOut</p>',
		);
		expect(document).not.toContain('<section id="members">');
		expect(embedded(document).failure).toEqual(refusedAt1);

		const data = await ask(dataPath("/members"));
		expect(data.status).toBe(401);
		expect(data.headers.get("www-authenticate")).toBe("Bearer");
		expect(data.headers.get("content-type")).toBe("application/json");
		const payload = parse(await data.text());
		expect(payload.failure).toEqual(refusedAt1);
		expect(payload.data).toEqual([{ year: 2026 }]);

		expect(reported).toEqual([]);
	});

	test("a refusal is not an error map's to answer", async () => {
		const mapped = chain()
			.use(errorMap({ unauthenticated: () => json({}, { status: 401 }) }))
			.use(refusing());
		const { ask } = app(members(mapped));

		const response = await ask("/members");
		expect(response.status).toBe(401);
		expect(embedded(await response.text()).failure).toEqual(refusedAt1);
	});

	test("a refusal is an empty response on a route that is no page's", async () => {
		const handle = createFetchHandler(
			bartok()
				.use(refusing())
				.get("/api/me", (ctx) => json(ctx.member))
				.createHandler(),
		);

		const response = await handle(new Request("http://localhost/api/me"));
		expect(response.status).toBe(401);
		expect(response.headers.get("www-authenticate")).toBe("Bearer");
		expect(await response.text()).toBe("");
	});

	test("a redirect is left alone for a page, and said in the data", async () => {
		const { ask } = app(route(hooks()));

		const page = await ask("/guarded", { "x-answer": "redirect" });
		expect(page.status).toBe(303);
		expect(page.headers.get("location")).toBe("/login");
		expect(page.headers.get("set-cookie")).toBe("from=guarded");
		expect(await page.text()).toBe("");

		const data = await ask(dataPath("/guarded"), { "x-answer": "redirect" });
		expect(data.status).toBe(200);
		expect(data.headers.get("location")).toBeNull();
		expect(data.headers.get("set-cookie")).toBe("from=guarded");
		expect(parse(await data.text())).toEqual({
			pages: "dev",
			redirect: "/login",
			status: 303,
		});
	});

	test("an error map says what a name is answered with: a redirect", async () => {
		const mapped = chain()
			.use(
				errorMap({
					unauthenticated: (details: { realm: string }) =>
						empty({
							status: 302,
							headers: { location: `/login?realm=${details.realm}` },
						}),
				}),
			)
			.use(hooks());
		const { ask } = app(route(mapped));

		const page = await ask("/guarded", { "x-answer": "fail" });
		expect(page.status).toBe(302);
		expect(page.headers.get("location")).toBe("/login?realm=members");

		const data = await ask(dataPath("/guarded"), { "x-answer": "fail" });
		expect(data.status).toBe(200);
		expect(parse(await data.text())).toEqual({
			pages: "dev",
			redirect: "/login?realm=members",
			status: 302,
		});
	});

	test("anything else is the hook's own answer, for a page and for the data", async () => {
		const mapped = chain()
			.use(
				errorMap({
					unauthenticated: () => json({ message: "Who?" }, { status: 401 }),
				}),
			)
			.use(hooks());
		const plain = app(route(hooks()));
		const withMap = app(route(mapped));

		for (const path of ["/guarded", dataPath("/guarded")]) {
			const emptied = await plain.ask(path, { "x-answer": "empty" });
			expect(emptied.status).toBe(429);
			expect(await emptied.text()).toBe("");

			const raw = await plain.ask(path, { "x-answer": "response" });
			expect(raw.status).toBe(403);
			expect(await raw.text()).toBe("No.");

			const answered = await withMap.ask(path, { "x-answer": "fail" });
			expect(answered.status).toBe(401);
			expect(await answered.json()).toEqual({ message: "Who?" });
		}

		expect(plain.reported).toEqual([]);
	});

	test("what a hook makes of the page's own answer is left as it is", async () => {
		const after = chain().afterHandler((_response, ctx) =>
			fail(ctx, "teapot", 418),
		);
		const { ask } = app(route(after));

		const response = await ask("/guarded");
		expect(response.status).toBe(418);
		expect(await response.text()).toBe("");
	});

	test("details that cannot be written are a mistake of the program", async () => {
		const unwritable = chain().beforeHandler((ctx) =>
			fail(ctx, "odd", 400, { how: () => 1 }),
		);
		const { ask, reported } = app(route(unwritable));

		const response = await ask("/guarded");
		expect(response.status).toBe(500);
		expect(await response.text()).not.toContain("guarded-boundary");
		expect(reported).toHaveLength(1);
	});
});

describe("a before-load or a load that returns a response", () => {
	const Boundary: Component = ({ status, data }: any) =>
		h("p", { id: "boundary" }, `${status} ${(data as NamedFailure).name}`);

	const answers = (ctx: any, where: string) => {
		const how = ctx.request.headers.get(`x-${where}`);
		if (how === "fail") {
			return fail(ctx, "gone", 410, where, { "x-from": where });
		}
		if (how === "refusal") {
			return refusal(403, { name: where }, { "x-from": where });
		}
		if (how === "redirect") {
			return empty({ status: 307, headers: { location: `/${where}` } });
		}
		if (how === "json") return json({ where });
		if (how === "response") return new Response(where, { status: 403 });
	};

	const outer: LayoutModule = {
		default: (props) => h("div", { id: "outer" }, props.children),
		serverBeforeLoad: ({ ctx }) => answers(ctx, "first") ?? { a: 1 },
	};
	const inner: LayoutModule = {
		default: (props) => h("section", { id: "inner" }, props.children),
		Boundary,
		serverBeforeLoad: ({ ctx, locals }) =>
			answers(ctx, "further") ?? { b: locals.a },
		serverLoad: ({ ctx, locals }) => answers(ctx, "load") ?? { c: locals.b },
	};

	const route: PageOptions = {
		pattern: "/inside",
		layouts: [outer, inner],
		page: {
			default: (props) => h("main", null, `c is ${props.c}`),
			Boundary,
			serverLoad: ({ ctx }) => answers(ctx, "page"),
		},
		chain: chain()
			.beforeHandler(serverBefore(0, outer.serverBeforeLoad!))
			.beforeHandler(serverBefore(1, inner.serverBeforeLoad!)),
	};

	test("an error with a name is a failure of its level", async () => {
		const { ask, reported } = app(route);
		expect(await (await ask("/inside")).text()).toContain(
			"<main>c is 1</main>",
		);

		for (const [where, level] of [
			["first", 0],
			["further", 1],
			["load", 1],
			["page", 2],
		] as const) {
			const expected = {
				level,
				status: 410,
				data: { name: "gone", details: where },
			};

			const page = await ask("/inside", { [`x-${where}`]: "fail" });
			expect(page.status).toBe(410);
			expect(page.headers.get("x-from")).toBe(where);
			const document = await page.text();
			expect(embedded(document).failure).toEqual(expected);
			if (level > 0) {
				expect(document).toContain('<p id="boundary">410 gone</p>');
			}
			expect(document.includes('<section id="inner">')).toBe(level === 2);

			const data = await ask(dataPath("/inside"), { [`x-${where}`]: "fail" });
			expect(data.status).toBe(410);
			expect(data.headers.get("x-from")).toBe(where);
			expect(parse(await data.text()).failure).toEqual(expected);
		}

		expect(reported).toEqual([]);
	});

	test("a refusal is a failure of its level, as an outcome is", async () => {
		const { ask, reported } = app(route);

		for (const [where, level] of [
			["first", 0],
			["further", 1],
			["load", 1],
			["page", 2],
		] as const) {
			const expected = { level, status: 403, data: { name: where } };

			const page = await ask("/inside", { [`x-${where}`]: "refusal" });
			expect(page.status).toBe(403);
			expect(page.headers.get("x-from")).toBe(where);
			const document = await page.text();
			expect(embedded(document).failure).toEqual(expected);
			if (level > 0) {
				expect(document).toContain(`<p id="boundary">403 ${where}</p>`);
			}

			const data = await ask(dataPath("/inside"), {
				[`x-${where}`]: "refusal",
			});
			expect(data.status).toBe(403);
			expect(data.headers.get("x-from")).toBe(where);
			expect(parse(await data.text()).failure).toEqual(expected);
		}

		expect(reported).toEqual([]);
	});

	test("a redirect is one for a page, and said in the data", async () => {
		const { ask } = app(route);

		for (const where of ["first", "further", "load", "page"]) {
			const page = await ask("/inside", { [`x-${where}`]: "redirect" });
			expect(page.status).toBe(307);
			expect(page.headers.get("location")).toBe(`/${where}`);

			const data = await ask(dataPath("/inside"), {
				[`x-${where}`]: "redirect",
			});
			expect(data.status).toBe(200);
			expect(parse(await data.text())).toEqual({
				pages: "dev",
				redirect: `/${where}`,
				status: 307,
			});
		}
	});

	test("anything else is the answer, for a page and for the data", async () => {
		const { ask } = app(route);

		for (const where of ["first", "further", "load", "page"]) {
			for (const path of ["/inside", dataPath("/inside")]) {
				const typed = await ask(path, { [`x-${where}`]: "json" });
				expect(typed.status).toBe(200);
				expect(await typed.json()).toEqual({ where });

				const raw = await ask(path, { [`x-${where}`]: "response" });
				expect(raw.status).toBe(403);
				expect(await raw.text()).toBe(where);
			}
		}
	});
});

describe("in the types, a response", () => {
	const before = ({ ctx }: { ctx: { n: number } }) =>
		ctx.n ? fail(ctx, "gone", 410) : { a: 1 };
	const load = async (ctx: { n: number }) =>
		await Promise.resolve(
			ctx.n === 1
				? empty({ status: 302 })
				: ctx.n === 2
					? new Response()
					: { b: "" },
		);

	// Each takes the value, so that the value is used.
	const data = <F>(load: F) => {
		void load;
		return expectTypeOf<DataOf<F>>();
	};

	test("is not what a before-load gives, or a load", () => {
		data(before).toEqualTypeOf<{ a: number }>();
		data(load).toEqualTypeOf<{ b: string }>();
	});

	test("a before-load's hook leaves the chain's context as it was: what it returns is the loads', and no part of the context", () => {
		const outer = chain<{ n: number }>();
		const inner = chain<{ n: number }>().beforeHandler(serverBefore(0, before));
		expectTypeOf<CtxOf<typeof inner>>().toEqualTypeOf<CtxOf<typeof outer>>();
		expectTypeOf<CtxOf<typeof inner>>().not.toHaveProperty("locals");
	});

	test("that is a refusal has its status and its data, and is no data either", () => {
		const made = refusal(401, { reason: "signedOut" });
		expectTypeOf(made).toEqualTypeOf<
			RefusalResponse<401, { readonly reason: "signedOut" }>
		>();
		expectTypeOf(refusal(404)).toEqualTypeOf<RefusalResponse<404, undefined>>();

		data(({ ctx }: { ctx: { n: number } }) =>
			ctx.n ? refusal(401) : { a: 1 },
		).toEqualTypeOf<{ a: number }>();
		data((ctx: { n: number }) =>
			ctx.n ? refusal(404, "x") : { b: "" },
		).toEqualTypeOf<{ b: string }>();

		// What a hook derives is the value alone.
		const member = <C>(made: C) => {
			void made;
			return expectTypeOf<CtxOf<C> extends { member: infer M } ? M : never>();
		};
		member(
			chain<{ n: number }>().derive("member", (ctx) =>
				ctx.n ? { name: "ada" } : refusal(401),
			),
		).toEqualTypeOf<{ name: string }>();
	});
});

describe("a load that does not give data", () => {
	test("what it throws puts the nearest boundary in its place, with the layouts around it", async () => {
		const { ask, reported } = app(userRoute);

		const response = await ask("/admin/users/9", { "x-user": "ada" });
		expect(response.status).toBe(500);
		const document = await response.text();
		// The page has no boundary, so it is the admin layout's, in the
		// page's place: the layout itself is shown.
		expect(document).toContain(
			'<section id="admin"><p>as ada/admin</p><p id="admin-boundary">admin 500 undefined</p></section>',
		);
		expect(reported).toEqual([new Error("load")]);

		const data = await ask(dataPath("/admin/users/9"), { "x-user": "ada" });
		expect(data.status).toBe(500);
		expect(parse(await data.text())).toEqual({
			pages: "dev",
			route: "/admin/users/{id}",
			params: { id: "9" },
			data: [{ year: 2026 }, { userName: "ada/admin" }],
			common: { title: "My app", sidebar: true },
			failure: { level: 2, status: 500, data: undefined },
		});
	});

	test("the outermost one decides, and the ones inside it are not waited for", async () => {
		const { ask, reported } = app({
			pattern: "/",
			layouts: [
				{
					default: (props) => h("div", { id: "outer" }, props.children),
					serverLoad: () => refused(403, "no"),
					Boundary: ({ status, data }) =>
						h("p", null, `outer ${status} ${String(data)}`),
				},
				{
					default: (props) => h("div", { id: "inner" }, props.children),
					serverLoad: () => redirect("/elsewhere"),
				},
			],
			page: {
				default: () => h("main", null, "Page"),
				// Never ends.
				serverLoad: () => new Promise(() => {}),
			},
		});

		const response = await ask("/");
		expect(response.status).toBe(403);
		const document = await response.text();
		expect(document).toContain("<p>outer 403 no</p>");
		expect(document).not.toContain('id="outer"');
		expect(reported).toEqual([]);
	});

	test("without a boundary of the app's, there is a plain one", async () => {
		const { ask } = app({
			pattern: "/",
			page: {
				default: () => h("main", null, "Page"),
				serverLoad: () => refused(404),
			},
		});

		const response = await ask("/");
		expect(response.status).toBe(404);
		expect(await response.text()).toContain("<h1>404</h1><p>Not found.</p>");
	});

	test("what a load inside the failed one threw is reported and not shown", async () => {
		const { ask, reported } = app({
			pattern: "/",
			layouts: [{ serverLoad: () => refused(403) }],
			page: {
				default: () => h("main", null, "Page"),
				serverLoad: () => {
					throw new Error("inner");
				},
			},
		});

		expect((await ask("/")).status).toBe(403);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(reported).toEqual([new Error("inner")]);
	});

	test("a redirect and a decline of a load", async () => {
		const { ask } = app(
			{
				pattern: "/moved",
				page: {
					default: () => h("main", null, "Moved"),
					serverLoad: () => redirect("/there", { status: 308 }),
				},
			},
			userRoute,
		);

		const response = await ask("/moved");
		expect(response.status).toBe(308);
		expect(response.headers.get("location")).toBe("/there");

		// The page declines for this one, and no other route has the path.
		expect((await ask("/admin/users/0", { "x-user": "ada" })).status).toBe(404);
	});

	test("a redirect's target is escaped for the header, and said as it is in the data", async () => {
		const { ask } = app({
			pattern: "/moved",
			page: {
				default: () => h("main", null, "Moved"),
				serverLoad: () => redirect("/şehir/東京?q=çay bardağı"),
			},
		});

		const response = await ask("/moved");
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(
			"/%C5%9Fehir/%E6%9D%B1%E4%BA%AC?q=%C3%A7ay%20barda%C4%9F%C4%B1",
		);

		const data = await ask(dataPath("/moved"));
		expect(parse(await data.text())).toEqual({
			pages: "dev",
			redirect: "/şehir/東京?q=çay bardağı",
			status: 302,
		});
	});

	test("a page whose module cannot be imported", async () => {
		const { ask, reported } = app({
			pattern: "/broken",
			layouts: [root],
			page: () => Promise.reject(new Error("import")),
			chain: c0,
		});

		const response = await ask("/broken");
		expect(response.status).toBe(500);
		const document = await response.text();
		expect(document).toContain("<header>year 2026</header>");
		expect(document).toContain("<h1>500</h1>");
		expect(reported).toEqual([new Error("import")]);
	});

	test("props that cannot be sent are Bartok's 500", async () => {
		const { ask, reported } = app({
			pattern: "/",
			page: {
				default: () => h("main", null, "Page"),
				serverLoad: () => ({ fn: () => 1 }),
			},
		});

		expect((await ask("/")).status).toBe(500);
		expect(String(reported[0])).toContain("Cannot stringify a function");
	});
});

describe("the status and the headers", () => {
	test("the inner level wins, and the headers that are lists have every level's", async () => {
		const { ask } = app({
			pattern: "/",
			layouts: [
				{
					serverLoad: () =>
						loaded(
							{},
							{
								status: 202,
								headers: {
									"X-Level": "layout",
									"X-Layout": "yes",
									Vary: "Cookie",
									"Set-Cookie": "a=1",
								},
							},
						),
				},
			],
			page: {
				default: () => h("main", null, "Page"),
				serverLoad: () =>
					loaded(
						{},
						{
							status: 203,
							headers: {
								"x-level": "page",
								vary: "Accept-Language",
								"set-cookie": "b=2",
							},
						},
					),
			},
		});

		const response = await ask("/");
		expect(response.status).toBe(203);
		expect(response.headers.get("x-level")).toBe("page");
		expect(response.headers.get("x-layout")).toBe("yes");
		expect(response.headers.get("vary")).toBe("Cookie, Accept-Language");
		expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
	});
});

describe("a page whose pattern ends in a rest", () => {
	const files: PageOptions = {
		pattern: "/files{+path}",
		page: {
			default: (props) => h("main", null, `${props.before} ${props.path}`),
			serverLoad: ({ ctx, locals }) => ({
				path: ctx.params.path,
				before: locals.path,
			}),
		},
		chain: chain().beforeHandler(
			serverBefore(0, ({ params }) => ({ path: params.path })),
		),
	};

	test("has its data at the same kind of path, and its levels see the same parameter there", async () => {
		const { ask } = app(files);
		expect(await (await ask("/files/a/b")).text()).toContain(
			"<main>/a/b /a/b</main>",
		);

		const response = await ask(dataPath("/files/a/b"));
		expect(parse(await response.text()).data).toEqual([
			{ path: "/a/b", before: "/a/b" },
		]);

		// No route is at the path without its end, nor at the end alone.
		expect((await ask("/_app/data/files/a/b")).status).toBe(404);
		expect((await ask("/_app/data/filesx/data.json")).status).toBe(404);

		// Nothing left is a path of the page too.
		const none = await ask(dataPath("/files"));
		expect(parse(await none.text()).data).toEqual([{ path: "", before: "" }]);
	});
});

describe("the paths under /_app that no page and no function has", () => {
	const asking = (...pages: PageOptions[]) => {
		let routes: any = bartok().use(reserved());
		for (const options of pages) {
			routes = routes.use(page({ renderer, ...options }));
		}
		const handle = createFetchHandler(routes.createHandler());
		return (path: string, method = "GET") =>
			handle(new Request("http://localhost" + path, { method }));
	};
	const component = () => h("main", null, "Not found");

	test("are a 404, and not the document of a catch-all page", async () => {
		const ask = asking({
			pattern: "{+notFound}",
			page: { default: component },
			data: false,
		});

		expect(await (await ask("/nowhere")).text()).toContain("Not found");
		for (const path of [
			"/_app/data/data.json",
			"/_app/data/nowhere/data.json",
			"/_app/data",
			"/_app/fn/a1b2c3",
			"/_app/fn/a1b2c3/0abc.json",
		]) {
			const response = await ask(path);
			expect([path, response.status]).toEqual([path, 404]);
			expect(await response.text()).toBe("");
		}

		expect((await ask("/_app/fn/a1b2c3", "POST")).status).toBe(404);
		expect((await ask("/_app/data/data.json", "POST")).status).toBe(404);
	});

	test("leave a catch-all page its own data, and every other page", async () => {
		const ask = asking(
			{
				pattern: "{+notFound}",
				page: {
					default: component,
					serverLoad: ({ ctx }) => ({ path: ctx.params.notFound }),
				},
			},
			{
				pattern: "/users/{id}",
				page: {
					default: component,
					serverLoad: ({ ctx }) => ({ id: ctx.params.id }),
				},
			},
		);

		const lost = await ask(dataPath("/a/b"));
		expect(parse(await lost.text()).data).toEqual([{ path: "/a/b" }]);
		const user = await ask(dataPath("/users/7"));
		expect(parse(await user.text()).data).toEqual([{ id: "7" }]);

		// A path under the prefix that is not a page's data is still a 404.
		expect((await ask("/_app/data/a/b")).status).toBe(404);
	});
});

describe("what a page needs in its document", () => {
	const plain: PageOptions = {
		pattern: "/plain",
		page: { default: () => h("main", null, "plain") },
		data: false,
	};

	test("is imported when a page is asked for, and written around what was rendered", async () => {
		let imported = 0;
		const { ask, reported } = app({
			pattern: "/styled",
			page: {
				default: () => h("main", null, "styled"),
				serverLoad: () => ({}),
			},
			assets: [
				() => {
					imported++;
					return Promise.resolve({
						default: { scripts: ["/entry.js"], css: ["/entry.css"] },
					});
				},
				() =>
					Promise.resolve({
						default: {
							preloads: ["/page.js"],
							css: ["/entry.css", "/page.css"],
							styles: [
								{
									id: "/src/page.css",
									css: () =>
										Promise.resolve({ default: "main { color: red }" }),
								},
							],
						},
					}),
			],
		});

		// Not for the data of the page.
		expect((await ask(dataPath("/styled"))).status).toBe(200);
		expect(imported).toBe(0);

		const document = await (await ask("/styled")).text();
		expect(imported).toBe(1);
		expect(document).toContain(
			`<meta name="bartok-pages-head-end" content="">` +
				`<style type="text/css" data-vite-dev-id="/src/page.css">main { color: red }</style>` +
				`<link rel="stylesheet" href="/entry.css">` +
				`<link rel="stylesheet" href="/page.css">` +
				`<link rel="modulepreload" href="/page.js">` +
				`</head>`,
		);
		expect(document).toContain(
			`</script><script type="module" src="/entry.js"></script></body>`,
		);
		expect(reported).toEqual([]);
	});

	test("a page without any is a document all the same", async () => {
		const { ask } = app(plain);
		const document = await (await ask("/plain")).text();
		expect(document).toContain(
			`<meta name="bartok-pages-head-end" content=""></head>`,
		);
		expect(document).toContain(`<main>plain</main>`);
		expect(document).not.toContain(`<script type="module"`);
	});

	test("when they cannot be imported the page is sent without them, and it is reported", async () => {
		for (const broken of [
			() => Promise.reject(new Error("no assets")),
			() =>
				Promise.resolve({
					default: {
						styles: [
							{
								id: "a.css",
								css: () => Promise.reject(new Error("no assets")),
							},
						],
					},
				}),
		]) {
			const { ask, reported } = app({
				...plain,
				assets: [
					() => Promise.resolve({ default: { scripts: ["/entry.js"] } }),
					broken,
				],
			});

			const response = await ask("/plain");
			expect(response.status).toBe(200);
			const document = await response.text();
			expect(document).toContain(`<main>plain</main>`);
			expect(document).not.toContain(`/entry.js`);
			expect(reported).toEqual([new Error("no assets")]);
		}
	});
});

describe("the head of a page", () => {
	const titled: LayoutModule = {
		default: (props) => h("div", null, props.children),
		head: {
			title: "App",
			description: "An app",
			htmlAttributes: { lang: "en" },
			htmlClassNames: { app: true, wide: true },
		},
	};
	const section: LayoutModule = {
		default: (props) => h("section", null, props.children),
		Boundary: () => h("p", null, "No."),
		// Not said where the level's boundary is shown.
		head: { title: "Section" },
		boundaryHead: ({ status }, { url }) => ({
			title: `Refused ${status} at ${url.pathname}`,
		}),
		serverLoad: ({ ctx }) => {
			if (ctx.request.headers.get("x-refuse")) return refused(403);
			return { section: "s" };
		},
	};
	const route: PageOptions = {
		pattern: "/titled/{id}",
		layouts: [titled, section],
		page: {
			default: () => h("main", null, "In"),
			serverLoad: () => ({ name: "Ada" }),
			head: (props: { section: string; name: string }, { url, params }) => ({
				title: `${props.name} of ${props.section}, ${params.id}`,
				canonical: url.href,
				htmlClassNames: { wide: false },
				bodyClassNames: { page: true },
			}),
		},
	};

	test("is what its levels say, the inner over the outer, each from its props and from where the page is", async () => {
		const { ask } = app(route);
		const document = await (await ask("/titled/7?a=1")).text();

		expect(document).toContain(
			`<!DOCTYPE html><html class="app" lang="en"><head><meta charset="utf-8">` +
				`<meta name="viewport" content="width=device-width, initial-scale=1">` +
				`<title>Ada of s, 7</title><meta name="description" content="An app">` +
				`<link rel="canonical" href="http://localhost/titled/7?a=1">` +
				`<meta name="bartok-pages-head-end" content=""></head>` +
				`<body class="page"><div id="root">`,
		);
		// Nothing of it is in what the browser is told: it says it again,
		// from the same data.
		expect(JSON.stringify(embedded(document))).not.toContain("An app");
	});

	test("a boundary's is said in the place of the level's, and of those inside it", async () => {
		const { ask } = app(route);
		const document = await (await ask("/titled/7", { "x-refuse": "1" })).text();

		expect(document).toContain(`<title>Refused 403 at /titled/7</title>`);
		expect(document).toContain(`<p>No.</p>`);
		expect(document).toContain(`<html class="app wide" lang="en">`);
		expect(document).toContain(`<body><div id="root">`);
	});
});

describe("a page that the browser renders", () => {
	// A renderer that is not to be asked, and levels that count what ran.
	const never: ServerRenderer<Component> = {
		Boundary: renderer.Boundary,
		render() {
			throw new Error("not the server's to render");
		},
	};
	function levels() {
		const ran: string[] = [];
		const hooks: any = chain().beforeHandler((ctx) => {
			ran.push("hook");
			if (ctx.request.headers.get("x-user") === "eve") {
				return empty({ status: 403 });
			}
		});
		// As the server's build has them: without their components, of
		// which a boundary leaves that there is one.
		const layout = {
			Boundary: null,
			serverHooks: hooks,
			head: { title: "App" },
			boundaryHead: ({ status }: { status: number }) => ({
				title: `No ${status}`,
			}),
			serverBeforeLoad({ ctx }: { ctx: BaseContext }) {
				ran.push("before");
				if (ctx.request.headers.get("x-go")) return redirect("/login");
				if (!ctx.request.headers.get("x-user")) return refused(401, "login");
				return { user: ctx.request.headers.get("x-user") };
			},
		} as unknown as LayoutModule;
		const module = {
			serverLoad({ locals }: { locals: { user: string } }) {
				ran.push("load");
				return loaded(
					{ name: locals.user },
					{ status: 203, headers: { "x-page": "inbox" } },
				);
			},
			head: (props: { name: string }) => ({ title: `Inbox of ${props.name}` }),
		} as unknown as PageModule;
		const h0: any = chain().use(hooks);
		const route: AnyPageOptions<Component> = {
			pattern: "/inbox",
			renderer: never,
			layouts: [layout],
			page: () => Promise.resolve(module),
			chain: h0.beforeHandler(serverBefore(0, layout.serverBeforeLoad!)),
			assets: [
				() =>
					Promise.resolve({
						default: { scripts: ["/entry.js"], css: ["/inbox.css"] },
					}),
			],
			mode: "client",
		};
		return { ran, route };
	}

	const SHELL =
		`<!DOCTYPE html><html><head><meta charset="utf-8">` +
		`<meta name="viewport" content="width=device-width, initial-scale=1">`;
	const HEAD_END = `<meta name="bartok-pages-head-end" content="">`;
	const REST =
		`<link rel="stylesheet" href="/inbox.css">` +
		`</head><body><div id="root"></div>`;
	// The data has the ID of the build, and a shell without data says it.
	const END =
		HEAD_END + `<meta name="bartok-pages-build" content="dev">` + REST;
	const END_WITH_DATA = HEAD_END + REST;
	const SCRIPT = `<script type="module" src="/entry.js"></script></body></html>`;

	test("has a shell for its document, for which nothing of the page runs", async () => {
		const { ran, route } = levels();
		const { ask, reported } = app(route);

		// Whoever asks: what guards the page is not asked for the shell.
		for (const user of [undefined, "ada", "eve"]) {
			const response = await ask("/inbox", user ? { "x-user": user } : {});
			expect(response.status).toBe(200);
			expect(response.headers.get("content-type")).toBe(
				"text/html;charset=UTF-8",
			);
			// Of the head, what a level says without the page's data: the
			// layout's is an object, and the page's a function of its props.
			expect(await response.text()).toBe(
				SHELL + `<title>App</title>` + END + SCRIPT,
			);
		}

		expect(ran).toEqual([]);
		expect(reported).toEqual([]);
	});

	test("has in its shell what the levels say of the head without the page's data", async () => {
		const { ran, route } = levels();
		const { ask, reported } = app({
			...route,
			layouts: [
				{
					...route.layouts![0]!,
					head: {
						htmlAttributes: { lang: "en" },
						htmlClassNames: { app: true },
						elements: [
							{ tagName: "script", key: "theme", textContent: "theme()" },
						],
					},
				} as unknown as LayoutModule,
			],
			page: {
				head: { title: "Inbox" },
				serverLoad: () => ({}),
			} as unknown as PageModule,
		});

		const response = await ask("/inbox");
		expect(await response.text()).toBe(
			`<!DOCTYPE html><html class="app" lang="en"><head><meta charset="utf-8">` +
				`<meta name="viewport" content="width=device-width, initial-scale=1">` +
				`<title>Inbox</title><script>theme()</script>` +
				END +
				SCRIPT,
		);
		expect(ran).toEqual([]);
		expect(reported).toEqual([]);
	});

	test("is guarded where its data is asked for", async () => {
		const { ran, route } = levels();
		const { ask } = app(route);

		const refusal = await ask(dataPath("/inbox"));
		expect(refusal.status).toBe(401);
		expect(parse(await refusal.text())).toMatchObject({
			failure: { level: 0, status: 401, data: "login" },
		});
		expect(ran).toEqual(["hook", "before"]);

		const data = await ask(dataPath("/inbox"), { "x-user": "ada" });
		expect(data.status).toBe(203);
		expect(parse(await data.text())).toMatchObject({
			data: [{}, { name: "ada" }],
		});

		expect((await ask(dataPath("/inbox"), { "x-user": "eve" })).status).toBe(
			403,
		);
	});

	test("has its data and its head in the shell where it is to be loaded for the document", async () => {
		const { ran, route } = levels();
		const { ask, reported } = app({ ...route, load: true });

		const response = await ask("/inbox", { "x-user": "ada" });
		expect(ran).toEqual(["hook", "before", "load"]);
		expect(response.status).toBe(203);
		expect(response.headers.get("x-page")).toBe("inbox");

		const document = await response.text();
		expect(document).toBe(
			SHELL +
				`<title>Inbox of ada</title>` +
				END_WITH_DATA +
				`<script id="bartok-pages-data" type="application/json">` +
				/<script id="bartok-pages-data"[^>]*>(.*?)<\/script>/s.exec(
					document,
				)![1]! +
				`</script>` +
				SCRIPT,
		);
		expect(embedded(document)).toEqual({
			...parse(
				await (await ask(dataPath("/inbox"), { "x-user": "ada" })).text(),
			),
			rendered: "/inbox",
		});
		expect(reported).toEqual([]);
	});

	test("which has the status of a level that failed, and a redirect is one of the document", async () => {
		const { route } = levels();
		const { ask, reported } = app({ ...route, load: true });

		const refusal = await ask("/inbox");
		expect(refusal.status).toBe(401);
		const document = await refusal.text();
		expect(document).toContain(`<title>No 401</title>`);
		expect(document).toContain(`<div id="root"></div>`);
		expect(embedded(document).failure).toEqual({
			level: 0,
			status: 401,
			data: "login",
		});

		const redirected = await ask("/inbox", { "x-go": "1" });
		expect(redirected.status).toBe(302);
		expect(redirected.headers.get("location")).toBe("/login");

		// A hook that answers for itself does so for the document too.
		expect((await ask("/inbox", { "x-user": "eve" })).status).toBe(403);
		expect(reported).toEqual([]);
	});
});

describe("a renderer", () => {
	// Not a UI library: its components are names, which it writes out.
	const written = (parts: readonly { component: string; props: object }[]) =>
		parts
			.map((part) => `[${part.component} ${JSON.stringify(part.props)}]`)
			.join("");

	// What a renderer may read beside what the pages know of.
	interface MoreOptions extends RenderOptions {
		nonce?: string;
		failOnSuspenseError?: boolean;
	}

	// A page with a renderer, in an app that may have hooks before it, with
	// a chain for its levels' hooks, and with what its levels say of how it
	// is rendered: the root layout, the inner one and the page.
	const named = (
		renderer: ServerRenderer<string>,
		given: {
			app?: any;
			chain?: unknown;
			options?: (RenderOptionsOf<any, MoreOptions> | undefined)[];
		} = {},
	) => {
		const [root, inner, own] = given.options ?? [];
		const reported: unknown[] = [];
		const handle = createFetchHandler(
			(given.app ?? bartok())
				.use(
					page({
						pattern: "/named",
						renderer,
						layouts: [
							{
								default: "Root",
								serverLoad: () => ({ year: 2026 }),
								...(root && { renderOptions: root }),
							},
							{
								default: "Inner",
								serverLoad: ({ ctx }: any) =>
									ctx.request.headers.get("x-refuse") ? refused(403) : {},
								...(inner && { renderOptions: inner }),
							},
						],
						page: {
							default: "Page",
							serverLoad: () => ({ name: "n" }),
							...(own && { renderOptions: own }),
						},
						chain: given.chain,
					}),
				)
				.createHandler({
					onUnhandledError: (error: unknown) => void reported.push(error),
				}),
		);

		return {
			reported,
			ask: (headers?: Record<string, string>) =>
				handle(new Request("http://localhost/named", { headers })),
		};
	};

	test("is given the page as parts from the outside in, and its own boundary where the app has none", async () => {
		const { ask } = named({ Boundary: "Plain", render: written });

		expect(await (await ask()).text()).toContain(
			`<div id="root">[Root {"year":2026}][Inner {"year":2026}]` +
				`[Page {"year":2026,"name":"n"}]</div>`,
		);

		const refusal = await ask({ "x-refuse": "1" });
		expect(refusal.status).toBe(403);
		expect(await refusal.text()).toContain(
			`<div id="root">[Root {"year":2026}][Plain {"status":403}]</div>`,
		);
	});

	test("is told where the page is: the URL that was asked for, before a rewrite", async () => {
		const seen: string[] = [];
		const handle = createFetchHandler(
			bartok()
				.use(
					page({
						pattern: "/old",
						renderer: { Boundary: "Plain", render: () => "" },
						page: { default: "Old", serverLoad: () => rewrite("/new") },
					}),
				)
				.use(
					page({
						pattern: "/new",
						renderer: {
							Boundary: "Plain",
							render: (_parts, { navigation }) => {
								seen.push(JSON.stringify(navigation.location()));
								return "";
							},
						},
						page: { default: "New" },
						data: false,
					}),
				)
				.createHandler(),
		);

		await handle(new Request("http://app.test/old?x=1"));
		await handle(new Request("http://app.test/new"));
		expect(seen).toEqual([
			`{"current":"http://app.test/old?x=1"}`,
			`{"current":"http://app.test/new"}`,
		]);
	});

	test("is told the URL that the page is rendered for: the rewrite's target, with the query string", async () => {
		const seen: string[] = [];
		const renderer: ServerRenderer<string> = {
			Boundary: "Plain",
			render: (_parts, { navigation, rendered }) => {
				seen.push(navigation.location().current + " as " + rendered);
				return "";
			},
		};
		const handle = createFetchHandler(
			bartok()
				.use(
					page({
						pattern: "/old/{id}",
						renderer,
						page: {
							default: "Old",
							serverLoad: ({ ctx }: any) =>
								ctx.params.id === "7" ? rewrite("/new") : {},
						},
					}),
				)
				.use(
					page({
						pattern: "/new",
						renderer,
						page: {
							default: "New",
							head: (_props: object, { url, renderedUrl }) => ({
								title: `${url.pathname} as ${renderedUrl.pathname}`,
								canonical: renderedUrl.href,
							}),
						},
					}),
				)
				.createHandler(),
		);
		const at = async (path: string) => {
			const response = await handle(new Request("http://app.test" + path));
			return response.text();
		};

		const rewritten = await at("/old/7?x=1");
		expect(embedded(rewritten).rendered).toBe("/new?x=1");
		// The head is made of it too, and the browser makes the same head
		// again from what the document says.
		expect(rewritten).toContain("<title>/old/7 as /new</title>");
		expect(rewritten).toContain(
			`<link rel="canonical" href="http://app.test/new?x=1">`,
		);

		expect(embedded(await at("/old/8?x=1")).rendered).toBe("/old/8?x=1");
		expect(embedded(await at("/new")).rendered).toBe("/new");
		expect(seen).toEqual([
			"http://app.test/old/7?x=1 as http://app.test/new?x=1",
			"http://app.test/old/8?x=1 as http://app.test/old/8?x=1",
			"http://app.test/new as http://app.test/new",
		]);

		// A page's data says it after a rewrite alone: the browser knows
		// which page it asked the data of.
		const data = async (path: string) => {
			const response = await handle(new Request("http://app.test" + path));
			return parse(await response.text());
		};
		expect(await data(dataPath("/old/7") + "?x=1")).toMatchObject({
			route: "/new",
			rendered: "/new?x=1",
		});
		expect(await data(dataPath("/old/8") + "?x=1")).not.toHaveProperty(
			"rendered",
		);
	});

	test("may take its time", async () => {
		const { ask } = named({
			Boundary: "Plain",
			render: (parts) => Promise.resolve(written(parts)),
		});

		expect(await (await ask()).text()).toContain(`<div id="root">[Root {`);
	});

	test("may give a stream, and then the document is one: what is before the root first, and the rest when the stream ends", async () => {
		const encoder = new TextEncoder();
		let release!: () => void;
		const held = new Promise<void>((resolve) => (release = resolve));

		const { ask } = named({
			Boundary: "Plain",
			render(parts) {
				return new ReadableStream<Uint8Array>({
					async start(controller) {
						controller.enqueue(encoder.encode("<p>first</p>"));
						await held;
						controller.enqueue(encoder.encode(written(parts.slice(-1))));
						controller.close();
					},
				});
			},
		});

		const response = await ask({ "x-refuse": "1" });
		expect(response.status).toBe(403);
		expect(response.headers.get("content-type")).toBe(
			"text/html;charset=UTF-8",
		);

		const reader = response
			.body!.pipeThrough(new TextDecoderStream())
			.getReader();
		let text = "";
		while (!text.includes("<p>first</p>")) {
			text += (await reader.read()).value ?? "";
		}

		// The rest of the page is not there yet. The head is, and the data,
		// before the root: for what takes the page over while it comes.
		expect(text).toContain(
			`<meta name="bartok-pages-head-end" content="">` +
				`</head><body><script id="bartok-pages-data" type="application/json">`,
		);
		expect(text).toContain(`</script><div id="root"><p>first</p>`);
		expect(text).not.toContain("</body>");

		release();
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			text += value;
		}

		expect(
			text.endsWith(
				`<div id="root"><p>first</p>[Plain {"status":403}]</div></body></html>`,
			),
		).toBe(true);
		expect(embedded(text).failure).toEqual({ level: 1, status: 403 });
	});

	test("has its stream cancelled when the reader of the page leaves, with a reason that says so", async () => {
		let reason: unknown;
		const { ask } = named({
			Boundary: "Plain",
			render: () =>
				new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(new TextEncoder().encode("<p>first</p>"));
					},
					cancel(given) {
						reason = given;
					},
				}),
		});

		const reader = (await ask()).body!.getReader();
		await reader.read();
		await reader.cancel("gone");

		expect(reason).toBeInstanceOf(DOMException);
		expect((reason as DOMException).name).toBe("AbortError");
	});

	test("is given what the page's levels say as `renderOptions`, the inner over the outer, each as it is or from the context of the request", async () => {
		const told: unknown[] = [];
		const renderer: ServerRenderer<string> = {
			Boundary: "Plain",
			render: (parts, reach, options) => {
				told.push(options);
				return written(parts);
			},
		};

		// Nobody said anything.
		await named(renderer).ask();
		// A layout, of every request.
		await named(renderer, { options: [{ stream: false }] }).ask();
		expect(told).toEqual([{}, { stream: false }]);

		// A layout of a request, from what a hook of the app put into the
		// context, and levels inside it, which have the last word key by
		// key. A renderer may read more than the pages know of.
		const { ask } = named(renderer, {
			app: bartok().derive(
				"bot",
				(ctx) => !!ctx.request.headers.get("user-agent")?.includes("bot"),
			),
			options: [
				(ctx: { bot: boolean }) => ({ stream: !ctx.bot, nonce: "n1" }),
				// Waited for.
				async (ctx: BaseContext) => {
					await Promise.resolve();
					return ctx.request.headers.get("x-whole") ? { stream: false } : {};
				},
				{ nonce: "n2", failOnSuspenseError: true },
			],
		});
		await ask({ "user-agent": "a browser" });
		await ask({ "user-agent": "a bot" });
		await ask({ "user-agent": "a browser", "x-whole": "1" });
		expect(told.slice(2)).toEqual([
			{ stream: true, nonce: "n2", failOnSuspenseError: true },
			{ stream: false, nonce: "n2", failOnSuspenseError: true },
			{ stream: false, nonce: "n2", failOnSuspenseError: true },
		]);

		// A level that failed says nothing, and neither do those inside it.
		await ask({ "user-agent": "a browser", "x-refuse": "1" });
		expect(told[5]).toEqual({ stream: true, nonce: "n1" });
	});

	test("that gives a stream for a page that may not be one has it read to its end: the page is whole", async () => {
		const encoder = new TextEncoder();
		const { ask } = named(
			{
				Boundary: "Plain",
				render() {
					return new ReadableStream<Uint8Array>({
						async start(controller) {
							controller.enqueue(encoder.encode("<p>first</p>"));
							await new Promise((resolve) => setTimeout(resolve, 5));
							controller.enqueue(encoder.encode("<p>last</p>"));
							controller.close();
						},
					});
				},
			},
			{ options: [{ stream: false }] },
		);

		const text = await (await ask()).text();
		expect(text).toContain(`<div id="root"><p>first</p><p>last</p></div>`);
	});

	test("may take the page's scripts, to have them run while its stream comes: the document has no tag for them then, and has the data before the root", async () => {
		const scripted = (renderer: ServerRenderer<string>) =>
			createFetchHandler(
				bartok()
					.use(
						page({
							pattern: "/scripted",
							renderer,
							page: { default: "Page" },
							assets: [
								() =>
									Promise.resolve({
										default: { scripts: ["/entry.js"], css: ["/entry.css"] },
									}),
							],
						}),
					)
					.createHandler(),
			)(new Request("http://localhost/scripted"));

		const tag = `<script type="module" src="/entry.js"></script>`;
		const data = `<script id="bartok-pages-data" type="application/json">`;

		// Left alone: after the root, and after the data.
		const left = await (
			await scripted({ Boundary: "Plain", render: () => "<p>page</p>" })
		).text();
		expect(left).toContain(`<div id="root"><p>page</p></div>${data}`);
		expect(left.endsWith(`${tag}</body></html>`)).toBe(true);

		// Taken: the renderer's to write, where it will.
		let given: readonly string[] | undefined;
		const taken = await (
			await scripted({
				Boundary: "Plain",
				render(parts, reach, options, scripts) {
					given = scripts.take();
					return `<p>page</p><script type="module" src="${given[0]}" async></script>`;
				},
			})
		).text();
		expect(given).toEqual(["/entry.js"]);
		expect(taken).not.toContain(tag);
		expect(taken.indexOf(data)).toBeLessThan(taken.indexOf(`<div id="root">`));
		expect(taken.endsWith(`async></script></div></body></html>`)).toBe(true);
		// What the page needs besides is the document's still.
		expect(taken).toContain(`<link rel="stylesheet" href="/entry.css">`);
	});

	test("that throws is Bartok's 500", async () => {
		const { ask, reported } = named({
			Boundary: "Plain",
			render: () => {
				throw new Error("no render");
			},
		});

		expect((await ask()).status).toBe(500);
		// What it threw for the page, and what it threw for its own
		// boundary by itself, after every level had been tried.
		expect(reported).toEqual([new Error("no render"), new Error("no render")]);
	});
});

describe("a plugin's function for a document", () => {
	const written = (parts: readonly { component: string; props: object }[]) =>
		parts
			.map((part) => `[${part.component} ${JSON.stringify(part.props)}]`)
			.join("");
	const plain: ServerRenderer<string> = {
		Boundary: "Plain",
		render: (parts) => written(parts),
	};

	// A page with a layout, behind a hook, with the plugins' functions.
	const plugged = (
		render: ServerRender<any, string>[],
		renderer: ServerRenderer<string> = plain,
		more: Partial<AnyPageOptions<string>> = {},
	) => {
		const reported: unknown[] = [];
		const handle = createFetchHandler(
			bartok()
				.use(
					page({
						pattern: "/plugged",
						renderer,
						layouts: [{ default: "Root", serverLoad: () => ({ year: 2026 }) }],
						page: { default: "Page", serverLoad: () => ({ name: "n" }) },
						chain: chain().derive("cache", (ctx) => ({
							of: ctx.request.headers.get("x-user"),
						})),
						render,
						...more,
					}),
				)
				.createHandler({
					onUnhandledError: (error: unknown) => void reported.push(error),
				}),
		);

		return {
			reported,
			ask: (path = "/plugged", headers?: Record<string, string>) =>
				handle(new Request("http://localhost" + path, { headers })),
		};
	};

	test("is called once for a document with the request's context, and its component is around every level, the first plugin's outermost", async () => {
		const calls: unknown[] = [];
		const { ask } = plugged([
			(ctx: { cache: { of: string } }) => {
				calls.push(ctx.cache);
				return { wrap: { component: "Outer", props: ctx.cache } };
			},
			// Waited for. One that returns nothing has no part in the page.
			async () => {
				await Promise.resolve();
				return { wrap: { component: "Inner", props: {} } };
			},
			() => undefined,
			() => ({}),
		]);

		const text = await (await ask("/plugged", { "x-user": "ada" })).text();
		expect(text).toContain(
			`<div id="root">[Outer {"of":"ada"}][Inner {}][Root {"year":2026}][Page {"year":2026,"name":"n"}]</div>`,
		);
		expect(calls).toEqual([{ of: "ada" }]);
	});

	test("is called once when the page is rendered again for a component that threw, with its component around the boundary", async () => {
		let calls = 0;
		const { ask, reported } = plugged(
			[
				() => {
					calls++;
					return { wrap: { component: "Around", props: {} } };
				},
			],
			{
				Boundary: "Plain",
				render(parts) {
					if (parts.some((part) => part.component === "Page")) {
						throw new Error("page");
					}

					return written(parts);
				},
			},
		);

		const response = await ask();
		expect(response.status).toBe(500);
		const text = await response.text();
		expect(text).toContain(`<div id="root">[Around {}][Root `);
		expect(text).toContain(`[Plain `);
		expect(calls).toBe(1);
		expect(reported).toEqual([new Error("page")]);
	});

	test("has no boundary around its component: one that throws is Bartok's 500", async () => {
		const { ask, reported } = plugged(
			[() => ({ wrap: { component: "Around", props: {} } })],
			{
				Boundary: "Plain",
				render(parts) {
					if (parts[0]!.component === "Around") throw new Error("around");
					return written(parts);
				},
			},
		);

		expect((await ask()).status).toBe(500);
		expect(reported[0]).toEqual(new Error("around"));
	});

	test("writes into the head after the levels' tags and the page's style sheets, with what it has once the page was rendered", async () => {
		const seen: string[] = [];
		const { ask } = plugged(
			[
				() => ({
					wrap: { component: "Styles", props: {} },
					head: () => `<style data-plugin>${seen.join()}</style>`,
				}),
				() => ({ head: () => undefined }),
				() => ({ head: () => `<meta name="second">` }),
			],
			{
				Boundary: "Plain",
				render(parts) {
					seen.push(...parts.map((part) => part.component));
					return written(parts);
				},
			},
			{
				assets: [() => Promise.resolve({ default: { css: ["/page.css"] } })],
				page: { default: "Page", head: { title: "Plugged" } },
			},
		);

		const text = await (await ask()).text();
		expect(text).toContain(
			`<link rel="stylesheet" href="/page.css"><style data-plugin>Styles,Root,Page</style><meta name="second"></head>`,
		);
		expect(text.indexOf("<title>Plugged</title>")).toBeLessThan(
			text.indexOf("<style data-plugin>"),
		);
	});

	test("writes before the root element of a page that is whole, once, each plugin's in turn", async () => {
		let calls = 0;
		const { ask } = plugged([
			() => ({ beforeFlush: () => `<script>first(${calls++})</script>` }),
			() => ({ beforeFlush: () => undefined }),
			() => ({ beforeFlush: () => `<script>second()</script>` }),
		]);

		const text = await (await ask()).text();
		expect(text).toContain(
			`<script>first(0)</script><script>second()</script><div id="root">[Root `,
		);
		expect(calls).toBe(1);
	});

	test("writes before each part of a stream, the first time before the root element, and never inside a part that comes as several chunks", async () => {
		const encoder = new TextEncoder();
		const wait = () => new Promise((resolve) => setTimeout(resolve, 10));
		let made = 0;
		let calls = 0;
		const { ask } = plugged(
			[() => ({ beforeFlush: () => `<!--${calls++}: ${made}-->` })],
			{
				Boundary: "Plain",
				render() {
					return new ReadableStream<Uint8Array>({
						async start(controller) {
							// One part, cut where a renderer's buffer ended.
							made = 1;
							controller.enqueue(encoder.encode(`<main><p cla`));
							controller.enqueue(encoder.encode(`ss="a">one</p>`));
							await wait();
							made = 2;
							controller.enqueue(encoder.encode(`<p>two</`));
							controller.enqueue(encoder.encode(`p>`));
							controller.enqueue(encoder.encode(`</main>`));
							await wait();
							// The end by itself is no part.
							controller.close();
						},
					});
				},
			},
		);

		const text = await (await ask()).text();
		expect(text).toContain(
			`<!--0: 1--><div id="root"><main><p class="a">one</p><!--1: 2--><p>two</p></main></div>`,
		);
		expect(calls).toBe(2);
		// The data is before all of it, as in any stream.
		expect(text.indexOf(`id="bartok-pages-data"`)).toBeLessThan(
			text.indexOf("<!--0"),
		);
	});

	test("writes once for a stream that ends without anything", async () => {
		const { ask } = plugged([() => ({ beforeFlush: () => `<!--said-->` })], {
			Boundary: "Plain",
			render: () =>
				new ReadableStream<Uint8Array>({
					start: (controller) => controller.close(),
				}),
		});

		expect(await (await ask()).text()).toContain(
			`<!--said--><div id="root"></div>`,
		);
	});

	test("passes on what a stream fails with", async () => {
		const { ask } = plugged([() => ({ beforeFlush: () => "" })], {
			Boundary: "Plain",
			render: () =>
				new ReadableStream<Uint8Array>({
					async start(controller) {
						controller.enqueue(new TextEncoder().encode("<p>"));
						await new Promise((resolve) => setTimeout(resolve, 10));
						controller.error(new Error("midway"));
					},
				}),
		});

		await expect((await ask()).text()).rejects.toThrow("midway");
	});

	test("needs no hook for the document as a whole: an `afterSerialization` hook of the chain has its body, a string or a stream, and can wrap it", async () => {
		const encoder = new TextEncoder();
		const seen: string[] = [];
		// What a plugin's `serverHooks` would have: every answer of the page
		// goes through it, so it asks which one is a document.
		const wrapping = chain().afterSerialization((response) => {
			if (!response.headers.get("content-type")?.startsWith("text/html")) {
				seen.push("other");
				return;
			}

			// The body cannot be set: the hook returns the response again,
			// with another.
			const { body, status, headers } = response;
			const again = (wrapped: string | AsyncIterable<Uint8Array>) =>
				new BartokResponse(wrapped, { status, headers });
			if (typeof body === "string") {
				seen.push("string");
				return again(body.replace("</body>", "<!--end--></body>"));
			}

			seen.push("stream");
			return again(
				(async function* () {
					yield encoder.encode("<!--start-->");
					yield* body as AsyncIterable<Uint8Array>;
					yield encoder.encode("<!--end-->");
				})(),
			);
		});

		const whole = await plugged([], plain, { chain: wrapping }).ask();
		expect(await whole.text()).toMatch(/<\/div>.*<!--end--><\/body><\/html>$/);

		const streamed = await plugged(
			[],
			{
				Boundary: "Plain",
				render: () =>
					new ReadableStream<Uint8Array>({
						start(controller) {
							controller.enqueue(encoder.encode("<p>page</p>"));
							controller.close();
						},
					}),
			},
			{ chain: wrapping },
		).ask();
		expect(await streamed.text()).toMatch(
			/^<!--start--><!DOCTYPE html>.*<p>page<\/p><\/div><\/body><\/html><!--end-->$/,
		);

		await plugged([], plain, { chain: wrapping }).ask(dataPath("/plugged"));
		expect(seen).toEqual(["string", "stream", "other"]);
	});

	test("is not called for the page's data, nor for a page that the browser renders", async () => {
		let calls = 0;
		const render = [
			() => {
				calls++;
				return { beforeFlush: () => "<!--said-->" };
			},
		];

		const data = await plugged(render).ask(dataPath("/plugged"));
		expect(data.status).toBe(200);
		expect(parse(await data.text()).data).toEqual([
			{ year: 2026 },
			{ name: "n" },
		]);

		const shell = await plugged(render, plain, { mode: "client" }).ask();
		expect(await shell.text()).toContain(`<div id="root"></div>`);
		expect(calls).toBe(0);
	});

	test("that throws is Bartok's 500", async () => {
		const { ask, reported } = plugged([
			() => {
				throw new Error("no hooks");
			},
		]);

		expect((await ask()).status).toBe(500);
		expect(reported).toEqual([new Error("no hooks")]);
	});
});

describe("the nonce of a content security policy", () => {
	// An app whose chain says the nonce before its pages, as a hook that
	// writes the policy's header would.
	// It is the request's `x-nonce`, unless the test says a value.
	const signed = (options: AnyPageOptions<any>, ...fixed: [unknown?]) => {
		const reported: unknown[] = [];
		const handle = createFetchHandler(
			bartok()
				.derive("cspNonce", (ctx): unknown =>
					fixed.length > 0 ? fixed[0] : ctx.request.headers.get("x-nonce"),
				)
				.use(page(options))
				.createHandler({
					onUnhandledError: (error: unknown) => void reported.push(error),
				}),
		);

		return {
			reported,
			ask: (path: string, headers?: Record<string, string>) =>
				handle(new Request("http://localhost" + path, { headers })),
		};
	};

	const assets = [
		() =>
			Promise.resolve({
				default: {
					scripts: ["/entry.js"],
					preloads: ["/page.js"],
					css: ["/page.css"],
					styles: [
						{
							id: "/src/page.css",
							css: () => Promise.resolve({ default: "main { color: red }" }),
						},
					],
				},
			}),
	];
	const layout: LayoutModule = {
		default: (props) => h("div", null, props.children),
		Boundary: () => h("p", null, "No."),
		head: {
			title: "App",
			canonical: "http://localhost/",
			elements: [
				{ tagName: "script", key: "theme", textContent: "theme()" },
				{ tagName: "style", textContent: "p { margin: 0 }" },
				{ tagName: "link", rel: "stylesheet", href: "/own.css" },
				{ tagName: "link", rel: "preload", as: "font", href: "/a.woff2" },
				{ tagName: "link", rel: "icon", href: "/icon.png" },
			],
		},
		serverLoad: ({ ctx }) => {
			if (ctx.request.headers.get("x-fail")) throw new Error("root");
			return {};
		},
	};
	const route: AnyPageOptions<Component> = {
		pattern: "/signed",
		renderer,
		layouts: [layout],
		page: {
			default: () => h("main", null, "signed"),
			serverLoad: () => ({ name: "Ada" }),
		},
		assets,
	};

	test("is on every script, style and preload of a document, and in a tag for the browser to read", async () => {
		const { ask, reported } = signed(route);
		const document = await (await ask("/signed", { "x-nonce": "n1" })).text();

		expect(document).toContain(
			`<title>App</title>` +
				`<script nonce="n1">theme()</script>` +
				`<style nonce="n1">p { margin: 0 }</style>` +
				`<link rel="stylesheet" href="/own.css" nonce="n1">` +
				`<link rel="preload" as="font" href="/a.woff2" nonce="n1">` +
				// Neither of these is held to a policy.
				`<link rel="canonical" href="http://localhost/">` +
				`<link rel="icon" href="/icon.png">` +
				`<meta name="bartok-pages-head-end" content="">` +
				// After the head's own tags, by the name that Vite reads.
				`<meta property="csp-nonce" nonce="n1">` +
				`<style type="text/css" data-vite-dev-id="/src/page.css" nonce="n1">main { color: red }</style>` +
				`<link rel="stylesheet" href="/page.css" nonce="n1">` +
				`<link rel="modulepreload" href="/page.js" nonce="n1">` +
				`</head>`,
		);
		expect(document).toContain(
			`</script><script type="module" src="/entry.js" nonce="n1"></script></body>`,
		);
		// The data is no script that runs.
		expect(document).toContain(
			`<script id="bartok-pages-data" type="application/json">`,
		);
		expect(document.match(/nonce="/g)).toHaveLength(9);

		// One for each request.
		const next = await (await ask("/signed", { "x-nonce": "n2" })).text();
		expect(next).toContain(`<meta property="csp-nonce" nonce="n2">`);
		expect(next).not.toContain("n1");
		// And none in the page's data.
		const data = await ask(dataPath("/signed"), { "x-nonce": "n3" });
		expect(await data.text()).not.toContain("n3");
		expect(reported).toEqual([]);
	});

	test("must be what a policy can name, so that nothing has to escape it: anything else fails the document", async () => {
		for (const nonce of [
			`a"><script>b&`,
			7,
			{ nonce: "n" },
			"two words",
			"a'b",
			"=",
			"abc===",
			"a=b",
		]) {
			const { ask, reported } = signed(route, nonce);
			// Whichever level is shown.
			expect((await ask("/signed")).status).toBe(500);
			expect((await ask("/signed", { "x-fail": "1" })).status).toBe(500);
			expect(reported).toHaveLength(2);
			expect(String(reported[0])).toBe(
				"TypeError: `cspNonce` must be a base64 value, which a content security policy can name: " +
					"letters, digits, `+`, `/`, `-`, and `_`, with up to two `=` at the end, " +
					"such as the result of `crypto.randomUUID()`. Received " +
					JSON.stringify(nonce),
			);

			// The shell of a page that the browser renders too.
			const shell = signed({ ...route, mode: "client" }, nonce);
			expect((await shell.ask("/signed")).status).toBe(500);
			// The page's data has nothing of it.
			expect((await ask(dataPath("/signed"))).status).toBe(200);
		}

		// What base64 is written with, in either alphabet, and a UUID.
		for (const nonce of [
			"dGhlIG5vbmNl",
			"a+b/c==",
			"a-b_c=",
			"9f1c2d3e-0000-4000-8000-123456789abc",
		]) {
			const { ask } = signed(route, nonce);
			const document = await (await ask("/signed")).text();
			expect(document).toContain(
				`<meta property="csp-nonce" nonce="${nonce}">`,
			);
		}
	});

	test("is none where the context has none", async () => {
		for (const nonce of [undefined, "", null]) {
			const { ask } = signed(route, nonce);
			const document = await (await ask("/signed")).text();
			expect(document).toContain(`<script>theme()</script>`);
			expect(document).not.toContain("nonce");
		}
	});

	test("is in the shell of a page that the browser renders, of which no level runs", async () => {
		for (const more of [{}, { load: true }]) {
			const { ask, reported } = signed({
				...route,
				mode: "client",
				...more,
			});
			const document = await (await ask("/signed", { "x-nonce": "n4" })).text();

			expect(document).toContain(`<script nonce="n4">theme()</script>`);
			expect(document).toContain(`<meta property="csp-nonce" nonce="n4">`);
			expect(document).toContain(
				`<link rel="stylesheet" href="/page.css" nonce="n4">`,
			);
			expect(document).toContain(
				`<div id="root"></div>` +
					("load" in more
						? `<script id="bartok-pages-data" type="application/json">`
						: `<script type="module" src="/entry.js" nonce="n4">`),
			);
			expect(reported).toEqual([]);
		}
	});

	test("is in the document of a page whose outermost layout failed", async () => {
		const { ask, reported } = signed(route);
		const response = await ask("/signed", { "x-nonce": "n5", "x-fail": "1" });
		expect(response.status).toBe(500);

		const document = await response.text();
		expect(document).toContain(`<p>No.</p>`);
		expect(document).toContain(`<meta property="csp-nonce" nonce="n5">`);
		expect(document).toContain(
			`<script type="module" src="/entry.js" nonce="n5"></script>`,
		);
		// The layout's own head is not said with its boundary.
		expect(document).not.toContain("theme()");
		expect(reported).toEqual([new Error("root")]);
	});

	test("is given to the renderer, for the scripts that it writes, and to a plugin's function for a document", async () => {
		const told: unknown[] = [];
		const { ask } = signed({
			pattern: "/signed",
			renderer: {
				Boundary: "Plain",
				render(_parts, _reach, _options, scripts) {
					told.push(["renderer", scripts.nonce]);
					return scripts
						.take()
						.map(
							(src) => `<script async src="${src}" nonce="${scripts.nonce}">`,
						)
						.join("");
				},
			} satisfies ServerRenderer<string>,
			page: { default: "Page" },
			assets,
			render: [
				(_ctx, { nonce }) => {
					told.push(["plugin", nonce]);
					return {
						head: () => `<style nonce="${nonce}">a{}</style>`,
						beforeFlush: () => `<script nonce="${nonce}">sent()</script>`,
					};
				},
			],
		});

		const document = await (await ask("/signed", { "x-nonce": "n6" })).text();
		expect(told).toEqual([
			["plugin", "n6"],
			["renderer", "n6"],
		]);
		expect(document).toContain(`<style nonce="n6">a{}</style></head>`);
		expect(document).toContain(
			`<script nonce="n6">sent()</script><div id="root">` +
				`<script async src="/entry.js" nonce="n6"></div>`,
		);
	});

	test("is nothing that a renderer or a plugin is told without one", async () => {
		const told: unknown[] = [];
		const { ask } = signed(
			{
				pattern: "/signed",
				renderer: {
					Boundary: "Plain",
					render(_parts, _reach, _options, scripts) {
						told.push(scripts.nonce);
						return "";
					},
				} satisfies ServerRenderer<string>,
				page: { default: "Page" },
				render: [(_ctx, info) => void told.push(info)],
			},
			undefined,
		);

		await ask("/signed");
		expect(told).toEqual([{ nonce: undefined, services: {} }, undefined]);
	});
});

describe("a slash at the end of the path", () => {
	const about: PageModule = { default: () => h("p", null, "About") };
	const of = (options: Partial<PageOptions>) =>
		app(
			{ pattern: "/about", page: about, ...options },
			{ pattern: "/files{+rest}", page: about, ...options },
		);

	test.each([
		["a hydrated page", {}],
		["a shell", { mode: "client" as const }],
		["a shell with data", { mode: "client" as const, load: true }],
	])("%s is redirected, or has a canonical URL", async (_, options) => {
		const redirecting = of({ ...options, trailingSlash: "redirect" });
		const response = await redirecting.ask("/about/?a=1");
		expect(response.status).toBe(308);
		expect(response.headers.get("location")).toBe("/about?a=1");
		expect((await redirecting.ask("/about")).status).toBe(200);
		const file = await redirecting.ask("/files/a/");
		expect(file.headers.get("location")).toBe("/files/a");

		const canonical = of({ ...options, trailingSlash: "canonical" });
		const named = await canonical.ask("/about/");
		expect(named.status).toBe(200);
		expect(named.headers.get("link")).toBe('</about>; rel="canonical"');
	});

	test("nothing runs for a redirect, and without the option it is the page", async () => {
		let loads = 0;
		const page: PageModule = { ...about, serverLoad: () => ({ n: ++loads }) };
		await of({ page, trailingSlash: "redirect" }).ask("/about/");
		expect(loads).toBe(0);
		const response = await of({ page }).ask("/about/");
		expect(response.status).toBe(200);
		expect(response.headers.get("link")).toBeNull();
		expect(loads).toBe(1);
	});

	test("a catch-all's parameter does not have it, for a document, its data, and a form", async () => {
		const seen: string[] = [];
		const page: PageModule = {
			...about,
			serverLoad: ({ ctx }) => void seen.push(ctx.params.rest),
		};
		const { ask } = app({ pattern: "{+rest}", page });
		for (const path of ["/a", "/a/", "/a//", "/a%2F/", "/", "//"]) {
			await ask(path);
			await ask(dataPath(path));
		}
		expect(seen).toEqual(
			["/a", "/a", "/a", "/a%2F", "", ""].flatMap((rest) => [rest, rest]),
		);
	});

	test("without the option, the app's own policy is the pages' too", async () => {
		const handle = createFetchHandler(
			(bartok() as any)
				.use(trailingSlash("redirect"))
				.use(page({ renderer, pattern: "/about", page: about }))
				.createHandler(),
		);
		const response = await handle(new Request("http://localhost/about/"));
		expect(response.headers.get("location")).toBe("/about");
	});
});

describe("a page's data that the browser declined", () => {
	function pages() {
		const ran: string[] = [];
		const { ask, reported } = app(
			{
				pattern: "/things/{id}",
				id: 0,
				page: {
					default: () => h("main", null, "Thing"),
					serverLoad: ({ ctx }) => ({ thing: ctx.params.id }),
				},
				chain: chain().beforeHandler(() => void ran.push("thing")),
			},
			{
				pattern: "/old",
				id: 1,
				page: {
					default: () => h("main", null, "Old"),
					serverLoad: () => rewrite("/things/7"),
				},
			},
			{
				pattern: "{+rest}",
				id: 2,
				page: {
					default: () => h("main", null, "Nothing here"),
					serverLoad: ({ ctx }) =>
						loaded({ at: ctx.params.rest }, { status: 404 }),
				},
			},
		);
		const data = async (path: string, query: string) =>
			parse(await (await ask(dataPath(path) + query)).text()) as PagePayload;
		return { ran, ask, reported, data };
	}

	test("the page that the request names declines, before any of its hooks, and the next page's data answers", async () => {
		const { ran, data, reported } = pages();

		expect(await data("/things/7", "")).toMatchObject({
			route: 0,
			data: [{ thing: "7" }],
		});
		expect(ran).toEqual(["thing"]);

		expect(await data("/things/7", "?_declined=0")).toMatchObject({
			route: 2,
			params: { rest: "/things/7" },
			data: [{ at: "/things/7" }],
		});
		// Among others, and beside the page's own query string.
		expect(await data("/things/7", "?color=red&_declined=5,0")).toMatchObject({
			route: 2,
		});
		expect(ran).toEqual(["thing"]);

		// A page that the request does not name answers as it does.
		expect(await data("/things/7", "?_declined=2,10")).toMatchObject({
			route: 0,
		});
		expect(reported).toEqual([]);
	});

	test("a document is not declined by it", async () => {
		const { ask } = pages();
		const response = await ask("/things/7?_declined=0");
		expect(await response.text()).toContain("<main>Thing</main>");
	});

	test("after a rewrite of the server the lookup begins again, and the parameter is no part of the URL that the page is rendered for", async () => {
		const { data } = pages();

		// The page that the rewrite leads to is named, for the path that was
		// asked for: it answers at the other one.
		expect(await data("/old", "?color=red&_declined=0")).toMatchObject({
			route: 0,
			rendered: "/things/7?color=red",
			data: [{ thing: "7" }],
		});
	});
});

describe("a before-load of both sides", () => {
	function levels() {
		const ran: string[] = [];
		const given: Record<string, object> = {};
		const outer: LayoutModule = {
			default: (props) =>
				h("div", { id: "outer" }, `for ${props.user}`, props.children),
			Boundary: (props) => h("p", { id: "outer-boundary" }, props.status),
			beforeLoad(c: BeforeLoadContext<{ id: string }, BaseContext>) {
				ran.push("outer before");
				given["outer before"] = c;
				const how = c.url.searchParams.get("outer");
				if (how === "redirect") return redirect("/sign-in");
				if (how === "decline") return NO_MATCH;
				if (how === "rewrite") return rewrite("/elsewhere");
				if (how === "throw") throw new Error("outer");
				return { user: c.ctx?.request.headers.get("x-user") ?? "nobody" };
			},
			load(c: LoadContext<{ id: string }, BaseContext, { user: string }>) {
				ran.push("outer load");
				given["outer load"] = c.locals;
				return { user: c.locals.user };
			},
		};
		const inner: LayoutModule = {
			default: (props) => h("section", { id: "inner" }, props.children),
			Boundary: (props) =>
				h("p", { id: "inner-boundary" }, `${props.status} ${props.data}`),
			async beforeLoad(
				c: BeforeLoadContext<{ id: string }, BaseContext, { user: string }>,
			) {
				// The loads wait for it.
				await Promise.resolve();
				ran.push("inner before");
				given["inner before"] = c.locals;
				const how = c.url.searchParams.get("inner");
				if (how === "refuse") return refused(403, "Not yours");
				if (how === "respond") return json({ no: "locals" });
				if (how === "nothing") return;
				return { cart: `${c.locals.user}'s cart` };
			},
			// A load of the server has nothing of them: its `locals` are what
			// the before-loads of the server returned.
			serverLoad({ locals }: { locals: object }) {
				ran.push("inner load");
				return { seen: Object.keys(locals).length === 0 };
			},
		};
		const item: PageModule = {
			default: (props) => h("p", { id: "item" }, `item ${props.id}`),
			load(
				c: LoadContext<
					{ id: string },
					BaseContext,
					{ user: string; cart: string }
				>,
			) {
				ran.push("page load");
				given["page load"] = c.locals;
				return { id: c.params.id, cart: c.locals.cart };
			},
		};
		const options: PageOptions = {
			pattern: "/items/{id}",
			layouts: [outer, inner],
			page: item,
		};
		return { ran, given, options };
	}

	const elsewhere: PageOptions = {
		pattern: "/elsewhere",
		page: { default: () => h("main", null, "Elsewhere") },
	};
	const rest: PageOptions = {
		pattern: "{+rest}",
		page: {
			default: () => h("main", null, "Nothing here"),
			serverLoad: () => loaded({}, { status: 404 }),
		},
	};

	test("runs for a document, from the outermost in and before any load, and gives what it returns to the loads of both sides from its level inward", async () => {
		const { ran, given, options } = levels();
		const { ask, reported } = app(options);

		const response = await ask("/items/7?color=red", { "x-user": "ada" });
		expect(response.status).toBe(200);
		const document = await response.text();
		expect(document).toContain(
			'<div id="outer">for ada<section id="inner"><p id="item">item 7</p></section></div>',
		);
		expect(embedded(document).data).toEqual([
			{ user: "ada" },
			{ seen: true },
			{ id: "7", cart: "ada's cart" },
		]);

		expect(ran.slice(0, 2)).toEqual(["outer before", "inner before"]);
		expect(ran.slice(2).sort()).toEqual([
			"inner load",
			"outer load",
			"page load",
		]);
		// Its argument is a load's, with the locals of the layouts outside.
		const first = given["outer before"] as BeforeLoadContext<any, any>;
		expect(first.params).toEqual({ id: "7" });
		expect(first.url.href).toBe("http://localhost/items/7?color=red");
		expect(first.ctx.request.path).toBe("/items/7");
		expect(first.locals).toEqual({});
		expect(given["inner before"]).toEqual({ user: "ada" });
		// A level's load has its own layout's, and each level a copy.
		expect(given["outer load"]).toEqual({ user: "ada" });
		expect(given["page load"]).toEqual({ user: "ada", cart: "ada's cart" });
		expect(reported).toEqual([]);
	});

	test("one that returns nothing gives nothing", async () => {
		const { given, options } = levels();
		const { ask } = app(options);

		const response = await ask("/items/7?inner=nothing");
		expect(response.status).toBe(200);
		expect(given["page load"]).toEqual({ user: "nobody" });
	});

	test("does not run for the page's data: the browser runs it", async () => {
		const { ran, options } = levels();
		const { ask } = app(options);

		const response = await ask(dataPath("/items/7") + "?inner=refuse");
		expect(response.status).toBe(200);
		expect(parse(await response.text()).data).toEqual([{}, { seen: true }, {}]);
		expect(ran).toEqual(["inner load"]);
	});

	test("one that refuses is a failure of its level: the levels outside are loaded and shown, and nothing from it inward is", async () => {
		const { ran, options } = levels();
		const { ask, reported } = app(options);

		const response = await ask("/items/7?inner=refuse", { "x-user": "ada" });
		expect(response.status).toBe(403);
		const document = await response.text();
		expect(document).toContain(
			'<div id="outer">for ada<p id="inner-boundary">403 Not yours</p></div>',
		);
		const payload = embedded(document);
		expect(payload.data).toEqual([{ user: "ada" }]);
		expect(payload.failure).toEqual({
			level: 1,
			status: 403,
			data: "Not yours",
		});
		expect(ran).toEqual(["outer before", "inner before", "outer load"]);
		expect(reported).toEqual([]);
	});

	test("one that redirects, declines or rewrites does so for the document, and no load runs", async () => {
		const { ran, options } = levels();
		const { ask, reported } = app(options, elsewhere, rest);

		const redirected = await ask("/items/7?outer=redirect");
		expect(redirected.status).toBe(302);
		expect(redirected.headers.get("location")).toBe("/sign-in");

		const declined = await ask("/items/7?outer=decline");
		expect(declined.status).toBe(404);
		expect(await declined.text()).toContain("<main>Nothing here</main>");

		const rewritten = await ask("/items/7?outer=rewrite");
		expect(rewritten.status).toBe(200);
		const document = await rewritten.text();
		expect(document).toContain("<main>Elsewhere</main>");
		expect(embedded(document).rendered).toBe("/elsewhere?outer=rewrite");

		expect(ran).toEqual(["outer before", "outer before", "outer before"]);
		expect(reported).toEqual([]);
	});

	test("one that throws, or returns a response, fails its level with a 500, and is reported", async () => {
		const { options } = levels();
		const { ask, reported } = app(options);

		const thrown = await ask("/items/7?outer=throw");
		expect(thrown.status).toBe(500);
		const document = await thrown.text();
		expect(document).toContain('<p id="outer-boundary">500</p>');
		expect(embedded(document).failure.level).toBe(0);
		expect(reported).toEqual([new Error("outer")]);

		const answered = await ask("/items/7?inner=respond");
		expect(answered.status).toBe(500);
		expect(embedded(await answered.text()).failure.level).toBe(1);
		expect((reported.pop() as Error).message).toBe(
			"A `beforeLoad` of the page /items/{id} returned a response, which only a `serverBeforeLoad` can return: `beforeLoad` also runs in the browser. Return values for `locals`, `redirect()`, `refused()`, `NO_MATCH`, or `rewrite()`.",
		);
	});

	test("runs after the hooks and the before-loads of the server, of every level, and has the say where one further in had refused", async () => {
		const ran: string[] = [];
		const outer: LayoutModule = {
			default: (props) => h("div", { id: "outer" }, props.children),
			beforeLoad(c: BeforeLoadContext) {
				ran.push("both");
				if (c.url.search === "?go") return redirect("/sign-in");
				return {};
			},
		};
		const inner: LayoutModule = {
			default: (props) => h("section", null, props.children),
			Boundary: (props) => h("p", { id: "inner-boundary" }, props.status),
			serverBeforeLoad: ({ ctx }: { ctx: BaseContext }) => {
				ran.push("server");
				if (ctx.request.headers.get("x-user") === null) return refused(401);
				return {};
			},
		};
		const options: PageOptions = {
			pattern: "/p",
			layouts: [outer, inner],
			page: { default: () => h("main", null, "page") },
			chain: chain<BaseContext>()
				.beforeHandler(entering(1))
				.beforeHandler(serverBefore(1, inner.serverBeforeLoad!)),
		};
		const { ask } = app(options);

		const shown = await ask("/p", { "x-user": "ada" });
		expect(await shown.text()).toContain("<main>page</main>");
		expect(ran).toEqual(["server", "both"]);

		// The layouts outside a level that refused are loaded, with their
		// before-loads.
		const refusedInside = await ask("/p");
		expect(refusedInside.status).toBe(401);
		expect(await refusedInside.text()).toContain(
			'<div id="outer"><p id="inner-boundary">401</p></div>',
		);

		const sent = await ask("/p?go");
		expect(sent.status).toBe(302);
		expect(sent.headers.get("location")).toBe("/sign-in");
	});

	test("runs for the document of a page that the browser renders where the document has the page's data, and not for a bare shell", async () => {
		const { ran, options } = levels();
		const withData = app({ ...options, mode: "client", load: true });
		const document = await (
			await withData.ask("/items/7", { "x-user": "ada" })
		).text();
		expect(embedded(document).data).toEqual([
			{ user: "ada" },
			{ seen: true },
			{ id: "7", cart: "ada's cart" },
		]);

		ran.length = 0;
		const bare = app({ ...options, mode: "client" });
		expect((await bare.ask("/items/7?outer=redirect")).status).toBe(200);
		expect(ran).toEqual([]);
	});
});

describe("a load of both sides", () => {
	function levels() {
		const given: LoadContext<any, any>[] = [];
		const layout: LayoutModule = {
			default: (props) =>
				h("section", { id: "shop" }, `for ${props.user}`, props.children),
			load(c: LoadContext<{ id: string }, { user: string }>) {
				given.push(c);
				return { user: c.ctx?.user ?? "the browser" };
			},
		};
		const item: PageModule = {
			default: (props) => h("p", { id: "item" }, `item ${props.id}`),
			load(c: LoadContext<{ id: string }>) {
				given.push(c);
				if (c.params.id === "gone") return refused(410, "Sold");
				if (c.params.id === "moved") return redirect("/items/1");
				if (c.params.id === "odd") return json({ no: "data" });
				if (c.params.id === "next") return NO_MATCH;
				return loaded(
					{ id: c.params.id, at: new Date(0) },
					{ status: 203, headers: { "x-item": c.params.id } },
				);
			},
		};
		const options: PageOptions = {
			pattern: "/items/{id}",
			layouts: [layout],
			page: item,
			chain: chain<BaseContext>().derive("user", (ctx) =>
				ctx.request.headers.get("x-user"),
			),
		};
		return { given, options };
	}

	test("runs for a document, with the request's context beside the page's parameters and URL", async () => {
		const { given, options } = levels();
		const { ask } = app(options);

		const response = await ask("/items/7?color=red", { "x-user": "ada" });
		expect(response.status).toBe(203);
		expect(response.headers.get("x-item")).toBe("7");
		const document = await response.text();
		expect(document).toContain(
			'<section id="shop">for ada<p id="item">item 7</p></section>',
		);
		// As any load's data is written.
		expect(embedded(document).data).toEqual([
			{ user: "ada" },
			{ id: "7", at: new Date(0) },
		]);

		expect(given).toHaveLength(2);
		for (const c of given) {
			expect(c.params).toEqual({ id: "7" });
			expect(c.url.href).toBe("http://localhost/items/7?color=red");
			expect(c.ctx.user).toBe("ada");
			expect(c.ctx.request.path).toBe("/items/7");
		}
		// Each its own, as in the browser.
		expect(given[0]!.url).not.toBe(given[1]!.url);
	});

	test("does not run for the page's data, whose levels have none of it: the browser runs it", async () => {
		const { given, options } = levels();
		const { ask } = app(options);

		const response = await ask(dataPath("/items/7"), { "x-user": "ada" });
		expect(response.status).toBe(200);
		expect(response.headers.get("x-item")).toBeNull();
		expect(parse(await response.text()).data).toEqual([{}, {}]);
		expect(given).toEqual([]);
	});

	test("refuses and redirects a document as a load of the server does", async () => {
		const { options } = levels();
		const { ask, reported } = app(options);

		const gone = await ask("/items/gone");
		expect(gone.status).toBe(410);
		expect(embedded(await gone.text()).failure).toEqual({
			level: 1,
			status: 410,
			data: "Sold",
		});

		const moved = await ask("/items/moved");
		expect(moved.status).toBe(302);
		expect(moved.headers.get("location")).toBe("/items/1");
		expect(reported).toEqual([]);
	});

	test("fails its level when it returns a response, which the browser has no use for", async () => {
		const { options } = levels();
		const { ask, reported } = app(options);

		const response = await ask("/items/odd");
		expect(response.status).toBe(500);
		expect(embedded(await response.text()).failure.level).toBe(1);
		expect((reported.pop() as Error).message).toBe(
			"A `load` of the page /items/{id} returned a response, which only a `serverLoad` can return: `load` also runs in the browser. Return data, `loaded()`, `redirect()`, `refused()`, `NO_MATCH`, or `rewrite()`.",
		);
	});

	test("declines and rewrites for a document, as a load of the server does", async () => {
		const { options } = levels();
		const { ask, reported } = app(
			options,
			{
				pattern: "/items/{id}/moved",
				page: {
					default: (props) => h("p", { id: "to" }, `moved ${props.to}`),
					load: (c: LoadContext<{ id: string }>) =>
						c.params.id === "9" ? rewrite("/items/1") : { to: c.params.id },
				},
			},
			{
				pattern: "{+rest}",
				page: {
					default: () => h("main", null, "Nothing here"),
					serverLoad: () => loaded({}, { status: 404 }),
				},
			},
		);

		const declined = await ask("/items/next");
		expect(declined.status).toBe(404);
		expect(await declined.text()).toContain("<main>Nothing here</main>");

		const rewritten = await ask("/items/9/moved");
		const document = await rewritten.text();
		expect(document).toContain('<p id="item">item 1</p>');
		expect(embedded(document).rendered).toBe("/items/1");
		expect(reported).toEqual([]);
	});

	test("reads the request's signal only when the load reads it", async () => {
		let read = 0;
		const seen: unknown[] = [];
		const module: PageModule = {
			default: () => h("p", null, "page"),
			load(c: LoadContext) {
				if (c.url.search === "?signal") seen.push(c.signal);
				return {};
			},
		};
		const handle = createFetchHandler(
			(bartok() as any)
				.beforeHandler((ctx: BaseContext) => {
					const { request } = ctx;
					const signal = new AbortController().signal;
					Object.defineProperty(request, "abortSignal", {
						get() {
							read++;
							return signal;
						},
					});
				})
				.use(page({ renderer, pattern: "/p", page: module }))
				.createHandler(),
		);

		await handle(new Request("http://localhost/p"));
		expect(read).toBe(0);
		await handle(new Request("http://localhost/p?signal"));
		expect(read).toBe(1);
		expect(seen[0]).toBeInstanceOf(AbortSignal);
	});

	test("runs for the document of a page that the browser renders, where the document has the page's data", async () => {
		const { given, options } = levels();
		const { ask } = app({ ...options, mode: "client", load: true });

		const withData = embedded(
			await (await ask("/items/7", { "x-user": "ada" })).text(),
		);
		expect(withData.data).toEqual([
			{ user: "ada" },
			{ id: "7", at: new Date(0) },
		]);
		expect(given).toHaveLength(2);

		// A shell alone: nothing of the page runs for it.
		const shell = app({ ...options, mode: "client" });
		const document = await (await shell.ask("/items/7")).text();
		expect(document).not.toContain("bartok-pages-data");
		expect(given).toHaveLength(2);
	});
});
