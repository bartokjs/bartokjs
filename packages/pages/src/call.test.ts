import { stringify } from "devalue";
import { afterEach, describe, expect, test } from "vitest";
import {
	callKey,
	callParams,
	callPath,
	LOADS,
	mutation,
	query,
	ServerCallError,
	setCaller,
} from "./call.ts";

// The parameters of a call, as its address has them.
const params = (given: Record<string, string>) =>
	"_params=" + encodeURIComponent(JSON.stringify(given));
const ACME = JSON.stringify({ org: "acme" });

describe("the path of a function of the server", () => {
	test("has the ID, and nothing of where the function is or of the build", () => {
		expect(callPath("abc")).toBe("/_app/fn/abc");
	});
});

describe("the parameters that a call sends", () => {
	test("are those of the path that the function is under", () => {
		expect(callParams("/", { other: "1" })).toBe("");
		// In the order of the path, so that a query has one address.
		expect(
			callParams("/orgs/{org}/{team}-team", {
				team: "é",
				more: "1",
				org: "a/b c",
			}),
		).toBe('{"org":"a/b c","team":"é"}');
		expect(callParams("/docs{+rest}", { rest: "/a%20b/c" })).toBe(
			'{"rest":"/a%20b/c"}',
		);
	});

	test("are none for a page without one of them", () => {
		expect(() => callParams("/orgs/{org}", { team: "1" })).toThrow(
			/path has no `org` parameter/,
		);
		expect(() => callParams("/orgs/{constructor}", {})).toThrow(
			/no `constructor`/,
		);
	});
});

describe("the name for what a query is called with", () => {
	test("is letters of one case and digits, and always as long", () => {
		for (const text of ["", "a", '[{"text":1},"ada"]', "é😀".repeat(500)]) {
			expect(callKey(text)).toMatch(/^[0-9a-z]{14}$/);
		}
	});

	test("is the same for the same, wherever it is made", () => {
		expect(callKey('[{"text":1},"ada"]')).toBe(callKey('[{"text":1},"ada"]'));
		// As it was when this was written: a file that was written under a
		// name is asked for under it by a browser of the same build, and
		// this says when the names become others.
		expect(callKey("")).toMatchInlineSnapshot(`"0toijjq0j8d6g1"`);
		expect(callKey('[{"text":1},"ada"]')).toMatchInlineSnapshot(
			`"1olcjoi1ki8s9y"`,
		);
	});

	test("is another for another, among very many", () => {
		const seen = new Set<string>();
		// What differs in one place, early or late, in order or in length.
		for (let i = 0; i < 100_000; i++) {
			seen.add(callKey(`[{"id":1,"page":2},${i},"x"]`));
			seen.add(callKey(`[{"page":1,"id":2},${i},"x"]`));
			seen.add(callKey("a".repeat(i % 500) + i));
		}

		expect(seen.size).toBe(300_000);
		expect(callKey("ab")).not.toBe(callKey("ba"));
		expect(callKey("a")).not.toBe(callKey("A"));
	});
});

// The pages of the app that the calls below are made in: two under
// `/orgs/{org}` (1 and 2), and one under another folder with a parameter
// of the same name (3). The page that is shown is 2, for `acme`.
const pageOf = (
	path: string,
): { route: number; params: Record<string, string> } | undefined => {
	const org = /^\/orgs\/([^/]+)(\/projects)?$/.exec(path);
	// Decoded, as the finder of the routes gives them.
	if (org) {
		return {
			route: org[2] ? 2 : 1,
			params: { org: decodeURIComponent(org[1]!) },
		};
	}
	const other = /^\/teams\/([^/]+)$/.exec(path);
	if (other) return { route: 3, params: { org: other[1]! } };
	return path === "/" ? { route: 0, params: {} } : undefined;
};

