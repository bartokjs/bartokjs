import { describe, expect, expectTypeOf, test } from "vitest";
import {
	defineMeta,
	NO_MATCH,
	type Handler,
	type ResolvedRoute,
} from "./composer.ts";
import { bartok, compose, plugin } from "./http.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import { compileRouteMatcher } from "./route-compiler.ts";
import { text, type SerializedResponse } from "./response.ts";

function request(method: string, path: string): BaseContext {
	return {
		request: {
			method,
			path,
			headers: new Headers(),
		} as unknown as BartokRequest,
	};
}

async function call(
	handler: Handler<BaseContext, SerializedResponse, any>,
	method: string,
	path: string,
): Promise<unknown> {
	const response = await handler(request(method, path));
	return typeof response.body === "string" ? response.body : response.status;
}

const ok = () => text("ok");
const list = (routes: readonly ResolvedRoute[]) =>
	routes.map((route) => `${route.method || "*"} ${route.pattern}`);

describe("the routes that onRoutesResolved is given", () => {
	test("in an app, the routes that were added after it", () => {
		const seen: string[][] = [];
		const app = bartok()
			.get("/before", ok)
			.onRoutesResolved(({ routes }) => void seen.push(list(routes)))
			.get("/a", ok)
			.post("/b/{id}", ok)
			.all("/c", ok);
		expect(seen).toEqual([]);
		app.createHandler();
		expect(seen).toEqual([["GET /a", "POST /b/{id}", "* /c"]]);
	});

	test("in an app that is used in another, only its own, as they are there", () => {
		const seen: Record<string, string[]> = {};
		const inner = bartok()
			.onRoutesResolved(({ routes, prefix }) => {
				seen[`inner ${prefix}`] = list(routes);
			})
			.get("/", ok)
			.get("/x", ok);
		bartok()
			.onRoutesResolved(({ routes, prefix }) => {
				seen[`outer ${prefix}`] = list(routes);
			})
			.get("/a", ok)
			.use("/api", bartok().use("/v1", inner))
			.get("/b", ok)
			.createHandler();
		expect(seen).toEqual({
			"inner /api/v1": ["GET /api/v1", "GET /api/v1/x"],
			"outer /": ["GET /a", "GET /api/v1", "GET /api/v1/x", "GET /b"],
		});
	});

	test("from a plugin, the routes after the place where it is used", () => {
		const seen: string[][] = [];
		const routes = plugin()
			.get("/plugin-before", ok)
			.onRoutesResolved(({ routes }) => void seen.push(list(routes)))
			.get("/plugin-after", ok);
		bartok()
			.get("/before", ok)
			.use(routes)
			.get("/after", ok)
			.use("/sub", bartok().get("/a", ok))
			.createHandler();
		expect(seen).toEqual([["GET /plugin-after", "GET /after", "GET /sub/a"]]);
	});

	test("in a group, the routes of the group after it", () => {
		const seen: Record<string, string[]> = {};
		bartok()
			.get("/before", ok)
			.useGroup("/admin", (group) =>
				group
					.get("/first", ok)
					.onRoutesResolved(({ routes, prefix }) => {
						seen[prefix] = list(routes);
					})
					.get("/users", ok),
			)
			.get("/after", ok)
			.createHandler();
		expect(seen).toEqual({ "/admin": ["GET /admin/users"] });
	});

	test("in a chain that is given to one route, that route", () => {
		const seen: string[][] = [];
		const marked = compose().onRoutesResolved(
			({ routes }) => void seen.push(list(routes)),
		);
		bartok()
			.get("/a", marked, ok)
			.get("/b", ok)
			.get("/c", marked, ok)
			.createHandler();
		expect(seen.sort()).toEqual([["GET /a"], ["GET /c"]]);
	});

	test("each place where a plugin is used has its own", () => {
		const seen: Record<string, string[]> = {};
		const lister = plugin().onRoutesResolved(({ routes, prefix }) => {
			seen[prefix] = list(routes);
		});
		bartok()
			.use("/one", bartok().use(lister).get("/a", ok))
			.use("/two", bartok().use(lister).get("/b", ok))
			.useGroup((group) => group.use(lister).get("/c", ok))
			.createHandler();
		expect(seen).toEqual({
			"/one": ["GET /one/a"],
			"/two": ["GET /two/b"],
			"/": ["GET /c"],
		});
	});

	test("a chain that uses a chain with a hook has its own in each place too", () => {
		const seen: string[][] = [];
		const lister = compose().onRoutesResolved(
			({ routes }) => void seen.push(list(routes)),
		);
		const outer = compose().use(lister);
		bartok()
			.use("/one", bartok().use(outer).get("/a", ok))
			.use("/two", bartok().use(outer).get("/b", ok))
			.createHandler();
		expect(seen.sort()).toEqual([["GET /one/a"], ["GET /two/b"]]);
	});

	test("a hook of a chain that is made a handler by itself does not run", () => {
		let ran = 0;
		compose()
			.onRoutesResolved(() => void ran++)
			.createHandler(ok);
		expect(ran).toBe(0);
	});

	test("the list cannot be changed", () => {
		bartok()
			.onRoutesResolved(({ routes }) => {
				expect(Object.isFrozen(routes)).toBe(true);
				expect(Object.isFrozen(routes[0])).toBe(true);
			})
			.get("/a", ok)
			.createHandler();
	});
});

