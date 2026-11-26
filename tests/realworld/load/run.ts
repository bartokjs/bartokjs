/* eslint-disable no-console */
// Runs the RealWorld API under the user's mock traffic: the app on Bartok
// with each of its two route engines, and the same app on Fastify and on
// Hono. Says how many requests a second each answers and how much CPU time
// a request takes.
//
// Needs Vegeta (https://github.com/tsenart/vegeta) on the PATH.
// Usage: node load/run.ts [--time 10] [--rounds 3] [--workers 64]
//                         [--only bartok-plain,fastify,fastify-plain-json]
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
	bunVersion,
	chosenVariants,
	exec,
	median,
	option,
	start,
	stop,
	type Variant,
} from "./servers.ts";

const TIME = option("time", 10);
const ROUNDS = option("rounds", 3);
const WORKERS = option("workers", 64);
const VARIANTS = chosenVariants();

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
		stop(server);
	}
}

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
	`Node ${process.version}${await bunVersion(VARIANTS)}, ${WORKERS} connections, ${ROUNDS} rounds of ${TIME} s. Medians.\n`,
);
// The highest round minus the lowest, as a share of the median: a difference
// between two servers that is smaller than this means little.
const spread = (values: number[]): string =>
	`${(((Math.max(...values) - Math.min(...values)) / median(values)) * 100).toFixed(1)}%`;

console.log(
	"| Server | Requests a second | CPU for a request, µs | Median latency, ms | 99th percentile, ms | Spread of the rounds |",
);
console.log("| --- | ---: | ---: | ---: | ---: | ---: |");
for (const variant of VARIANTS) {
	const all = rounds.get(variant)!;
	console.log(
		`| ${variant.title} | ${Math.round(median(all.map((r) => r.rate)))} | ${median(all.map((r) => r.cpu)).toFixed(1)} | ${median(all.map((r) => r.p50)).toFixed(2)} | ${median(all.map((r) => r.p99)).toFixed(2)} | ${spread(all.map((r) => r.rate))} |`,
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
