// Pages at localized addresses, on both sides: the server's routes with
// `localizedPages()`, and the client with `localizedFind()` and the server's
// handler in the place of `fetch`.
import { bartok, chain, NO_MATCH, type BaseContext } from "bartokjs";
import { createFetchHandler } from "bartokjs/fetch";
import {
	addresses,
	byLanguage,
	type LocalizedRoutesOptions,
} from "bartokjs/localized-routes";
import { useForm, type Component } from "@bartokjs/preact";
import { renderer } from "@bartokjs/preact/server";
import { parse } from "devalue";
import { h } from "preact";
import { describe, expect, test } from "vitest";
import { createClient, type ClientRoute } from "./client.ts";
import { localizedFind } from "./localized-find.ts";
import { forms, FORMS_EXPORT, serverForm } from "./server-form.ts";
import { loaded } from "./outcome.ts";
import {
	dataPath,
	localizedPages,
	page,
	reserved,
	type PageModule as AnyPageModule,
} from "./pages.ts";
import { withoutTrailingSlash } from "./payload.ts";

type PageModule = AnyPageModule<Component>;

const site = addresses(
	byLanguage({
		languages: {
			en: { prefix: "/" },
			tr: {
				paths: {
					"/about": "/hakkinda",
					"/products": "/urunler",
					"/products/{id}": "/urunler/{id}",
				},
			},
			fr: {
				host: "example.fr",
				prefix: "/",
				paths: { "/about": "/a-propos" },
				// A query string of its own: one name, the app's own way.
				query: {
					toRoute: (queryString) => queryString.replace(/\bp=/g, "page="),
					fromRoute: (queryString) => queryString.replace(/\bpage=/g, "p="),
				},
			},
		},
		auto: "/auto",
	}),
);

// A page that says its language and its own address.
const saying = (pattern: string): PageModule => ({
	default: (props) =>
		h("main", { lang: props.lang, "data-href": props.href }, pattern),
	serverLoad: ({ ctx }: any) => ({
		lang: ctx.params.lang,
		href: site.href(pattern, ctx.params),
	}),
});

const PATTERNS = [
	"/{lang}",
	"/{lang}/about",
	"/{lang}/products/{id}",
	"/{lang}/docs{+rest}",
];
const modules = PATTERNS.map(saying);

const ORIGIN = "http://localhost";

function server(slash?: "redirect", options?: LocalizedRoutesOptions) {
	let routes: any = bartok().use(localizedPages(site, options)).use(reserved());
	PATTERNS.forEach((pattern, id) => {
		routes = routes.use(
			page({
				renderer,
				pattern,
				id,
				page: modules[id]!,
				...(slash && { trailingSlash: slash }),
			}),
		);
	});
	const handle = createFetchHandler(routes.createHandler());
	return (path: string, init?: RequestInit, origin = ORIGIN) =>
		handle(new Request(origin + path, init));
}

function client(ask: ReturnType<typeof server>, slash?: "redirect") {
	const asked: string[] = [];
	const routes: ClientRoute[] = modules.map((module) => ({
		layouts: [],
		page: () => Promise.resolve(module),
		data: true,
	}));
	const made = createClient({
		routes,
		find: localizedFind(site, PATTERNS, "localhost"),
		origin: ORIGIN,
		reload: () => {},
		fetch: (url, init) => {
			asked.push(url);
			return Promise.resolve(
				ask(url, {
					headers: init.headers as Record<string, string>,
					signal: init.signal ?? null,
				}),
			);
		},
		...(slash && { trailingSlash: slash }),
	});
	return { client: made, asked };
}

