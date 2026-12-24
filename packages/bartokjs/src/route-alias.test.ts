import { describe, expect, test } from "vitest";
import {
	defineMeta,
	NO_MATCH,
	rewrite,
	type Handler,
	type ResolvedRoute,
} from "./composer.ts";
import { cors, corsOptions } from "./cors.ts";
import { bartok, chain, plugin } from "./http.ts";
import { mount } from "./mount.ts";
import { makeProxy } from "./proxy/base.ts";
import { parseQuery, queryParser } from "./query.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import { compileRouteMatcher } from "./route-compiler.ts";
import { json, type SerializedResponse } from "./response.ts";
import { schema, type StandardSchema } from "./schema.ts";
import { createFetchHandler } from "./adapter-fetch/index.ts";

type AnyHandler = Handler<BaseContext, SerializedResponse, any>;

async function send(
	handler: AnyHandler,
	method: string,
	target: string,
	headers: Record<string, string> = {},
) {
	const [path, query] = target.split("?");
	return handler({
		request: {
			method,
			path: path!,
			queryString: query === undefined ? "" : "?" + query,
			headers: new Headers(headers),
			rewrite(this: { path: string }, to: string) {
				this.path = to;
			},
		} as unknown as BartokRequest,
	});
}

async function call(
	handler: AnyHandler,
	method: string,
	target: string,
): Promise<unknown> {
	const response = await send(handler, method, target);
	return typeof response.body === "string" && response.body !== ""
		? JSON.parse(response.body)
		: response.status;
}

const show = (ctx: { params: object; route: ResolvedRoute }) =>
	json({
		params: ctx.params,
		pattern: ctx.route.pattern,
		aliasOf: ctx.route.aliasOf ?? null,
	});
const list = (routes: readonly ResolvedRoute[]) =>
	routes.map((route) => `${route.method || "*"} ${route.pattern}`);