describe("a query in the browser", () => {
	afterEach(() => setCaller(undefined));

	function browser(answer: () => Response) {
		const asked: { url: string; init: RequestInit }[] = [];
		const went: string[] = [];
		setCaller({
			params: () => ({ org: "acme" }),
			route: () => 2,
			find: pageOf,
			url: () => "http://localhost/orgs/acme/projects",
			go: (url) => void went.push(url),
			fetch: (url, init) => {
				asked.push({ url, init });
				return Promise.resolve(answer());
			},
		});

		return { asked, went };
	}

	const says = (payload: unknown, status = 200) =>
		new Response(stringify(payload), { status });

	test("asks with a GET, at an address of what it is called with", async () => {
		const { asked } = browser(() =>
			says({ pages: "dev", ok: true, data: ["ada"] }),
		);
		const search = query("abc", "/orgs/{org}");
		const input = { text: "a&b c", since: new Date(0) };

		expect(await search(input)).toEqual(["ada"]);
		const text = stringify(input);
		expect(asked).toEqual([
			{
				url: `/_app/fn/abc/${callKey(ACME + text)}.json?_input=${encodeURIComponent(text)}&${params({ org: "acme" })}`,
				init: { method: "GET", headers: { accept: "application/json" } },
			},
		]);
		// What the server reads from it is what was sent.
		expect(
			new URL(asked[0]!.url, "http://localhost").searchParams.get("_input"),
		).toBe(text);
	});

	test("is the same call through `run()`, where there is no request context", async () => {
		const { asked } = browser(() =>
			says({ pages: "dev", ok: true, data: ["ada"] }),
		);
		const search = query("abc", "/orgs/{org}");
		const input = { text: "ada" };
		const signal = new AbortController().signal;

		expect(await search.run(undefined, input, { signal })).toEqual(["ada"]);
		expect(await search(input, { signal })).toEqual(["ada"]);
		expect(asked[0]).toEqual(asked[1]);
		expect(asked[0]!.init.signal).toBe(signal);
	});

	test("is called for the page that a load loads, where `run()` is given the load's argument", async () => {
		const { asked, went } = browser(() =>
			says({ pages: "dev", redirect: "sign-in", status: 302 }),
		);
		const search = query("abc", "/orgs/{org}", [1, 2]);
		// A navigation from the page of `acme` to the page of `globex`: what
		// the browser gives the load of the page that is on its way.
		const c = {
			params: { org: "globex" },
			url: new URL("http://localhost/orgs/globex"),
			signal: undefined,
			fetch,
			services: {},
			ctx: undefined,
			locals: {},
			[LOADS]: {
				route: 1,
				params: { org: "globex" },
				url: "http://localhost/orgs/globex",
			},
		};

		const rejected = await search.run(c, { text: "ada" }).catch((e) => e);
		expect(asked).toHaveLength(1);
		expect(
			new URL(asked[0]!.url, "http://localhost").searchParams.get("_params"),
		).toBe('{"org":"globex"}');
		// A redirect is from where the load's page is.
		expect(rejected.redirect).toBe("http://localhost/orgs/sign-in");
		expect(went).toEqual(["http://localhost/orgs/sign-in"]);

		// A page that the query is not for, as for the page that is shown.
		const elsewhere = { ...c, [LOADS]: { ...c[LOADS], route: 3 } };
		await expect(search.run(elsewhere, { text: "" })).rejects.toThrow(
			"was called from a page that is not under /orgs/{org}",
		);
		expect(asked).toHaveLength(1);
	});

	test("asks at one address where it is called with nothing", async () => {
		const { asked } = browser(() => says({ pages: "dev", ok: true }));

		expect(await query("abc", "/")()).toBeUndefined();
		expect(asked).toEqual([
			{
				url: `/_app/fn/abc/${callKey("")}.json`,
				init: { method: "GET", headers: { accept: "application/json" } },
			},
		]);
	});

	test("posts what would make too long an address, to the same path", async () => {
		const { asked } = browser(() => says({ pages: "dev", ok: true, data: 1 }));
		const search = query("abc", "/");

		// As long as an address may be, with what a character becomes in one.
		const fits = { text: "a".repeat(1900) };
		await search(fits);
		expect(asked[0]!.init.method).toBe("GET");
		expect(asked[0]!.url.length).toBeLessThanOrEqual(2000);

		const long = { text: "é".repeat(400) };
		expect(await search(long)).toBe(1);
		const text = stringify(long);
		expect(asked[1]).toEqual({
			url: `/_app/fn/abc/${callKey(text)}.json`,
			init: {
				method: "POST",
				headers: {
					accept: "application/json",
					"content-type": "application/vnd.devalue+json",
				},
				body: text,
			},
		});
	});

	test("is rejected as a mutation is, and follows a redirect", async () => {
		let answer = () =>
			says({ pages: "dev", ok: false, status: 404, data: "Nothing" }, 404);
		const { went } = browser(() => answer());
		const search = query("abc", "/");

		await expect(search({})).rejects.toMatchObject({
			name: "ServerCallError",
			status: 404,
			data: "Nothing",
		});

		answer = () => says({ pages: "dev", redirect: "/sign-in", status: 302 });
		await expect(search({}, { stay: true })).rejects.toMatchObject({
			redirect: "http://localhost/sign-in",
		});
		expect(went).toEqual([]);
		await expect(search({})).rejects.toBeInstanceOf(ServerCallError);
		expect(went).toEqual(["http://localhost/sign-in"]);

		// A file that a host of files does not have.
		answer = () => new Response("Not found", { status: 404 });
		await expect(search({})).rejects.toMatchObject({
			status: 404,
			data: undefined,
		});
	});

	test("asks nothing from a page that it is not for", async () => {
		const { asked } = browser(() => says({ pages: "dev", ok: true }));

		await expect(query("abc", "/teams/{team}")()).rejects.toThrow(
			/path has no `team` parameter/,
		);
		expect(asked).toEqual([]);
	});
});