describe("a hook without routes after it", () => {
	test("runs once, and is given none", () => {
		const seen: unknown[] = [];
		const app = bartok()
			.get("/a", ok)
			.onRoutesResolved(({ routes, prefix }) => {
				expect(Object.isFrozen(routes)).toBe(true);
				seen.push([list(routes), prefix]);
			});
		app.createHandler();
		expect(seen).toEqual([[[], "/"]]);

		// As any other, each time a handler is made.
		app.createHandler();
		expect(seen.length).toBe(2);
	});

	test("runs in an app that has nothing but an answer for what no route takes", () => {
		const seen: string[] = [];
		const api = bartok()
			.onRoutesResolved(({ prefix }) => void seen.push(prefix))
			.onNoRoute(ok);
		bartok().use("/api", api).createHandler();
		api.createHandler();
		expect(seen).toEqual(["/api", "/"]);
	});

	test("runs once for each place: in an app that is used, in a group, from a plugin", () => {
		const seen: string[] = [];
		const late = (name: string) =>
			compose().onRoutesResolved(({ routes, prefix }) => {
				seen.push(`${name} ${prefix} ${list(routes).join()}`);
			});
		const inner = bartok().get("/a", ok).use(late("inner"));
		const lister = plugin().use(late("plugin"));

		bartok()
			.use("/one", inner)
			.use("/two", bartok().use("/deep", inner))
			.useGroup("/three", (group) => group.get("/b", ok).use(late("group")))
			.useGroup((group) => group.use(late("plain group")))
			.use("/four", lister)
			.use(lister)
			.get("/c", ok)
			.use(lister)
			.createHandler();

		expect(seen.sort()).toEqual([
			"group /three ",
			"inner /one ",
			"inner /two/deep ",
			"plain group / ",
			"plugin / ",
			"plugin / GET /c",
			"plugin /four GET /c",
		]);
	});

	test("the routes that it adds have the hooks before it, and are shown to the hooks before it", async () => {
		const seen: string[] = [];
		const handler = bartok()
			.decorate("outer", "outer")
			.onRoutesResolved(({ routes }) => {
				seen.push(`outer: ${list(routes).join()}`);
			})
			.use(
				"/api",
				bartok()
					.decorate("inner", "inner")
					.onRoutesResolved(({ routes }) => {
						seen.push(`inner: ${list(routes).join()}`);
					})
					.onRoutesResolved(({ routes, prefix, add }) => {
						seen.push(`last: ${list(routes).join()}`);
						add("GET", `${prefix}/made`, (ctx) =>
							// The app does not know what it is used in.
							text(`${(ctx as { outer?: string }).outer} ${ctx.inner}`),
						);
					}),
			)
			.createHandler();

		// Neither of the three had a route when the handler was made.
		expect(seen).toEqual([
			"last: ",
			"inner: GET /api/made",
			"outer: GET /api/made",
		]);
		expect(await call(handler, "GET", "/api/made")).toBe("outer inner");
	});

	test("is still there in a copy of the app", () => {
		let ran = 0;
		const app = bartok().use(
			"/api",
			bartok().onRoutesResolved(() => void ran++),
		);
		app.fork().createHandler();
		expect(ran).toBe(1);
	});

	test("can say that it was used too late", () => {
		const describing = plugin().onRoutesResolved(({ routes }) => {
			if (routes.length === 0) {
				throw new Error("Use this before the routes that it is to describe");
			}
		});
		expect(() =>
			bartok().get("/a", ok).use(describing).createHandler(),
		).toThrow("before the routes");
		expect(() =>
			bartok().use(describing).get("/a", ok).createHandler(),
		).not.toThrow();
	});
});