describe("an alias of a route", () => {
	test("has the route's handler, with the parameters that were given", async () => {
		const handler = bartok()
			.onRoutesResolved(({ routes, alias }) => {
				alias(routes[0]!, "/tr/urunler/{id}", { params: { lang: "tr" } });
				alias(routes[0]!, "/products/{id}", { params: { lang: "en" } });
			})
			.get("/{lang}/products/{id}", show)
			.createHandler();

		const aliasOf = "/{lang}/products/{id}";
		expect(await call(handler, "GET", "/tr/urunler/a%20b")).toEqual({
			params: { lang: "tr", id: "a b" },
			pattern: "/tr/urunler/{id}",
			aliasOf,
		});
		expect(await call(handler, "GET", "/products/5")).toEqual({
			params: { lang: "en", id: "5" },
			pattern: "/products/{id}",
			aliasOf,
		});
		// The route itself is still there.
		expect(await call(handler, "GET", "/de/products/5")).toEqual({
			params: { lang: "de", id: "5" },
			pattern: aliasOf,
			aliasOf: null,
		});
		expect(await call(handler, "POST", "/products/5")).toBe(405);
	});

	test("runs every hook once, and each has the parameters", async () => {
		const ran: string[] = [];
		const note = (name: string) => (ctx: object) =>
			void ran.push(`${name} ${(ctx as { params: any }).params.lang}`);
		const handler = bartok()
			.beforeHandler(note("before"))
			.onRoutesResolved(({ routes, alias }) => {
				alias(routes[0]!, "/tr/hakkinda", {
					params: { lang: "tr" },
					use: chain().beforeHandler(note("own")),
				});
			})
			.beforeHandler(note("after"))
			.get("/{lang}/about", chain().beforeHandler(note("route")), show)
			.createHandler();

		await call(handler, "GET", "/tr/hakkinda");
		expect(ran).toEqual(["before tr", "own tr", "after tr", "route tr"]);
		ran.length = 0;
		await call(handler, "GET", "/en/about");
		expect(ran).toEqual(["before en", "after en", "route en"]);
	});

	test("what is reported for it has the parameters too", async () => {
		const params: unknown[] = [];
		const handler = bartok()
			.onRoutesResolved(({ routes, alias }) => {
				alias(routes[0]!, "/tr/hakkinda", { params: { lang: "tr" } });
			})
			.get("/{lang}/about", () => {
				throw new Error("no");
			})
			.createHandler({
				onUnhandledError: (_error, ctx: any) => void params.push(ctx.params),
			});
		expect(await call(handler, "GET", "/tr/hakkinda")).toBe(500);
		expect(params).toEqual([{ lang: "tr" }]);
	});

	test("does not change the parameters of another request", async () => {
		const handler = bartok()
			.onRoutesResolved(({ routes, alias }) => {
				alias(routes[0]!, "/tr", { params: { lang: "tr" } });
			})
			.get("/{lang}/about", (ctx) => {
				const before = { ...ctx.params };
				(ctx.params as Record<string, string>).lang = "changed";
				return json(before);
			})
			.createHandler({ compileMatcher: compileRouteMatcher });
		expect(await call(handler, "GET", "/tr")).toEqual({ lang: "tr" });
		expect(await call(handler, "GET", "/tr")).toEqual({ lang: "tr" });
	});

	test("does not have what the hook uses for the route, before or after", async () => {
		const moved = chain().beforeHandler(() => json("moved", { status: 308 }));
		const handler = bartok()
			.onRoutesResolved(({ routes, use, alias }) => {
				const [route] = routes;
				alias(route!, "/one", { params: { lang: "en" } });
				use(route!, moved);
				alias(route!, "/two", { params: { lang: "en" } });
			})
			.get("/{lang}/about", show)
			.createHandler();
		expect(await call(handler, "GET", "/en/about")).toBe("moved");
		expect(await call(handler, "GET", "/one")).toMatchObject({
			pattern: "/one",
		});
		expect(await call(handler, "GET", "/two")).toMatchObject({
			pattern: "/two",
		});
	});

	test("has what the hooks after this one used for the route", async () => {
		const name = defineMeta<string>();
		const handler = bartok()
			.onRoutesResolved(({ routes, alias }) => alias(routes[0]!, "/b"))
			.onRoutesResolved(({ routes, use }) => {
				use(routes[0]!, chain().meta(name, routes[0]!.pattern));
			})
			.get("/a", (ctx) => json(name.get(ctx) ?? null))
			.createHandler();
		expect(await call(handler, "GET", "/b")).toBe("/a");
	});

	test("comes after a route that was written out", async () => {
		const handler = bartok()
			.onRoutesResolved(({ routes, alias }) => {
				for (const route of routes) {
					if (!route.pattern.startsWith("/v1/")) continue;
					alias(route, route.pattern.replace("/v1/", "/v2/"));
				}
			})
			.get("/v1/users", () => json("old users"))
			.get("/v1/notes", () => json("notes"))
			.get("/v2/users", () => json("new users"))
			.createHandler({ rejectDuplicateRoutes: true });
		expect(await call(handler, "GET", "/v2/users")).toBe("new users");
		expect(await call(handler, "GET", "/v2/notes")).toBe("notes");
	});

	test("can match another method, or every one", async () => {
		const handler = bartok()
			.onRoutesResolved(({ routes, alias }) => {
				alias(routes[0]!, "/notes/{id}/delete", { method: "POST" });
				alias(routes[0]!, "/any/{id}", { method: "" });
			})
			.delete("/notes/{id}", (ctx) =>
				json([ctx.request.method, ctx.route.method]),
			)
			.createHandler();
		expect(await call(handler, "POST", "/notes/4/delete")).toEqual([
			"POST",
			"POST",
		]);
		expect(await call(handler, "GET", "/notes/4/delete")).toBe(405);
		expect(await call(handler, "PUT", "/any/4")).toEqual(["PUT", ""]);
	});

	test("can decline, for two with one pattern", async () => {
		const on = (host: string) =>
			chain().beforeHandler((ctx) =>
				ctx.request.headers.get("host") === host ? undefined : NO_MATCH,
			);
		const handler = bartok()
			.onRoutesResolved(({ routes, alias }) => {
				for (const lang of ["fr", "it"]) {
					alias(routes[0]!, "/produits", {
						params: { lang },
						use: on(`example.${lang}`),
					});
				}
			})
			.get("/{lang}/products", (ctx) => json(ctx.params.lang))
			.createHandler();
		const ask = async (host: string) => {
			const response = await send(handler, "GET", "/produits", { host });
			return [response.status, response.body];
		};
		expect(await ask("example.fr")).toEqual([200, '"fr"']);
		expect(await ask("example.it")).toEqual([200, '"it"']);
		expect((await ask("example.com"))[0]).toBe(404);
	});

	test("is where a rewrite can lead, with its parameters", async () => {
		const handler = bartok()
			.onRoutesResolved(({ routes, alias }) => {
				alias(routes[0]!, "/tr/hakkinda", { params: { lang: "tr" } });
			})
			.get("/{lang}/about", show)
			.get("/old", () => rewrite("/tr/hakkinda"))
			.createHandler();
		expect(await call(handler, "GET", "/old")).toMatchObject({
			params: { lang: "tr" },
		});
	});

	test("leaves the app as it was", async () => {
		const app = bartok()
			.onRoutesResolved(({ routes, alias }) => alias(routes[0]!, "/b"))
			.get("/a", show);
		expect(await call(app.createHandler(), "GET", "/b")).toMatchObject({
			aliasOf: "/a",
		});
		const outer = bartok().use("/sub", app).createHandler();
		expect(await call(outer, "GET", "/b")).toMatchObject({ aliasOf: "/sub/a" });
	});
});

