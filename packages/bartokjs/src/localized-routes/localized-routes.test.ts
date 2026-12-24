import { describe, expect, expectTypeOf, test } from "vitest";
import { createFetchHandler } from "../adapter-fetch/index.ts";
import { rewrite, type ResolvedRoute } from "../composer.ts";
import { cors } from "../cors.ts";
import { bartok, meta } from "../http.ts";
import { defineMeta } from "../composer.ts";
import { json, text } from "../response.ts";
import { addresses, byLanguage, localizedRoutes } from "./index.ts";

const site = addresses(
	byLanguage({
		languages: {
			en: { prefix: "/" },
			tr: { words: { products: "ürünler", about: "hakkinda" } },
			fr: {
				prefix: "/",
				host: "example.fr",
				words: { products: "produits", about: "a-propos" },
			},
		},
	}),
);

const show = (ctx: { params: object; route: ResolvedRoute }) =>
	json({ params: ctx.params, aliasOf: ctx.route.aliasOf ?? null });

function make(build: (app: any) => any = (app) => app) {
	const handle = createFetchHandler(
		build(
			bartok()
				.use(localizedRoutes(site))
				.get("/{lang}", show)
				.get("/{lang}/about", show)
				.get("/{lang}/products/{id}", show)
				.post("/{lang}/products", show)
				.get("/health", () => text("ok"))
				.get("/api/{lang}/about", show),
		).createHandler(),
	);

	return async (path: string, init?: RequestInit & { host?: string }) => {
		const response = await handle(
			new Request(`http://${init?.host ?? "example.com"}${path}`, {
				redirect: "manual",
				...init,
			}),
		);
		const body = await response.text();
		return response.status === 200
			? (JSON.parse(body) as unknown)
			: response.status === 308
				? `308 ${response.headers.get("location")}`
				: response.status;
	};
}

describe("byLanguage()", () => {
	const of = byLanguage({
		languages: {
			en: { prefix: "/" },
			tr: { words: { products: "urunler", new: "yeni" } },
			de: { prefix: "/at/de", host: "example.at" },
		},
	});

	test("gives each language an address, with its words for whole segments", () => {
		expect(of("/{lang}/products/{id}/new")).toEqual([
			{ pattern: "/products/{id}/new", params: { lang: "en" } },
			{ pattern: "/tr/urunler/{id}/yeni", params: { lang: "tr" } },
			{
				pattern: "/at/de/products/{id}/new",
				params: { lang: "de" },
				host: "example.at",
			},
		]);
		// Not a part of a segment, and not a segment with a parameter.
		expect(of("/{lang}/new-products/new.{ext}")![1]!.pattern).toBe(
			"/tr/new-products/new.{ext}",
		);
		expect(of("/{lang}/files{+rest}")![0]!.pattern).toBe("/files{+rest}");
	});

	test("the home page of a language is at its prefix", () => {
		expect(of("/{lang}")!.map((address) => address.pattern)).toEqual([
			"/",
			"/tr",
			"/at/de",
		]);
	});

	test("leaves a route alone that does not start with the parameter", () => {
		expect(of("/health")).toBeUndefined();
		expect(of("/api/{lang}/about")).toBeUndefined();
		expect(of("/{language}/about")).toBeUndefined();
		expect(of("/{lang}s/about")).toBeUndefined();
		expect(of("/_app/data/{lang}/about/data.json")).toBeUndefined();
	});

	test("takes another parameter, and no word from a prototype", () => {
		const other = byLanguage({ param: "locale", languages: { en: {} } });
		expect(other("/{locale}/constructor")).toEqual([
			{ pattern: "/en/constructor", params: { locale: "en" } },
		]);
		expect(other("/{lang}/about")).toBeUndefined();
	});

	test("refuses a prefix without a slash", () => {
		expect(() => byLanguage({ languages: { tr: { prefix: "tr" } } })).toThrow(
			'the prefix of "tr" must start with a slash',
		);
	});
});