describe("the meta of a route", () => {
	const label = defineMeta<string>("label");
	const limit = defineMeta("limit", 10);

	test("is read with the entry", () => {
		const seen: unknown[] = [];
		bartok()
			.meta(limit, 20)
			.onRoutesResolved(({ routes }) => {
				for (const route of routes) {
					seen.push([route.pattern, label.get(route), limit.get(route)]);
				}
			})
			.get("/a", ok)
			.get("/b", compose().meta(label, "b").meta(limit, 30), ok)
			.meta(label, "later")
			.get("/c", ok)
			.createHandler();
		expect(seen).toEqual([
			["/a", undefined, 20],
			["/b", "b", 30],
			["/c", "later", 20],
		]);
	});

	test("is that of the whole route for a hook in a chain given to it", () => {
		const seen: unknown[] = [];
		bartok()
			.get(
				"/a",
				compose().onRoutesResolved(
					({ routes }) => void seen.push(label.get(routes[0]!)),
				),
				compose().meta(label, "after the hook"),
				ok,
			)
			.createHandler();
		expect(seen).toEqual(["after the hook"]);
	});
});

describe("a route that a hook adds", () => {
	test("has the hooks before the hook and not the ones after it", async () => {
		const handler = bartok()
			.decorate("before", "yes")
			.onRoutesResolved(({ routes, add }) => {
				for (const route of routes) {
					add("OPTIONS", route.pattern, (ctx) =>
						text(
							`${ctx.before} ${String((ctx as { after?: string }).after)} ${ctx.params.id}`,
						),
					);
				}
			})
			.decorate("after", "yes")
			.get("/users/{id}", (ctx) => text(`${ctx.before} ${ctx.after}`))
			.createHandler();

		expect(await call(handler, "GET", "/users/7")).toBe("yes yes");
		expect(await call(handler, "OPTIONS", "/users/7")).toBe("yes undefined 7");
	});

	test("is not shown to the hook that added it, and is to the ones before", () => {
		const seen: string[] = [];
		const generated: string[] = [];
		bartok()
			.onRoutesResolved(({ routes, add }) => {
				seen.push(`first: ${list(routes).join()}`);
				generated.push(
					...routes.filter((route) => route.generated).map((r) => r.pattern),
				);
				add("GET", "/from-first", ok);
			})
			.get("/a", ok)
			.onRoutesResolved(({ routes, add }) => {
				seen.push(`second: ${list(routes).join()}`);
				add("GET", "/from-second", ok);
			})
			.get("/b", ok)
			.onRoutesResolved(({ routes, add }) => {
				seen.push(`third: ${list(routes).join()}`);
				add("GET", "/from-third", ok);
			})
			.get("/c", ok)
			.createHandler();

		expect(seen).toEqual([
			"third: GET /c",
			"second: GET /b,GET /c,GET /from-third",
			"first: GET /a,GET /b,GET /c,GET /from-third,GET /from-second",
		]);
		expect(generated).toEqual(["/from-third", "/from-second"]);
	});

	test("in an inner place is shown to the hook of the outer one", () => {
		const seen: string[][] = [];
		bartok()
			.onRoutesResolved(({ routes }) => void seen.push(list(routes)))
			.use(
				"/api",
				bartok()
					.onRoutesResolved(({ routes, prefix, add }) => {
						add("GET", `${prefix}/routes`, () => text(list(routes).join()));
					})
					.get("/a", ok),
			)
			.get("/b", ok)
			.createHandler();
		expect(seen).toEqual([["GET /api/a", "GET /b", "GET /api/routes"]]);
	});

	test("a method that is not written as a request has it is reported", () => {
		const build = (method: string) =>
			bartok()
				.onRoutesResolved(({ add }) => add(method, "/a", ok))
				.get("/b", ok);
		expect(() => build("options").createHandler()).toThrow(
			'Route options /a: a method is written in capitals, as a request has it: "OPTIONS"',
		);
		expect(() => build("GET /a").createHandler()).toThrow(
			'Route "GET /a" /a: this is no method of HTTP',
		);
		expect(() => build("").createHandler()).not.toThrow();
	});

	test("comes after a route that was written out for the same request", async () => {
		const options = { rejectDuplicateRoutes: true };
		const build = (declines: boolean) =>
			bartok()
				.onRoutesResolved(({ add }) => {
					add("GET", "/a", () => text("generated"));
					add("GET", "/a", () => text("generated twice"));
				})
				.get("/a", () => (declines ? NO_MATCH : text("written")))
				.createHandler(options);

		expect(await call(build(false), "GET", "/a")).toBe("written");
		expect(await call(build(true), "GET", "/a")).toBe("generated");
	});

	test("takes chains before its handler, as a route that is written out", async () => {
		const seen: string[] = [];
		const handler = bartok()
			.decorate("from", "app")
			.onRoutesResolved(({ add }) => {
				add(
					"GET",
					"/a/{id}",
					compose<{ params: { id: string } }>().derive("upper", (ctx) =>
						ctx.params.id.toUpperCase(),
					),
					compose().afterHandler(() => void seen.push("after")),
					(ctx) => text(`${ctx.from} ${ctx.upper}`),
				);
			})
			.get("/b", ok)
			.createHandler();
		expect(await call(handler, "GET", "/a/x")).toBe("app X");
		expect(seen).toEqual(["after"]);
	});

	test("has the meta that its chains set, for the hooks before", () => {
		const label = defineMeta<string>("label");
		const seen: unknown[] = [];
		bartok()
			.onRoutesResolved(({ routes }) => {
				for (const route of routes) {
					if (route.generated) seen.push(label.get(route));
				}
			})
			.onRoutesResolved(({ add }) => {
				add("GET", "/made", compose().meta(label, "made"), ok);
			})
			.get("/a", ok)
			.createHandler();
		expect(seen).toEqual(["made"]);
	});

	test("cannot be given a chain with a route hook of its own, which would never run", () => {
		let ran = 0;
		const app = bartok()
			.onRoutesResolved(({ add }) => {
				add(
					"GET",
					"/made",
					compose().onRoutesResolved(() => void ran++),
					ok,
				);
			})
			.get("/a", ok);
		expect(() => app.createHandler()).toThrow(
			"Route GET /made: a chain that a route hook gives to a route cannot have a route hook of its own",
		);
		expect(ran).toBe(0);
	});

	test("cannot be given an app in place of a chain", () => {
		const app = bartok()
			.onRoutesResolved(({ add }) => {
				add("GET", "/made", bartok() as never, ok);
			})
			.get("/a", ok);
		expect(() => app.createHandler()).toThrow("only a chain without routes");
	});

	test("cannot be added when the hook has returned", () => {
		let late: (() => void) | undefined;
		bartok()
			.onRoutesResolved(({ add }) => {
				late = () => add("GET", "/late", ok);
			})
			.get("/a", ok)
			.createHandler();
		expect(late).toThrow("only be added while");
	});

	test("with a malformed pattern is reported by createHandler", () => {
		const app = bartok()
			.onRoutesResolved(({ add }) => add("GET", "/a/{", ok))
			.get("/a", ok);
		expect(() => app.createHandler()).toThrow();
	});
});

