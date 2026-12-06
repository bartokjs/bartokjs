// The S3 storage inside each runtime that is on the PATH: a fixture is
// run with it, which runs the checks that every storage is to pass, against the S3 in
// memory and the real services that the environment names. Vitest itself
// runs on Node here.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import { hasRuntime } from "../serve/fixture-runtime.ts";
import { CHECKS } from "./fixture-main.ts";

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

describe.each(runtimes)("the S3 storage on $runtime", ({ command, args }) => {
	const found = hasRuntime(command);

	describe.skipIf(!found)("inside the runtime", () => {
		const results = new Map<string, string>();
		let stderr = "";

		beforeAll(() => {
			const run = spawnSync(command, args, {
				encoding: "utf8",
				env: { ...process.env, NO_COLOR: "1" },
			});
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
		}, 180_000);

		test.each(CHECKS)("%s", (name) => {
			expect(results.get(name)).toBe("");
		});

		test("nothing is reported as an error", () => {
			expect(stderr).toBe("");
		});
	});
});
