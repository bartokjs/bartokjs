import { describe, expect, test, vi } from "vitest";
import { NO_MATCH, rewrite, type Handler } from "./composer.ts";
import { Cookie, cookie } from "./cookie.ts";
import { bartok } from "./http.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import { text, type SerializedResponse } from "./response.ts";

function mockRequest(cookieHeader?: string): Pick<BartokRequest, "headers"> {
	const headers = new Headers();
	if (cookieHeader != null) headers.set("cookie", cookieHeader);
	return { headers };
}

describe("Cookie", () => {
	describe("constructor", () => {
		test("throws when defaults have sameSite=none and secure=false", () => {
			expect(
				() => new Cookie(mockRequest(), { sameSite: "none", secure: false }),
			).toThrow(TypeError);
		});

		test("applies sensible defaults to set cookies", () => {
			const jar = new Cookie(mockRequest());
			jar.set("foo", "bar");
			const [header] = jar.serialize();
			expect(header).toContain("Path=/");
			expect(header!.toLowerCase()).toContain("samesite=lax");
			expect(header).toContain("Secure");
			expect(header).toContain("HttpOnly");
			expect(header).not.toContain("Partitioned");
		});

		test("custom defaults override built-in defaults", () => {
			const jar = new Cookie(mockRequest(), {
				path: "/api",
				sameSite: "strict",
				secure: false,
				httpOnly: false,
				partitioned: true,
				domain: "example.com",
			});
			jar.set("foo", "bar");
			const [header] = jar.serialize();
			expect(header).toContain("Path=/api");
			expect(header!.toLowerCase()).toContain("samesite=strict");
			expect(header).not.toContain("Secure");
			expect(header).not.toContain("HttpOnly");
			expect(header).toContain("Partitioned");
			expect(header).toContain("Domain=example.com");
		});
	});

	describe("get", () => {
		test("returns value from the Cookie header", () => {
			const jar = new Cookie(mockRequest("foo=bar; baz=qux"));
			expect(jar.get("foo")).toBe("bar");
			expect(jar.get("baz")).toBe("qux");
		});

		test("returns null for missing cookies", () => {
			const jar = new Cookie(mockRequest("foo=bar"));
			expect(jar.get("missing")).toBeNull();
		});

		test("returns null when no Cookie header is set", () => {
			expect(new Cookie(mockRequest()).get("anything")).toBeNull();
		});

		test("pending changes take precedence over the original jar", () => {
			const jar = new Cookie(mockRequest("foo=original"));
			jar.set("foo", "updated");
			expect(jar.get("foo")).toBe("updated");
		});

		test("returns null for cookies marked for deletion", () => {
			const jar = new Cookie(mockRequest("foo=bar"));
			jar.delete("foo");
			expect(jar.get("foo")).toBeNull();
		});

		test("decodes percent-encoded values", () => {
			const jar = new Cookie(mockRequest("foo=hello%20world"));
			expect(jar.get("foo")).toBe("hello world");
		});

		test("strips surrounding double quotes from values", () => {
			const jar = new Cookie(mockRequest('foo="bar"'));
			expect(jar.get("foo")).toBe("bar");
			// Only a pair of them.
			expect(new Cookie(mockRequest('foo="bar')).get("foo")).toBe('"bar');
			expect(new Cookie(mockRequest('foo="')).get("foo")).toBe('"');
		});

		test.each([
			["no blank", "a=1;b=2"],
			["blanks and a tab", "a=1;  b=2 ;\tc=3"],
			["blanks around the names and the values", " a = 1 ; b = 2 "],
			["nothing between two of them", "a=1;; b=2;"],
		])("the cookies are parted by ; with %s", (_, header) => {
			const jar = new Cookie(mockRequest(header));
			expect(jar.get("a")).toBe("1");
			expect(jar.get("b")).toBe("2");
			expect(Object.keys(jar.getAll()).slice(0, 2)).toEqual(["a", "b"]);
		});

		test("what is not encoded well stays as it came, and the others are read", () => {
			const jar = new Cookie(
				mockRequest(
					"a=%E0%A4; b=100%; c=%ZZ%20x; %E0=d; e=caf%C3%A9; flag; =v",
				),
			);
			expect(jar.getAll()).toEqual({
				a: "%E0%A4",
				b: "100%",
				c: "%ZZ x",
				"%E0": "d",
				e: "café",
				flag: "",
				"": "v",
			});
		});

		test.each([
			["a maxAge below zero", { maxAge: -1 }],
			["an expires that is past, as a number", { expires: 0 }],
			["an expires that is past, as a date", { expires: new Date(1000) }],
		])("returns null for a cookie that was set with %s", (_, attributes) => {
			const jar = new Cookie(mockRequest("foo=old; other=1"));
			jar.set("foo", "new", attributes);
			expect(jar.get("foo")).toBeNull();
			expect(jar.getAll()).toEqual({ other: "1" });
		});

		test("and its value for one that is still to come", () => {
			const jar = new Cookie(mockRequest("foo=old"));
			jar.set("foo", "new", { expires: Date.now() + 60_000 });
			expect(jar.get("foo")).toBe("new");
			jar.set("foo", "newer", { maxAge: 1 });
			expect(jar.get("foo")).toBe("newer");
		});
	});

	describe("getAll", () => {
		test("has a cookie that is named as something every object has", () => {
			const jar = new Cookie(mockRequest("__proto__=x; a=1; toString=y"));
			const all = jar.getAll();
			expect(Object.entries(all)).toEqual([
				["__proto__", "x"],
				["a", "1"],
				["toString", "y"],
			]);
			expect(Object.getPrototypeOf(all)).toBe(Object.prototype);

			jar.set("__proto__", "z");
			jar.delete("toString");
			expect(Object.entries(jar.getAll())).toEqual([
				["__proto__", "z"],
				["a", "1"],
			]);
			expect(jar.get("__proto__")).toBe("z");
			expect(jar.get("constructor")).toBeNull();
		});

		test("returns every cookie in the parsed jar", () => {
			const jar = new Cookie(mockRequest("foo=bar; baz=qux"));
			expect(jar.getAll()).toEqual({ foo: "bar", baz: "qux" });
		});

		test("returns an empty object when no Cookie header is set", () => {
			expect(new Cookie(mockRequest()).getAll()).toEqual({});
		});

		test("pending changes override the original jar and new entries are added", () => {
			const jar = new Cookie(mockRequest("foo=original; keep=this"));
			jar.set("foo", "updated");
			jar.set("new", "value");
			expect(jar.getAll()).toEqual({
				foo: "updated",
				keep: "this",
				new: "value",
			});
		});

		test("omits deleted cookies", () => {
			const jar = new Cookie(mockRequest("foo=bar; keep=this"));
			jar.delete("foo");
			expect(jar.getAll()).toEqual({ keep: "this" });
		});
	});

	describe("set", () => {
		test("records a change visible via get and serialize", () => {
			const jar = new Cookie(mockRequest());
			jar.set("foo", "bar");
			expect(jar.get("foo")).toBe("bar");
			expect(jar.serialize()).toHaveLength(1);
		});

		test("setting null is equivalent to delete", () => {
			const jar = new Cookie(mockRequest("foo=bar"));
			jar.set("foo", null);
			expect(jar.get("foo")).toBeNull();
			const [header] = jar.serialize();
			expect(header).toContain("Max-Age=0");
		});

		test("throws when both expires and maxAge are specified", () => {
			const jar = new Cookie(mockRequest());
			expect(() =>
				jar.set("foo", "bar", { expires: new Date(), maxAge: 60 }),
			).toThrow(TypeError);
		});

		test.each([NaN, Infinity, -Infinity, 1.5, "60" as unknown as number])(
			"throws for a maxAge of %s",
			(maxAge) => {
				const jar = new Cookie(mockRequest());
				expect(() => jar.set("foo", "bar", { maxAge })).toThrow(TypeError);
				expect(() => jar.set("foo", "bar", { maxAge })).toThrow(/maxAge/);
				expect(jar.serialize()).toEqual([]);
			},
		);

		test.each([NaN, Infinity, new Date(NaN), new Date("no date")])(
			"throws for an expires of %s",
			(expires) => {
				const jar = new Cookie(mockRequest());
				expect(() => jar.set("foo", "bar", { expires })).toThrow(TypeError);
				expect(() => jar.set("foo", "bar", { expires })).toThrow(/expires/);
				expect(jar.serialize()).toEqual([]);
			},
		);

		test("throws when sameSite=none and secure=false", () => {
			const jar = new Cookie(mockRequest());
			expect(() =>
				jar.set("foo", "bar", { sameSite: "none", secure: false }),
			).toThrow(TypeError);
		});

		test("per-call attributes override defaults", () => {
			const jar = new Cookie(mockRequest());
			jar.set("foo", "bar", { path: "/admin", httpOnly: false });
			const [header] = jar.serialize();
			expect(header).toContain("Path=/admin");
			expect(header).not.toContain("HttpOnly");
		});

		test("an attribute that is given as undefined keeps its default", () => {
			const jar = new Cookie(mockRequest());
			jar.set("sid", "v", {
				secure: undefined,
				httpOnly: undefined,
				path: undefined,
				sameSite: undefined,
				partitioned: undefined,
				domain: undefined,
			});
			expect(jar.serialize()).toEqual([
				"sid=v; Path=/; Secure; SameSite=lax; HttpOnly",
			]);

			// Also a default that the jar was given.
			const other = new Cookie(mockRequest(), {
				domain: "example.com",
				path: "/app",
				sameSite: "strict",
				partitioned: true,
			});
			other.set("sid", "v", {
				domain: undefined,
				path: undefined,
				sameSite: undefined,
				partitioned: undefined,
				maxAge: 60,
			});
			expect(other.serialize()).toEqual([
				"sid=v; Domain=example.com; Path=/app; Secure; Partitioned; SameSite=strict; Max-Age=60; HttpOnly",
			]);
		});

		test.each([
			["path", "/app; Domain=evil.example; SameSite=None"],
			["path", "/a\r\nSet-Cookie: admin=1"],
			["path", "/a\nb"],
			["path", "/a\0b"],
			["path", "/a\x7fb"],
			["domain", "example.com; Max-Age=0"],
			["domain", "example.com\r\nSet-Cookie: admin=1"],
		] as const)(
			"a %s that would carry another attribute or a header is refused: %j",
			(key, value) => {
				const jar = new Cookie(mockRequest());
				expect(() => jar.set("sid", "v", { [key]: value })).toThrow(TypeError);
				expect(() => jar.set("sid", "v", { [key]: value })).toThrow(
					new RegExp(`The ${key} of a cookie`),
				);
				expect(() => jar.delete("sid", { [key]: value })).toThrow(TypeError);
				expect(jar.serialize()).toEqual([]);

				// As a default too, when the jar and when the plugin is made.
				expect(() => new Cookie(mockRequest(), { [key]: value })).toThrow(
					TypeError,
				);
				expect(() => cookie({ [key]: value })).toThrow(TypeError);
			},
		);

		test("a path and a domain with what a URL has are written as they are", () => {
			const jar = new Cookie(mockRequest());
			jar.set("sid", "v", {
				path: "/a b/c,d/%3B/é",
				domain: ".sub.example.com",
			});
			expect(jar.serialize()).toEqual([
				"sid=v; Domain=.sub.example.com; Path=/a b/c,d/%3B/é; Secure; SameSite=lax; HttpOnly",
			]);
		});

		test("the latest set call wins for a given name", () => {
			const jar = new Cookie(mockRequest());
			jar.set("foo", "first");
			jar.set("foo", "second");
			const headers = jar.serialize();
			expect(headers).toHaveLength(1);
			expect(headers[0]).toContain("foo=second");
		});
	});

	describe("delete", () => {
		test("emits a Set-Cookie with Max-Age=0", () => {
			const jar = new Cookie(mockRequest());
			jar.delete("foo");
			const [header] = jar.serialize();
			expect(header).toContain("foo=");
			expect(header).toContain("Max-Age=0");
		});

		test("forwards domain and path", () => {
			const jar = new Cookie(mockRequest());
			jar.delete("foo", { domain: "example.com", path: "/admin" });
			const [header] = jar.serialize();
			expect(header).toContain("Domain=example.com");
			expect(header).toContain("Path=/admin");
		});
	});

	describe("serialize", () => {
		test("returns an empty array when no changes were made", () => {
			const jar = new Cookie(mockRequest("foo=bar"));
			expect(jar.serialize()).toEqual([]);
		});

		test("returns one Set-Cookie header per changed name", () => {
			const jar = new Cookie(mockRequest());
			jar.set("a", "1");
			jar.set("b", "2");
			expect(jar.serialize()).toHaveLength(2);
		});

		test("appends Max-Age", () => {
			const jar = new Cookie(mockRequest());
			jar.set("foo", "bar", { maxAge: 60 });
			const [header] = jar.serialize();
			expect(header).toContain("Max-Age=60");
		});

		test("appends HttpOnly", () => {
			const jar = new Cookie(mockRequest(), { httpOnly: false });
			jar.set("foo", "bar", { httpOnly: true });
			const [header] = jar.serialize();
			expect(header).toContain("HttpOnly");
		});

		test("formats Date expires as UTC", () => {
			const jar = new Cookie(mockRequest());
			const date = new Date("2030-01-01T00:00:00Z");
			jar.set("foo", "bar", { expires: date });
			const [header] = jar.serialize();
			expect(header).toContain(`Expires=${date.toUTCString()}`);
		});

		test("treats numeric expires as Unix milliseconds (not days)", () => {
			const jar = new Cookie(mockRequest());
			const ts = Date.UTC(2030, 0, 1);
			jar.set("foo", "bar", { expires: ts });
			const [header] = jar.serialize();
			expect(header).toContain(`Expires=${new Date(ts).toUTCString()}`);
		});

		test("encodes special characters in name and value (roundtrips through parse)", () => {
			const jar = new Cookie(mockRequest());
			jar.set("a b", "x y");
			const [header] = jar.serialize();
			const nameValuePair = header!.split(";")[0]!;
			expect(nameValuePair).not.toContain("a b");
			const parsed = new Cookie(mockRequest(nameValuePair));
			expect(parsed.get("a b")).toBe("x y");
		});
	});

	describe("name prefix enforcement", () => {
		test("__Secure-: throws when secure=false is explicitly passed", () => {
			const jar = new Cookie(mockRequest());
			expect(() => jar.set("__Secure-foo", "bar", { secure: false })).toThrow(
				/__Secure-/,
			);
		});

		test("__Secure-: silently corrects secure when not explicitly overridden", () => {
			const jar = new Cookie(mockRequest(), {
				secure: false,
				sameSite: "lax",
			});
			jar.set("__Secure-foo", "bar");
			const [header] = jar.serialize();
			expect(header).toContain("Secure");
		});

		test("__Host-: throws when domain is explicitly passed", () => {
			const jar = new Cookie(mockRequest());
			expect(() =>
				jar.set("__Host-foo", "bar", { domain: "example.com" }),
			).toThrow(/__Host-/);
		});

		test("__Host-: throws when path is explicitly not '/'", () => {
			const jar = new Cookie(mockRequest());
			expect(() => jar.set("__Host-foo", "bar", { path: "/api" })).toThrow(
				/__Host-/,
			);
		});

		test("__Host-: silently strips a default domain", () => {
			const jar = new Cookie(mockRequest(), { domain: "example.com" });
			jar.set("__Host-foo", "bar");
			const [header] = jar.serialize();
			expect(header).not.toContain("Domain=");
		});

		test("an attribute that is given as undefined is not one that was passed", () => {
			const jar = new Cookie(mockRequest(), {
				domain: "example.com",
				path: "/api",
				secure: false,
				httpOnly: false,
			});
			jar.set("__Host-Http-foo", "bar", {
				domain: undefined,
				path: undefined,
				secure: undefined,
				httpOnly: undefined,
			});
			expect(jar.serialize()).toEqual([
				"__Host-Http-foo=bar; Path=/; Secure; SameSite=lax; HttpOnly",
			]);
		});

		test("__Host-: silently corrects a non-/ default path", () => {
			const jar = new Cookie(mockRequest(), { path: "/api" });
			jar.set("__Host-foo", "bar");
			const [header] = jar.serialize();
			expect(header).toContain("Path=/");
			expect(header).not.toContain("Path=/api");
		});

		test("__Http-: throws when httpOnly=false is explicitly passed", () => {
			const jar = new Cookie(mockRequest());
			expect(() => jar.set("__Http-foo", "bar", { httpOnly: false })).toThrow(
				/__Http-/,
			);
		});

		test("__Http-: silently corrects httpOnly when not explicitly overridden", () => {
			const jar = new Cookie(mockRequest(), { httpOnly: false });
			jar.set("__Http-foo", "bar");
			const [header] = jar.serialize();
			expect(header).toContain("HttpOnly");
		});

		test("__Host-Http-: combines both prefixes' rules", () => {
			const jar = new Cookie(mockRequest());
			expect(() =>
				jar.set("__Host-Http-foo", "bar", { domain: "example.com" }),
			).toThrow();
			expect(() =>
				jar.set("__Host-Http-foo", "bar", { httpOnly: false }),
			).toThrow();
			expect(() =>
				jar.set("__Host-Http-foo", "bar", { secure: false }),
			).toThrow();
			expect(() =>
				jar.set("__Host-Http-foo", "bar", { path: "/api" }),
			).toThrow();
		});

		test.each(["__host-foo", "__HOST-foo", "__hOsT-HtTp-foo"])(
			"a prefix is told whatever its case: %s",
			(name) => {
				const jar = new Cookie(mockRequest(), { domain: "example.com" });
				expect(() => jar.set(name, "bar", { domain: "example.com" })).toThrow(
					/must not have the domain/,
				);
				expect(() => jar.set(name, "bar", { secure: false })).toThrow(
					/require secure/,
				);
				expect(() => jar.set(name, "bar", { path: "/x" })).toThrow(
					/require path/,
				);

				jar.set(name, "bar");
				expect(jar.serialize()).toEqual([
					`${name}=bar; Path=/; Secure; SameSite=lax; HttpOnly`,
				]);
			},
		);

		test("__Host-Http- is matched before __Host- and __Http-", () => {
			const jar = new Cookie(mockRequest(), {
				httpOnly: false,
				path: "/api",
				domain: "example.com",
			});
			jar.set("__Host-Http-foo", "bar");
			const [header] = jar.serialize();
			expect(header).toContain("Secure");
			expect(header).toContain("HttpOnly");
			expect(header).toContain("Path=/");
			expect(header).not.toContain("Path=/api");
			expect(header).not.toContain("Domain=");
		});
	});
});