describe("the parameters of an alias", () => {
	const making =
		(pattern: string, options?: { params?: Record<string, string> }) => () =>
			bartok()
				.onRoutesResolved(({ routes, alias }) =>
					alias(routes[0]!, pattern, options),
				)
				.get("/blog/{page}", show)
				.createHandler();

	test("a missing one is reported", () => {
		expect(making("/blog")).toThrow(
			'Alias GET /blog of /blog/{page}: the parameter "page" is missing',
		);
		expect(making("/blog", { params: { pag: "1" } })).toThrow("is missing");
		expect(making("/blog", { params: { page: "1" } })).not.toThrow();
	});

	test("one that is given twice is reported", () => {
		expect(making("/b/{page}", { params: { page: "1" } })).toThrow(
			'the parameter "page" is both in the pattern and in `params`',
		);
	});

	test("the alias's chain can define them", async () => {
		const handler = bartok()
			.derive("user", () => ({ id: "u7" }))
			.onRoutesResolved(({ routes, alias }) => {
				alias(routes[0]!, "/me/notes", {
					use: chain<{ user: { id: string } }>().derive("params", (ctx) => ({
						id: ctx.user.id,
					})),
				});
			})
			.get("/users/{id}/notes", (ctx) => json(ctx.params.id))
			.createHandler();
		expect(await call(handler, "GET", "/me/notes")).toBe("u7");
		expect(await call(handler, "GET", "/users/3/notes")).toBe("3");
	});
});