describe("href()", () => {
	test("is the address for the parameters, encoded as a browser sends it", () => {
		expect(site.href("/{lang}/products/{id}", { lang: "en", id: "5" })).toBe(
			"/products/5",
		);
		expect(
			site.href("/{lang}/products/{id}", { lang: "tr", id: "a b/c" }),
		).toBe("/tr/%C3%BCr%C3%BCnler/a%20b%2Fc");
		expect(site.href("/{lang}", { lang: "en" })).toBe("/");
		expect(site.href("/{lang}", { lang: "tr" })).toBe("/tr");
	});

	test("has the host of an address that has one", () => {
		expect(site.href("/{lang}/about", { lang: "fr" })).toBe(
			"//example.fr/a-propos",
		);
	});

	test("is the route's own path for a route without addresses", () => {
		expect(site.href("/health")).toBe("/health");
		expect(site.href("/api/{lang}/about", { lang: "xx" })).toBe(
			"/api/xx/about",
		);
		expect(site.href("/files{+rest}", { rest: "/a/b?c" })).toBe(
			"/files/a/b%3Fc",
		);
	});

	test("throws for parameters that no address has, or that are missing", () => {
		expect(() => site.href("/{lang}/about", { lang: "xx" })).toThrow(
			'The route /{lang}/about has no address for the parameters {"lang":"xx"}',
		);
		expect(() =>
			site.href("/{lang}/products/{id}", { lang: "tr" } as never),
		).toThrow('requires the parameter "id"');
		expect(() =>
			site.href("/{lang}/products/{id}", { lang: "tr", id: ".." }),
		).toThrow('a "." or ".." segment');
	});

	test("is typed by the pattern", () => {
		expectTypeOf(site.href<"/{lang}/products/{id}">)
			.parameter(1)
			.toEqualTypeOf<{ lang: string; id: string }>();
		// @ts-expect-error -- the parameters are required
		expect(() => site.href("/{lang}/about")).toThrow();
		// @ts-expect-error -- a parameter is missing
		expect(() => site.href("/{lang}/products/{id}", { lang: "tr" })).toThrow();

		const limited = addresses<"/a" | "/b/{id}">(() => undefined);
		expect(limited.href("/b/{id}", { id: "1" })).toBe("/b/1");
		// @ts-expect-error -- not one of the patterns
		expect(limited.href("/c")).toBe("/c");
	});
});

describe("alternates()", () => {
	test("has every address of a page, each with its own parameters", () => {
		expect(site.alternates("/{lang}/products/{id}", { id: "5" })).toEqual([
			{ params: { lang: "en" }, href: "/products/5" },
			{ params: { lang: "tr" }, href: "/tr/%C3%BCr%C3%BCnler/5" },
			{ params: { lang: "fr" }, href: "//example.fr/produits/5" },
		]);
		// With the parameters of the page that is shown, as they are.
		expect(
			site
				.alternates("/{lang}/about", { lang: "tr" })
				.map((alternate) => alternate.href),
		).toEqual(["/about", "/tr/hakkinda", "//example.fr/a-propos"]);
		expect(site.alternates("/health")).toEqual([]);
	});
});

describe("addresses()", () => {
	test("asks for a pattern once", () => {
		let asked = 0;
		const once = addresses((pattern) => {
			asked++;
			return [{ pattern: pattern + "/x" }];
		});
		expect(once.of("/a")).toBe(once.of("/a"));
		once.href("/a");
		expect(asked).toBe(1);
	});

	test("refuses two addresses of a route that are the same", () => {
		const twice = addresses(() => [
			{ pattern: "/x", params: { lang: "en" } },
			{ pattern: "/x", params: { lang: "tr" } },
		]);
		expect(() => twice.of("/{lang}")).toThrow(
			"Two addresses of /{lang} have the pattern /x",
		);
		const hosts = addresses(() => [
			{ pattern: "/x", params: { lang: "en" }, host: "a.example" },
			{ pattern: "/x", params: { lang: "tr" }, host: "b.example" },
		]);
		expect(hosts.of("/{lang}")).toHaveLength(2);
	});
});

