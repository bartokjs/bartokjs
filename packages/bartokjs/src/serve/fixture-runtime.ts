// For the tests that run a server in another runtime: whether that runtime
// is there to run it. Where it is not, its tests are skipped, so that the
// suite runs on a machine that has Node alone.
//
// Not in CI: there a runtime that is missing fails the suite. Tests that are
// skipped wherever they run are tests that never run.
//
// `BARTOK_TEST_RUNTIMES` names the runtimes to run them in, with commas
// (`node`, `node,bun`): the tests of every other runtime are skipped, in CI
// too. The quick checks of a push say `node`, and the full tests say nothing.
import { spawnSync } from "node:child_process";

export function hasRuntime(command: string): boolean {
	const only = process.env.BARTOK_TEST_RUNTIMES;
	if (only !== undefined && !only.split(",").includes(command)) return false;

	const found =
		spawnSync(command, ["--version"], { encoding: "utf8" }).status === 0;
	if (!found && process.env.CI === "true") {
		throw new Error(
			`${command} is not there to run its tests with, and in CI they are not skipped`,
		);
	}
	return found;
}
