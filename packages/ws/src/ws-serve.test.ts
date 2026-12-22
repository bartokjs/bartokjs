// WebSockets behind `serve()`, on each runtime that is on the PATH: a
// fixture is run with it, which checks them from inside the runtime, with a
// client of its own. Vitest itself runs on Node here.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import { hasRuntime } from "../../bartokjs/src/serve/fixture-runtime.ts";
import { CHECKS } from "./fixture-main.ts";

const here = import.meta.dirname;

const runtimes = [
	{
		runtime: "node",
		command: "node",
		args: [
			"--import",
			new URL("fixture-hooks.mjs", import.meta.url).href,
			join(here, "fixture-node.ts"),
		],
	},
	// Bun takes the core's source by the `paths` of tsconfig.json.
	{ runtime: "bun", command: "bun", args: [join(here, "fixture-bun.ts")] },
	{
		runtime: "deno",
		command: "deno",
		args: [
			"run",
			"-A",
			`--import-map=${join(here, "fixture-deno.json")}`,
			join(here, "fixture-deno.ts"),
		],
	},
];

describe.each(runtimes)("WebSockets on $runtime", ({ command, args }) => {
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

		test("nothing is printed as an error", () => {
			expect(stderr).toBe("");
		});
	});
});
