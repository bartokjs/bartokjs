import { describe, expect, expectTypeOf, test } from "vitest";
import { createFetchHandler } from "../adapter-fetch/index.ts";
import {
	defineMeta,
	NO_MATCH,
	rewrite,
	type ResolvedRoute,
} from "../composer.ts";
import { cookie, type Cookie } from "../cookie.ts";
import { cors } from "../cors.ts";
import { bartok, chain, meta, type Plugin } from "../http.ts";
import { queryParser, type Query } from "../query.ts";
import type { BaseContext } from "../request.ts";
import { schema, type StandardSchema } from "../schema.ts";
import { json, text } from "../response.ts";
import {
	addresses,
	addressMatcher,
	byLanguage,
	bySegment,
	localizedRoutes,
	type Addresses,
} from "./index.ts";

const site = addresses(
	byLanguage({
		languages: {
			en: { prefix: "/" },
			tr: {
				paths: {
					"/about": "/hakkinda",
					"/products": "/ürünler",
					"/products/{id}": "/ürünler/{id}",
				},
			},
			fr: {
				prefix: "/",
				host: "example.fr",
				paths: {
					"/about": "/a-propos",
					"/products": "/produits",
					"/products/{id}": "/produits/{id}",
				},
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
			: response.status;
	};
}

describe("byLanguage()", () => {
	const of = byLanguage({
		languages: {
			en: { prefix: "/" },
			tr: {
				paths: {
					"/products": "/urunler",
					"/products/{id}/new": "/urunler/{id}/yeni",
					"/users/new": "/kullanicilar/ekle",
					"/compare/{a}/with/{b}": "/{b}/ile/{a}/karsilastir",
					"/files{+rest}": "/dosyalar{+rest}",
				},
			},
			de: { prefix: "/at/de", host: "example.at" },
		},
	});

	test("gives each language an address, with its path for the route's", () => {
		expect(of("/{lang}/products/{id}/new")).toEqual([
			{
				pattern: "/products/{id}/new",
				params: { lang: "en" },
				language: "en",
			},
			{
				pattern: "/tr/urunler/{id}/yeni",
				params: { lang: "tr" },
				language: "tr",
			},
			{
				pattern: "/at/de/products/{id}/new",
				params: { lang: "de" },
				language: "de",
				host: "example.at",
			},
		]);
		// A word has the translation of the path that it is in.
		expect(of("/{lang}/users/new")![1]!.pattern).toBe("/tr/kullanicilar/ekle");
		// The parameters can be in another order.
		expect(of("/{lang}/compare/{a}/with/{b}")![1]!.pattern).toBe(
			"/tr/{b}/ile/{a}/karsilastir",
		);
		expect(of("/{lang}/files{+rest}")![1]!.pattern).toBe("/tr/dosyalar{+rest}");
	});

	test("a path without an entry stays as it is", () => {
		// The table has the whole path, and no part of one.
		expect(of("/{lang}/products/{id}")![1]!.pattern).toBe("/tr/products/{id}");
		expect(of("/{lang}/users")![1]!.pattern).toBe("/tr/users");
	});

	test("a catch-all route has an address in each language", () => {
		// Its pattern has no slash after the language: the rest parameter
		// stands for it.
		expect(of("/{lang}{+missing}")).toEqual([
			{ pattern: "{+missing}", params: { lang: "en" }, language: "en" },
			// The route's own path with the language, where the language's
			// prefix is its tag: the route answers there itself.
			{
				pattern: "/{lang}{+missing}",
				params: { lang: "tr" },
				language: "tr",
			},
			{
				pattern: "/at/de{+missing}",
				params: { lang: "de" },
				language: "de",
				host: "example.at",
			},
		]);
		// A parameter that only begins like the language's is another one.
		expect(of("/{language}{+missing}")).toBeUndefined();

		// Its path is the parameter alone, which no language translates.
		const translated = byLanguage({
			languages: {
				en: {},
				tr: { paths: bySegment({ about: "hakkinda" }) },
				es: { paths: () => "/todo" },
			},
			auto: "/auto",
			root: true,
		});
		expect(
			translated("/{lang}{+missing}")!.map((address) => address.pattern),
		).toEqual([
			"/{lang}{+missing}",
			"/{lang}{+missing}",
			"/{lang}{+missing}",
			"{+missing}",
		]);
		// Every language has a prefix, so the route has every other path
		// too, in the client's language. Neither `auto` nor `root` adds a
		// redirect for it.
		expect(translated("/{lang}{+missing}")![3]).toEqual({
			pattern: "{+missing}",
			negotiated: "in-place",
		});
		// A language with a host has the paths of its host alone.
		const hosted = byLanguage({
			languages: {
				en: { prefix: "/", host: "example.com" },
				tr: { prefix: "/", host: "example.com.tr" },
			},
		});
		expect(hosted("/{lang}{+missing}")).toEqual([
			{
				pattern: "{+missing}",
				params: { lang: "en" },
				language: "en",
				host: "example.com",
			},
			{
				pattern: "{+missing}",
				params: { lang: "tr" },
				language: "tr",
				host: "example.com.tr",
			},
			{ pattern: "{+missing}", negotiated: "in-place" },
		]);
		const here = addresses(translated);
		expect(
			here
				.alternates("/{lang}{+missing}", { missing: "/a/b" })
				.map(({ href }) => href),
		).toEqual(["/en/a/b", "/tr/a/b", "/es/a/b"]);
	});

	test("the home page of a language is at its prefix", () => {
		expect(of("/{lang}")!.map((address) => address.pattern)).toEqual([
			"/",
			"/tr",
			"/at/de",
		]);

		// Unless the language has a path for it.
		const home = byLanguage({
			languages: {
				en: { prefix: "/", paths: { "/": "/home" } },
				tr: { paths: { "/": "/anasayfa", "/about": "/" } },
			},
		});
		expect(home("/{lang}")!.map((address) => address.pattern)).toEqual([
			"/home",
			"/tr/anasayfa",
		]);
		expect(home("/{lang}/about")!.map((address) => address.pattern)).toEqual([
			"/about",
			"/tr",
		]);
	});

	test("leaves a route alone that does not start with the parameter", () => {
		expect(of("/health")).toBeUndefined();
		expect(of("/api/{lang}/about")).toBeUndefined();
		expect(of("/{language}/about")).toBeUndefined();
		expect(of("/{lang}s/about")).toBeUndefined();
		expect(of("/_app/data/{lang}/about/data.json")).toBeUndefined();
	});

	test("takes another parameter, and no path from a prototype", () => {
		const other = byLanguage({
			param: "locale",
			languages: { en: { paths: Object.create({ "/about": "/x" }) } },
		});
		expect(other("/{locale}/about")).toEqual([
			{ pattern: "/en/about", params: { locale: "en" }, language: "en" },
		]);
		expect(other("/{lang}/about")).toBeUndefined();
	});

	test("takes a function for a language's paths", () => {
		const asked: string[] = [];
		const withFunction = byLanguage({
			languages: {
				en: { prefix: "/" },
				tr: {
					paths(path) {
						asked.push(path);
						return path === "/about" ? "/hakkinda" : undefined;
					},
				},
			},
		});

		expect(withFunction("/{lang}/about")![1]!.pattern).toBe("/tr/hakkinda");
		expect(withFunction("/{lang}/users/{id}")![1]!.pattern).toBe(
			"/tr/users/{id}",
		);
		expect(withFunction("/{lang}")![1]!.pattern).toBe("/tr");
		expect(asked).toEqual(["/about", "/users/{id}", "/"]);
	});

	test("refuses a prefix without a slash", () => {
		expect(() => byLanguage({ languages: { tr: { prefix: "tr" } } })).toThrow(
			'the prefix of "tr" must start with a slash',
		);
	});

	test("refuses a translated path without a slash, or with other parameters", () => {
		const bad = byLanguage({
			languages: {
				tr: {
					paths: {
						"/about": "hakkinda",
						"/articles/{id}": "/makaleler/{kimlik}",
						"/files{+rest}": "/dosyalar/{rest}",
						"/users/{id}": "/kullanicilar",
					},
				},
			},
		});

		expect(() => bad("/{lang}/about")).toThrow(
			'the path of "tr" for /about must start with a slash. Got "hakkinda"',
		);
		expect(() => bad("/{lang}/articles/{id}")).toThrow(
			'the path of "tr" for /articles/{id} must have the same parameters. Got "/makaleler/{kimlik}"',
		);
		expect(() => bad("/{lang}/files{+rest}")).toThrow("the same parameters");
		expect(() => bad("/{lang}/users/{id}")).toThrow("the same parameters");
	});
});

describe("byLanguage() with paths that redirect to a language", () => {
	test("`auto` gives every route a negotiated address under the prefix", () => {
		const of = byLanguage({
			languages: {
				en: { prefix: "/" },
				tr: { paths: { "/about": "/hakkinda" } },
			},
			auto: "/auto",
		});
		expect(of("/{lang}/about")).toEqual([
			{ pattern: "/about", params: { lang: "en" }, language: "en" },
			{ pattern: "/tr/hakkinda", params: { lang: "tr" }, language: "tr" },
			// The route's own path, and no language's.
			{ pattern: "/auto/about", negotiated: true },
		]);
		expect(of("/{lang}")![2]).toEqual({ pattern: "/auto", negotiated: true });
		expect(of("/{lang}/products/{id}")![2]!.pattern).toBe(
			"/auto/products/{id}",
		);
		expect(of("/health")).toBeUndefined();
	});

	test("`root` gives the home page a negotiated address at the root", () => {
		const of = byLanguage({ languages: { en: {}, tr: {} }, root: true });
		expect(of("/{lang}")).toEqual([
			{ pattern: "/en", params: { lang: "en" }, language: "en" },
			{ pattern: "/tr", params: { lang: "tr" }, language: "tr" },
			{ pattern: "/", negotiated: true },
		]);
		expect(of("/{lang}/about")).toHaveLength(2);
	});

	test("with both, the root is the home page's first", () => {
		const both = addresses(
			byLanguage({
				languages: { en: {}, es: {} },
				root: true,
				auto: "/auto",
			}),
		);
		expect(both.of("/{lang}").map((address) => address.pattern)).toEqual([
			"/en",
			"/es",
			"/",
			"/auto",
		]);
		expect(both.negotiated("/{lang}")).toBe("/");
		expect(both.negotiated("/{lang}/about")).toBe("/auto/about");
		expect(both.hreflang("/{lang}", "https://example.com").at(-1)).toEqual({
			hreflang: "x-default",
			href: "https://example.com/",
		});
	});

	test("`auto` can be the root, for every path without a language", () => {
		const of = byLanguage({
			languages: { en: {}, tr: {} },
			auto: "/",
			root: true,
		});
		expect(of("/{lang}")!.slice(2)).toEqual([
			{ pattern: "/", negotiated: true },
		]);
		expect(of("/{lang}/about")!.slice(2)).toEqual([
			{ pattern: "/about", negotiated: true },
		]);
	});

	test("refuses `auto` without a slash, and `root` where a language is there", () => {
		expect(() => byLanguage({ languages: { en: {} }, auto: "auto" })).toThrow(
			'`auto` must start with a slash, as in "/auto". Got "auto"',
		);
		expect(() =>
			byLanguage({ languages: { en: { prefix: "/" }, tr: {} }, root: true }),
		).toThrow(
			'`root` requires a prefix or a host for every language. The home page of "en" is at /',
		);
		// A language with a host has its own root.
		expect(() =>
			byLanguage({
				languages: { en: { prefix: "/", host: "example.com" }, tr: {} },
				root: true,
			}),
		).not.toThrow();
	});
});

describe("bySegment()", () => {
	const of = byLanguage({
		languages: {
			tr: { paths: bySegment({ products: "urunler", new: "yeni" }) },
		},
	});

	test("translates whole segments, each with its one word", () => {
		expect(of("/{lang}/products/{id}/new")![0]!.pattern).toBe(
			"/tr/urunler/{id}/yeni",
		);
		expect(of("/{lang}")![0]!.pattern).toBe("/tr");
		// Not a part of a segment, and not a segment with a parameter.
		expect(of("/{lang}/new-products/new.{ext}")![0]!.pattern).toBe(
			"/tr/new-products/new.{ext}",
		);
		// And no word from a prototype.
		expect(of("/{lang}/constructor")![0]!.pattern).toBe("/tr/constructor");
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

		// Each pattern of several has its own parameters.
		expect(limited.href("/a")).toBe("/a");
		const several = addresses<"/{lang}" | "/{lang}/b/{id}">(() => undefined);
		expect(several.href("/{lang}", { lang: "en" })).toBe("/en");
		expect(several.alternates("/{lang}", {})).toEqual([]);
		// @ts-expect-error -- a parameter of this pattern is missing
		expect(() => several.href("/{lang}/b/{id}", { lang: "en" })).toThrow();
	});
});

describe("at()", () => {
	test("an address on another host has the port of the page that links to it", () => {
		const here = site.at("http://localhost:5173/tr/hakkinda?x=1");
		expect(here.href("/{lang}/about", { lang: "fr" })).toBe(
			"//example.fr:5173/a-propos",
		);
		// An address without a host is a path, as it was.
		expect(here.href("/{lang}/about", { lang: "tr" })).toBe("/tr/hakkinda");
		expect(here.href("/health")).toBe("/health");
		expect(
			here.alternates("/{lang}/about").map((alternate) => alternate.href),
		).toEqual(["/about", "/tr/hakkinda", "//example.fr:5173/a-propos"]);

		// A page without a port links without one.
		expect(
			site.at(new URL("https://example.com/")).href("/{lang}", { lang: "fr" }),
		).toBe("//example.fr/");
	});

	test("an address on the page's own host is a path", () => {
		const here = site.at("http://EXAMPLE.fr:5173/");
		expect(here.href("/{lang}/about", { lang: "fr" })).toBe("/a-propos");
		expect(here.href("/{lang}/about", { lang: "en" })).toBe("/about");
		expect(here.alternates("/{lang}/products/{id}", { id: "5" })[2]).toEqual({
			params: { lang: "fr" },
			href: "/produits/5",
			language: "fr",
		});
	});

	test("the port of an address's own host stays, and a path is never another host", () => {
		const own = addresses(() => [
			{ pattern: "/a", params: { v: "1" }, host: "a.localhost:3000" },
			{ pattern: "{+rest}", params: { v: "2" }, host: "b.localhost" },
		]);
		const here = own.at("http://b.localhost:5173/");
		expect(here.href("/{v}{+rest}", { v: "1", rest: "" })).toBe(
			"//a.localhost:3000/a",
		);
		expect(here.href("/{v}{+rest}", { v: "2", rest: "/x" })).toBe("/x");
		// Two slashes at the start of a path would be a host.
		expect(here.href("/{v}{+rest}", { v: "2", rest: "//evil.example" })).toBe(
			"//b.localhost:5173//evil.example",
		);
	});

	test("has the same addresses, and refuses what is no URL", () => {
		const here = site.at("http://localhost:5173");
		expect(here.of("/{lang}/about")).toBe(site.of("/{lang}/about"));
		expect(here.at("https://example.fr").href("/{lang}", { lang: "fr" })).toBe(
			"/",
		);
		expect(() => site.at("localhost")).toThrow(TypeError);
	});
});

describe("alternates()", () => {
	test("has every address of a page, each with its own parameters", () => {
		expect(site.alternates("/{lang}/products/{id}", { id: "5" })).toEqual([
			{ params: { lang: "en" }, href: "/products/5", language: "en" },
			{
				params: { lang: "tr" },
				href: "/tr/%C3%BCr%C3%BCnler/5",
				language: "tr",
			},
			{
				params: { lang: "fr" },
				href: "//example.fr/produits/5",
				language: "fr",
			},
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

describe("a negotiated address", () => {
	const auto = addresses(
		byLanguage({
			languages: {
				en: { prefix: "/" },
				tr: { paths: { "/about": "/hakkinda" } },
				fr: { prefix: "/", host: "example.fr" },
			},
			auto: "/auto",
		}),
	);

	test("is no address of href() or of alternates()", () => {
		expect(auto.href("/{lang}/about", { lang: "tr" })).toBe("/tr/hakkinda");
		expect(() => auto.href("/{lang}/about", { lang: "auto" })).toThrow(
			"has no address for the parameters",
		);
		expect(() => auto.href("/{lang}/about", {} as { lang: string })).toThrow(
			"has no address for the parameters",
		);
		expect(
			auto.alternates("/{lang}/about").map((alternate) => alternate.href),
		).toEqual(["/about", "/tr/hakkinda", "//example.fr/about"]);
	});

	test("negotiated() is its path, for the parameters that it has", () => {
		expect(auto.negotiated("/{lang}/about")).toBe("/auto/about");
		expect(auto.negotiated("/{lang}/products/{id}", { id: "a b" })).toBe(
			"/auto/products/a%20b",
		);
		// A language that is given too is not in the path.
		expect(
			auto.negotiated("/{lang}/products/{id}", { lang: "tr", id: "5" }),
		).toBe("/auto/products/5");
		expect(() => auto.negotiated("/{lang}/products/{id}")).toThrow(TypeError);
		// A route without one, and a route without addresses.
		expect(site.negotiated("/{lang}/about")).toBeUndefined();
		expect(auto.negotiated("/health")).toBeUndefined();

		expectTypeOf(auto.negotiated("/{lang}/about")).toEqualTypeOf<
			string | undefined
		>();
	});

	test("negotiated() of at() has the host as the page links to it", () => {
		const hosted = addresses((pattern) =>
			pattern === "/{lang}"
				? [
						{ pattern: "/en", params: { lang: "en" }, language: "en" },
						{ pattern: "/", negotiated: true, host: "example.com" },
						// Not this one: the first.
						{ pattern: "/any", negotiated: true },
					]
				: [],
		);
		expect(hosted.negotiated("/{lang}")).toBe("//example.com/");
		expect(hosted.at("http://example.com:3000/en").negotiated("/{lang}")).toBe(
			"/",
		);
		expect(hosted.at("http://localhost:3000/en").negotiated("/{lang}")).toBe(
			"//example.com:3000/",
		);
	});

	test("hreflang() has a link for each language, and the negotiated address as the default", () => {
		expect(
			auto.hreflang("/{lang}/products/{id}", "https://example.com/x?y=1", {
				id: "a b",
			}),
		).toEqual([
			{ hreflang: "en", href: "https://example.com/products/a%20b" },
			{ hreflang: "tr", href: "https://example.com/tr/products/a%20b" },
			{ hreflang: "fr", href: "https://example.fr/products/a%20b" },
			{
				hreflang: "x-default",
				href: "https://example.com/auto/products/a%20b",
			},
		]);
		// The base can be a URL, and its scheme is the other hosts' too.
		expect(
			auto
				.hreflang("/{lang}", new URL("http://localhost:3000/tr"))
				.map((link) => link.href),
		).toEqual([
			"http://localhost:3000/",
			"http://localhost:3000/tr",
			// With the port of the base, as a link from there.
			"http://example.fr:3000/",
			"http://localhost:3000/auto",
		]);
	});

	test("hreflang() has no default without a negotiated address, and nothing without a language", () => {
		expect(
			site
				.hreflang("/{lang}/about", "https://example.com")
				.map((link) => [link.hreflang, link.href]),
		).toEqual([
			["en", "https://example.com/about"],
			["tr", "https://example.com/tr/hakkinda"],
			["fr", "https://example.fr/a-propos"],
		]);
		expect(site.hreflang("/health", "https://example.com")).toEqual([]);

		const plain = addresses(() => [
			{ pattern: "/a", params: { v: "1" } },
			{ pattern: "/b", params: { v: "2" }, language: "en" },
			{ pattern: "/c", params: { v: "3" }, language: "en" },
		]);
		// One link for a language: the first address that has it.
		expect(plain.hreflang("/{v}", "https://example.com")).toEqual([
			{ hreflang: "en", href: "https://example.com/b" },
		]);
	});

	const handle = createFetchHandler(
		bartok()
			.use(localizedRoutes(auto))
			.get("/{lang}", show)
			.get("/{lang}/about", show)
			.get("/{lang}/products/{id}", show)
			.post("/{lang}/products", show)
			.post("/{lang}/about", show)
			.get("{+rest}", () => text("no such page", { status: 404 }))
			.createHandler(),
	);
	const ask = async (
		path: string,
		language?: string,
		init?: RequestInit & { host?: string },
	) => {
		const response = await handle(
			new Request(`http://${init?.host ?? "example.com"}${path}`, {
				...init,
				headers: language === undefined ? {} : { "accept-language": language },
			}),
		);
		return response.status === 302
			? `302 ${response.headers.get("location")}`
			: response.status;
	};

	test("redirects to the address in the client's language", async () => {
		expect(await ask("/auto/about", "tr-TR,tr;q=0.9,en;q=0.8")).toBe(
			"302 /tr/hakkinda",
		);
		expect(await ask("/auto/about", "en-GB")).toBe("302 /about");
		expect(await ask("/auto/about", "de, fr;q=0.5, en;q=0.1")).toBe(
			"302 //example.fr/about",
		);
		expect(await ask("/auto/products/a%20b", "tr")).toBe(
			"302 /tr/products/a%20b",
		);
		expect(await ask("/auto", "tr")).toBe("302 /tr");
		expect(await ask("/auto/", "en")).toBe("302 /");
	});

	test("redirects to another host with the request's port", async () => {
		expect(await ask("/auto/about", "fr", { host: "example.com:8080" })).toBe(
			"302 //example.fr:8080/about",
		);
		expect(await ask("/auto/about", "fr", { host: "example.fr:8080" })).toBe(
			"302 /about",
		);
	});

	test("redirects to the first language for a client that accepts none", async () => {
		expect(await ask("/auto/about")).toBe("302 /about");
		expect(await ask("/auto/about", "de")).toBe("302 /about");
		expect(await ask("/auto/about", "*")).toBe("302 /about");
		expect(await ask("/auto/about", "en;q=0, tr;q=0")).toBe("302 /about");
	});

	test("keeps the query string, and says what the answer depends on", async () => {
		const response = await handle(
			new Request("http://example.com/auto/about?x=1&y", {
				headers: { "accept-language": "tr" },
			}),
		);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe("/tr/hakkinda?x=1&y");
		expect(response.headers.get("vary")).toBe("accept-language");
		expect(await response.text()).toBe("");

		expect(await ask("/auto/about", "tr", { method: "HEAD" })).toBe(
			"302 /tr/hakkinda",
		);
	});

	test("is for GET alone, and for a route that has one", async () => {
		// The page's own route for POST has no negotiated address.
		expect(await ask("/auto/about", "tr", { method: "POST" })).toBe(405);
		// And a route for POST alone has none at all: the catch-all answers.
		expect(await ask("/auto/products", "tr")).toBe(404);
		expect(await ask("/auto/nothing", "tr")).toBe(404);
	});

	test("`root` redirects the root to a language's home page", async () => {
		const prefixed = addresses(
			byLanguage({ languages: { en: {}, tr: {} }, root: true }),
		);
		const root = createFetchHandler(
			bartok()
				.use(localizedRoutes(prefixed))
				.get("/{lang}", show)
				.get("/{lang}/about", show)
				.createHandler(),
		);
		const at = async (path: string, language: string) => {
			const response = await root(
				new Request("http://example.com" + path, {
					headers: { "accept-language": language },
				}),
			);
			return [response.status, response.headers.get("location")];
		};

		expect(await at("/", "tr")).toEqual([302, "/tr"]);
		expect(await at("/?x=1", "de")).toEqual([302, "/en?x=1"]);
		expect(await at("/tr", "en")).toEqual([200, null]);
		expect(await at("/about", "tr")).toEqual([404, null]);
	});

	test("a route of the app's own at the address comes before the redirect", async () => {
		const prefixed = addresses(
			byLanguage({ languages: { en: {}, tr: {} }, root: true, auto: "/auto" }),
		);
		const make = (declines: boolean) => {
			const own = () => (declines ? NO_MATCH : text("own"));
			const handle = createFetchHandler(
				bartok()
					.use(localizedRoutes(prefixed))
					.get("/{lang}", show)
					.get("/{lang}/about", show)
					// After the routes whose addresses they are at.
					.get("/", own)
					.get("/auto/about", own)
					.createHandler(),
			);
			return async (path: string) => {
				const response = await handle(
					new Request("http://example.com" + path, {
						headers: { "accept-language": "tr" },
					}),
				);
				return [
					response.status,
					response.headers.get("location") ?? (await response.text()),
				];
			};
		};

		const responding = make(false);
		expect(await responding("/")).toEqual([200, "own"]);
		expect(await responding("/auto/about")).toEqual([200, "own"]);

		// The redirect is behind it, for a request that it declines.
		const declining = make(true);
		expect(await declining("/")).toEqual([302, "/tr"]);
		expect(await declining("/auto/about")).toEqual([302, "/tr/about"]);

		// The address is still the route's, for a link and for `x-default`.
		expect(prefixed.negotiated("/{lang}")).toBe("/");
		expect(prefixed.hreflang("/{lang}", "https://example.com").at(-1)).toEqual({
			hreflang: "x-default",
			href: "https://example.com/",
		});

		// The browser's matcher finds the app's own route there too, wherever
		// it is among the patterns.
		const patterns = ["/", "/{lang}", "/{lang}/about", "/auto/about"];
		const matcher = addressMatcher(prefixed, patterns, "example.com");
		expect(matcher.match("/")).toEqual({ route: 0, params: {} });
		expect(matcher.match("/auto/about")).toEqual({ route: 3, params: {} });
		expect(matcher.match("/auto")).toEqual({ negotiated: true });
	});

	test("with a host, redirects on that host alone", async () => {
		const hosted = addresses(() => [
			{ pattern: "/en", params: { lang: "en" }, language: "en" },
			{ pattern: "/go", negotiated: true, host: "example.com" },
		]);
		const one = createFetchHandler(
			bartok()
				.use(localizedRoutes(hosted))
				.get("/{lang}", show)
				.createHandler(),
		);
		const status = async (host: string) =>
			(await one(new Request(`http://${host}/go`))).status;

		expect(await status("example.com")).toBe(302);
		expect(await status("example.com:8080")).toBe(302);
		expect(await status("example.org")).toBe(404);
	});

	test("refuses a route that has no language to redirect to", () => {
		const none = addresses(() => [
			{ pattern: "/en", params: { lang: "en" } },
			{ pattern: "/go", negotiated: true },
		]);
		expect(() =>
			bartok().use(localizedRoutes(none)).get("/{lang}", show).createHandler(),
		).toThrow(
			"The route /{lang} has the negotiated address /go, and no address with a `language` to redirect to",
		);
	});
});

describe("a negotiated address with a language that the app chooses", () => {
	const auto = addresses(
		byLanguage({
			languages: {
				en: { prefix: "/" },
				es: { paths: { "/about": "/acerca-de" } },
				fr: { prefix: "/", host: "example.fr" },
			},
			auto: "/auto",
		}),
	);
	const calls: string[] = [];
	const app = bartok()
		.use(cookie())
		.use(
			localizedRoutes(auto, {
				language(ctx: BaseContext & { cookie: Cookie }, languages) {
					calls.push(`${ctx.request.path} ${languages.join()}`);
					const chosen = ctx.cookie.get("lang");
					// A promise too.
					return chosen === "later" ? Promise.resolve("es") : chosen;
				},
			}),
		)
		.get("/{lang}", show)
		.get("/{lang}/about", show);
	const handle = createFetchHandler(app.createHandler());
	const ask = async (path: string, lang?: string, accepted?: string) => {
		const response = await handle(
			new Request("http://example.com" + path, {
				headers: {
					...(lang !== undefined && { cookie: `lang=${lang}` }),
					...(accepted !== undefined && { "accept-language": accepted }),
				},
			}),
		);
		return response.status === 302
			? `302 ${response.headers.get("location")}`
			: response.status;
	};

	test("redirects to the language that the function returns, before the header's", async () => {
		calls.length = 0;
		expect(await ask("/auto/about?a=1", "es", "fr,en")).toBe(
			"302 /es/acerca-de?a=1",
		);
		expect(await ask("/auto/about", "fr", "es")).toBe("302 //example.fr/about");
		expect(await ask("/auto/about", "later", "en")).toBe("302 /es/acerca-de");
		// The languages of the route's addresses, in their order.
		expect(calls).toEqual([
			"/auto/about en,es,fr",
			"/auto/about en,es,fr",
			"/auto/about en,es,fr",
		]);
	});

	test("the header decides when the function returns nothing, or no language of the route", async () => {
		expect(await ask("/auto/about", undefined, "es")).toBe("302 /es/acerca-de");
		expect(await ask("/auto/about", "de", "es")).toBe("302 /es/acerca-de");
		expect(await ask("/auto/about", "toString", "es")).toBe(
			"302 /es/acerca-de",
		);
		// And the first language, for a client that accepts none.
		expect(await ask("/auto/about", "de")).toBe("302 /about");
	});

	test("is asked for a negotiated address alone", async () => {
		calls.length = 0;
		expect(await ask("/es/acerca-de", "en")).toBe(200);
		expect(await ask("/about", "es")).toBe(200);
		expect(calls).toEqual([]);
	});

	test("is not asked on a host that the address is not on", async () => {
		const hosted = addresses((pattern) =>
			pattern === "/{lang}"
				? [
						{ pattern: "/en", params: { lang: "en" }, language: "en" },
						{ pattern: "/es", params: { lang: "es" }, language: "es" },
						{ pattern: "/", negotiated: true, host: "example.com" },
					]
				: [],
		);
		let asked = 0;
		const handle = createFetchHandler(
			bartok()
				.use(localizedRoutes(hosted, { language: () => (asked++, "es") }))
				.get("/{lang}", show)
				.createHandler(),
		);
		const other = await handle(new Request("http://example.org/"));
		expect(other.status).toBe(404);
		expect(asked).toBe(0);
		const own = await handle(new Request("http://example.com/"));
		expect(own.headers.get("location")).toBe("/es");
		expect(asked).toBe(1);
	});

	test("localizedRoutes() requires what the function requires", () => {
		const plugin = localizedRoutes(auto, {
			language: (ctx: BaseContext & { cookie: Cookie }) =>
				ctx.cookie.get("lang"),
		});
		bartok().use(cookie()).use(plugin);
		// @ts-expect-error: nothing provides `cookie`
		bartok().use(plugin);

		// Together with what a chain of `use` requires.
		const both = localizedRoutes(auto, {
			use: () => chain<BaseContext & { user: string }>(),
			language: (ctx: BaseContext & { cookie: Cookie }) =>
				ctx.cookie.get("lang"),
		});
		bartok()
			.use(cookie())
			.derive("user", () => "ada")
			.use(both);
		// @ts-expect-error: nothing provides `user`
		bartok().use(cookie()).use(both);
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

	test("declines the route's own path, which is no address", async () => {
		expect(await ask("/tr/products/a%20b?page=2&x")).toBe(404);
		expect(await ask("/tr/about")).toBe(404);
		expect(await ask("/tr/about", { method: "HEAD" })).toBe(404);
		expect(await ask("/tr/products", { method: "POST" })).toBe(404);
		// The path of a language without a prefix, with the language.
		expect(await ask("/en/products/5")).toBe(404);
		expect(await ask("/en")).toBe(404);
		// The path of a language on another host, there and here.
		expect(await ask("/fr/about")).toBe(404);
		expect(await ask("/fr/about", { host: "example.fr" })).toBe(404);
		expect(await ask("/xx/about")).toBe(404);
	});

	test("the route's own path goes on to the next route", async () => {
		const withRest = make((app) =>
			app.get("{+rest}", (ctx: { params: { rest: string } }) =>
				json({ notFound: ctx.params.rest }),
			),
		);
		expect(await withRest("/tr/about")).toEqual({ notFound: "/tr/about" });
		expect(await withRest("/en/products/5")).toEqual({
			notFound: "/en/products/5",
		});
		expect(await withRest("/xx/about")).toEqual({ notFound: "/xx/about" });
		// The language without a prefix has the paths of one segment.
		expect(await withRest("/xx")).toEqual({ notFound: "/xx" });
		expect(await withRest("/tr/hakkinda")).toMatchObject({
			params: { lang: "tr" },
		});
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
		expect(await status("/tr/about")).toEqual([404, null]);
		expect(await status("/xx/about")).toEqual([404, null]);
	});

	test("a catch-all route answers under each language, with the language", async () => {
		const ask = (site: Addresses) => {
			const handle = createFetchHandler(
				bartok()
					.use(localizedRoutes(site))
					.get("/{lang}/about", (ctx) => json(ctx.params))
					.get("/{lang}{+missing}", (ctx) => json(ctx.params, { status: 404 }))
					.createHandler(),
			);
			return async (path: string, language?: string) => {
				const response = await handle(
					new Request("http://example.com" + path, {
						headers: language ? { "accept-language": language } : {},
					}),
				);
				const location = response.headers.get("location");
				if (location !== null) return [response.status, location];
				const body = await response.text();
				return [response.status, body && (JSON.parse(body) as unknown)];
			};
		};

		// Every language has a prefix: the parameter is never anything
		// but a language, and a path under no language is answered in the
		// client's language, where it is.
		const prefixed = ask(
			addresses(
				byLanguage({
					languages: { en: {}, tr: { paths: { "/about": "/hakkinda" } } },
					auto: "/auto",
				}),
			),
		);
		expect(await prefixed("/tr/hakkinda")).toEqual([200, { lang: "tr" }]);
		// Another route's own path is no address, so it is a path that
		// nothing has, in its language.
		expect(await prefixed("/tr/about")).toEqual([
			404,
			{ lang: "tr", missing: "/about" },
		]);
		expect(await prefixed("/en/about")).toEqual([200, { lang: "en" }]);
		expect(await prefixed("/tr/nope/x")).toEqual([
			404,
			{ lang: "tr", missing: "/nope/x" },
		]);
		expect(await prefixed("/en")).toEqual([404, { lang: "en", missing: "" }]);
		expect(await prefixed("/english")).toEqual([
			404,
			{ lang: "en", missing: "/english" },
		]);
		expect(await prefixed("/de/x", "tr, en;q=0.5")).toEqual([
			404,
			{ lang: "tr", missing: "/de/x" },
		]);
		expect(await prefixed("/wp-login.php", "de")).toEqual([
			404,
			{ lang: "en", missing: "/wp-login.php" },
		]);
		// The root is a path as any other, and the rest of it is the slash.
		expect(await prefixed("/", "tr")).toEqual([
			404,
			{ lang: "tr", missing: "/" },
		]);
		// Not a redirect: `/tr/about` is another page's path.
		expect(await prefixed("/about", "tr")).toEqual([
			404,
			{ lang: "tr", missing: "/about" },
		]);
		// `auto` is for the paths of the other routes.
		expect(await prefixed("/auto/about", "tr")).toEqual([302, "/tr/hakkinda"]);
		expect(await prefixed("/auto/nope", "tr")).toEqual([
			404,
			{ lang: "tr", missing: "/auto/nope" },
		]);
		// The language of a path that has one is the path's.
		expect(await prefixed("/en/nope", "tr")).toEqual([
			404,
			{ lang: "en", missing: "/nope" },
		]);

		// A language without a prefix has every other path.
		const open = ask(
			addresses(
				byLanguage({
					languages: {
						en: { prefix: "/" },
						tr: { paths: { "/about": "/hakkinda" } },
					},
				}),
			),
		);
		expect(await open("/tr/about")).toEqual([
			404,
			{ lang: "tr", missing: "/about" },
		]);
		expect(await open("/about")).toEqual([200, { lang: "en" }]);
		expect(await open("/nope")).toEqual([
			404,
			{ lang: "en", missing: "/nope" },
		]);
		expect(await open("/de/x")).toEqual([
			404,
			{ lang: "en", missing: "/de/x" },
		]);
		expect(await open("/tr/nope")).toEqual([
			404,
			{ lang: "tr", missing: "/nope" },
		]);
		// The tag of the language without a prefix is a path as any other
		// there.
		expect(await open("/en/nope")).toEqual([
			404,
			{ lang: "en", missing: "/en/nope" },
		]);
		expect(await open("/en/about")).toEqual([
			404,
			{ lang: "en", missing: "/en/about" },
		]);
		// The language without a prefix has the path, whatever the client
		// prefers.
		expect(await open("/nope", "tr")).toEqual([
			404,
			{ lang: "en", missing: "/nope" },
		]);
	});

	describe("an address that is negotiated in place", () => {
		const site = addresses(
			byLanguage({ languages: { en: {}, es: {}, "pt-BR": {} }, auto: "/" }),
		);
		const asking = (app: {
			createHandler(): Parameters<typeof createFetchHandler>[0];
		}) => {
			const handle = createFetchHandler(app.createHandler());
			return async (path: string, headers: Record<string, string> = {}) => {
				const response = await handle(
					new Request("http://example.com" + path, { headers }),
				);
				return [
					response.status,
					response.headers.get("location") ?? (await response.text()),
					response.headers.get("vary"),
				];
			};
		};

		test("answers in the client's language, and says what the response depends on", async () => {
			const ask = asking(
				bartok()
					.use(localizedRoutes(site))
					.get("/{lang}/about", (ctx) => text(ctx.params.lang))
					.get("/{lang}{+missing}", (ctx) =>
						text(`${ctx.params.lang} ${ctx.params.missing}`, { status: 404 }),
					),
			);
			expect(
				await ask("/nope", { "accept-language": "es-MX, en;q=0.5" }),
			).toEqual([404, "es /nope", "accept-language"]);
			expect(await ask("/a/b", { "accept-language": "pt" })).toEqual([
				404,
				"pt-BR /a/b",
				"accept-language",
			]);
			expect(await ask("/nope")).toEqual([404, "en /nope", "accept-language"]);
			// A path with a language depends on nothing.
			expect(await ask("/es/nope", { "accept-language": "en" })).toEqual([
				404,
				"es /nope",
				null,
			]);
			// With `auto: "/"` the other routes' paths still redirect.
			expect(await ask("/about", { "accept-language": "es" })).toEqual([
				302,
				"/es/about",
				"accept-language",
			]);
		});

		test("the app's `language` chooses first", async () => {
			const asked: (readonly string[])[] = [];
			const ask = asking(
				bartok()
					.use(
						localizedRoutes(site, {
							language: async (ctx, languages) => {
								asked.push(languages);
								return await Promise.resolve(
									ctx.request.headers.get("x-language"),
								);
							},
						}),
					)
					.get("/{lang}{+missing}", (ctx) =>
						text(ctx.params.lang, { status: 404 }),
					),
			);
			const headers = { "accept-language": "es" };
			expect(await ask("/nope", { ...headers, "x-language": "pt-BR" })).toEqual(
				[404, "pt-BR", "accept-language"],
			);
			expect(await ask("/nope", { ...headers, "x-language": "de" })).toEqual([
				404,
				"es",
				"accept-language",
			]);
			expect(asked[0]).toEqual(["en", "es", "pt-BR"]);
			// Not asked for a path that has its language.
			asked.length = 0;
			await ask("/es/nope", { "x-language": "en" });
			expect(asked).toEqual([]);
		});

		test("a response that varies already says so once", async () => {
			const ask = asking(
				bartok()
					.use(localizedRoutes(site))
					.get("/{lang}{+missing}", () =>
						text("", { headers: { vary: "Accept-Language, Cookie" } }),
					),
			);
			expect((await ask("/nope"))[2]).toBe("Accept-Language, Cookie");
		});

		test("a catch-all route of the app's own comes first", async () => {
			const ask = asking(
				bartok()
					.use(localizedRoutes(site))
					.get("/{lang}{+missing}", (ctx) => text("in " + ctx.params.lang))
					.get("{+rest}", () => text("root")),
			);
			expect(await ask("/nope")).toEqual([200, "root", null]);
			expect(await ask("/es/nope")).toEqual([200, "in es", null]);
		});

		test("is an address of a function of one's own too, with a host", async () => {
			const own = addresses((pattern) =>
				pattern === "/{lang}/terms"
					? [
							{ pattern: "/en/terms", params: { lang: "en" }, language: "en" },
							{
								pattern: "/es/condiciones",
								params: { lang: "es" },
								language: "es",
							},
							{
								pattern: "/terms",
								negotiated: "in-place",
								host: "example.com",
							},
						]
					: undefined,
			);
			const handle = createFetchHandler(
				bartok()
					.use(localizedRoutes(own))
					.get("/{lang}/terms", (ctx) => text(ctx.params.lang))
					.createHandler(),
			);
			const ask = async (host: string) => {
				const response = await handle(
					new Request(`http://${host}/terms`, {
						headers: { "accept-language": "es" },
					}),
				);
				return [response.status, await response.text()];
			};
			expect(await ask("example.com")).toEqual([200, "es"]);
			expect(await ask("example.com:8080")).toEqual([200, "es"]);
			expect((await ask("example.org"))[0]).toBe(404);
			// No link goes there, and it is the address for every language.
			expect(own.href("/{lang}/terms", { lang: "es" })).toBe("/es/condiciones");
			expect(own.alternates("/{lang}/terms").map(({ href }) => href)).toEqual([
				"/en/terms",
				"/es/condiciones",
			]);
			expect(own.negotiated("/{lang}/terms")).toBe("//example.com/terms");
		});

		test("refuses a route that has no language to respond in", () => {
			const none = addresses(() => [
				{ pattern: "/x", params: { lang: "en" } },
				{ pattern: "/any", negotiated: "in-place" },
			]);
			expect(() =>
				bartok()
					.use(localizedRoutes(none))
					.get("/{lang}", () => text(""))
					.createHandler(),
			).toThrow(
				"The route /{lang} has the negotiated address /any, and no address with a `language` to respond in",
			);
		});
	});

	test("an address that its chain declines is a path that nothing has", async () => {
		const site = addresses(
			byLanguage({
				languages: {
					en: { prefix: "/" },
					es: { paths: { "/about": "/acerca-de" } },
				},
			}),
		);
		const closed = chain().beforeHandler(() => NO_MATCH);
		const handle = createFetchHandler(
			bartok()
				.use(
					localizedRoutes(site, {
						use: (address) => (address.language === "es" ? closed : undefined),
					}),
				)
				.get("/{lang}/about", (ctx) => text(ctx.params.lang))
				.get("/{lang}/users", (ctx) => text(ctx.params.lang))
				.createHandler(),
		);
		const ask = async (path: string) => {
			const response = await handle(new Request("http://example.com" + path));
			return [response.status, response.headers.get("location")];
		};
		// The address of `/{lang}/users` for Spanish is the route's own path
		// with `es`.
		expect(await ask("/es/users")).toEqual([404, null]);
		expect(await ask("/es/acerca-de")).toEqual([404, null]);
		expect(await ask("/users")).toEqual([200, null]);
	});

	test("does not redirect to another host by a path with two slashes", async () => {
		const open = addresses((pattern) =>
			pattern === "/{lang}{+rest}"
				? [
						{ pattern: "{+rest}", params: { lang: "en" }, language: "en" },
						{ pattern: "/auto{+rest}", negotiated: true },
					]
				: undefined,
		);
		const handle = createFetchHandler(
			bartok()
				.use(localizedRoutes(open))
				.get("/{lang}{+rest}", (ctx) => text(ctx.params.rest))
				.createHandler(),
		);
		const response = await handle(
			new Request("http://example.com/auto//evil.example/a"),
		);
		// The path is the route's then, at its address for every path.
		expect(response.status).toBe(200);
		expect(response.headers.get("location")).toBeNull();
		const fine = await handle(new Request("http://example.com/auto/a/b"));
		expect(fine.status).toBe(302);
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

describe("an address with a query of its own", () => {
	// The app's own way: the Spanish names of two parameters.
	const NAMES: Record<string, string> = { page: "pagina", sort: "orden" };
	const renamed = (names: Record<string, string>) => (queryString: string) => {
		const out = new URLSearchParams();
		for (const [name, value] of new URLSearchParams(queryString)) {
			out.append(names[name] ?? name, value);
		}
		return out.toString();
	};
	const called: string[] = [];
	const es = {
		toRoute: (queryString: string) => {
			called.push(queryString);
			return renamed(
				Object.fromEntries(Object.entries(NAMES).map(([a, b]) => [b, a])),
			)(queryString);
		},
		fromRoute: renamed(NAMES),
	};
	const translated = addresses(
		byLanguage({
			languages: {
				en: { prefix: "/" },
				es: { paths: { "/products": "/productos" }, query: es },
				fr: { prefix: "/", host: "example.fr", query: es },
			},
			auto: "/auto",
		}),
	);

	// Gives back what the route's parser made of the query string.
	const parsed: StandardSchema<unknown, unknown> = {
		"~standard": {
			version: 1,
			vendor: "test",
			validate: (value) => ({ value }),
		},
	};
	const app = bartok()
		.use(localizedRoutes(translated))
		.get("/{lang}/products", schema({ query: parsed }), (ctx) =>
			json({ query: ctx.query, sent: ctx.request.queryString }),
		)
		// With a parser of the route's own, which the address's comes before.
		.get(
			"/{lang}/raw",
			queryParser((queryString) => ({ raw: queryString })),
			schema({ query: parsed }),
			(ctx) => json({ query: ctx.query }),
		);
	const handle = createFetchHandler(app.createHandler());
	const ask = async (path: string, init?: RequestInit) => {
		const response = await handle(
			new Request("http://example.com" + path, init),
		);
		return response.status === 200
			? ((await response.json()) as { query: Query; sent?: string })
			: `${response.status} ${response.headers.get("location")}`;
	};

	test("byLanguage() gives every address of the language its `query`", () => {
		const list = translated.of("/{lang}/products");
		expect(list.map((address) => address.query)).toEqual([
			undefined,
			es,
			es,
			// Not the path that redirects to a language.
			undefined,
		]);
	});

	test("the route's query parser gets what `toRoute()` returns", async () => {
		called.length = 0;
		expect(await ask("/es/productos?pagina=2&orden=precio&q=a+b")).toEqual({
			query: { page: "2", sort: "precio", q: "a b" },
			// The request is as the client sent it.
			sent: "?pagina=2&orden=precio&q=a+b",
		});
		// Without the `?`, and empty for a request without a query string.
		expect(await ask("/es/productos")).toMatchObject({ query: {} });
		expect(called).toEqual(["pagina=2&orden=precio&q=a+b", ""]);

		// An address without the functions has the query string as it is.
		expect(await ask("/products?pagina=2&page=3")).toMatchObject({
			query: { pagina: "2", page: "3" },
		});
		expect(called).toHaveLength(2);
	});

	test("a parser that the route has comes after it", async () => {
		expect(await ask("/es/raw?pagina=2")).toEqual({
			query: { raw: "page=2" },
		});
		expect(await ask("/raw?pagina=2")).toEqual({
			query: { raw: "pagina=2" },
		});
	});

	test("a redirect to the address has what `fromRoute()` returns", async () => {
		const spanish = { "accept-language": "es" };
		expect(
			await ask("/auto/products?page=2&q=a+b", {
				redirect: "manual",
				headers: spanish,
			}),
		).toBe("302 /es/productos?pagina=2&q=a+b");
		expect(
			await ask("/auto/products", { redirect: "manual", headers: spanish }),
		).toBe("302 /es/productos");
		expect(
			await ask("/auto/products?", { redirect: "manual", headers: spanish }),
		).toBe("302 /es/productos");
		// To an address without the functions, as it was sent.
		expect(
			await ask("/auto/products?sort=price", {
				redirect: "manual",
				headers: { "accept-language": "en" },
			}),
		).toBe("302 /products?sort=price");
	});

	test("one of the two functions is enough", async () => {
		const one = addresses(() => [
			{
				pattern: "/a",
				params: { v: "1" },
				language: "en",
				query: { fromRoute: () => "x=1" },
			},
			{
				pattern: "/b",
				params: { v: "2" },
				language: "es",
				query: { toRoute: () => "y=2" },
			},
			{ pattern: "/any", negotiated: true },
		]);
		const only = createFetchHandler(
			bartok()
				.use(localizedRoutes(one))
				.get("/{v}", schema({ query: parsed }), (ctx) => json(ctx.query))
				.createHandler(),
		);
		const any = (language: string) =>
			only(
				new Request("http://x/any?q=1", {
					redirect: "manual",
					headers: { "accept-language": language },
				}),
			);
		expect((await any("en")).headers.get("location")).toBe("/a?x=1");
		expect(await (await only(new Request("http://x/a?q=1"))).json()).toEqual({
			q: "1",
		});
		expect((await any("es")).headers.get("location")).toBe("/b?q=1");
		expect(await (await only(new Request("http://x/b?q=1"))).json()).toEqual({
			y: "2",
		});
	});
});

describe("localizedRoutes() with a chain for an address", () => {
	const access = defineMeta<string>();

	test("asks once for each alias, with the address and the route", () => {
		const own = addresses((pattern) =>
			pattern === "/{lang}/about"
				? [
						{ pattern: "/about", params: { lang: "en" }, language: "en" },
						{ pattern: "/es/acerca-de", params: { lang: "es" } },
						// The route itself answers here.
						{ pattern: "/{lang}/about", params: { lang: "fr" } },
						{ pattern: "/auto/about", negotiated: true },
					]
				: pattern === "/{lang}/products"
					? [{ pattern: "/es/productos", params: { lang: "es" } }]
					: [],
		);
		const asked: string[] = [];
		bartok()
			.use(
				localizedRoutes(own, {
					use(address, route) {
						asked.push(
							`${route.method} ${route.pattern} at ${address.pattern}`,
						);
						return undefined;
					},
				}),
			)
			.get("/{lang}/about", show)
			.get("/{lang}/products", show)
			.post("/{lang}/products", show)
			.get("/health", show)
			.createHandler();

		expect(asked).toEqual([
			"GET /{lang}/about at /about",
			"GET /{lang}/about at /es/acerca-de",
			"GET /{lang}/products at /es/productos",
			"POST /{lang}/products at /es/productos",
		]);
	});

	test("the chain's hooks run at its address alone, and its meta replaces the route's", async () => {
		const ran: string[] = [];
		const handle = createFetchHandler(
			bartok()
				.use(
					localizedRoutes(site, {
						use: (address) =>
							address.language === "tr"
								? chain<BaseContext & { route: ResolvedRoute }>()
										.meta(access, "üyeler")
										.beforeHandler((ctx) => void ran.push(ctx.route.pattern))
								: undefined,
					}),
				)
				.get("/{lang}/about", meta(access, "members"), (ctx) =>
					text(String(access.get(ctx))),
				)
				.createHandler(),
		);
		const ask = async (url: string) => (await handle(new Request(url))).text();

		expect(await ask("http://example.com/tr/hakkinda")).toBe("üyeler");
		expect(await ask("http://example.com/about")).toBe("members");
		expect(await ask("http://example.fr/a-propos")).toBe("members");
		expect(ran).toEqual(["/tr/hakkinda"]);
	});

	test("comes after the address's own host and query string", async () => {
		const ran: string[] = [];
		const es = {
			toRoute: (queryString: string) => queryString.replace("pagina", "page"),
		};
		const own = addresses(
			byLanguage({
				languages: {
					en: { prefix: "/" },
					es: { query: es },
					fr: { prefix: "/", host: "example.fr", query: es },
				},
			}),
		);
		const parsed: StandardSchema<unknown, unknown> = {
			"~standard": {
				version: 1,
				vendor: "test",
				validate: (value) => ({ value }),
			},
		};
		const handle = createFetchHandler(
			bartok()
				.use(
					localizedRoutes(own, {
						use: (address) =>
							chain().beforeHandler(
								(ctx) =>
									void ran.push(`${address.language} ${ctx.request.rawHost}`),
							),
					}),
				)
				.get("/{lang}/list", schema({ query: parsed }), (ctx) =>
					json(ctx.query),
				)
				.createHandler(),
		);
		const ask = async (url: string) => (await handle(new Request(url))).json();

		expect(await ask("http://example.com/es/list?pagina=2")).toEqual({
			page: "2",
		});
		expect(await ask("http://example.fr/list?pagina=3")).toEqual({
			page: "3",
		});
		// On any other host that path is the English address.
		expect(await ask("http://example.com/list?pagina=4")).toEqual({
			pagina: "4",
		});
		expect(ran).toEqual(["es example.com", "fr example.fr", "en example.com"]);
	});

	test("a query parser of the chain replaces the address's", async () => {
		const own = addresses(
			byLanguage({
				languages: {
					es: { query: { toRoute: () => "never=1" } },
				},
			}),
		);
		const handle = createFetchHandler(
			bartok()
				.use(
					localizedRoutes(own, {
						use: () => queryParser((queryString) => ({ raw: queryString })),
					}),
				)
				.get(
					"/{lang}/list",
					schema({
						query: {
							"~standard": {
								version: 1,
								vendor: "test",
								validate: (value: unknown) => ({ value }),
							},
						},
					}),
					(ctx) => json(ctx.query),
				)
				.createHandler(),
		);
		const response = await handle(
			new Request("http://example.com/es/list?pagina=2"),
		);
		expect(await response.json()).toEqual({ raw: "pagina=2" });
	});

	test("requires what the chains require, but for `params` and `route`", () => {
		const members = chain<
			BaseContext & { user: string; params: { lang: string } }
		>().beforeHandler((ctx) => void [ctx.user, ctx.params.lang]);
		const plugin = localizedRoutes(site, { use: () => members });
		expectTypeOf(plugin).toEqualTypeOf<
			Plugin<{}, Omit<BaseContext & { user: string }, never>>
		>();

		bartok()
			.derive("user", () => "ada")
			.use(plugin);
		// @ts-expect-error: nothing provides `user`
		bartok().use(plugin);

		// Without a chain that requires more, any app can use it.
		bartok().use(localizedRoutes(site));
		bartok().use(localizedRoutes(site, { use: () => undefined }));
		bartok().use(
			localizedRoutes(site, {
				use: () =>
					chain<BaseContext & { route: ResolvedRoute }>().beforeHandler(
						(ctx) => void ctx.route,
					),
			}),
		);
	});
});

describe("addressMatcher()", () => {
	const patterns = [
		"/{lang}",
		"/{lang}/about",
		"/{lang}/products/{id}",
		"/health",
		"/api/{lang}/about",
		"/{lang}/own",
		"{+rest}",
	];
	// One page answers at its own path for one language.
	const own = addresses((pattern) =>
		pattern === "/{lang}/own"
			? [
					{ pattern: "/{lang}/own", params: { lang: "en" } },
					{ pattern: "/tr/kendi", params: { lang: "tr" } },
				]
			: pattern.startsWith("/{lang}")
				? [
						...site.of(pattern),
						{ pattern: "/auto" + pattern.slice(7), negotiated: true },
						{
							pattern: "/fr-auto" + pattern.slice(7),
							negotiated: true,
							host: "example.fr",
						},
					]
				: site.of(pattern),
	);

	// The server's answer, in the matcher's words.
	const server = () => {
		let app: any = bartok().use(localizedRoutes(own));
		patterns.forEach((pattern, route) => {
			app = app.get(pattern, (ctx: { params: object }) =>
				json({ route, params: ctx.params }),
			);
		});
		const handle = createFetchHandler(app.createHandler());
		return async (host: string, path: string) => {
			const response = await handle(new Request(`http://${host}${path}`));
			if (response.status === 302) return { negotiated: true };
			return response.status === 200 ? await response.json() : undefined;
		};
	};

	test("finds what the server answers with, for every path and host", async () => {
		const ask = server();
		for (const host of ["example.com", "example.fr", "example.fr:8080"]) {
			const matcher = addressMatcher(own, patterns, host);
			for (const path of [
				"/",
				"/tr",
				"/tr/",
				"/en",
				"/fr",
				"/xx",
				"/about",
				"/tr/hakkinda",
				"/tr/about",
				"/a-propos",
				"/fr/about",
				"/xx/about",
				"/products/5",
				"/produits/5",
				"/tr/%C3%BCr%C3%BCnler/a%20b",
				"/tr/products/a%20b",
				"/en/products/5/",
				"/health",
				"/api/tr/about",
				"/en/own",
				"/tr/own",
				"/tr/kendi",
				"/xx/own",
				"/own",
				"/no/such/page",
				"/tr/%E0%A4%A",
				"/tr/%c3%bcr%c3%bcnler/5",
				"/tr/hakk%C4%B1nda",
				"/%61bout",
				"/tr/./hakkinda",
				"/auto",
				"/auto/",
				"/auto/about",
				"/auto/products/5",
				"/auto/own",
				"/auto/nothing",
				"/fr-auto/about",
				"/fr-auto",
			]) {
				expect(matcher.match(path), `${host}${path}`).toEqual(
					await ask(host, path),
				);
			}
		}
	});

	test("finds a catch-all route under each language, as the server does", async () => {
		const patterns = ["/{lang}", "/{lang}/about", "/{lang}{+missing}"];
		for (const languages of [
			{ en: {}, tr: { paths: { "/about": "/hakkinda" } } },
			{ en: { prefix: "/" }, tr: { paths: { "/about": "/hakkinda" } } },
		]) {
			const site = addresses(byLanguage({ languages, auto: "/auto" }));
			let app: any = bartok().use(localizedRoutes(site));
			patterns.forEach((pattern, route) => {
				app = app.get(pattern, (ctx: { params: object }) =>
					json({ route, params: ctx.params }),
				);
			});
			const handle = createFetchHandler(app.createHandler());
			for (const preferred of [[], ["tr-TR", "tr", "en"], ["de", "en-US"]]) {
				const matcher = addressMatcher(
					site,
					patterns,
					"example.com",
					preferred,
				);
				for (const path of [
					"/",
					"/en",
					"/tr",
					"/tr/hakkinda",
					"/tr/about",
					"/tr/nope",
					"/tr/nope/",
					"/tr/a/b",
					"/en/nope",
					"/english",
					"/nope",
					"/de/x",
					"/wp-login.php",
					"/tr//evil.example",
					"/en//evil.example",
					"/auto",
					"/auto/about",
					"/auto/nope",
				]) {
					// As a browser sends them.
					const header = preferred
						.map((tag, index) =>
							index === 0 ? tag : `${tag};q=${1 - index / 10}`,
						)
						.join(",");
					const response = await handle(
						new Request(`http://example.com${path}`, {
							headers: header ? { "accept-language": header } : {},
						}),
					);
					const answer =
						response.status === 302
							? { negotiated: true }
							: response.status === 200
								? await response.json()
								: undefined;
					expect(matcher.match(path), `${path} for ${header}`).toEqual(answer);
					// Another route's own path is no address, and so a path of
					// the catch-all route.
					if (path === "/tr/about") {
						expect(answer).toEqual({
							route: 2,
							params: { lang: "tr", missing: "/about" },
						});
					}
					// A path under no language is the catch-all route's in the
					// client's language, where every language has a prefix.
					if (path === "/de/x" && !("prefix" in languages.en)) {
						expect(answer).toEqual({
							route: 2,
							params: {
								lang: preferred[0] === "tr-TR" ? "tr" : "en",
								missing: "/de/x",
							},
						});
					}
				}
			}
		}
	});

	test("asks its `language` function first, as the server asks its option", async () => {
		const patterns = ["/{lang}", "/{lang}{+missing}"];
		const site = addresses(
			byLanguage({ languages: { en: {}, tr: {}, pt: {} }, root: true }),
		);
		// What the visitor chose, which both sides read when they are asked.
		let chosen: string | null | undefined;
		const seen: (readonly string[])[] = [];
		const handle = createFetchHandler(
			bartok()
				.use(localizedRoutes(site, { language: () => chosen }))
				.get("/{lang}", (ctx) => json({ route: 0, params: ctx.params }))
				.get("/{lang}{+missing}", (ctx) =>
					json({ route: 1, params: ctx.params }),
				)
				.createHandler(),
		);
		const matcher = addressMatcher(
			site,
			patterns,
			"example.com",
			["tr-TR", "en"],
			(languages) => {
				seen.push(languages);
				return chosen;
			},
		);

		// One matcher for all of them: the choice is read for each match.
		for (const [choice, lang] of [
			["pt", "pt"],
			[undefined, "tr"],
			// No language of the route's, and a tag that only a header matches.
			["de", "tr"],
			["pt-BR", "tr"],
			[null, "tr"],
			["en", "en"],
		] as const) {
			chosen = choice;
			for (const path of ["/nope", "/de/x"]) {
				const response = await handle(
					new Request(`http://example.com${path}`, {
						headers: { "accept-language": "tr-TR,en;q=0.5" },
					}),
				);
				const answer = await response.json();
				expect(answer, `${path} with ${choice}`).toEqual({
					route: 1,
					params: { lang, missing: path },
				});
				expect(matcher.match(path), `${path} with ${choice}`).toEqual(answer);
			}
			// A path under a language has that language, whatever was chosen,
			// and a path that redirects is the server's.
			expect(matcher.match("/en/nope")).toEqual({
				route: 1,
				params: { lang: "en", missing: "/nope" },
			});
			expect(matcher.match("/")).toEqual({ negotiated: true });
		}
		// Asked at an address that is negotiated in place alone, with the
		// route's languages.
		expect(seen).toHaveLength(12);
		expect(seen[0]).toEqual(["en", "tr", "pt"]);
	});

	test("says which route a path is, and with which parameters", () => {
		const matcher = addressMatcher(own, patterns, "example.com");
		expect(matcher.match("/tr/hakkinda")).toEqual({
			route: 1,
			params: { lang: "tr" },
		});
		// A route's own path goes on to the next route, as on the server, and
		// so does an unknown language.
		expect(matcher.match("/tr/about")).toEqual({
			route: 6,
			params: { rest: "/tr/about" },
		});
		expect(matcher.match("/xx/about")).toEqual({
			route: 6,
			params: { rest: "/xx/about" },
		});
		const alone = addressMatcher(site, ["/{lang}/about"], "example.com");
		expect(alone.match("/tr/about")).toBeUndefined();
		expect(alone.match("/fr/about")).toBeUndefined();
		expect(alone.match("/xx/about")).toBeUndefined();
	});

	test("skips the routes that declined, at every address that they have", () => {
		const matcher = addressMatcher(own, patterns, "example.com");
		// As after the route's own code returned `NO_MATCH`: the next route
		// that answers at the path.
		expect(matcher.match("/tr/hakkinda", new Set([1]))).toEqual({
			route: 6,
			params: { rest: "/tr/hakkinda" },
		});
		expect(matcher.match("/tr/hakkinda", new Set([1, 6]))).toBeUndefined();
		// Other routes are found as they are.
		expect(matcher.match("/tr/hakkinda", new Set([2]))).toEqual({
			route: 1,
			params: { lang: "tr" },
		});
		expect(matcher.match("/health", new Set([3]))).toEqual({
			route: 6,
			params: { rest: "/health" },
		});
	});
});

describe("two uses of localizedRoutes()", () => {
	test("the outer one leaves the routes of the inner one alone", async () => {
		const seen: string[] = [];
		const inner = bartok()
			.use(localizedRoutes(site))
			.get("/{lang}/about", (ctx) => text(ctx.params.lang));
		const handle = createFetchHandler(
			bartok()
				.onRoutesResolved(({ routes }) => {
					for (const route of routes) seen.push(route.pattern);
				})
				.use(localizedRoutes(site))
				.use(inner)
				.get("/{lang}/products", (ctx) => text(ctx.params.lang))
				.createHandler(),
		);
		expect(seen.filter((pattern) => pattern === "/tr/hakkinda")).toHaveLength(
			1,
		);
		const tr = await handle(new Request("http://example.com/tr/hakkinda"));
		expect(await tr.text()).toBe("tr");
		const products = await handle(
			new Request("http://example.com/tr/%C3%BCr%C3%BCnler"),
		);
		expect(await products.text()).toBe("tr");
	});
});
