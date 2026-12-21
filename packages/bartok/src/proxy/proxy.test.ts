// The proxy behind `serve()`, on each runtime that is on the PATH: a
// fixture is run with it, which has an app with a proxy, the server that
// it asks and a client, all inside the runtime. Vitest itself runs on Node
// here.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import { bartok } from "../http.ts";
import type { BaseContext } from "../request.ts";
import { hasRuntime } from "../serve/fixture-runtime.ts";
import { CHECKS } from "./fixture-main.ts";
import { proxy } from "./proxy.ts";

const here = import.meta.dirname;

const runtimes = [
	{ runtime: "node", command: "node", args: [join(here, "fixture-node.ts")] },
	{ runtime: "bun", command: "bun", args: [join(here, "fixture-bun.ts")] },
	{
		runtime: "deno",
		command: "deno",
		args: ["run", "-A", join(here, "fixture-deno.ts")],
	},
];

describe.each(runtimes)("a proxy on $runtime", ({ runtime, command, args }) => {
	const found = hasRuntime(command);

	describe.skipIf(!found)("behind serve()", () => {
		const results = new Map<string, string>();
		let stderr = "";

		beforeAll(() => {
			const run = spawnSync(command, args, {
				encoding: "utf8",
				env: { ...process.env, NO_COLOR: "1" },
			});
			// Deno says once how its signal behaves, when the adapter first
			// reads one: that is no error of ours.
			stderr = run.stderr
				.split("\n")
				.filter((line) => !line.startsWith("Deno.serve: request.signal "))
				.join("\n");
			for (const line of run.stdout.split("\n")) {
				if (!line.startsWith("{")) continue;
				const result = JSON.parse(line) as { name: string; error?: string };
				results.set(result.name, result.error ?? "");
			}
			if (results.size !== CHECKS.length) {
				throw new Error(`The checks did not finish:\n${stderr}`);
			}
		}, 120_000);

		test.each(CHECKS)("%s", (name) => {
			expect(results.get(name)).toBe("");
		});

		test.skipIf(runtime === "bun")(
			"nothing is printed: what goes wrong is reported, and to the server",
			() => {
				expect(stderr).toBe("");
			},
		);

		// A body of `fetch` that breaks is sent as it is, which is a fifth
		// faster than through a stream of the adapter's own, and Bun prints
		// what such a stream ends with and gives it to nobody.
		test.runIf(runtime === "bun")(
			"Bun prints the one server that breaks in the middle of its body, and nothing else",
			() => {
				expect(stderr.match(/^\w*Error: /gm)).toEqual(["TypeError: "]);
				expect(stderr).toContain("ECONNRESET");
				expect(stderr).toContain("/v2/breaks");
			},
		);
	});
});

describe("headers that are a function", () => {
	test("read what the proxy says of the context, and the app has to have it", () => {
		const to = proxy<BaseContext & { user: string | undefined }>(
			"http://other.example",
			{
				headers: (ctx) => ({
					"x-user": ctx.user ?? null,
					"x-pattern": ctx.route.pattern,
					"x-left": undefined,
				}),
			},
		);

		const app = bartok()
			.derive("user", () => "ada" as string | undefined)
			.use("/api", to);
		void app;

		// @ts-expect-error The app has no `user` where the proxy is used.
		bartok().use("/api", to);

		proxy("http://other.example", {
			// @ts-expect-error The context of a proxy that names none has no `user`.
			headers: (ctx) => ({ "x-user": ctx.user }),
		});
	});
});

describe("a target", () => {
	test.each([
		["ftp://files.example", /http: and https:/],
		["http://other.example/v2?key=1", /no query/],
		["http://other.example/#top", /no query/],
		["http://user:secret@other.example", /no query/],
	])("%s is refused", (target, message) => {
		expect(() => proxy(target)).toThrow(TypeError);
		expect(() => proxy(target)).toThrow(message);
	});

	test("is a string or a URL, of http or https, with a path or none", () => {
		expect(() => proxy("https://other.example")).not.toThrow();
		expect(() => proxy(new URL("http://[::1]:8080/v2/"))).not.toThrow();
	});

	test("that is no URL at all is refused", () => {
		expect(() => proxy("other.example")).toThrow(TypeError);
	});
});
