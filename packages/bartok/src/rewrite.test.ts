import { describe, expect, expectTypeOf, test, vi } from "vitest";
import type { RoutesOf } from "./app.ts";
import { NO_MATCH, rewrite, type Handler, type Rewrite } from "./composer.ts";
import { bartok, compose } from "./http.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import { parseRewriteTarget } from "./request-target.ts";
import { json, text, type SerializedResponse } from "./response.ts";
import { compileRouteMatcher } from "./route-compiler.ts";

// As much of a request as routing needs, rewritten the way the adapters'
// requests are.
function request(method: string, target: string): BaseContext {
	const question = target.indexOf("?");
	const path = question === -1 ? target : target.slice(0, question);
	const fake = {
		method,
		path,
		originalPath: path,
		queryString: question === -1 ? "" : target.slice(question),
		headers: new Headers(),
		rewrite(to: string) {
			fake.path = parseRewriteTarget(to);
		},
	};
	return { request: fake as unknown as BartokRequest };
}

async function call(
	handler: Handler<BaseContext, SerializedResponse, any>,
	method: string,
	target: string,
): Promise<string> {
	const response = await handler(request(method, target));
	const body = typeof response.body === "string" ? ` ${response.body}` : "";
	return `${response.status}${body}`;
}

const seen = (ctx: BaseContext) =>
	text(
		`${ctx.request.path} from ${ctx.request.originalPath}${ctx.request.queryString}`,
	);

describe("a rewrite", () => {
	test("sends the request to the route of another path", async () => {
		const handler = bartok()
			.get("/", () => rewrite("/index.html"))
			.get("/index.html", seen)
			.createHandler();
		expect(await call(handler, "GET", "/")).toBe("200 /index.html from /");
	});

	test("keeps the method and the query string", async () => {
		const handler = bartok()
			.post("/old", () => rewrite("/new"))
			.get("/new", () => text("got"))
			.post("/new", seen)
			.createHandler();
		expect(await call(handler, "POST", "/old?x=1")).toBe(
			"200 /new from /old?x=1",
		);
	});

	test("gives the new route its parameters", async () => {
		const handler = bartok()
			.get("/u/{id}", (ctx) => rewrite(`/users/${ctx.params.id}/profile`))
			.get("/users/{name}/{page}", (ctx) => json(ctx.params))
			.createHandler();
		const response = await handler(request("GET", "/u/7"));
		expect(JSON.parse(response.body as string)).toEqual({
			name: "7",
			page: "profile",
		});
	});

	test("brings the path to canonical form", async () => {
		const handler = bartok()
			.get("/a", () => rewrite("/x/../b/%7e"))
			.get("/b/~", seen)
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("200 /b/~ from /a");
	});

	test("can be a promise, and stays synchronous when nothing is", async () => {
		const handler = bartok()
			.get("/sync", () => rewrite("/to"))
			.get("/async", async () => rewrite("/to"))
			.get("/to", () => text("there"))
			.createHandler();
		const response = handler(request("GET", "/sync"));
		expect(response).not.toBeInstanceOf(Promise);
		expect((response as SerializedResponse).body).toBe("there");
		expect(await call(handler, "GET", "/async")).toBe("200 there");
	});

	test("to a path without a route is a miss", async () => {
		const app = bartok()
			.get("/a", () => rewrite("/nowhere"))
			.post("/b", () => text("b"))
			.get("/c", () => rewrite("/b"));
		const handler = app.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("404");
		expect(await call(handler, "GET", "/c")).toBe("405");

		const custom = app
			.onNoRoute((miss, ctx) =>
				text(`no ${ctx.request.path}`, { status: miss.status }),
			)
			.createHandler();
		expect(await call(custom, "GET", "/a")).toBe("404 no /nowhere");
	});

	test("can be followed by another, and by a route that declines", async () => {
		const handler = bartok()
			.get("/a", () => rewrite("/b"))
			.get("/b", () => rewrite("/c"))
			.get("/c", () => NO_MATCH)
			.get("/c", seen)
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("200 /c from /a");
	});

	test("works the same with the compiled engine", async () => {
		const handler = bartok()
			.get("/a", () => rewrite("/users/7"))
			.get("/users/{id}", (ctx) => text(ctx.params.id))
			.createHandler({ compileMatcher: compileRouteMatcher });
		expect(await call(handler, "GET", "/a")).toBe("200 7");
	});
});