describe("the page that a function of the server is called for", () => {
	afterEach(() => setCaller(undefined));

	// A browser on a page, and what was asked of the server.
	function browser(route: number, params: Record<string, string>) {
		const asked: string[] = [];
		setCaller({
			params: () => params,
			route: () => route,
			find: pageOf,
			url: () => "http://localhost/orgs/acme/projects?tab=2",
			go: () => {},
			fetch: (url) => {
				asked.push(url);
				return Promise.resolve(
					new Response(stringify({ pages: "dev", ok: true })),
				);
			},
		});

		return asked;
	}

	test("is the page that is shown, where that is under the function's folder", async () => {
		const asked = browser(2, { org: "acme" });
		await mutation("abc", "/orgs/{org}", [1, 2])();
		// Nothing of the page's query string goes with it.
		expect(asked).toEqual([`/_app/fn/abc?${params({ org: "acme" })}`]);
	});

	test("is not a page of another folder, whatever its parameters are called", async () => {
		// A page under `/teams/{org}`: it has an `org`, and not this one.
		const asked = browser(3, { org: "red" });
		await expect(mutation("abc", "/orgs/{org}", [1, 2])()).rejects.toThrow(
			/from a page that is not under \/orgs\/\{org\}.*fn\.at\(/,
		);
		await expect(query("abc", "/orgs/{org}", [1, 2])()).rejects.toThrow(
			/from a page that is not under /,
		);
		expect(asked).toEqual([]);
	});

	test("is any page for a function with no parameter above it", async () => {
		const asked = browser(3, { org: "red" });
		await mutation("abc", "/admin")();
		expect(asked).toEqual(["/_app/fn/abc"]);
	});

	test("is the page at an address, where the call says one", async () => {
		const asked = browser(3, { org: "red" });
		const rename = mutation("abc", "/orgs/{org}", [1, 2]);

		await rename.at("/orgs/b%20c/projects")({ name: "Ada" });
		// From the page that is shown, as a link is.
		await rename.at("../zeta")();
		await rename.at("http://localhost/orgs/zeta#top")();
		expect(asked).toEqual([
			`/_app/fn/abc?${params({ org: "b c" })}`,
			`/_app/fn/abc?${params({ org: "zeta" })}`,
			`/_app/fn/abc?${params({ org: "zeta" })}`,
		]);
	});

	test("is no page that is not under the function's folder, nor one of another site", async () => {
		const asked = browser(2, { org: "acme" });
		const rename = mutation("abc", "/orgs/{org}", [1, 2]);

		await expect(rename.at("/teams/red")()).rejects.toThrow(
			/called for \/teams\/red, which is not a page under /,
		);
		await expect(rename.at("/nowhere")()).rejects.toThrow(
			/is not a page under /,
		);
		await expect(rename.at("https://example.com/orgs/a")()).rejects.toThrow(
			/not a URL of this app/,
		);
		expect(asked).toEqual([]);
	});

	test("the query string of the address goes with the call", async () => {
		const asked = browser(0, {});
		const rename = mutation("abc", "/orgs/{org}", [1, 2]);
		const search = query("def", "/orgs/{org}", [1, 2]);
		const plain = query("ghi", "/");

		await rename.at("/orgs/acme?invite=x%20y&a=1")();
		await search.at("/orgs/acme?invite=x")();
		await search.at("/orgs/acme?invite=x")({ text: "a" });
		// Without a parameter above it, the address says that alone.
		await plain.at("/anything?preview=1")();

		const text = stringify({ text: "a" });
		expect(asked).toEqual([
			`/_app/fn/abc?${params({ org: "acme" })}&invite=x%20y&a=1`,
			`/_app/fn/def/${callKey(ACME)}.json?${params({ org: "acme" })}&invite=x`,
			`/_app/fn/def/${callKey(ACME + text)}.json?_input=${encodeURIComponent(text)}&${params({ org: "acme" })}&invite=x`,
			`/_app/fn/ghi/${callKey("")}.json?preview=1`,
		]);
	});

	test("a query has an address for each page, by its path alone", async () => {
		const asked = browser(0, {});
		const search = query("def", "/orgs/{org}", [1, 2]);
		await search.at("/orgs/acme")();
		await search.at("/orgs/zeta")();
		await search.at("/orgs/acme/projects")();
		const [acme, zeta, same] = asked.map((url) => url.split("?")[0]);
		expect(acme).not.toBe(zeta);
		expect(acme).toBe(same);
	});

	test("is not one whose address has what a call says itself", async () => {
		const asked = browser(0, {});
		for (const name of ["_input", "_params"]) {
			for (const make of [query, mutation]) {
				await expect(
					make("def", "/orgs/{org}", [1, 2]).at(`/orgs/acme?${name}=1`)(),
				).rejects.toThrow(`\`${name}\` in its query string`);
			}
		}
		expect(asked).toEqual([]);
	});

	test("a query that is too long for an address is posted, with the query string of the address", async () => {
		const asked: { url: string; init: RequestInit }[] = [];
		setCaller({
			params: () => ({}),
			route: () => 0,
			find: pageOf,
			url: () => "http://localhost/",
			go: () => {},
			fetch: (url, init) => {
				asked.push({ url, init });
				return Promise.resolve(
					new Response(stringify({ pages: "dev", ok: true })),
				);
			},
		});

		const input = { text: "a".repeat(3000) };
		await query("def", "/orgs/{org}", [1, 2]).at("/orgs/acme?invite=x")(input);
		expect(asked).toHaveLength(1);
		expect(asked[0]!.url).toBe(
			`/_app/fn/def/${callKey(ACME + stringify(input))}.json?${params({ org: "acme" })}&invite=x`,
		);
		expect(asked[0]!.init.method).toBe("POST");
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
			route: () => 2,
			find: pageOf,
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
				url: `/_app/fn/abc?${params({ org: "acme" })}`,
				init: {
					method: "POST",
					headers: {
						accept: "application/json",
						"content-type": "application/vnd.devalue+json",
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
			/path has no `team` parameter/,
		);
		expect(asked).toEqual([]);
	});

	test("asks nothing before the pages have started", async () => {
		await expect(mutation("abc", "/")()).rejects.toThrow(
			/before `start\(\)` ran in the browser/,
		);
	});
});