describe("a chain that a hook uses for one route", () => {
	const info = defineMeta<string>("info");

	test("gives a request what the hook knows of the route", async () => {
		const show = (ctx: object) => text(String(info.get(ctx)));
		const handler = bartok()
			.get("/before", show)
			.use(
				"/api",
				bartok()
					.onRoutesResolved(({ routes, prefix, use }) => {
						for (const route of routes) {
							use(
								route,
								compose().meta(
									info,
									`${route.method} ${route.pattern} under ${prefix}`,
								),
							);
						}
					})
					.get("/notes/{id}", show)
					.post("/notes", show),
			)
			.createHandler();

		expect(await call(handler, "GET", "/api/notes/7")).toBe(
			"GET /api/notes/{id} under /api",
		);
		expect(await call(handler, "POST", "/api/notes")).toBe(
			"POST /api/notes under /api",
		);
		expect(await call(handler, "GET", "/before")).toBe("undefined");
	});

	test("runs where the hook was: after what is before it, before what is after", async () => {
		const ran: string[] = [];
		const handler = bartok()
			.beforeHandler(() => void ran.push("before"))
			.onRoutesResolved(({ routes, use }) => {
				use(
					routes[0]!,
					compose().beforeHandler(() => void ran.push("first")),
				);
				use(
					routes[0]!,
					compose()
						.beforeHandler(() => void ran.push("second"))
						.beforeHandler(() => void ran.push("third")),
				);
			})
			.beforeHandler(() => void ran.push("after"))
			.get("/a", ok)
			.get("/b", ok)
			.createHandler();

		await call(handler, "GET", "/a");
		expect(ran).toEqual(["before", "first", "second", "third", "after"]);
		ran.length = 0;
		await call(handler, "GET", "/b");
		expect(ran).toEqual(["before", "after"]);
	});

	test("can answer in place of the route", async () => {
		const handler = bartok()
			.onRoutesResolved(({ routes, use }) => {
				use(
					routes[0]!,
					compose().beforeHandler((ctx) =>
						ctx.request.headers.has("x-early") ? text("early") : undefined,
					),
				);
			})
			.get("/a", ok)
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("ok");
		const response = await handler({
			request: {
				method: "GET",
				path: "/a",
				headers: new Headers({ "x-early": "1" }),
			} as unknown as BartokRequest,
		});
		expect(response.body).toBe("early");
	});

	test("sets meta that the route can change, and that hooks before are shown", async () => {
		const seen: unknown[] = [];
		bartok()
			.onRoutesResolved(({ routes }) => {
				for (const route of routes) seen.push(info.get(route));
			})
			.onRoutesResolved(({ routes, use }) => {
				for (const route of routes) use(route, compose().meta(info, "hook"));
			})
			.get("/a", ok)
			.get(
				"/b",
				compose().meta(info, (current) => `${current} and route`),
				ok,
			)
			.createHandler();
		expect(seen).toEqual(["hook", "hook and route"]);
	});

	test("leaves the app as it was", async () => {
		const app = bartok()
			.onRoutesResolved(({ routes, use }) => {
				use(routes[0]!, compose().meta(info, "used"));
			})
			.get("/a", (ctx) => text(String(info.get(ctx))));
		expect(await call(app.createHandler(), "GET", "/a")).toBe("used");
		expect(await call(app.createHandler(), "GET", "/a")).toBe("used");
		const outer = bartok().use("/sub", app).createHandler();
		expect(await call(outer, "GET", "/sub/a")).toBe("used");
	});

	test("only for a route that the hook was given, and while it runs", () => {
		let foreign: ResolvedRoute | undefined;
		let late: (() => void) | undefined;
		const app = bartok()
			.onRoutesResolved(({ routes }) => {
				foreign = routes.find((route) => route.pattern === "/a");
			})
			.get("/a", ok)
			.onRoutesResolved(({ routes, use }) => {
				late = () => use(routes[0]!, compose());
				use(foreign!, compose());
			})
			.get("/b", ok);
		expect(() => app.createHandler()).toThrow("that the hook was given");
		expect(late).toThrow("while the onRoutesResolved hook runs");

		const withApp = bartok()
			.onRoutesResolved(({ routes, use }) => {
				use(routes[0]!, bartok() as never);
			})
			.get("/a", ok);
		expect(() => withApp.createHandler()).toThrow(
			"Only a chain without routes",
		);
	});

	test("not with a chain that has a route hook of its own, which would never run", () => {
		let ran = 0;
		const app = bartok()
			.onRoutesResolved(({ routes, use }) => {
				use(
					routes[0]!,
					compose().onRoutesResolved(() => void ran++),
				);
			})
			.get("/a", ok);
		expect(() => app.createHandler()).toThrow(
			"Route GET /a: a chain that a route hook gives to a route cannot have a route hook of its own",
		);
		expect(ran).toBe(0);
	});

	test("its requirements are checked against the place", () => {
		bartok()
			.decorate("user", "a")
			.onRoutesResolved(({ routes, use }) => {
				use(routes[0]!, compose<{ user: string }>());
				use(routes[0]!, compose<{ params: Record<string, string> }>());
				// @ts-expect-error -- the place does not have it
				use(routes[0]!, compose<{ missing: number }>());
			});
	});
});

