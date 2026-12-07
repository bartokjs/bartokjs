/* eslint-disable no-console */
import { exec, spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { parseArgs, promisify } from "node:util";
import { writeFileSync } from "node:fs";
import { launchAndTest } from "kill-em-all";

// A partial run: `--runtime Node --entry Bartok --entry Fastify --time 10`.
// Both filters may be repeated, and names are matched without regard to case.
//
// `--rounds 5` runs every server five times, taking turns, and reports the
// median. That evens out drift in the machine's state during a run.
//
// `--also "Name=/path/to/server.ts"` adds a server that is not in the list
// below, for comparing a local variant.
//
// `--out results-body.local.md` writes the report there, and not over the
// one of the last whole run.
const { values: args } = parseArgs({
	options: {
		runtime: { type: "string", multiple: true },
		entry: { type: "string", multiple: true },
		time: { type: "string" },
		warmup: { type: "string" },
		rounds: { type: "string" },
		also: { type: "string", multiple: true },
		out: { type: "string" },
	},
});

const HOST = "http://localhost:3000";
const WARMUP_TIME = Number(args.warmup ?? 5);
const BENCHMARK_TIME = Number(args.time ?? 30);
const ROUNDS = Math.max(1, Number(args.rounds ?? 1));

const onlyRuntimes = args.runtime?.map((name) => name.toLowerCase());
const onlyEntries = args.entry?.map((name) => name.toLowerCase());

const runtimes: Runtime[] = [
	{
		name: "Node",
		runCommand: "node",
	},
	{
		name: "Bun",
		runCommand: "bun run",
	},
	{
		name: "Deno",
		runCommand: "deno run --allow-net --allow-env",
	},
	// No runtime: a server for Node that is not Node's own. It has a place
	// here because what runs on it is compared with what runs beside it.
	{
		name: "uWebSockets",
		runCommand: "node",
	},
	// {
	// 	name: "Cloudflare",
	// 	runCommand: "wrangler dev --log-level=none --port 3000",
	// 	excludeFromSummary: true,
	// 	intro:
	// 		"These benchmarks run locally via `wrangler` and do not reflect production Cloudflare Workers performance. Included for reference only.",
	// },
];

const nodeCompatibles: RuntimeName[] = ["Node", "Bun", "Deno"];

const entries: Entry[] = [
	// Baseline servers
	{
		name: "node:http",
		entry: "node-http.ts",
		supportedRuntimes: nodeCompatibles,
	},
	{
		name: "Bun.serve",
		entry: "bun-serve.ts",
		supportedRuntimes: ["Bun"],
	},
	{
		name: "Deno.serve",
		entry: "deno-serve.ts",
		supportedRuntimes: ["Deno"],
	},

	{
		name: "uWebSockets.js",
		entry: "uws.ts",
		supportedRuntimes: ["uWebSockets"],
	},

	// Others
	// `serve()` starts the server of the runtime that it runs on.
	{
		name: "Bartok",
		entry: "bartok.ts",
		supportedRuntimes: nodeCompatibles,
	},
	{
		name: "Bartok (unsafe)",
		entry: "bartok-unsafe.ts",
		supportedRuntimes: nodeCompatibles,
	},
	{
		name: "Bartok",
		entry: "bartok-uws.ts",
		supportedRuntimes: ["uWebSockets"],
	},
	{
		name: "Bartok (unsafe)",
		entry: "bartok-uws-unsafe.ts",
		supportedRuntimes: ["uWebSockets"],
	},
	{
		name: "srvx",
		entry: "srvx-node.ts",
		supportedRuntimes: ["Node"],
	},
	{
		name: "srvx",
		entry: "srvx.ts",
		supportedRuntimes: ["Bun", "Deno"],
	},
	{
		name: "Elysia",
		entry: "elysia-bun.ts",
		supportedRuntimes: ["Bun"],
	},
	{
		name: "Elysia",
		entry: "elysia-node.ts",
		supportedRuntimes: ["Node"],
	},
	{
		name: "Express",
		entry: "express.ts",
		supportedRuntimes: nodeCompatibles,
	},
	{
		name: "Fastify",
		entry: "fastify.ts",
		supportedRuntimes: nodeCompatibles,
	},
	{
		name: "h3",
		entry: "h3.ts",
		supportedRuntimes: [...nodeCompatibles, "Cloudflare"],
	},
	// {
	// 	name: "HyperExpress",
	// 	entry: "hyper-express.ts",
	// 	supportedRuntimes: ["uWebSockets"],
	// },
	{
		name: "Hono",
		entry: "hono-node.ts",
		supportedRuntimes: ["Node"],
	},
	{
		name: "Hono",
		entry: "hono-bun.ts",
		supportedRuntimes: ["Bun"],
	},
	{
		name: "Hono",
		entry: "hono-deno.ts",
		supportedRuntimes: ["Deno"],
	},
	{
		name: "Koa",
		entry: "koa.ts",
		supportedRuntimes: nodeCompatibles,
	},
	{
		name: "Oak",
		entry: "oak.ts",
		dir: "deno",
		// Imports `@oak/oak` from JSR (mapped via tests/speed/deno/deno.json).
		// Deno-only; the npm shim @oakserver/oak is uncompetitive on every runtime.
		supportedRuntimes: ["Deno"],
	},
	{
		name: "Polka",
		entry: "polka.ts",
		supportedRuntimes: nodeCompatibles,
	},
	// {
	// 	name: "Hono",
	// 	entry: "hono-cloudflare.ts",
	// 	supportedRuntimes: ["Cloudflare"],
	// },
];

const root = import.meta.dirname;

const execAsync = promisify(exec);

type RuntimeName = "Node" | "uWebSockets" | "Bun" | "Deno" | "Cloudflare";
interface Runtime {
	name: RuntimeName;
	runCommand: string;
	only?: boolean;
	excludeFromSummary?: boolean;
	intro?: string;
}

interface Entry {
	name: string;
	entry: string;
	supportedRuntimes: RuntimeName[];
	only?: boolean;
	/** Subdirectory under tests/speed/ that contains the entry file. Defaults to "src". */
	dir?: string;
}

interface BenchmarkEntry {
	name: string;
	runtime: RuntimeName;
	command: string;
	cwd: string;
	/** Requests per second for each workload, one value for each round. */
	samples: number[][];
	/** Microseconds of server CPU time per request, in the same layout. */
	cpuSamples: number[][];
	/** The average, then the median of the rounds for each workload. */
	results: number[];
	cpu: number[];
	/** The largest, then each workload's spread between rounds, in percent. */
	spread: number[];
	failed: boolean;
}

const benchmarkEntries: BenchmarkEntry[] = [];

interface Failure {
	name: string;
	runtime: RuntimeName;
	reason: string;
}

const failures: Failure[] = [];

const hasOnlyRuntime = runtimes.some((runtime) => runtime.only);
const hasOnlyEntry = entries.some((entry) => entry.only);

for (const runtime of runtimes) {
	if (hasOnlyRuntime && !runtime.only) {
		continue;
	}

	if (onlyRuntimes && !onlyRuntimes.includes(runtime.name.toLowerCase())) {
		continue;
	}

	for (const entry of entries) {
		if (hasOnlyEntry && !entry.only) {
			continue;
		}

		if (onlyEntries && !onlyEntries.includes(entry.name.toLowerCase())) {
			continue;
		}

		if (entry.supportedRuntimes.includes(runtime.name)) {
			const entryDir = path.resolve(root, "..", entry.dir ?? "src");
			const filename = path.resolve(entryDir, entry.entry);
			benchmarkEntries.push({
				name: entry.name,
				runtime: runtime.name,
				command: `${runtime.runCommand} ${filename}`,
				cwd: entryDir,
				samples: [],
				cpuSamples: [],
				results: [],
				cpu: [],
				spread: [],
				failed: false,
			});
		}
	}

	if (nodeCompatibles.includes(runtime.name)) {
		for (const extra of args.also ?? []) {
			const separator = extra.indexOf("=");
			const filename = path.resolve(extra.slice(separator + 1));
			benchmarkEntries.push({
				name: extra.slice(0, separator),
				runtime: runtime.name,
				command: `${runtime.runCommand} ${filename}`,
				cwd: path.dirname(filename),
				samples: [],
				cpuSamples: [],
				results: [],
				cpu: [],
				spread: [],
				failed: false,
			});
		}
	}
}

async function doFetch(url: string, init?: RequestInit) {
	// console.log("Testing", url);
	return fetch(HOST + url, { ...init, signal: AbortSignal.timeout(1000) });
}

async function runTests() {
	const index = await doFetch("/");

	if ((await index.text()) !== "Hi") throw new Error("Index: Result not match");

	if (!index.headers.get("Content-Type")?.includes("text/plain")) {
		throw new Error("Index: Content-Type not match");
	}

	const query = await doFetch("/id/1?name=foo");
	const queryText = await query.text();
	if (queryText !== "1 foo")
		throw new Error(`Query: Result not match ${queryText}`);

	if (!query.headers.get("Content-Type")?.includes("text/plain")) {
		throw new Error("Query: Content-Type not match");
	}

	if (!query.headers.get("X-Powered-By")?.includes("benchmark")) {
		throw new Error("Query: X-Powered-By not match");
	}

	const body = await doFetch("/json", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			hello: "world",
		}),
	});

	const t = await body.text();
	if (t !== JSON.stringify({ hello: "world" }))
		throw new Error(`Body: Result not match: ${t}`);

	if (!body.headers.get("Content-Type")?.includes("application/json")) {
		throw new Error("Body: Content-Type not match");
	}

	// The followinf should either give Not Found or Method Not Allowed:
	const wrongMethod = [
		["/", "POST"],
		["/json", "GET"],
		["/id/1", "POST"],
	] as const;
	for (const [url, method] of wrongMethod) {
		const res = await doFetch(url, { method });
		if (res.status !== 404 && res.status !== 405) {
			throw new Error(
				`Wrong method ${method} on ${url} should give 404 or 405, got ${res.status}`,
			);
		}
	}
}

