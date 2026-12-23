import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, test } from "vitest";
import { describeServe } from "../../bartokjs/src/serve/suite.ts";
import { OWN_CHECKS } from "./fixture-serve-checks.ts";

const args = [
	"--import",
	new URL("fixture-hooks.mjs", import.meta.url).href,
	fileURLToPath(new URL("fixture-serve.ts", import.meta.url)),
];

// What every `serve()` of the core is tested with, on the one of this
// package, which runs in a process of its own.
describeServe({ runtime: "uwebsockets", command: "node", args });

describe("what only the serve() of uWebSockets.js has", () => {
	const results = new Map<string, string | undefined>();

	beforeAll(() => {
		const run = spawnSync("node", [...args, "own"], {
			encoding: "utf8",
			env: { ...process.env, NO_COLOR: "1" },
		});
		for (const line of run.stdout.split("\n")) {
			if (!line.startsWith("{")) continue;
			const result = JSON.parse(line) as { name: string; error?: string };
			results.set(result.name, result.error ?? "");
		}
		if (results.size !== OWN_CHECKS.length) {
			throw new Error(`The checks did not finish:\n${run.stderr}`);
		}
	}, 60_000);

	test.each(OWN_CHECKS)("%s", (name) => {
		expect(results.get(name)).toBe("");
	});
});
