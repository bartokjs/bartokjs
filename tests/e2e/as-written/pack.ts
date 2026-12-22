// Puts the packages into each project here as a file, which is how a
// project has them while nothing is on npm: `vendor/bartokjs.tgz` and
// `vendor/bartokjs-ws.tgz`. Run it after `pnpm build`, from anywhere:
//
//     node tests/e2e/as-written/pack.ts
//
// A package manager keeps what it installed from a file by its content, so
// what the projects installed before is taken away with their lockfiles.
import { execFileSync } from "node:child_process";
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const here = import.meta.dirname;
const packages = join(here, "../../../packages");
const temp = mkdtempSync(join(tmpdir(), "bartok-pack-"));

const packed = (folder: string): string => {
	const to = join(temp, folder);
	mkdirSync(to);
	execFileSync("pnpm", ["pack", "--pack-destination", to], {
		cwd: join(packages, folder),
		stdio: "ignore",
	});
	return join(to, readdirSync(to)[0]!);
};

const core = packed("bartokjs");
const ws = packed("ws");

for (const entry of readdirSync(here, { withFileTypes: true })) {
	if (!entry.isDirectory()) continue;
	const project = join(here, entry.name);

	mkdirSync(join(project, "vendor"), { recursive: true });
	copyFileSync(core, join(project, "vendor/bartokjs.tgz"));
	copyFileSync(ws, join(project, "vendor/bartokjs-ws.tgz"));

	for (const stale of [
		"package-lock.json",
		"pnpm-lock.yaml",
		"node_modules/bartokjs",
		"node_modules/@bartokjs",
	]) {
		rmSync(join(project, stale), { recursive: true, force: true });
	}

	process.stdout.write(`Packed into ${entry.name}/vendor\n`);
}

rmSync(temp, { recursive: true, force: true });