interface Benchmark {
	name: string;
	command: (time: number) => string;
}

const benchmarks: Benchmark[] = [
	{
		name: "Ping",
		command: (time) =>
			`bombardier --fasthttp -c 500 -d ${time}s -p r -o json http://127.0.0.1:3000/`,
	},
	{
		name: "Query",
		command: (time) =>
			`bombardier --fasthttp -c 500 -d ${time}s -p r -o json http://127.0.0.1:3000/id/1?name=bun`,
	},
	{
		name: "Body",
		command: (time) =>
			`bombardier --fasthttp -c 500 -d ${time}s -p r -o json -m POST -H 'Content-Type:application/json' -b '{"hello":"world"}' http://127.0.0.1:3000/json`,
	},
];

const expectedTime =
	(ROUNDS *
		benchmarkEntries.length *
		(benchmarks.length * (WARMUP_TIME + BENCHMARK_TIME) + 1.5)) |
	0;

const seconds = expectedTime % 60;
const minutes = (expectedTime / 60) | 0;

console.log(
	`${benchmarkEntries.length} entries will be benchmarked${ROUNDS > 1 ? ` in ${ROUNDS} rounds` : ""}. Expect it to take ${minutes}m ${seconds}s.\n`,
);

const denoDirs = new Set(
	benchmarkEntries
		.filter((e) => e.runtime === "Deno" && e.cwd !== path.resolve(root))
		.map((e) => e.cwd),
);

