/* oxlint-disable no-console */
// Says how long the type checker takes for each app of the RealWorld API:
// `tsc --noEmit` on the app alone, with the compiler options of this
// package, a process for each run. It also says how many types the checker
// made and how many times it instantiated one, which do not depend on the
// machine.
//
// "The store alone" is what all four apps share (the store, the
// serializers and the shapes of the API), with the types of Node: what a
// run costs before anything of a framework.
//
// An app is checked twice: alone, and with a client that calls three of
// its routes and reads what they answer (`measure/check/`), where its
// framework has a client that is typed from the app. The checker works out
// a type when something asks for it, so an app alone can cost little where
// its routes are in a type that nothing has read yet.
//
// Usage: node measure/check-time.ts [--rounds 5]
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { exec, median, option } from "../load/servers.ts";

const ROUNDS = option("rounds", 5);

const root = path.join(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
// By the package's folder: TypeScript 7 exports nothing but its
// `package.json` and its API.
const tsc = path.join(
	path.dirname(require.resolve("typescript/package.json")),
	"bin/tsc",
);
const { version } = require("typescript/package.json") as { version: string };

const PROGRAMS: [title: string, files: string[]][] = [
	["The store alone", ["src/conduit.ts", "src/serialize.ts", "src/types.ts"]],
	["Bartok", ["src/server.ts"]],
	[
		"Bartok, with a client",
		["src/server.ts", "measure/check/bartok-client.ts"],
	],
	["Fastify", ["fastify/app.ts"]],
	["Hono", ["hono/app.ts"]],
	["Hono, with a client", ["measure/check/hono-client.ts"]],
	["Elysia", ["elysia/app.ts"]],
	["Elysia, with a client", ["measure/check/elysia-client.ts"]],
];

interface Run {
	files: number;
	types: number;
	instantiations: number;
	memory: number;
	check: number;
	total: number;
}

const dir = mkdtempSync(path.join(tmpdir(), "bartok-check-"));

// The options of this package, for the given files alone. The types of
// Node are found from this package, not from where the file is written.
function configOf(name: string, files: string[]): string {
	const file = path.join(dir, `${name}.json`);
	writeFileSync(
		file,
		JSON.stringify({
			extends: path.join(root, "tsconfig.json"),
			compilerOptions: {
				typeRoots: [path.join(root, "node_modules/@types")],
			},
			files: files.map((name) => path.join(root, name)),
			include: [],
		}),
	);
	return file;
}

async function check(config: string): Promise<Run> {
	const { stdout } = await exec(process.execPath, [
		tsc,
		"-p",
		config,
		"--extendedDiagnostics",
	]);
	const number = (label: string): number => {
		const line = new RegExp(`^${label}:\\s+([\\d.]+)`, "m").exec(stdout);
		if (!line) throw new Error(`No "${label}" in what tsc printed`);
		return Number(line[1]);
	};
	return {
		files: number("Files"),
		types: number("Types"),
		instantiations: number("Instantiations"),
		memory: number("Memory used") / 1024,
		check: number("Check time"),
		total: number("Total time"),
	};
}

const configs = PROGRAMS.map(([, files], index) =>
	configOf(String(index), files),
);
const runs = PROGRAMS.map((): Run[] => []);
try {
	// One more round than is counted, the first.
	for (let round = 0; round <= ROUNDS; round++) {
		for (let turn = 0; turn < PROGRAMS.length; turn++) {
			const index = (turn + round) % PROGRAMS.length;
			const run = await check(configs[index]!);
			if (round > 0) runs[index]!.push(run);
		}
	}
} finally {
	rmSync(dir, { recursive: true });
}

console.log(
	`TypeScript ${version} on Node ${process.version}, ${ROUNDS} runs of each after one that is not counted. Medians.\n`,
);
console.log(
	"| | Files | Types | Instantiations | Memory, MB | Checking, s | In all, s | Fastest and slowest in all, s |",
);
console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
PROGRAMS.forEach(([title], index) => {
	const all = runs[index]!;
	const of = (key: keyof Run) => median(all.map((run) => run[key]));
	const totals = all.map((run) => run.total);
	console.log(
		`| ${title} | ${of("files")} | ${of("types")} | ${of("instantiations")} | ${of("memory").toFixed(0)} | ${of("check").toFixed(2)} | ${of("total").toFixed(2)} | ${Math.min(...totals).toFixed(2)} to ${Math.max(...totals).toFixed(2)} |`,
	);
});
