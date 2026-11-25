/* eslint-disable no-console */
// Runs the RealWorld API under the user's mock traffic, with each of the
// two route engines, and says how many requests a second it answers and
// how much CPU time a request takes.
//
// Needs Vegeta (https://github.com/tsenart/vegeta) on the PATH.
// Usage: node load/run.ts [--time 10] [--rounds 3] [--workers 64]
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
const ENGINES = ["plain", "compiled"] as const;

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

function start(engine: string, targets: string): Promise<ChildProcess> {
	return new Promise((resolve, reject) => {
		const server = spawn(
			process.execPath,
			[path.join(import.meta.dirname, "server.ts")],
			{
				env: {
					...process.env,
					ENGINE: engine,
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

async function attack(engine: string, dir: string): Promise<Round> {
	const targets = path.join(dir, `${engine}.jsonl`);
	const server = await start(engine, targets);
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
const rounds: Record<string, Round[]> = { plain: [], compiled: [] };
try {
	for (let round = 0; round < ROUNDS; round++) {
		for (const engine of ENGINES) {
			rounds[engine]!.push(await attack(engine, dir));
		}
	}
} finally {
	rmSync(dir, { recursive: true });
}

console.log(
	`Node ${process.version}, ${WORKERS} connections, ${ROUNDS} rounds of ${TIME} s. Medians.\n`,
);
console.log(
	"| Route engine | Requests a second | CPU for a request, µs | Median latency, ms | 99th percentile, ms |",
);
console.log("| --- | ---: | ---: | ---: | ---: |");
for (const engine of ENGINES) {
	const all = rounds[engine]!;
	console.log(
		`| ${engine} | ${Math.round(median(all.map((r) => r.rate)))} | ${median(all.map((r) => r.cpu)).toFixed(1)} | ${median(all.map((r) => r.p50)).toFixed(2)} | ${median(all.map((r) => r.p99)).toFixed(2)} |`,
	);
}

const last = rounds.plain!.at(-1)!;
const total = Object.values(last.statuses).reduce((a, b) => a + b, 0);
console.log(
	"\nWhat the server answered, in the last round with the plain engine:\n",
);
console.log("| Status | Share |");
console.log("| --- | ---: |");
for (const [status, count] of Object.entries(last.statuses).sort()) {
	console.log(`| ${status} | ${((count / total) * 100).toFixed(1)}% |`);
}
if (last.errors.length) {
	console.log(
		`\nErrors of the load tool: ${last.errors.slice(0, 5).join("; ")}`,
	);
}
