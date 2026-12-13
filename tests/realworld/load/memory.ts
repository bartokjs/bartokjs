/* eslint-disable no-console */
// Says how much memory the RealWorld API uses under the user's mock traffic:
// the app on Bartok, and the same app on Fastify, on Hono and on Elysia.
//
// Unlike run.ts, the load comes at a fixed rate that every server can keep
// up with, so that all of them do the same work: the same requests, the
// same number of them, and the same growth of the store.
//
// For each server:
//   - resident memory when it has started, and its peak under the load.
//     Starting includes filling the store and writing the targets, which
//     leaves garbage behind, the same for every server: compare the servers
//     with each other, and do not read the numbers as what an app needs.
//   - how much the engine has set aside for the heap when the load ends
//   - the heap that is in use after a collection, before and after the load
//   - how much it allocates for a request, and how long it collects garbage
//
// Needs Vegeta (https://github.com/tsenart/vegeta) on the PATH.
// Usage: node load/memory.ts [--time 20] [--rate 10000] [--rounds 3]
//                            [--workers 64] [--only bartok-plain,fastify]
import type { ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { MemoryReport } from "./memory-report.ts";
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

const TIME = option("time", 20);
const RATE = option("rate", 10_000);
const ROUNDS = option("rounds", 3);
const WORKERS = option("workers", 64);
const VARIANTS = chosenVariants([
	"bartok-plain",
	"fastify",
	"fastify-plain-json",
	"hono",
	"elysia",
]);

const MB = 1024 * 1024;

interface Round {
	requests: number;
	/** Whether the server kept up with the rate. */
	rate: number;
	startRss: number;
	peakRss: number;
	heapReserved: number;
	heapBefore: number;
	heapAfter: number;
	allocatedPerRequest: number | null;
	collections: number | null;
	collectionTimePerRequest: number | null;
}

// Asks the server for its memory, which makes it collect garbage first.
function report(server: ChildProcess): Promise<MemoryReport> {
	return new Promise((resolve) => {
		let text = "";
		const listen = (chunk: Buffer) => {
			text += chunk.toString();
			const line = /^memory (.+)$/m.exec(text);
			if (!line) return;
			server.stdout!.off("data", listen);
			resolve(JSON.parse(line[1]!) as MemoryReport);
		};
		server.stdout!.on("data", listen);
		server.kill("SIGUSR2");
	});
}

// Resident memory of a process, in bytes.
async function rss(pid: number): Promise<number> {
	const { stdout } = await exec("ps", ["-o", "rss=", "-p", String(pid)]);
	return Number(stdout.trim()) * 1024;
}

async function measure(variant: Variant, dir: string): Promise<Round> {
	const targets = path.join(dir, `${variant.name}.jsonl`);
	const server = await start(variant, targets, {
		nodeArgs: ["--expose-gc"],
		env: { MEMORY: "1" },
	});
	try {
		const pid = server.pid!;
		const attack = (seconds: number) =>
			`vegeta attack -format=json -targets=${targets} -rate=${RATE} -workers=${WORKERS} -max-workers=${WORKERS} -duration=${seconds}s -max-body=0`;

		const startRss = await rss(pid);

		// A short run first, so that the code is compiled and the connections
		// are open when it counts.
		await exec("sh", ["-c", `${attack(2)} > /dev/null`]);
		const before = await report(server);

		let peakRss = 0;
		const sampler = setInterval(() => {
			void rss(pid).then((value) => {
				if (value > peakRss) peakRss = value;
			});
		}, 250);
		let stdout: string;
		try {
			({ stdout } = await exec(
				"sh",
				["-c", `${attack(TIME)} | vegeta report -type=json`],
				{ maxBuffer: 1 << 26 },
			));
		} finally {
			clearInterval(sampler);
		}
		const after = await report(server);

		// `rate` counts every request, `throughput` only those with a 2xx.
		const load = JSON.parse(stdout) as { requests: number; rate: number };
		return {
			requests: load.requests,
			rate: load.rate,
			startRss,
			peakRss,
			heapReserved: after.heapTotal,
			heapBefore: before.heapUsed,
			heapAfter: after.heapUsed,
			allocatedPerRequest:
				before.allocated === null || after.allocated === null
					? null
					: (after.allocated - before.allocated) / load.requests,
			collections:
				before.collections === null || after.collections === null
					? null
					: after.collections - before.collections,
			collectionTimePerRequest:
				before.collectionTime === null || after.collectionTime === null
					? null
					: ((after.collectionTime - before.collectionTime) / load.requests) *
						1000,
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
			rounds.get(variant)!.push(await measure(variant, dir));
		}
	}
} finally {
	rmSync(dir, { recursive: true });
}

console.log(
	`Node ${process.version}${await bunVersion(VARIANTS)}, ${RATE} requests a second for ${TIME} s over ${WORKERS} connections, ${ROUNDS} rounds. Medians.\n`,
);

const columns: [string, (round: Round) => number | null, digits: number][] = [
	["Requests", (r) => r.requests, 0],
	["Resident when started, MB", (r) => r.startRss / MB, 1],
	["Resident at its peak, MB", (r) => r.peakRss / MB, 1],
	["Heap set aside at the end, MB", (r) => r.heapReserved / MB, 1],
	["Heap before the load, MB", (r) => r.heapBefore / MB, 1],
	["Heap after the load, MB", (r) => r.heapAfter / MB, 1],
	[
		"Allocated for a request, KB",
		(r) => r.allocatedPerRequest && r.allocatedPerRequest / 1024,
		1,
	],
	["Collections", (r) => r.collections, 0],
	["Collecting for a request, µs", (r) => r.collectionTimePerRequest, 2],
];

console.log(`| Server | ${columns.map(([title]) => title).join(" | ")} |`);
console.log(`| --- | ${columns.map(() => "---:").join(" | ")} |`);
for (const variant of VARIANTS) {
	const all = rounds.get(variant)!;
	const cells = columns.map(([, value, digits]) => {
		const values = all.map(value);
		return values.includes(null)
			? "-"
			: median(values as number[]).toFixed(digits);
	});
	console.log(`| ${variant.title} | ${cells.join(" | ")} |`);
}

// Resident memory moves a lot from one round to the next, so its spread
// is worth seeing next to the median.
console.log("\nResident memory by round, MB (when started / at its peak):\n");
for (const variant of VARIANTS) {
	const all = rounds.get(variant)!;
	console.log(
		`- ${variant.title}: ${all.map((r) => `${(r.startRss / MB).toFixed(0)} / ${(r.peakRss / MB).toFixed(0)}`).join(", ")}`,
	);
}

for (const variant of VARIANTS) {
	const slowest = Math.min(...rounds.get(variant)!.map((r) => r.rate));
	if (slowest < RATE * 0.98) {
		console.log(
			`\n${variant.title} did not keep up: ${Math.round(slowest)} requests a second in its slowest round. Use a lower --rate.`,
		);
	}
}