describe("a route that a hook looks for at a request", () => {
	// A plugin whose routes say which route a request would go to.
	const asking = () =>
		compose().onRoutesResolved(({ add, find }) => {
			add("GET", "/find/{method}{+path}", (ctx) => {
				const route = find(ctx.params.method, ctx.params.path);
				return text(route ? `${route.method || "*"} ${route.pattern}` : "none");
			});
		});

	test("is the one that the request goes to, of every route of the handler", async () => {
		const handler = bartok()
			.get("/before", ok)
			.use(asking())
			.get("/files{+rest}", ok)
			.post("/files/upload", ok)
			.get("/items/special", ok)
			.delete("/items/{id}", ok)
			.all("/every", ok)
			.createHandler();

		const find = (method: string, path: string) =>
			call(handler, "GET", `/find/${method}${path}`);

		expect(await find("POST", "/files/upload")).toBe("POST /files/upload");
		// Another pattern has the path for this method.
		expect(await find("GET", "/files/upload")).toBe("GET /files{+rest}");
		expect(await find("DELETE", "/items/special")).toBe("DELETE /items/{id}");
		expect(await find("GET", "/items/special")).toBe("GET /items/special");
		// A GET route answers a HEAD.
		expect(await find("HEAD", "/items/special")).toBe("GET /items/special");
		expect(await find("PATCH", "/every")).toBe("* /every");
		// Also a route from before the hook, and one that a hook added.
		expect(await find("GET", "/before")).toBe("GET /before");
		expect(await find("GET", "/find/GET/x")).toBe("GET /find/{method}{+path}");
		// No route for the method, no route for the path, and a method as
		// it is written.
		expect(await find("PUT", "/items/special")).toBe("none");
		expect(await find("GET", "/nowhere")).toBe("none");
		expect(await find("get", "/before")).toBe("none");
	});

	test("is the object that a request to it has, with its meta", async () => {
		const label = defineMeta<string>("label");
		let found: ResolvedRoute | undefined;
		let had: ResolvedRoute | undefined;
		const handler = bartok()
			.onRoutesResolved(({ add, find }) => {
				add("GET", "/ask", () => {
					found = find("GET", "/a");
					return text("asked");
				});
			})
			.get("/a", compose().meta(label, "the route"), (ctx) => {
				had = ctx.route;
				return text("a");
			})
			.createHandler();

		await call(handler, "GET", "/ask");
		await call(handler, "GET", "/a");
		expect(found).toBeDefined();
		expect(found).toBe(had);
		expect(label.get(found!)).toBe("the route");
	});

	test("cannot be looked for while the hook runs", () => {
		const app = bartok()
			.onRoutesResolved(({ find }) => void find("GET", "/a"))
			.get("/a", ok);
		expect(() => app.createHandler()).toThrow(
			/only be looked for when the handler is made/,
		);
	});

	test("with the engine that is compiled too", async () => {
		const handler = bartok()
			.use(asking())
			.get("/files{+rest}", ok)
			.post("/files/upload", ok)
			.createHandler({ compileMatcher: compileRouteMatcher });

		expect(await call(handler, "GET", "/find/GET/files/upload")).toBe(
			"GET /files{+rest}",
		);
		expect(await call(handler, "GET", "/find/PUT/files/upload")).toBe("none");
	});
});