function request(path: string, cookieHeader?: string): BaseContext {
	const fake = {
		method: "GET",
		path,
		originalPath: path,
		queryString: "",
		headers: mockRequest(cookieHeader).headers,
		rewrite(to: string) {
			fake.path = to;
		},
	};
	return { request: fake as unknown as BartokRequest };
}

async function call(
	handler: Handler<BaseContext, SerializedResponse, any>,
	path: string,
	cookieHeader?: string,
): Promise<{ body: unknown; setCookies: string[] }> {
	const response = await handler(request(path, cookieHeader));
	return { body: response.body, setCookies: response.headers.getSetCookie() };
}

describe("cookie() plugin", () => {
	test("derives a Cookie instance on the request context", async () => {
		let captured: unknown;
		const handler = bartok()
			.use(cookie())
			.get("/", (ctx) => {
				captured = ctx.cookie;
				return text(ctx.cookie.get("foo") ?? "missing");
			})
			.createHandler();
		const { body } = await call(handler, "/", "foo=bar");
		expect(captured).toBeInstanceOf(Cookie);
		expect(body).toBe("bar");
	});

	test("forwards default attributes to the Cookie instance", async () => {
		const handler = bartok()
			.use(cookie({ path: "/api" }))
			.get("/", (ctx) => {
				ctx.cookie.set("foo", "bar");
				return text("ok");
			})
			.createHandler();
		const { setCookies } = await call(handler, "/");
		expect(setCookies[0]).toContain("Path=/api");
	});

	test("refuses defaults that cannot be when it is made", () => {
		expect(() => cookie({ sameSite: "none", secure: false })).toThrow(
			TypeError,
		);
	});

	test("appends Set-Cookie headers to the response", async () => {
		const handler = bartok()
			.use(cookie())
			.get("/", (ctx) => {
				ctx.cookie.set("foo", "bar");
				ctx.cookie.set("baz", "qux");
				return text("ok", { headers: { "set-cookie": "other=1" } });
			})
			.createHandler();
		const { setCookies } = await call(handler, "/");
		expect(setCookies).toHaveLength(3);
		expect(setCookies[0]).toBe("other=1");
		expect(setCookies[1]).toContain("foo=bar");
		expect(setCookies[2]).toContain("baz=qux");
	});

	test("does not append Set-Cookie when nothing changed", async () => {
		const handler = bartok()
			.use(cookie())
			.get("/", () => text("ok"))
			.createHandler();
		const { setCookies } = await call(handler, "/", "foo=bar");
		expect(setCookies).toEqual([]);
	});

	test("sends what was set before an error", async () => {
		const handler = bartok()
			.use(cookie())
			.get("/", (ctx) => {
				ctx.cookie.set("foo", "bar");
				throw new Error("broken");
			})
			.createHandler({ onUnhandledError: () => {} });
		const response = await handler(request("/"));
		expect(response.status).toBe(500);
		expect(response.headers.getSetCookie()).toHaveLength(1);
	});

	test("works on a Fetch response, also one with headers that cannot be changed", async () => {
		const handler = bartok()
			.use(cookie())
			.get("/plain", (ctx) => {
				ctx.cookie.set("foo", "bar");
				return new Response("ok", { headers: { "set-cookie": "other=1" } });
			})
			.get("/redirect", (ctx) => {
				ctx.cookie.set("foo", "bar");
				return Response.redirect("http://localhost/elsewhere", 302);
			})
			.createHandler();

		const plain = await call(handler, "/plain");
		expect(plain.setCookies).toHaveLength(2);

		const redirect = await handler(request("/redirect"));
		expect(redirect.status).toBe(302);
		expect(redirect.headers.get("location")).toBe("http://localhost/elsewhere");
		expect(redirect.headers.getSetCookie()).toHaveLength(1);
	});

	test("a route that declines takes its changes with it", async () => {
		const jars = new Set<Cookie>();
		const handler = bartok()
			.use(cookie())
			.get("/", (ctx) => {
				jars.add(ctx.cookie);
				ctx.cookie.set("first", "1");
				return NO_MATCH;
			})
			.get("/", (ctx) => {
				jars.add(ctx.cookie);
				ctx.cookie.set("second", "2");
				return text(ctx.cookie.get("first") ?? "no first");
			})
			.createHandler();
		const { body, setCookies } = await call(handler, "/");
		expect(body).toBe("no first");
		expect(jars.size).toBe(2);
		expect(setCookies).toHaveLength(1);
		expect(setCookies[0]).toContain("second=2");
	});

	test("so does a route that rewrites", async () => {
		const seen = vi.fn();
		const handler = bartok()
			.use(cookie())
			.get("/a", (ctx) => {
				ctx.cookie.set("first", "1");
				return rewrite("/b");
			})
			.get("/b", (ctx) => {
				seen(ctx.cookie.get("first"), ctx.cookie.get("came"));
				return text("b");
			})
			.createHandler();
		const { setCookies } = await call(handler, "/a", "came=yes");
		expect(seen).toHaveBeenCalledWith(null, "yes");
		expect(setCookies).toEqual([]);
	});
});
