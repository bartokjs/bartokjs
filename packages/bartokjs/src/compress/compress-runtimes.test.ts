// `compress()` on Bun and on Deno, whose `node:zlib` is their own: a
// fixture runs the checks there and prints what went wrong.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import { hasRuntime } from "../serve/fixture-runtime.ts";

const fixture = fileURLToPath(new URL("fixture-main.ts", import.meta.url));

describe.each([
	["node", [fixture]],
	["bun", [fixture]],
	["deno", ["run", "--allow-env", "--allow-read", fixture]],
] as const)("compress() on %s", (command, args) => {
	test.skipIf(!hasRuntime(command))(
		"compresses whole bodies and sends a piece on when it was made",
		async () => {
			const { stdout } = await promisify(execFile)(command, [...args]);

			expect(JSON.parse(stdout)).toEqual([]);
		},
	);
});