describe("the server", () => {
	const ask = server();

	test("responds with a page at each of its addresses", async () => {
		const en = await ask("/about");
		expect(en.status).toBe(200);
		expect(await en.text()).toContain(`<main lang="en" data-href="/about">`);

		const tr = await ask("/tr/hakkinda");
		expect(await tr.text()).toContain(
			`<main lang="tr" data-href="/tr/hakkinda">`,
		);

		const home = await ask("/");
		expect(await home.text()).toContain(`<main lang="en" data-href="/">`);

		const fr = await ask("/a-propos", undefined, "http://example.fr");
		expect(await fr.text()).toContain(
			`<main lang="fr" data-href="//example.fr/a-propos">`,
		);
	});

	test("has no page at a page's own path, where the page has another address", async () => {
		for (const path of ["/tr/about?x=1", "/en/about", "/en", "/fr/about"]) {
			const response = await ask(path);
			expect(response.status, path).toBe(404);
			expect(response.headers.get("location"), path).toBeNull();
		}
	});

	test("has a page's data under the page's address", async () => {
		for (const [path, lang] of [
			["/_app/data/about/data.json", "en"],
			["/_app/data/tr/hakkinda/data.json", "tr"],
			["/_app/data/data.json", "en"],
			["/_app/data/tr/data.json", "tr"],
			["/_app/data/tr/urunler/5/data.json", "tr"],
			["/_app/data/tr/docs/a/b/data.json", "tr"],
		] as const) {
			const response = await ask(path);
			expect(response.status, path).toBe(200);
			const payload: any = parse(await response.text());
			expect(payload.params.lang, path).toBe(lang);
		}

		const params = async (path: string) =>
			((await parse(await (await ask(path)).text())) as any).params;
		expect(await params("/_app/data/tr/urunler/5/data.json")).toEqual({
			lang: "tr",
			id: "5",
		});
		expect(await params("/_app/data/tr/docs/a/b/data.json")).toEqual({
			lang: "tr",
			rest: "/a/b",
		});
		expect(await params("/_app/data/docs/data.json")).toEqual({
			lang: "en",
			rest: "",
		});
	});

	test("has no data at a path that is no address", async () => {
		expect((await ask("/_app/data/xx/about/data.json")).status).toBe(404);
		expect((await ask("/_app/data/tr/a-propos/data.json")).status).toBe(404);
		// The page's own path, as the page is.
		const own = await ask("/_app/data/tr/about/data.json");
		expect(own.status).toBe(404);
		expect(own.headers.get("location")).toBeNull();
	});
});