for (const denoDir of denoDirs) {
	console.log(
		`Installing Deno dependencies in ${path.relative(root, denoDir)}`,
	);
	await execAsync("deno install", { cwd: denoDir });
}

if (denoDirs.size > 0) console.log();

for (const entry of benchmarkEntries) {
	entry.samples = benchmarks.map(() => []);
	entry.cpuSamples = benchmarks.map(() => []);
}

interface BombardierOutput {
	result: {
		rps: { mean: number };
		req1xx: number;
		req2xx: number;
		req3xx: number;
		req4xx: number;
		req5xx: number;
		others: number;
	};
}

async function bombard(benchmark: Benchmark, time: number) {
	const { stdout } = await execAsync(benchmark.command(time));
	const { result } = JSON.parse(stdout) as BombardierOutput;
	const requests =
		result.req1xx +
		result.req2xx +
		result.req3xx +
		result.req4xx +
		result.req5xx;

	return {
		requestsPerSecond: result.rps.mean,
		requests,
		// Anything but a 2xx, and requests that got no response at all.
		failed: requests - result.req2xx + result.others,
	};
}

// The process that listens on the port. The command is started through a
// shell, so it is not the child process itself.
async function findServerPid(): Promise<number | undefined> {
	try {
		const { stdout } = await execAsync("lsof -ti tcp:3000 -sTCP:LISTEN");
		const pid = Number(stdout.trim().split("\n")[0]);
		return Number.isInteger(pid) && pid > 0 ? pid : undefined;
	} catch {
		return undefined;
	}
}