describe("when it runs", () => {
	test("each time a handler is made, and the app stays as it was", async () => {
		let ran = 0;
		const app = bartok()
			.onRoutesResolved(({ routes, add }) => {
				ran++;
				expect(list(routes)).toEqual(["GET /a"]);
				add("GET", "/b", ok);
			})
			.get("/a", ok);
		app.createHandler();
		const handler = app.createHandler();
		expect(ran).toBe(2);
		expect(await call(handler, "GET", "/b")).toBe("ok");
	});

	test("an error from it is thrown by createHandler", () => {
		const app = bartok()
			.onRoutesResolved(({ routes }) => {
				throw new Error(`${routes.length} route is not allowed`);
			})
			.get("/a", ok);
		expect(() => app.createHandler()).toThrow("1 route is not allowed");
	});

	test("a request pays nothing: the hook is no entry of a route", async () => {
		const handler = bartok()
			.onRoutesResolved(() => undefined)
			.get("/a", (ctx) => text(Object.keys(ctx).sort().join()))
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("params,request,route");
	});
});

describe("types", () => {
	test("the handler of an added route has what the place has", () => {
		const before = bartok().decorate("user", "a");
		const after = before.onRoutesResolved(({ routes, prefix, add }) => {
			expectTypeOf(routes).toEqualTypeOf<readonly ResolvedRoute[]>();
			expectTypeOf(prefix).toEqualTypeOf<string>();
			add("GET", "/a/{id}", (ctx) => {
				expectTypeOf(ctx.user).toEqualTypeOf<string>();
				expectTypeOf(ctx.params).toEqualTypeOf<{ id: string }>();
				expectTypeOf(ctx.request).toEqualTypeOf<BartokRequest>();
				return NO_MATCH;
			});
			// A pattern that is put together has whatever parameters are asked for.
			add("GET", `${prefix}/a` as string, (ctx) => {
				expectTypeOf(ctx.params).toEqualTypeOf<Record<string, string>>();
				return NO_MATCH;
			});
			add(
				"GET",
				"/c",
				compose().decorate("user", 1),
				compose<{ user: number }>().derive("twice", (ctx) => ctx.user * 2),
				(ctx) => {
					expectTypeOf(ctx.user).toEqualTypeOf<number>();
					expectTypeOf(ctx.twice).toEqualTypeOf<number>();
					return NO_MATCH;
				},
			);
			add(
				"GET",
				"/d",
				compose<{ missing: number }>(),
				// @ts-expect-error -- the chain requires what is not there
				() => NO_MATCH,
			);
			// @ts-expect-error -- a response, or NO_MATCH or a rewrite
			add("GET", "/b", () => 1);
		});
		expectTypeOf(after).toEqualTypeOf(before);
	});
});