describe("the meta of an alias", () => {
	const access = defineMeta<string>();

	test("is that of the route, for a hook outside", () => {
		const seen: Record<string, unknown> = {};
		bartok()
			.onRoutesResolved(({ routes }) => {
				for (const route of routes) seen[route.pattern] = access.get(route);
			})
			.onRoutesResolved(({ routes, alias }) => alias(routes[0]!, "/b"))
			.get("/a", chain().meta(access, "members"), show)
			.createHandler();
		expect(seen).toEqual({ "/a": "members", "/b": "members" });
	});

	test("is what its own chain sets, over that of the route", async () => {
		const handler = bartok()
			.onRoutesResolved(({ routes, alias }) => {
				alias(routes[0]!, "/b", { use: chain().meta(access, "public") });
				alias(routes[0]!, "/c", {
					use: chain().meta(access, (current) => `not ${current}`),
				});
			})
			.get("/a", chain().meta(access, "members"), (ctx) =>
				json(access.get(ctx) ?? null),
			)
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("members");
		expect(await call(handler, "GET", "/b")).toBe("public");
		expect(await call(handler, "GET", "/c")).toBe("not members");
	});

	test("can be another query parser, for translated names", async () => {
		const Page: StandardSchema<{ page: string }, { page: string }> = {
			"~standard": {
				version: 1,
				vendor: "test",
				validate: (value: any) =>
					value.page ? { value } : { issues: [{ message: "no page" }] },
			},
		};
		const handler = bartok()
			.onRoutesResolved(({ routes, alias }) => {
				alias(routes[0]!, "/urunler", {
					use: queryParser((raw) => ({ page: parseQuery(raw).sayfa })),
				});
			})
			.get("/products", schema({ query: Page }), (ctx) => json(ctx.query))
			.createHandler();
		expect(await call(handler, "GET", "/urunler?sayfa=2")).toEqual({
			page: "2",
		});
		expect(await call(handler, "GET", "/products?page=2")).toEqual({
			page: "2",
		});
		expect(await call(handler, "GET", "/products?sayfa=2")).toBe(422);
	});
});

describe("what a route hook is told of an alias", () => {
	test("the hooks before are given it, and the one that added it is not", () => {
		const seen: Record<string, unknown[]> = {};
		bartok()
			.onRoutesResolved(({ routes }) => {
				seen.outer = routes.map((route) => [
					route.pattern,
					route.generated,
					route.aliasOf,
				]);
			})
			.onRoutesResolved(({ routes, alias }) => {
				alias(routes[0]!, "/b");
				seen.own = list(routes);
			})
			.get("/a", show)
			.createHandler();
		expect(seen).toEqual({
			own: ["GET /a"],
			outer: [
				["/a", false, undefined],
				["/b", true, "/a"],
			],
		});
	});

	test("an alias of an alias is one of the route that was written out", async () => {
		const handler = bartok()
			.onRoutesResolved(({ routes, alias }) => {
				const inner = routes.find((route) => route.aliasOf !== undefined)!;
				alias(inner, "/u/{id}");
				alias(inner, "/{lang}/u/{id}");
			})
			.onRoutesResolved(({ routes, alias }) => {
				alias(routes[0]!, "/tr/urunler/{id}", { params: { lang: "tr" } });
			})
			.get("/{lang}/products/{id}", show)
			.createHandler();
		const aliasOf = "/{lang}/products/{id}";
		expect(await call(handler, "GET", "/u/5")).toEqual({
			params: { lang: "tr", id: "5" },
			pattern: "/u/{id}",
			aliasOf,
		});
		// Its pattern goes before what the first alias was given.
		expect(await call(handler, "GET", "/de/u/5")).toMatchObject({
			params: { lang: "de", id: "5" },
		});
	});

	test("find() finds it", async () => {
		let look: ((path: string) => ResolvedRoute | undefined) | undefined;
		bartok()
			.onRoutesResolved(({ routes, alias, find }) => {
				alias(routes[0]!, "/b");
				look = (path) => find("GET", path);
			})
			.get("/a", show)
			.createHandler();
		expect(look!("/b")).toMatchObject({ pattern: "/b", aliasOf: "/a" });
	});
});

