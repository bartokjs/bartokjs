import { stringify } from "devalue";
import { afterEach, describe, expect, test } from "vitest";
import {
	callPath,
	callPattern,
	mutation,
	ServerCallError,
	setCaller,
} from "./call.ts";

describe("the path of a function of the server", () => {
	test("is under the path that it is behind, with its name at the end", () => {
		expect(callPattern("/", "abc")).toBe("/_app/fn/abc");
		expect(callPattern("/orgs/{org}", "abc")).toBe("/_app/fn/orgs/{org}/abc");
		expect(callPattern("/docs{+rest}", "abc")).toBe("/_app/fn/docs{+rest}/abc");
	});

	test("has the parameters of the page that is shown", () => {
		expect(callPath("/", "abc", { other: "1" })).toBe("/_app/fn/abc");
		expect(
			callPath("/orgs/{org}/{team}-team", "abc", {
				org: "a/b c",
				team: "é",
				more: "1",
			}),
		).toBe("/_app/fn/orgs/a%2Fb%20c/%C3%A9-team/abc");
		// The rest of a path is as it came.
		expect(callPath("/docs{+rest}", "abc", { rest: "/a%20b/c" })).toBe(
			"/_app/fn/docs/a%20b/c/abc",
		);
		expect(callPath("/docs{+rest}", "abc", { rest: "" })).toBe(
			"/_app/fn/docs/abc",
		);
	});

	test("is none for a page without one of its parameters", () => {
		expect(() => callPath("/orgs/{org}", "abc", { team: "1" })).toThrow(
			/no `org` in its path/,
		);
		expect(() => callPath("/orgs/{constructor}", "abc", {})).toThrow(
			/no `constructor`/,
		);
	});
});

describe("a mutation in the browser", () => {
	afterEach(() => setCaller(undefined));

	// A browser on a page of an organisation, and a server that answers
	// with what it is told to.
	function browser(answer: () => Response | Promise<Response>) {
		const asked: { url: string; init: RequestInit }[] = [];
		const went: string[] = [];
		setCaller({
			params: () => ({ org: "acme" }),
			url: () => "http://localhost/orgs/acme/projects",
			go: (url) => void went.push(url),
			fetch: async (url, init) => {
				asked.push({ url, init });
				return answer();
			},
		});

		return { asked, went };
	}

	const says = (payload: unknown, status = 200) =>
		new Response(stringify(payload), {
			status,
			headers: { "content-type": "application/json" },
		});

	const rejection = async (call: Promise<unknown>) => {
		try {
			await call;
		} catch (error) {
			return error as ServerCallError;
		}

		throw new Error("The call was not rejected");
	};

	test("posts what it was called with and gives what came back", async () => {
		const { asked } = browser(() =>
			says({ pages: "dev", ok: true, data: { at: new Date(5) } }),
		);
		const rename = mutation("abc", "/orgs/{org}");

		expect(await rename({ name: "Ada", tags: new Set([1]) })).toEqual({
			at: new Date(5),
		});
		expect(asked).toEqual([
			{
				url: "/_app/fn/orgs/acme/abc",
				init: {
					method: "POST",
					headers: {
						accept: "application/json",
						"content-type": "application/json",
					},
					body: stringify({ name: "Ada", tags: new Set([1]) }),
				},
			},
		]);
	});

	test("sends nothing where it is called with nothing", async () => {
		const { asked } = browser(() => says({ pages: "another", ok: true }));
		const signOut = mutation("abc", "/");

		// Of another build, too: the function has run.
		expect(await signOut()).toBeUndefined();
		expect(asked).toEqual([
			{
				url: "/_app/fn/abc",
				init: { method: "POST", headers: { accept: "application/json" } },
			},
		]);
	});

	test("is rejected with what the function refused with", async () => {
		browser(() =>
			says(
				{ pages: "dev", ok: false, status: 409, data: { name: "taken" } },
				409,
			),
		);

		const error = await rejection(mutation("abc", "/")({}));
		expect(error).toBeInstanceOf(ServerCallError);
		expect(error).toBeInstanceOf(Error);
		expect(error.message).toBe("The server answered a call with 409");
		expect(error).toMatchObject({
			name: "ServerCallError",
			status: 409,
			data: { name: "taken" },
			issues: undefined,
			redirect: undefined,
		});
	});

	test("is rejected with what the schema found", async () => {
		const issues = [{ message: "A name is needed", path: ["name"] }];
		browser(() => says({ pages: "dev", ok: false, status: 422, issues }, 422));

		const error = await rejection(mutation("abc", "/")({}));
		expect(error).toMatchObject({ status: 422, data: undefined, issues });
	});

	test("goes where the server redirects to, and is rejected", async () => {
		const { went } = browser(() =>
			says({ pages: "dev", redirect: "/sign-in?next=1", status: 303 }),
		);

		const error = await rejection(mutation("abc", "/")());
		expect(error).toMatchObject({
			status: 303,
			redirect: "http://localhost/sign-in?next=1",
		});
		expect(error.message).toBe(
			"The server redirected a call to http://localhost/sign-in?next=1",
		);
		expect(went).toEqual(["http://localhost/sign-in?next=1"]);
	});

	test("stays where it is told to, and says where the redirect was to", async () => {
		const { went } = browser(() =>
			says({ pages: "dev", redirect: "../sign-in", status: 302 }),
		);

		const error = await rejection(
			mutation("abc", "/")(undefined, { stay: true }),
		);
		expect(error).toMatchObject({
			status: 302,
			redirect: "http://localhost/orgs/sign-in",
		});
		expect(went).toEqual([]);
	});

	test("is rejected with the status of an answer that is nobody's", async () => {
		let answer = () => new Response("<h1>Not here</h1>", { status: 404 });
		browser(() => answer());

		expect(await rejection(mutation("abc", "/")())).toMatchObject({
			status: 404,
			data: undefined,
		});

		// JSON of somebody else's, and what devalue reads without a mark.
		answer = () => new Response('{"error":"forbidden"}', { status: 403 });
		expect((await rejection(mutation("abc", "/")())).status).toBe(403);
		answer = () => says({ ok: true, data: 1 });
		expect((await rejection(mutation("abc", "/")())).status).toBe(200);
		answer = () => says({ pages: "dev" }, 502);
		expect((await rejection(mutation("abc", "/")())).status).toBe(502);
	});

	test("is rejected where nothing came, with what kept it", async () => {
		const down = new TypeError("Failed to fetch");
		browser(() => {
			throw down;
		});

		const error = await rejection(mutation("abc", "/")());
		expect(error).toBeInstanceOf(ServerCallError);
		expect(error.status).toBe(0);
		expect(error.cause).toBe(down);
		expect(error.message).toBe("A call of the server was not answered");
	});

	test("that is ended is rejected with what ended it", async () => {
		const ended = new DOMException("Ended", "AbortError");
		const { asked } = browser(() => {
			throw ended;
		});
		const controller = new AbortController();
		controller.abort(ended);

		const call = mutation("abc", "/")(undefined, { signal: controller.signal });
		await expect(call).rejects.toBe(ended);
		expect(asked[0]!.init.signal).toBe(controller.signal);
	});

	test("asks nothing from a page that it is not for", async () => {
		const { asked } = browser(() => says({ pages: "dev", ok: true }));

		await expect(mutation("abc", "/teams/{team}")()).rejects.toThrow(
			/no `team` in its path/,
		);
		expect(asked).toEqual([]);
	});

	test("asks nothing before the pages have started", async () => {
		await expect(mutation("abc", "/")()).rejects.toThrow(
			/before the pages of the browser started/,
		);
	});
});