describe("a catch-all page under the language", () => {
	// The 404 page of a localized app: `[lang]/[...notFound].page.tsx`.
	const PATTERNS = ["/{lang}", "/{lang}{+notFound}"];
	const missing: PageModule = {
		default: (props) => h("main", { lang: props.lang }, "Not found"),
		serverLoad: ({ ctx }: any) =>
			loaded({ lang: ctx.params.lang }, { status: 404 }),
	};
	const modules = [saying("/{lang}"), missing];

	for (const [name, languages] of [
		["a language without a prefix", { en: { prefix: "/" }, tr: {} }],
		["a prefix for every language", { en: {}, tr: {} }],
	] as const) {
		test(`is the page of each language's other paths, with ${name}`, async () => {
			const site = addresses(byLanguage({ languages }));
			let routes: any = bartok().use(localizedPages(site)).use(reserved());
			PATTERNS.forEach((pattern, id) => {
				routes = routes.use(
					page({ renderer, pattern, id, page: modules[id]! }),
				);
			});
			const handle = createFetchHandler(routes.createHandler());
			const ask = (path: string, language?: string) =>
				handle(
					new Request(ORIGIN + path, {
						headers: language ? { "accept-language": language } : {},
					}),
				);
			const find = localizedFind(site, PATTERNS, "localhost", []);

			const turkish = await ask("/tr/nope/x");
			expect(turkish.status).toBe(404);
			expect(await turkish.text()).toContain('<main lang="tr">Not found');
			const payload: any = parse(
				await (await ask(dataPath("/tr/nope/x"))).text(),
			);
			expect(payload.params).toEqual({ lang: "tr", notFound: "/nope/x" });
			expect(find("GET", "/tr/nope/x")).toEqual({
				found: true,
				data: 1,
				params: payload.params,
			});

			// A path under no language: the page in the language without a
			// prefix, and in the visitor's language where every language
			// has one. The data is at the path too, and the browser finds
			// the page there by the visitor's languages.
			const prefixed = !("prefix" in languages.en);
			const turkishFirst = localizedFind(site, PATTERNS, "localhost", [
				"tr-TR",
				"en",
			]);
			for (const path of ["/de/x", "/de/x/", "/"]) {
				// The home page of the language without a prefix.
				if (path === "/" && !prefixed) continue;
				const notFound = withoutTrailingSlash(path);
				const other = await ask(path);
				expect(other.status, path).toBe(404);
				expect(other.headers.get("vary")).toBe(
					prefixed ? "accept-language" : null,
				);
				expect(await other.text()).toContain('<main lang="en">Not found');
				expect(find("GET", path), path).toEqual({
					found: true,
					data: 1,
					params: { lang: "en", notFound },
				});

				const preferred = await ask(path, "tr-TR, tr;q=0.9, en;q=0.8");
				expect(preferred.status).toBe(404);
				const lang = prefixed ? "tr" : "en";
				expect(await preferred.text()).toContain(`<main lang="${lang}">`);
				const data = await ask(dataPath(path), "tr");
				expect(data.headers.get("content-type")).toContain("json");
				const payload: any = parse(await data.text());
				expect(payload.params).toEqual({ lang, notFound });
				expect(turkishFirst("GET", path)).toEqual({
					found: true,
					data: 1,
					params: payload.params,
				});
			}
			// A path that has a language has that one for every visitor.
			expect(turkishFirst("GET", prefixed ? "/en/nope" : "/nope")).toEqual({
				found: true,
				data: 1,
				params: { lang: "en", notFound: "/nope" },
			});

			// What the visitor chose comes before the browser's languages,
			// and is read each time, since a click changes it.
			let chosen: string | undefined;
			const withChoice = localizedFind(
				site,
				PATTERNS,
				"localhost",
				["en"],
				() => chosen,
			);
			for (const [choice, lang] of [
				[undefined, "en"],
				["tr", prefixed ? "tr" : "en"],
				["de", "en"],
			] as const) {
				chosen = choice;
				expect(withChoice("GET", "/de/x"), String(choice)).toEqual({
					found: true,
					data: 1,
					params: { lang, notFound: "/de/x" },
				});
				expect(withChoice("GET", "/tr/nope")).toEqual({
					found: true,
					data: 1,
					params: { lang: "tr", notFound: "/nope" },
				});
			}

			// So a language switcher has the page's other languages.
			expect(
				site
					.alternates("/{lang}{+notFound}", { notFound: "/nope" })
					.map(({ href }) => href),
			).toEqual([prefixed ? "/en/nope" : "/nope", "/tr/nope"]);
		});
	}
});

describe("a page that declined in the browser", () => {
	test("leaves its address to the next page there, in the browser's finder and for a data request that names it", async () => {
		const PATTERNS = ["/{lang}/about", "/{lang}{+notFound}"];
		const site = addresses(
			byLanguage({
				languages: { en: {}, tr: { paths: { "/about": "/hakkinda" } } },
			}),
		);
		const modules: PageModule[] = [
			{
				default: () => h("main", null, "About"),
				serverLoad: ({ ctx }: any) => ({ lang: ctx.params.lang }),
			},
			{
				default: () => h("main", null, "Not found"),
				serverLoad: ({ ctx }: any) =>
					loaded({ missing: ctx.params.notFound }, { status: 404 }),
			},
		];
		let routes: any = bartok().use(localizedPages(site)).use(reserved());
		PATTERNS.forEach((pattern, id) => {
			routes = routes.use(page({ renderer, pattern, id, page: modules[id]! }));
		});
		const handle = createFetchHandler(routes.createHandler());
		const data = async (query: string) =>
			parse(
				await (
					await handle(new Request(ORIGIN + dataPath("/tr/hakkinda") + query))
				).text(),
			) as { route: number; params: object };
		const find = localizedFind(site, PATTERNS, "localhost", []);

		expect(find("GET", "/tr/hakkinda")).toMatchObject({ found: true, data: 0 });
		expect((await data("")).route).toBe(0);

		const next = find.next!("/tr/hakkinda", new Set([0]));
		expect(next).toEqual({
			found: true,
			data: 1,
			params: { lang: "tr", notFound: "/hakkinda" },
		});
		const answered = await data("?_declined=0");
		expect(answered.route).toBe(1);
		expect(answered.params).toEqual(next.found && next.params);

		expect(find.next!("/tr/hakkinda", new Set([0, 1]))).toEqual({
			found: false,
		});
	});
});