// CPU time a process has used so far, in seconds, or NaN when it cannot be
// read. `ps` prints "M:SS.cc" on macOS and "HH:MM:SS" on Linux, where it is
// too coarse to be of much use.
async function cpuSeconds(pid: number | undefined): Promise<number> {
	if (pid === undefined) return NaN;

	try {
		const { stdout } = await execAsync(`ps -o time= -p ${pid}`);
		return stdout
			.trim()
			.split(":")
			.reduce((total, part) => total * 60 + Number(part), 0);
	} catch {
		return NaN;
	}
}

// With several rounds the servers take turns, so that a change in the
// machine's state during the run touches all of them alike. Each round
// starts with another server: what one leaves behind for the next (a warm
// machine, a port that was just let go) is not always left to the same one.
for (let round = 1; round <= ROUNDS; round++) {
	const order = benchmarkEntries.map(
		(_, index) =>
			benchmarkEntries[(index + round - 1) % benchmarkEntries.length]!,
	);
	for (const entry of order) {
		if (entry.failed) {
			continue;
		}

		console.log(
			`Benchmarking ${entry.name} on ${entry.runtime}` +
				(ROUNDS > 1 ? ` (round ${round} of ${ROUNDS})` : ""),
		);

		const fail = (reason: string) => {
			entry.failed = true;
			failures.push({ name: entry.name, runtime: entry.runtime, reason });
		};

		const cp = spawn(entry.command, {
			shell: true,
			stdio: "inherit",
			cwd: entry.cwd,
			env: {
				...process.env,
				NODE_ENV: "production",
			},
		});

		const kill = await launchAndTest(cp, HOST, 5000).catch((error) => {
			console.log("Launch failed");
			console.log(error);
			fail(
				`Launch failed: ${error instanceof Error ? error.message : String(error)}`,
			);
		});

		if (!kill) {
			continue;
		}

		try {
			try {
				await runTests();
			} catch (error) {
				console.log("Tests failed!");
				console.log(error);
				fail(
					`Tests failed: ${error instanceof Error ? error.message : String(error)}`,
				);
				continue;
			}

			const pid = await findServerPid();

			for (const [index, benchmark] of benchmarks.entries()) {
				// Warmup
				if (WARMUP_TIME) {
					await execAsync(benchmark.command(WARMUP_TIME));
				}

				// Bombard
				const cpuBefore = await cpuSeconds(pid);
				const result = await bombard(benchmark, BENCHMARK_TIME);
				const cpuTime = (await cpuSeconds(pid)) - cpuBefore;

				// A server that answers with errors is fast for the wrong reason.
				if (result.failed > 0) {
					console.log(`  ${benchmark.name}: ${result.failed} requests failed`);
					fail(`${benchmark.name}: ${result.failed} requests failed`);
					break;
				}

				const cpuPerRequest = (cpuTime / result.requests) * 1e6;
				entry.samples[index]!.push(result.requestsPerSecond);
				entry.cpuSamples[index]!.push(cpuPerRequest);
				console.log(
					`  ${benchmark.name}: ${result.requestsPerSecond.toFixed(2)} reqs/sec, ${cpuPerRequest.toFixed(2)} µs of CPU per request`,
				);
			}

			console.log();
		} finally {
			await kill();
		}
	}
}

