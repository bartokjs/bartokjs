/* eslint-disable no-console */
// Runs the RealWorld API under the user's mock traffic: the app on Bartok
// with each of its two route engines, and the same app on Fastify, on Hono
// and on Elysia. Says how many requests a second each answers and how much
// CPU time a request takes.
//
// Every server is given the same requests, and the same number of them, as
// fast as it takes them: the load has writes in it, so a server that was
// given more requests in its time would have a larger store to answer from
// than a slower one, and be held back by its own speed.
//
// Needs Vegeta (https://github.com/tsenart/vegeta) on the PATH.
// Usage: node load/run.ts [--requests 200000] [--warm 20000] [--rounds 3]
//                         [--workers 64]
//                         [--only bartok-plain,fastify,fastify-plain-json]
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const REQUESTS = option("requests", 200_000);
// Requests before the ones that count, so that the code is compiled then.
const WARM = option("warm", 20_000);
const ROUNDS = option("rounds", 3);
const WORKERS = option("workers", 64);
const VARIANTS = chosenVariants();

// How far the answers of two servers may be apart, as a share of the
// requests, before the run fails: see the end.
const TOLERANCE = 0.005;

interface Round {
	requests: number;
	rate: number;
	cpu: number;
	p50: number;
	p99: number;
	statuses: Record<string, number>;
	errors: string[];
}

// What Vegeta says once for each worker that finds the targets at their
// end. It is counted as a request without a status, which it is not.
const AT_THE_END = "no targets to attack";
// Vegeta has every answer that is not a 2xx among its errors, by its status
// line. Those are answers, and the load has requests that are to get them.
const AN_ANSWER = /^\d{3} /;

// The CPU time that a process has used, in seconds.
async function cpuSeconds(pid: number): Promise<number> {
	// On Linux `ps` rounds it to whole seconds, so it is read from the
	// kernel's own file there, which has it in ticks.
	if (process.platform === "linux") {
		const { stdout: ticks } = await exec("getconf", ["CLK_TCK"]);
		// The process's name is in parentheses and may have spaces. After it
		// come the state, ten other fields, and then the time in user mode
		// and the time in the kernel.
		const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
		const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
		return (Number(fields[11]) + Number(fields[12])) / Number(ticks);
	}

	const { stdout } = await exec("ps", ["-o", "time=", "-p", String(pid)]);
	const parts = stdout.trim().split(":").map(Number);
	return parts.reduce((total, part) => total * 60 + part, 0);
}

async function attack(variant: Variant, dir: string): Promise<Round> {
	const targets = path.join(dir, `${variant.name}.jsonl`);
	const server = await start(variant, targets, {
		env: { COUNT: String(WARM + REQUESTS) },
	});
	try {
		const pid = server.pid!;

		// The first targets are for the run before the one that counts.
		const lines = readFileSync(targets, "utf8").trimEnd().split("\n");
		const warm = path.join(dir, `${variant.name}.warm.jsonl`);
		writeFileSync(warm, lines.slice(0, WARM).join("\n") + "\n");
		writeFileSync(targets, lines.slice(WARM).join("\n") + "\n");

		// The targets are read as they are sent, and the attack ends with
		// them. Nothing of a response is kept: Vegeta would hold every body
		// and write it out, which takes the time of the machine that the
		// server runs on.
		const attackCommand = (file: string) =>
			`vegeta attack -format=json -lazy -targets=${file} -rate=0 -max-workers=${WORKERS} -duration=0 -max-body=0`;

		await exec("sh", ["-c", `${attackCommand(warm)} > /dev/null`]);

		const before = await cpuSeconds(pid);
		const { stdout } = await exec(
			"sh",
			["-c", `${attackCommand(targets)} | vegeta report -type=json`],
			{ maxBuffer: 1 << 26 },
		);
		const after = await cpuSeconds(pid);

		const report = JSON.parse(stdout) as {
			requests: number;
			duration: number;
			wait: number;
			latencies: Record<string, number>;
			status_codes: Record<string, number>;
			errors: string[];
		};

		const errors = report.errors.filter(
			(error) => error !== AT_THE_END && !AN_ANSWER.test(error),
		);
		const statuses = { ...report.status_codes };
		let requests = report.requests;
		if (errors.length === 0 && statuses["0"] !== undefined) {
			requests -= statuses["0"];
			delete statuses["0"];
		}

		return {
			requests,
			// Every request, whatever its answer: from the first one sent
			// to the last answer.
			rate: requests / ((report.duration + report.wait) / 1e9),
			cpu: ((after - before) / requests) * 1e6,
			p50: report.latencies["50th"]! / 1e6,
			p99: report.latencies["99th"]! / 1e6,
			statuses,
			errors,
		};
	} finally {
		stop(server);
	}
}