describe("an alias that cannot be added", () => {
	const making = (
		use: (tools: { route: ResolvedRoute; alias: any }) => void,
	) => {
		const app = bartok()
			.onRoutesResolved(({ routes, alias }) =>
				use({ route: routes[0]!, alias }),
			)
			.get("/a", show);
		return () => app.createHandler();
	};

	test("with a malformed pattern or method", () => {
		expect(making(({ route, alias }) => alias(route, "/b/"))).toThrow(
			"cannot end with a slash",
		);
		expect(
			making(({ route, alias }) => alias(route, "/b", { method: "post" })),
		).toThrow('use "POST"');
	});

	test("with a chain that has a route hook or routes of its own", () => {
		expect(
			making(({ route, alias }) =>
				alias(route, "/b", { use: chain().onRoutesResolved(() => {}) }),
			),
		).toThrow("cannot have an onRoutesResolved hook of its own");
		expect(
			making(({ route, alias }) => alias(route, "/b", { use: plugin() })),
		).toThrow("cannot have routes of its own");
	});

	test("for a route of another hook, or when the hook has returned", () => {
		let late: (() => void) | undefined;
		making(({ route, alias }) => {
			late = () => alias(route, "/b");
		})();
		expect(late).toThrow("while the onRoutesResolved hook runs");
		expect(making(({ route, alias }) => alias({ ...route }, "/b"))).toThrow(
			"that was passed to the hook",
		);
	});
});

describe("the prefix of an alias", () => {
	const prefixOf = (
		app: any,
		pattern: string,
		options?: { params?: Record<string, string>; prefix?: string },
	) => {
		let prefix: string | undefined;
		bartok()
			.onRoutesResolved(({ routes }) => {
				prefix = routes.find((route) => route.aliasOf !== undefined)!.prefix;
			})
			.onRoutesResolved(({ routes, alias }) =>
				alias(routes[0]!, pattern, options),
			)
			.use(app)
			.createHandler();
		return prefix;
	};
	const under = (prefix: string, pattern: string) =>
		bartok().use(prefix, bartok().get(pattern, show));

	test("is worked out from the two patterns", () => {
		expect(prefixOf(under("/v1", "/notes"), "/v2/notes")).toBe("/v2");
		expect(prefixOf(under("/v1", "/notes"), "/notes")).toBe("/");
		expect(prefixOf(under("/v1", "/"), "/v2")).toBe("/v2");
		expect(prefixOf(under("/old", "{+rest}"), "/a/b{+rest}")).toBe("/a/b");
		// In the form that a request's path has.
		expect(prefixOf(under("/v1", "/notes"), "/café/notes")).toBe("/caf%C3%A9");
		// Another end, and still under the route's.
		expect(prefixOf(under("/shop", "/products"), "/shop/urunler")).toBe(
			"/shop",
		);
		expect(prefixOf(under("/shop", "/products"), "/shopping")).toBe("/");
		expect(prefixOf(bartok().get("/a/b", show), "/c/b")).toBe("/");
	});

	test("can be given, and is then the start of the pattern", () => {
		const app = under("/v1", "/notes");
		expect(prefixOf(app, "/x/y/z", { prefix: "/x/y" })).toBe("/x/y");
		expect(() => prefixOf(app, "/x/y/z", { prefix: "/x/yy" })).toThrow(
			"must be the start of the pattern",
		);
		expect(() => prefixOf(app, "/xy{id}", { prefix: "/xy" })).toThrow(
			"must be the start of the pattern",
		);
		expect(() => prefixOf(app, "/{x}/y", { prefix: "/{x}" })).toThrow(
			"a prefix cannot have parameters",
		);
	});

	const mounted = (
		pattern: string,
		options?: { params?: Record<string, string>; prefix?: string },
		stripPrefix = true,
	) =>
		createFetchHandler(
			bartok()
				.onRoutesResolved(({ routes, alias }) =>
					alias(routes[0]!, pattern, options),
				)
				.use(
					"/old",
					mount((request) => new Response(request.url), { stripPrefix }),
				)
				.createHandler(),
		);
	const url = async (handler: ReturnType<typeof mounted>, path: string) =>
		(await handler(new Request("http://example.com" + path))).text();

	test("is what a mounted handler does not see", async () => {
		expect(await url(mounted("/newer{+rest}"), "/newer/x/y")).toBe(
			"http://example.com/x/y",
		);
		expect(await url(mounted("/café{+rest}"), "/café/x")).toBe(
			"http://example.com/x",
		);
		const docs = { params: { rest: "" } };
		expect(await url(mounted("/d/x", { ...docs, prefix: "/d" }), "/d/x")).toBe(
			"http://example.com/x",
		);
	});

	test("is what a proxy leaves out too, and it has to know it", async () => {
		const asked: string[] = [];
		const proxied = (pattern: string, params?: Record<string, string>) =>
			createFetchHandler(
				bartok()
					.onRoutesResolved(({ routes, alias }) =>
						alias(routes[0]!, pattern, { params }),
					)
					.use(
						"/old",
						makeProxy(
							"http://other.example/base",
							{
								fetch: async (url) => {
									asked.push(url);
									return new Response("ok");
								},
							},
							undefined,
							false,
						),
					)
					.createHandler(),
			);
		await proxied("/newer{+rest}")(new Request("http://x.example/newer/a?b=1"));
		expect(asked).toEqual(["http://other.example/base/a?b=1"]);
		expect(() => proxied("/docs", { rest: "" })).toThrow(
			"the route's handler removes the prefix",
		);
	});

	test("has to be known for one", async () => {
		const docs = { params: { rest: "" } };
		expect(() => mounted("/docs", docs)).toThrow(
			'the route\'s handler removes the prefix "/old" from the path',
		);
		expect(await url(mounted("/docs", docs, false), "/docs")).toBe(
			"http://example.com/docs",
		);
	});
});