describe("a negotiated address", () => {
	test("redirects a document to the page in the client's language", async () => {
		const ask = server();
		const to = async (path: string, language: string) => {
			const response = await ask(path, {
				headers: { "accept-language": language },
			});
			return [response.status, response.headers.get("location")];
		};

		expect(await to("/auto/about?x=1", "tr")).toEqual([
			302,
			"/tr/hakkinda?x=1",
		]);
		expect(await to("/auto/about", "de")).toEqual([302, "/about"]);
		expect(await to("/auto", "tr")).toEqual([302, "/tr"]);
		expect(await to("/auto/products/5", "tr")).toEqual([302, "/tr/urunler/5"]);
	});

	test("has no data", async () => {
		const ask = server();
		const response = await ask(dataPath("/auto/about"), {
			headers: { "accept-language": "tr" },
		});
		expect(response.status).toBe(404);
	});

	test("is a page of the app's own, where the app has one there", async () => {
		// Every language under a prefix, and the root for all of them: where
		// no server redirects, as on a static site, a page of the app is
		// there, and the address is still the home page's `x-default`.
		const prefixed = addresses(
			byLanguage({ languages: { en: {}, tr: {} }, root: true }),
		);
		const patterns = ["/", "/{lang}"];
		const pages: PageModule[] = [
			{ default: () => h("main", null, "Choose a language") },
			{ default: () => h("main", null, "Home") },
		];
		let routes: any = bartok().use(localizedPages(prefixed)).use(reserved());
		patterns.forEach((pattern, id) => {
			routes = routes.use(page({ renderer, pattern, id, page: pages[id]! }));
		});
		const handle = createFetchHandler(routes.createHandler());

		const response = await handle(
			new Request(ORIGIN + "/", { headers: { "accept-language": "tr" } }),
		);
		expect(response.status).toBe(200);
		expect(await response.text()).toContain("Choose a language");
		expect(prefixed.negotiated("/{lang}")).toBe("/");

		// The browser finds the page too, and loads no document for it.
		const find = localizedFind(prefixed, patterns, "localhost", ["tr"]);
		expect(find("GET", "/")).toEqual({ found: true, data: 0, params: {} });
		expect(find("GET", "/tr")).toEqual({
			found: true,
			data: 1,
			params: { lang: "tr" },
		});
	});
});