describe("localizedRoutes()", () => {
	const ask = make();
	const aliasOf = "/{lang}/products/{id}";

	test("answers at each address, with the address's parameters", async () => {
		expect(await ask("/products/5")).toEqual({
			params: { id: "5", lang: "en" },
			aliasOf,
		});
		expect(await ask("/tr/%C3%BCr%C3%BCnler/5")).toEqual({
			params: { id: "5", lang: "tr" },
			aliasOf,
		});
		expect(await ask("/tr/ürünler/5")).toMatchObject({
			params: { lang: "tr" },
		});
		expect(await ask("/")).toMatchObject({ params: { lang: "en" } });
		expect(await ask("/tr")).toMatchObject({ params: { lang: "tr" } });
		expect(await ask("/products", { method: "POST" })).toMatchObject({
			params: { lang: "en" },
		});
	});

	test("answers at an address with a host only on that host", async () => {
		expect(await ask("/produits/5", { host: "example.fr" })).toMatchObject({
			params: { lang: "fr" },
		});
		expect(await ask("/produits/5", { host: "EXAMPLE.fr:8080" })).toMatchObject(
			{ params: { lang: "fr" } },
		);
		expect(await ask("/produits/5")).toBe(404);
		// The home pages of two languages are at one path: the one with
		// the host is asked first.
		expect(await ask("/", { host: "example.fr" })).toMatchObject({
			params: { lang: "fr" },
		});
		expect(await ask("/")).toMatchObject({ params: { lang: "en" } });
	});

	test("redirects the route's own path to the address, with the query", async () => {
		expect(await ask("/tr/products/a%20b?page=2&x")).toBe(
			"308 /tr/%C3%BCr%C3%BCnler/a%20b?page=2&x",
		);
		expect(await ask("/en/products/5/")).toBe("308 /products/5");
		expect(await ask("/en")).toBe("308 /");
		expect(await ask("/fr/about")).toBe("308 //example.fr/a-propos");
		expect(await ask("/tr/about", { method: "HEAD" })).toBe("308 /tr/hakkinda");
	});

	test("declines the route's own path for an unknown language, or another method", async () => {
		expect(await ask("/xx/about")).toBe(404);
		expect(await ask("/tr/products", { method: "POST" })).toBe(404);
	});

	test("an unknown language goes on to the next route", async () => {
		const withRest = make((app) =>
			app.get("{+rest}", (ctx: { params: { rest: string } }) =>
				json({ notFound: ctx.params.rest }),
			),
		);
		expect(await withRest("/xx/about")).toEqual({ notFound: "/xx/about" });
		// The language without a prefix has the paths of one segment.
		expect(await withRest("/xx")).toEqual({ notFound: "/xx" });
	});

	test("leaves a route without addresses as it is", async () => {
		expect(await ask("/api/tr/about")).toEqual({
			params: { lang: "tr" },
			aliasOf: null,
		});
		expect(await ask("/api/xx/about")).toMatchObject({
			params: { lang: "xx" },
		});
	});

	test("answers a request that the app rewrote to the route's own path", async () => {
		const rewriting = make((app) =>
			app.get("/old-about", () => rewrite("/tr/about")),
		);
		expect(await rewriting("/old-about")).toEqual({
			params: { lang: "tr" },
			aliasOf: null,
		});
	});

	test("an address has the route's meta and the hooks before the plugin, once", async () => {
		const access = defineMeta<string>();
		let ran = 0;
		const handle = createFetchHandler(
			bartok()
				.beforeHandler(() => void ran++)
				.use(localizedRoutes(site))
				.get("/{lang}/about", meta(access, "members"), (ctx) =>
					text(String(access.get(ctx))),
				)
				.createHandler(),
		);
		const response = await handle(
			new Request("http://example.com/tr/hakkinda"),
		);
		expect(await response.text()).toBe("members");
		expect(ran).toBe(1);
	});

	test("a route answers at an address with its own pattern, for that address's parameters", async () => {
		const own = addresses((pattern) =>
			pattern === "/{lang}/about"
				? [
						{ pattern: "/{lang}/about", params: { lang: "en" } },
						{ pattern: "/tr/hakkinda", params: { lang: "tr" } },
					]
				: undefined,
		);
		const handle = createFetchHandler(
			bartok()
				.use(localizedRoutes(own))
				.get("/{lang}/about", (ctx) => text(ctx.params.lang))
				.createHandler(),
		);
		const status = async (path: string) => {
			const response = await handle(new Request("http://example.com" + path));
			return [response.status, response.headers.get("location")];
		};
		expect(await status("/en/about")).toEqual([200, null]);
		expect(await status("/tr/hakkinda")).toEqual([200, null]);
		expect(await status("/tr/about")).toEqual([308, "/tr/hakkinda"]);
		expect(await status("/xx/about")).toEqual([404, null]);
	});

	test("does not redirect to another host by a path with two slashes", async () => {
		const open = addresses((pattern) =>
			pattern === "/{lang}{+rest}"
				? [{ pattern: "{+rest}", params: { lang: "en" } }]
				: undefined,
		);
		const handle = createFetchHandler(
			bartok()
				.use(localizedRoutes(open))
				.get("/{lang}{+rest}", (ctx) => text(ctx.params.rest))
				.createHandler(),
		);
		const response = await handle(
			new Request("http://example.com/en//evil.example/a"),
		);
		expect(response.status).not.toBe(308);
		expect(response.headers.get("location")).toBeNull();
		const fine = await handle(new Request("http://example.com/en/a/b"));
		expect(fine.headers.get("location")).toBe("/a/b");
	});

	test("a preflight for an address is answered, with cors() on either side", async () => {
		for (const first of [true, false]) {
			const app = first
				? bartok().use(cors()).use(localizedRoutes(site))
				: bartok().use(localizedRoutes(site)).use(cors());
			const handle = createFetchHandler(
				app.delete("/{lang}/about", () => text("gone")).createHandler(),
			);
			const response = await handle(
				new Request("http://example.com/tr/hakkinda", {
					method: "OPTIONS",
					headers: {
						origin: "https://a.example",
						"access-control-request-method": "DELETE",
					},
				}),
			);
			expect(response.headers.get("access-control-allow-origin")).toBe("*");
		}
	});
});