const dir = mkdtempSync(path.join(tmpdir(), "bartok-realworld-"));
const rounds = new Map<Variant, Round[]>(VARIANTS.map((v) => [v, []]));
try {
	for (let round = 0; round < ROUNDS; round++) {
		// Not in the same order every time: what a server leaves behind for
		// the next one (a warm machine, a busy one) is not always left to
		// the same one.
		const order = VARIANTS.map(
			(_, index) => VARIANTS[(index + round) % VARIANTS.length]!,
		);
		for (const variant of order) {
			rounds.get(variant)!.push(await attack(variant, dir));
		}
	}
} finally {
	rmSync(dir, { recursive: true });
}

console.log(
	`Node ${process.version}${await bunVersion(VARIANTS)}, ${WORKERS} connections, ${ROUNDS} rounds of ${REQUESTS} requests after ${WARM}. Medians.\n`,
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

// Every round by itself. A round in which the machine was busy is slow for
// every server, so two servers are compared round by round.
console.log("\nBy round, requests a second / CPU for a request, µs:\n");
for (const variant of VARIANTS) {
	const all = rounds.get(variant)!;
	console.log(
		`- ${variant.title}: ${all.map((r) => `${Math.round(r.rate)} / ${r.cpu.toFixed(1)}`).join(", ")}`,
	);
}

// What each server answered, in its last round. The requests were the
// same, so the answers have to be: all but the few that depend on which of
// two requests that were sent together came first.
const statuses = new Set<string>();
for (const all of rounds.values()) {
	for (const round of all) {
		for (const status of Object.keys(round.statuses)) statuses.add(status);
	}
}

console.log("\nWhat the servers answered, in the last round of each:\n");
console.log(`| Status | ${VARIANTS.map((v) => v.title).join(" | ")} |`);
console.log(`| --- | ${VARIANTS.map(() => "---:").join(" | ")} |`);
for (const status of [...statuses].sort()) {
	const counts = VARIANTS.map(
		(variant) => rounds.get(variant)!.at(-1)!.statuses[status] ?? 0,
	);
	console.log(`| ${status} | ${counts.join(" | ")} |`);
}

// A run in which a server did other work than the others says nothing
// about them, and must not end as if it did.
const wrong: string[] = [];
const first = rounds.get(VARIANTS[0]!)![0]!;
for (const variant of VARIANTS) {
	rounds.get(variant)!.forEach((round, index) => {
		const where = `${variant.title}, round ${index + 1}`;
		if (round.errors.length) {
			wrong.push(
				`${where}: the load tool had errors: ${round.errors.slice(0, 5).join("; ")}`,
			);
			return;
		}
		if (round.requests !== REQUESTS) {
			wrong.push(`${where}: ${round.requests} requests, not ${REQUESTS}`);
		}
		for (const status of statuses) {
			const count = round.statuses[status] ?? 0;
			if (status.startsWith("5") && count > 0) {
				wrong.push(`${where}: ${count} answers with status ${status}`);
			}
			const expected = first.statuses[status] ?? 0;
			if (Math.abs(count - expected) > REQUESTS * TOLERANCE) {
				wrong.push(
					`${where}: ${count} answers with status ${status}, where ${VARIANTS[0]!.title} had ${expected} in its first round`,
				);
			}
		}
	});
}

if (wrong.length) {
	console.log("\nThe servers did not do the same work:\n");
	for (const line of wrong) console.log(`- ${line}`);
	process.exitCode = 1;
}