describe("who can rewrite", () => {
	test.each([
		["beforeHandler", compose().beforeHandler(() => rewrite("/to"))],
		["derive", compose().derive("user", async () => rewrite("/to"))],
		["wrap", compose().wrap(() => rewrite("/to"))],
		["wrapDerive", compose().wrapDerive("user", () => rewrite("/to"))],
	])("%s", async (_, hooks) => {
		const reached = vi.fn();
		const handler = bartok()
			.get("/a", hooks, () => {
				reached();
				return text("a");
			})
			.get("/to", () => text("there"))
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("200 there");
		expect(reached).not.toHaveBeenCalled();
	});

	test("a hook of the chain, which then sees the request again", async () => {
		const handler = bartok()
			.beforeHandler((ctx) => {
				// Once is enough: the rewritten request comes through here too.
				if (ctx.request.path !== ctx.request.originalPath) return;
				if (ctx.request.queryString !== "?beta") return;
				return rewrite("/beta" + ctx.request.path);
			})
			.derive("came", (ctx) => ctx.request.originalPath)
			.get("/a", () => text("a"))
			.get("/beta/a", (ctx) => text(`the new a, for ${ctx.came}`))
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("200 a");
		expect(await call(handler, "GET", "/a?beta")).toBe("200 the new a, for /a");
	});

	// The hooks of the chain run for a request that a route takes, or
	// `onNoRoute`. A path that nothing takes is a miss before any of them.
	test("a hook of the chain does not see a path without a route", async () => {
		const hook = vi.fn(() => rewrite("/a"));
		const handler = bartok()
			.beforeHandler(hook)
			.get("/a", () => text("a"))
			.createHandler();
		expect(await call(handler, "GET", "/en/a")).toBe("404");
		expect(hook).not.toHaveBeenCalled();
	});

	test("onNoRoute", async () => {
		const handler = bartok()
			.get("/index.html", () => text("the app"))
			.get("/api/x", () => text("x"))
			.onNoRoute((miss, ctx) =>
				miss.status === 404 && !ctx.request.path.startsWith("/api/")
					? rewrite("/index.html")
					: undefined,
			)
			.createHandler();
		expect(await call(handler, "GET", "/some/page")).toBe("200 the app");
		expect(await call(handler, "GET", "/api/y")).toBe("404");
	});

	test("a chain without routes cannot: it is an error", async () => {
		const onUnhandledError = vi.fn();
		const handler = compose().createHandler(
			// @ts-expect-error -- a handler of a chain has nowhere to send it
			() => rewrite("/a"),
			{ onUnhandledError },
		);
		const response = await handler(request("GET", "/"));
		expect(response.status).toBe(500);
		expect(String(onUnhandledError.mock.calls[0]![0])).toContain(
			"rewrite() was returned where there are no routes to go on to",
		);
	});
});

describe("what a rewrite leaves behind", () => {
	test("none of the return path of the route that rewrote", async () => {
		const ran: string[] = [];
		const handler = bartok()
			.get(
				"/a",
				compose()
					.afterHandler(() => void ran.push("afterHandler"))
					.afterSerialization(() => void ran.push("afterSerialization"))
					.onError(() => void ran.push("onError")),
				() => rewrite("/b"),
			)
			.get(
				"/b",
				compose().afterHandler(() => void ran.push("b afterHandler")),
				() => text("b"),
			)
			.createHandler();
		expect(await call(handler, "GET", "/a")).toBe("200 b");
		expect(ran).toEqual(["b afterHandler"]);
	});

	test("a context of its own for the new route", async () => {
		const handler = bartok()
			.get(
				"/a/{id}",
				compose().derive("user", () => "from a"),
				() => rewrite("/b"),
			)
			.get("/b", (ctx) => json(Object.keys(ctx).sort()))
			.createHandler();
		const response = await handler(request("GET", "/a/1"));
		expect(JSON.parse(response.body as string)).toEqual([
			"params",
			"request",
			"route",
		]);
	});
});

describe("a rewrite that cannot be", () => {
	test.each([
		["a loop", "/loop", "rewritten more than 10 times, last to /loop"],
		["a query string", "/query", "without a query string: /b?x=1"],
		["no path", "/relative", "cannot be rewritten to b"],
	])("%s is an unhandled error", async (_, path, message) => {
		const onUnhandledError = vi.fn();
		const onError = vi.fn();
		const handler = bartok()
			.onError(onError)
			.get("/loop", () => rewrite("/loop"))
			.get("/query", () => rewrite("/b?x=1"))
			.get("/relative", () => rewrite("b"))
			.createHandler({ onUnhandledError });
		expect(await call(handler, "GET", path)).toBe("500 Internal Server Error");
		expect(onUnhandledError).toHaveBeenCalledOnce();
		expect(String(onUnhandledError.mock.calls[0]![0])).toContain(message);
		// It is nobody's error: the route that rewrote is out of it.
		expect(onError).not.toHaveBeenCalled();
	});

	test("ten rewrites are still fine", async () => {
		let app = bartok().get("/10", () => text("ten"));
		for (let i = 0; i < 10; i++) {
			app = app.get(`/${i}`, () => rewrite(`/${i + 1}`)) as typeof app;
		}
		expect(await call(app.createHandler(), "GET", "/0")).toBe("200 ten");
	});
});

describe("types", () => {
	test("a route's responses and a derived key do not have it", () => {
		const app = bartok()
			.derive(
				"user",
				(ctx) => ctx.request.headers.get("x") ?? rewrite("/login"),
			)
			.get("/a", async (ctx) => {
				expectTypeOf(ctx.user).toEqualTypeOf<string>();
				return ctx.user === "old" ? rewrite("/b") : json({ a: 1 });
			});
		void app;
		type Response = RoutesOf<typeof app>["response"];
		expectTypeOf<Response["typedBody"]>().toEqualTypeOf<{ a: number }>();
		expectTypeOf<Extract<Response, Rewrite>>().toBeNever();
	});

	test("an object with a path is not taken for one", () => {
		bartok()
			.derive("file", () => ({ path: "/a" }))
			.get("/a", (ctx) => {
				expectTypeOf(ctx.file).toEqualTypeOf<{ path: string }>();
				return text(ctx.file.path);
			});
	});

	test("after the response it is refused", () => {
		bartok()
			// @ts-expect-error -- the response is there
			.afterHandler(() => rewrite("/a"))
			// @ts-expect-error -- nor after an error
			.onError(() => rewrite("/a"));
	});
});