function median(values: number[]) {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = sorted.length >> 1;
	return sorted.length % 2
		? sorted[middle]!
		: (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function withAverage(values: number[]) {
	return [values.reduce((a, b) => a + b, 0) / values.length, ...values];
}

for (const entry of benchmarkEntries) {
	if (entry.failed || entry.samples.some((rounds) => rounds.length === 0)) {
		continue;
	}

	entry.results = withAverage(entry.samples.map(median));
	entry.cpu = withAverage(entry.cpuSamples.map(median));

	const spreads = entry.samples.map(
		(rounds) =>
			((Math.max(...rounds) - Math.min(...rounds)) / median(rounds)) * 100,
	);
	entry.spread = [Math.max(...spreads), ...spreads];
}

// Filter out entries that failed to launch (no results)
const completedEntries = benchmarkEntries.filter((e) => e.results.length > 0);
completedEntries.sort((a, b) => b.results[0]! - a.results[0]!);

function formatResult(result: number | undefined) {
	return !isFinite(result!) ? "FAILED" : result!.toFixed(2);
}

function formatTable(
	entriesToFormat: BenchmarkEntry[],
	columns: string[],
	rowCells: (entry: BenchmarkEntry) => string[],
	values: (entry: BenchmarkEntry) => number[] = (entry) => entry.results,
	format: (value: number | undefined) => string = formatResult,
) {
	const rows = entriesToFormat.map((entry) => [
		...rowCells(entry),
		...values(entry).map(format),
	]);

	const widths = columns.map((col, i) =>
		Math.max(col.length, ...rows.map((row) => row[i]!.length)),
	);

	const pad = (s: string, w: number, align: "left" | "right") =>
		align === "left" ? s.padEnd(w) : s.padStart(w);

	// Text columns are left-aligned, numeric columns are right-aligned
	const textColCount = columns.length - benchmarks.length - 1;
	const align = (i: number): "left" | "right" =>
		i < textColCount ? "left" : "right";

	let table = `| ${columns.map((c, i) => pad(c, widths[i]!, align(i))).join(" | ")} |\n`;
	table += `|${widths.map((w, i) => (align(i) === "right" ? "-".repeat(w + 1) + ":" : "-".repeat(w + 2))).join("|")}|\n`;

	for (const row of rows) {
		table += `| ${row.map((c, i) => pad(c, widths[i]!, align(i))).join(" | ")} |\n`;
	}

	return table;
}

const benchmarkNames = ["Average", ...benchmarks.map((b) => b.name)];

async function getVersion(command: string) {
	try {
		const { stdout } = await execAsync(command);
		return stdout.trim();
	} catch {
		return null;
	}
}

const [nodeVersion, bunVersion, denoVersion, wranglerVersion] =
	await Promise.all([
		getVersion("node -v"),
		getVersion("bun -v"),
		getVersion("deno -v"),
		getVersion("wrangler -v"),
	]);

const runtimeIntros = new Map(
	runtimes.filter((r) => r.intro).map((r) => [r.name, r.intro!]),
);

const now = new Date();
const dateStr = now.toLocaleDateString("en-US", {
	year: "numeric",
	month: "long",
	day: "numeric",
});
const timeStr = now.toLocaleTimeString("en-US", {
	hour: "2-digit",
	minute: "2-digit",
	hour12: false,
});

let output = "# Bartok benchmark results\n\n";
output += `*${dateStr} at ${timeStr}*\n\n`;
output +=
	"Comparative HTTP framework benchmarks using [bombardier](https://github.com/codesenberg/bombardier) " +
	"with 500 concurrent connections. Each framework handles three workloads: a plain text response (Ping), " +
	"a request with URL parameters and query strings (Query), and a JSON POST body echo (Body). " +
	"Results are in requests per second (higher is better).\n\n";

if (ROUNDS > 1) {
	output += `Each figure is the median of ${ROUNDS} rounds of ${BENCHMARK_TIME} seconds. The servers take turns within a round.\n\n`;
} else {
	output +=
		"Each figure is from one round. Two rounds of the same server are a few percent apart on a quiet machine, and more on a busy one: a difference of that size between two servers is not one until it is there in several rounds (`--rounds`).\n\n";
}

const versionLines = [
	`- **OS:** ${os.type()} ${os.release()} (${os.arch()})`,
	`- **CPU:** ${os.cpus()[0]!.model} (${os.cpus().length} cores)`,
	`- **Memory:** ${(os.totalmem() / 1024 / 1024 / 1024).toFixed(1)} GB`,
	nodeVersion && `- **Node:** ${nodeVersion.replace(/^v/i, "")}`,
	bunVersion && `- **Bun:** ${bunVersion}`,
	denoVersion && `- **Deno:** ${denoVersion.replace(/^deno\s*/i, "")}`,
	wranglerVersion &&
		`- **Wrangler:** ${wranglerVersion.replace(/.*wrangler\s*/i, "")}`,
].filter(Boolean);

output += versionLines.join("\n") + "\n\n";

const excludedRuntimes = new Set(
	runtimes.filter((r) => r.excludeFromSummary).map((r) => r.name),
);
const summaryEntries = completedEntries.filter(
	(e) => !excludedRuntimes.has(e.runtime),
);

// Bartok is the framework under test; bold its rows so they jump out of
// the comparison tables.
const formatName = (name: string) =>
	name.startsWith("Bartok") ? `**${name}**` : name;

output += "## All runtimes\n\n";
output += formatTable(
	summaryEntries,
	["Framework", "Runtime", ...benchmarkNames],
	(e) => [formatName(e.name), e.runtime],
);

// Per-runtime sections (in declaration order)
for (const runtime of runtimes) {
	const runtimeName = runtime.name;
	const runtimeEntries = completedEntries
		.filter((e) => e.runtime === runtimeName)
		.sort((a, b) => b.results[0]! - a.results[0]!);
	if (runtimeEntries.length > 0) {
		output += `\n## ${runtimeName}\n\n`;
		const intro = runtimeIntros.get(runtimeName);
		if (intro) {
			output += `**Note:** ${intro}\n\n`;
		}
		output += formatTable(
			runtimeEntries,
			["Framework", ...benchmarkNames],
			(e) => [formatName(e.name)],
		);

		if (runtimeEntries.every((e) => e.cpu.every(isFinite))) {
			output += `\n### ${runtimeName}: CPU time for each request\n\n`;
			output +=
				"Microseconds of the server process's CPU time for each request (lower is better).\n\n";
			output += formatTable(
				[...runtimeEntries].sort((a, b) => a.cpu[0]! - b.cpu[0]!),
				["Framework", ...benchmarkNames],
				(e) => [formatName(e.name)],
				(e) => e.cpu,
			);
		}

		if (ROUNDS > 1) {
			output += `\n### ${runtimeName}: spread between rounds\n\n`;
			output +=
				"The highest round minus the lowest, as a percentage of the median. A difference between two servers that is smaller than their spread means little.\n\n";
			output += formatTable(
				runtimeEntries,
				["Framework", "Largest", ...benchmarks.map((b) => b.name)],
				(e) => [formatName(e.name)],
				(e) => e.spread,
				(value) => `${value!.toFixed(1)}%`,
			);
		}
	}
}

if (failures.length > 0) {
	output += "\n## Failures\n\n";
	output += "| Framework | Runtime | Reason |\n";
	output += "|-----------|---------|--------|\n";
	for (const f of failures) {
		output += `| ${f.name} | ${f.runtime} | ${f.reason} |\n`;
	}
}

const outputFile = args.out
	? path.resolve(args.out)
	: path.resolve(import.meta.dirname, "../results.local.md");
writeFileSync(outputFile, output);

console.log(output);
