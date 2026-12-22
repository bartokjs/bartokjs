// For the tests that run a server in another runtime: whether that runtime
// is there to run it. Where it is not, its tests are skipped, so that the
// suite runs on a machine that has Node alone.
//
// Not in CI: there a runtime that is missing fails the suite. Tests that are
// skipped wherever they run are tests that never run.
import { spawnSync } from "node:child_process";

export function hasRuntime(command: string): boolean {
	const found =
		spawnSync(command, ["--version"], { encoding: "utf8" }).status === 0;
	if (!found && process.env.CI === "true") {
		throw new Error(
			`${command} is not there to run its tests with, and in CI they are not skipped`,
		);
	}
	return found;
}