describe("the options of localizedRoutes()", () => {
	test("`use` is asked with the page's address, for the page and for its data", async () => {
		const asked: string[] = [];
		const ask = server(undefined, {
			use(address, route) {
				asked.push(`${route.pattern} at ${address.pattern}`);
				// Turkish is not for everybody yet.
				return address.language === "tr"
					? chain().beforeHandler((ctx) =>
							ctx.request.headers.has("x-preview") ? undefined : NO_MATCH,
						)
					: undefined;
			},
		});

		expect(asked).toContain("/{lang}/about at /tr/hakkinda");
		expect(asked).toContain(
			"/_app/data/{lang}/about/data.json at /tr/hakkinda",
		);
		// And never with an address of the data.
		expect(asked.filter((line) => / at \/_app\//.test(line))).toEqual([]);

		const preview = { headers: { "x-preview": "1" } };
		for (const path of ["/tr/hakkinda", dataPath("/tr/hakkinda")]) {
			expect((await ask(path)).status, path).toBe(404);
			expect((await ask(path, preview)).status, path).toBe(200);
		}
		for (const path of ["/about", dataPath("/about")]) {
			expect((await ask(path)).status, path).toBe(200);
		}
	});

	test("`language` chooses for a negotiated address", async () => {
		const ask = server(undefined, {
			language: (ctx) =>
				/\blang=(\w+)/.exec(ctx.request.headers.get("cookie") ?? "")?.[1],
		});
		const to = async (path: string, cookie?: string) => {
			const response = await ask(path, {
				headers: { "accept-language": "en", ...(cookie && { cookie }) },
			});
			return [response.status, response.headers.get("location")];
		};

		expect(await to("/auto/about", "lang=tr")).toEqual([302, "/tr/hakkinda"]);
		expect(await to("/auto/about", "lang=de")).toEqual([302, "/about"]);
		expect(await to("/auto/about")).toEqual([302, "/about"]);
	});

	test("the pages require what the options require", () => {
		const members = localizedPages(site, {
			use: () => chain<BaseContext & { user: string }>(),
		});
		bartok()
			.derive("user", () => "ada")
			.use(members);
		// @ts-expect-error: nothing provides `user`
		bartok().use(members);
	});
});

describe("the client", () => {
	test("shows a page of an address with the data of that address", async () => {
		const { client: made, asked } = client(server());

		const shown = await made.load("/tr/hakkinda");
		expect(asked).toEqual(["/_app/data/tr/hakkinda/data.json"]);
		expect(shown!.url).toBe(ORIGIN + "/tr/hakkinda");
		expect(shown!.page).toBe(modules[1]);
		expect(shown!.payload.route).toBe(1);
		expect(shown!.payload.params).toEqual({ lang: "tr" });
		expect(shown!.payload.data.at(-1)).toEqual({
			lang: "tr",
			href: "/tr/hakkinda",
		});

		const product = await made.load("/products/5?x=1");
		expect(asked.at(-1)).toBe("/_app/data/products/5/data.json?x=1");
		expect(product!.payload.params).toEqual({ lang: "en", id: "5" });
	});

	test("has no page at a page's own path, and leaves it to the server", async () => {
		const { client: made, asked } = client(server());

		for (const path of ["/tr/about?x=1#y", "/en", "/fr/about?x=1"]) {
			expect(made.addressOf(new URL(ORIGIN + path)).href).toBe(ORIGIN + path);
			expect(await made.prepare(path)).toEqual({ leave: ORIGIN + path });
		}
		expect(asked).toEqual([]);
	});

	test("shows the document that came at a page's own path", async () => {
		// A host of files has no document at a page's own path, and sends
		// the one that it has for a path without a file: another page's.
		const { client: made } = client(server());
		const { payload } = (await made.load("/tr/docs/missing"))!;

		expect(await made.adopt(payload, ORIGIN + "/tr/about?x=1#y")).toEqual(
			made.current(),
		);
		expect(made.current()!.url).toBe(ORIGIN + "/tr/about?x=1#y");
		expect(made.current()!.payload.route).toBe(3);
	});

	test("knows which paths are pages", () => {
		const { client: made } = client(server());
		expect(made.has("/tr/hakkinda")).toBe(true);
		expect(made.has("/tr/about")).toBe(false);
		expect(made.has("/en/about")).toBe(false);
		expect(made.has("/")).toBe(true);
		expect(made.has("/tr/docs/a/b")).toBe(true);
		expect(made.has("/xx/about")).toBe(false);
		// An address of another host.
		expect(made.has("/a-propos")).toBe(false);
		expect(made.has("/fr/about")).toBe(false);
	});

	test("leaves a negotiated address to the server", async () => {
		const { client: made, asked } = client(server());
		expect(made.has("/auto/about")).toBe(false);
		expect(made.has("/auto")).toBe(false);
		expect(await made.prepare("/auto/about?x=1")).toEqual({
			leave: ORIGIN + "/auto/about?x=1",
		});
		expect(asked).toEqual([]);

		const find = localizedFind(site, PATTERNS, "localhost");
		expect(find("GET", "/auto/about")).toEqual({ found: false });
	});

	test("finds the pages of the host that it is on", () => {
		const find = localizedFind(site, PATTERNS, "example.fr");
		expect(find("GET", "/a-propos")).toEqual({
			found: true,
			data: 1,
			params: { lang: "fr" },
		});
		expect(find("GET", "/")).toEqual({
			found: true,
			data: 0,
			params: { lang: "fr" },
		});
		// The page's own path is no page on either host.
		expect(find("GET", "/fr/about")).toEqual({ found: false });
		expect(
			localizedFind(site, PATTERNS, "localhost:5173")("GET", "/fr/about"),
		).toEqual({ found: false });
	});

	test("finds a catch-all page as the server does, with and without a slash at the end", async () => {
		const ask = server();
		const find = localizedFind(site, PATTERNS, "localhost");
		for (const path of ["/docs", "/docs/", "/docs/a/b", "/tr/docs/a/b/"]) {
			const found = find("GET", path);
			const payload: any = parse(await (await ask(dataPath(path))).text());
			expect(found, path).toEqual({
				found: true,
				data: 3,
				params: payload.params,
			});
		}
	});

	test("takes the slash off the end of an address, where the app says so", async () => {
		const ask = server("redirect");
		const { client: made } = client(ask, "redirect");

		for (const path of ["/tr/hakkinda/", "/tr/about/", "/tr/"]) {
			// As the server does, in as many steps as it takes.
			let at = path;
			for (;;) {
				const response = await ask(at);
				if (response.status !== 308) break;
				at = response.headers.get("location")!;
			}
			expect(made.addressOf(new URL(ORIGIN + path)).pathname, path).toBe(at);
		}
	});
});

describe("a server form", () => {
	const entries: string[] = [];
	const add = serverForm((_ctx: object, form: FormData) => {
		entries.push(String(form.get("text")));
		return { count: entries.length };
	});
	// As the plugin names it.
	add.id = "add";
	const module: PageModule = {
		serverLoad: () => ({ entries: [...entries] }),
		default: function Guestbook() {
			return h("form", useForm(add).props, entries.join());
		},
	};
	const handle = createFetchHandler(
		bartok()
			.use(localizedPages(site))
			.use(
				page({
					renderer,
					pattern: "/{lang}/products",
					page: module,
					forms: forms({
						add: () => Promise.resolve({ [FORMS_EXPORT]: { add } }),
					}),
				}),
			)
			.createHandler(),
	);
	const post = (path: string) =>
		handle(
			new Request(ORIGIN + path, {
				method: "POST",
				body: new URLSearchParams({ text: "hello" }),
			}),
		);

	test("is sent to the page's address, with a script and without", async () => {
		const response = await post("/tr/urunler?_action=add");
		expect(response.status).toBe(200);
		expect(await response.text()).toContain(
			'<form method="post" action="/tr/urunler?_action=add">hello</form>',
		);

		const data = await post("/_app/data/tr/urunler/data.json?_action=add");
		expect(data.status).toBe(200);
		expect((parse(await data.text()) as any).form).toMatchObject({
			id: "add",
			ok: true,
			data: { count: 2 },
		});
	});

	test("is not taken at the page's own path", async () => {
		// The path has the page's routes, which decline it: the status is
		// that of a path with a route for another method.
		expect((await post("/tr/products?_action=add")).status).toBe(405);
		expect(
			(await post("/_app/data/tr/products/data.json?_action=add")).status,
		).toBe(405);
		expect(entries).toHaveLength(2);
	});
});
