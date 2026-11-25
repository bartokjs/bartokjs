/* eslint-disable no-console */
// Runs the RealWorld API under the user's mock traffic: the app on Bartok
// with each of its two route engines, and the same app on Fastify. Says how
// many requests a second each answers and how much CPU time a request takes.
//
// Needs Vegeta (https://github.com/tsenart/vegeta) on the PATH.
// Usage: node load/run.ts [--time 10] [--rounds 3] [--workers 64]
//                         [--only bartok-plain,fastify,fastify-plain-json]
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

function option(name: string, fallback: number): number {
	const at = process.argv.indexOf(`--${name}`);
	return at === -1 ? fallback : Number(process.argv[at + 1]);
}

const TIME = option("time", 10);
const ROUNDS = option("rounds", 3);
const WORKERS = option("workers", 64);
const PORT = 3000;

interface Variant {
	name: string;
	title: string;
	/** The server to start, a file next to this one. */
	file: string;
	env: Record<string, string>;
	/** Runs only when it is asked for with `--only`. */
	extra?: boolean;
}

const ALL: Variant[] = [
	{
		name: "bartok-plain",
		title: "Bartok, plain route engine",
		file: "server.ts",
		env: { ENGINE: "plain" },
	},
	{
		name: "bartok-compiled",
		title: "Bartok, compiled route engine",
		file: "server.ts",
		env: { ENGINE: "compiled" },
	},
	{ name: "fastify", title: "Fastify", file: "server-fastify.ts", env: {} },
	{
		name: "fastify-plain-json",
		title: "Fastify without response schemas",
		file: "server-fastify.ts",
		env: { RESPONSE_SCHEMAS: "off" },
		extra: true,
	},
];

const onlyAt = process.argv.indexOf("--only");
const only = onlyAt === -1 ? undefined : process.argv[onlyAt + 1]?.split(",");
const VARIANTS = ALL.filter(
	(variant) => only?.includes(variant.name) ?? !variant.extra,
);

interface Round {
	rate: number;
	cpu: number;
	p50: number;
	p99: number;
	statuses: Record<string, number>;
	errors: string[];
}

// The CPU time that a process has used, in seconds.
async function cpuSeconds(pid: number): Promise<number> {
	const { stdout } = await exec("ps", ["-o", "time=", "-p", String(pid)]);
	const parts = stdout.trim().split(":").map(Number);
	return parts.reduce((total, part) => total * 60 + part, 0);
}

function start(variant: Variant, targets: string): Promise<ChildProcess> {
	return new Promise((resolve, reject) => {
		const server = spawn(
			process.execPath,
			[path.join(import.meta.dirname, variant.file)],
			{
				env: {
					...process.env,
					...variant.env,
					PORT: String(PORT),
					TARGETS: targets,
				},
				stdio: ["ignore", "pipe", "inherit"],
			},
		);
		server.once("error", reject);
		server.once("exit", (code) => {
			reject(new Error(`The server stopped with code ${code}`));
		});
		server.stdout!.on("data", (chunk: Buffer) => {
			if (chunk.toString().includes("ready")) resolve(server);
		});
	});
}

async function attack(variant: Variant, dir: string): Promise<Round> {
	const targets = path.join(dir, `${variant.name}.jsonl`);
	const server = await start(variant, targets);
	try {
		const pid = server.pid!;
		const attackCommand = (seconds: number) =>
			`vegeta attack -format=json -targets=${targets} -rate=0 -max-workers=${WORKERS} -duration=${seconds}s`;

		// A short run first, so that the code is compiled when it counts.
		await exec("sh", ["-c", `${attackCommand(2)} > /dev/null`]);

		const before = await cpuSeconds(pid);
		const { stdout } = await exec(
			"sh",
			["-c", `${attackCommand(TIME)} | vegeta report -type=json`],
			{ maxBuffer: 1 << 26 },
		);
		const after = await cpuSeconds(pid);

		const report = JSON.parse(stdout) as {
			requests: number;
			throughput: number;
			latencies: Record<string, number>;
			status_codes: Record<string, number>;
			errors: string[];
		};

		return {
			rate: report.throughput,
			cpu: ((after - before) / report.requests) * 1e6,
			p50: report.latencies["50th"]! / 1e6,
			p99: report.latencies["99th"]! / 1e6,
			statuses: report.status_codes,
			errors: report.errors,
		};
	} finally {
		server.removeAllListeners("exit");
		server.kill();
	}
}

const median = (values: number[]) =>
	[...values].sort((a, b) => a - b)[values.length >> 1]!;

const dir = mkdtempSync(path.join(tmpdir(), "bartok-realworld-"));
const rounds = new Map<Variant, Round[]>(VARIANTS.map((v) => [v, []]));
try {
	for (let round = 0; round < ROUNDS; round++) {
		for (const variant of VARIANTS) {
			rounds.get(variant)!.push(await attack(variant, dir));
		}
	}
} finally {
	rmSync(dir, { recursive: true });
}

console.log(
	`Node ${process.version}, ${WORKERS} connections, ${ROUNDS} rounds of ${TIME} s. Medians.\n`,
);
console.log(
	"| Server | Requests a second | CPU for a request, µs | Median latency, ms | 99th percentile, ms |",
);
console.log("| --- | ---: | ---: | ---: | ---: |");
for (const variant of VARIANTS) {
	const all = rounds.get(variant)!;
	console.log(
		`| ${variant.title} | ${Math.round(median(all.map((r) => r.rate)))} | ${median(all.map((r) => r.cpu)).toFixed(1)} | ${median(all.map((r) => r.p50)).toFixed(2)} | ${median(all.map((r) => r.p99)).toFixed(2)} |`,
	);
}

// What each server answered, in its last round. The shares have to be much
// the same, or the servers did not do the same work.
const statuses = new Set<string>();
for (const all of rounds.values()) {
	for (const status of Object.keys(all.at(-1)!.statuses)) statuses.add(status);
}

console.log("\nWhat the servers answered, in the last round of each:\n");
console.log(`| Status | ${VARIANTS.map((v) => v.title).join(" | ")} |`);
console.log(`| --- | ${VARIANTS.map(() => "---:").join(" | ")} |`);
for (const status of [...statuses].sort()) {
	const shares = VARIANTS.map((variant) => {
		const counts = rounds.get(variant)!.at(-1)!.statuses;
		const total = Object.values(counts).reduce((a, b) => a + b, 0);
		return `${(((counts[status] ?? 0) / total) * 100).toFixed(1)}%`;
	});
	console.log(`| ${status} | ${shares.join(" | ")} |`);
}

for (const variant of VARIANTS) {
	const errors = rounds.get(variant)!.at(-1)!.errors;
	if (errors.length) {
		console.log(
			`\nErrors of the load tool with ${variant.title}: ${errors.slice(0, 5).join("; ")}`,
		);
	}
}