describe("cors() and aliases", () => {
	const aliased = (use?: any) =>
		plugin().onRoutesResolved(({ routes, alias }) => {
			for (const route of routes) {
				if (route.pattern === "/a") alias(route, "/b", { use });
			}
		});
	const preflight = async (handler: AnyHandler) => {
		const response = await send(handler, "OPTIONS", "/b", {
			origin: "https://a.example",
			"access-control-request-method": "DELETE",
		});
		return new Headers(response.headers as Headers).get(
			"access-control-allow-origin",
		);
	};

	test("a preflight for an alias is answered, wherever cors() is", async () => {
		expect(
			await preflight(
				bartok()
					.use(cors())
					.use(aliased())
					.delete("/a", show)
					.createHandler() as AnyHandler,
			),
		).toBe("*");
		expect(
			await preflight(
				bartok()
					.use(aliased())
					.use(cors())
					.delete("/a", show)
					.createHandler() as AnyHandler,
			),
		).toBe("*");
	});

	test("by the alias's own policy", async () => {
		for (const outside of [true, false]) {
			const own = aliased(corsOptions({ origin: "https://b.example" }));
			const app = outside
				? bartok().use(cors()).use(own)
				: bartok().use(own).use(cors());
			expect(
				await preflight(app.delete("/a", show).createHandler() as AnyHandler),
			).toBeNull();
		}
	});
});

describe("types", () => {
	test("the chain of an alias is checked against the place", () => {
		bartok()
			.decorate("user", "a")
			.onRoutesResolved(({ routes, alias }) => {
				alias(routes[0]!, "/a", {});
				alias(routes[0]!, "/a", { use: chain<{ user: string }>() });
				alias(routes[0]!, "/a", {
					use: chain<{ params: Record<string, string> }>(),
				});
				// @ts-expect-error -- the place does not have it
				alias(routes[0]!, "/a", { use: chain<{ missing: number }>() });
				// @ts-expect-error -- a parameter is a string
				alias(routes[0]!, "/a", { params: { page: 1 } });
			});
	});
});
