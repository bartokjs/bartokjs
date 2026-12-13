/* eslint-disable no-console */
// The WebSocket benchmark: what each runtime has by itself, and Bartok with
// `@bartokjs/ws` on the same runtime. See the readme.
//
//   node src/ws/index.ts --time 6 --rounds 3 --runtime Bun
//
// `--also "Name=/path/to/server.ts"` adds a server for Node that is not in
// the list, for comparing a local variant.
//
// The load comes from `client.ts`, run with Bun, in several processes, so
// that the clients are not what is measured.
import { exec, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { parseArgs, promisify } from "node:util";
import { launchAndTest } from "kill-em-all";

const { values: args } = parseArgs({
	options: {
		runtime: { type: "string", multiple: true },
		time: { type: "string" },
		warmup: { type: "string" },
		rounds: { type: "string" },
		out: { type: "string" },
		also: { type: "string", multiple: true },
	},
});

const HOST = "http://localhost:3000";
const WARMUP_TIME = Number(args.warmup ?? 2);
const BENCHMARK_TIME = Number(args.time ?? 10);
const ROUNDS = Math.max(1, Number(args.rounds ?? 3));
// 64 connections in all: see the readme on why not more.
const CLIENTS = 4;
const CONNECTIONS_PER_CLIENT = 16;

const execAsync = promisify(exec);
const root = import.meta.dirname;
const onlyRuntimes = args.runtime?.map((name) => name.toLowerCase());

interface Workload {
	name: string;
	mode: "echo" | "room";
	bytes: number;
	kind: "text" | "bytes";
	/** How many messages a connection has on their way at a time. */
	depth: number;
}

const workloads: Workload[] = [
	{
		name: "Echo, a text of 64 bytes",
		mode: "echo",
		bytes: 64,
		kind: "text",
		depth: 1,
	},
	{
		name: "Echo, a text of 64 bytes, 32 at a time",
		mode: "echo",
		bytes: 64,
		kind: "text",
		depth: 32,
	},
	{
		name: "Echo, 4 KiB of bytes, 32 at a time",
		mode: "echo",
		bytes: 4096,
		kind: "bytes",
		depth: 32,
	},
	{
		name: "Room of 64, a text of 64 bytes",
		mode: "room",
		bytes: 64,
		kind: "text",
		depth: 1,
	},
];

interface Server {
	name: string;
	runtime: string;
	command: string;
	/** Where the room is, when it is not at `/room`. */
	room?: string;
	/** The one that Bartok on this runtime is compared with. */
	baseline?: boolean;
	/** Only the room is asked of it. */
	roomOnly?: boolean;
	/** Messages a second, for each workload and round. */
	samples: number[][];
	/** Microseconds of the server's CPU time for a message, likewise. */
	cpuSamples: number[][];
	failed?: string;
}

const file = (name: string) => path.resolve(root, name);
const servers: Server[] = (
	[
		["ws", "Node", `node ${file("node-ws.ts")}`, { baseline: true }],
		["Bartok", "Node", `node ${file("bartok.ts")}`, {}],
		["Bun", "Bun", `bun run ${file("bun-serve.ts")}`, { baseline: true }],
		[
			"Bun, with topics",
			"Bun",
			`bun run ${file("bun-serve.ts")}`,
			{ room: "/topic", roomOnly: true },
		],
		["Bartok", "Bun", `bun run ${file("bartok.ts")}`, {}],
		[
			"Deno",
			"Deno",
			`deno run --allow-net --allow-env ${file("deno-serve.ts")}`,
			{ baseline: true },
		],
		[
			"Bartok",
			"Deno",
			`deno run --allow-net --allow-env ${file("bartok.ts")}`,
			{},
		],
		[
			"uWebSockets.js",
			"uWebSockets",
			`node ${file("uws.ts")}`,
			{ baseline: true },
		],
		[
			"uWebSockets.js, with topics",
			"uWebSockets",
			`node ${file("uws.ts")}`,
			{ room: "/topic", roomOnly: true },
		],
		["Bartok", "uWebSockets", `node ${file("bartok-uws.ts")}`, {}],
	] as const
)
	.map(([name, runtime, command, more]) => ({
		name,
		runtime,
		command,
		...more,
		samples: workloads.map(() => [] as number[]),
		cpuSamples: workloads.map(() => [] as number[]),
	}))
	.filter(
		(server) =>
			!onlyRuntimes || onlyRuntimes.includes(server.runtime.toLowerCase()),
	);

for (const extra of args.also ?? []) {
	const separator = extra.indexOf("=");
	servers.push({
		name: extra.slice(0, separator),
		runtime: "Node",
		command: `node ${path.resolve(extra.slice(separator + 1))}`,
		samples: workloads.map(() => []),
		cpuSamples: workloads.map(() => []),
	});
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Load {
	messagesPerSecond: number;
	cpuPerMessage: number;
	lost: number;
}

async function load(
	server: Server,
	workload: Workload,
	pid: number | undefined,
): Promise<Load> {
	const url =
		"ws://127.0.0.1:3000" +
		(workload.mode === "echo" ? "/echo" : (server.room ?? "/room"));

	const clients = Array.from({ length: CLIENTS }, () => {
		const child = spawn(
			"bun",
			[
				"run",
				file("client.ts"),
				url,
				workload.mode,
				String(CONNECTIONS_PER_CLIENT),
				String(workload.bytes),
				workload.kind,
				String(workload.depth),
				String(WARMUP_TIME),
				String(BENCHMARK_TIME),
			],
			{ stdio: ["pipe", "pipe", "inherit"] },
		);

		const lines = createInterface({ input: child.stdout })[
			Symbol.asyncIterator
		]();
		const exited = new Promise<void>((resolve) =>
			child.once("exit", () => resolve()),
		);
		return { child, lines, exited };
	});

	try {
		for (const client of clients) {
			const first = await Promise.race([
				client.lines.next(),
				client.exited.then(() => ({ value: undefined })),
			]);
			if (first.value !== "ready") throw new Error("A client did not connect");
		}

		for (const client of clients) client.child.stdin.write("go\n");

		await sleep(WARMUP_TIME * 1000);
		const before = await cpuSeconds(pid);
		await sleep(BENCHMARK_TIME * 1000);
		const cpu = (await cpuSeconds(pid)) - before;

		let received = 0;
		let lost = 0;
		for (const client of clients) {
			const { value } = await client.lines.next();
			const said = JSON.parse(value as string) as {
				received: number;
				lost: number;
			};
			received += said.received;
			lost += said.lost;
		}

		return {
			messagesPerSecond: received / BENCHMARK_TIME,
			cpuPerMessage: (cpu / received) * 1e6,
			lost,
		};
	} finally {
		for (const client of clients) client.child.kill();
		await Promise.all(clients.map((client) => client.exited));
	}
}

// The servers take turns, and each round starts with another one: see the
// other runner.
for (let round = 1; round <= ROUNDS; round++) {
	const order = servers.map(
		(_, index) => servers[(index + round - 1) % servers.length]!,
	);

	for (const server of order) {
		if (server.failed) continue;
		console.log(
			`${server.name} on ${server.runtime} (round ${round} of ${ROUNDS})`,
		);

		const cp = spawn(server.command, {
			shell: true,
			stdio: "inherit",
			cwd: root,
			env: { ...process.env, NODE_ENV: "production" },
		});

		let kill: (() => Promise<void>) | undefined;
		try {
			kill = await launchAndTest(cp, HOST, 5000);
			const pid = await findServerPid();

			for (const [index, workload] of workloads.entries()) {
				if (server.roomOnly && workload.mode !== "room") continue;

				const result = await load(server, workload, pid);
				if (result.lost > 0 || result.messagesPerSecond === 0) {
					throw new Error(
						`${workload.name}: ${result.lost} connections were lost, and ${result.messagesPerSecond} messages a second arrived`,
					);
				}

				server.samples[index]!.push(result.messagesPerSecond);
				server.cpuSamples[index]!.push(result.cpuPerMessage);
				console.log(
					`  ${workload.name}: ${Math.round(result.messagesPerSecond)} messages a second, ${result.cpuPerMessage.toFixed(2)} µs of CPU for each`,
				);
			}
		} catch (error) {
			server.failed = error instanceof Error ? error.message : String(error);
			console.log(`  Failed: ${server.failed}`);
		} finally {
			await kill?.();
			await sleep(500);
		}
	}
}

function median(values: number[]): number {
	if (values.length === 0) return NaN;
	const sorted = [...values].sort((a, b) => a - b);
	const middle = sorted.length >> 1;
	return sorted.length % 2
		? sorted[middle]!
		: (sorted[middle - 1]! + sorted[middle]!) / 2;
}

const thousands = (value: number) =>
	isFinite(value) ? Math.round(value).toLocaleString("en-US") : "";

let output = `# WebSocket benchmark\n\n`;
output += `- **Date:** ${new Date().toISOString().slice(0, 10)}\n`;
output += `- **CPU:** ${os.cpus()[0]!.model} (${os.cpus().length} cores)\n`;
output += `- **Load:** ${CLIENTS} client processes with ${CONNECTIONS_PER_CLIENT} connections each, ${BENCHMARK_TIME} s after ${WARMUP_TIME} s of warm-up, the median of ${ROUNDS} rounds\n\n`;
output += `Messages a second that the clients got, and microseconds of the server's CPU time for each. "Of its own" is Bartok's messages a second as a share of what the runtime does by itself, in the first row of its group. In a room every message of one client goes to all 64.\n`;

for (const [index, workload] of workloads.entries()) {
	output += `\n## ${workload.name}\n\n`;
	output += `| Runtime | Server | Messages/s | Range | CPU µs | Of its own |\n`;
	output += `| --- | --- | ---: | ---: | ---: | ---: |\n`;

	for (const server of servers) {
		if (server.roomOnly && workload.mode !== "room") continue;
		if (server.failed) {
			output += `| ${server.runtime} | ${server.name} | FAILED | | | |\n`;
			continue;
		}

		const samples = server.samples[index]!;
		const rate = median(samples);
		const baseline = servers.find(
			(other) => other.runtime === server.runtime && other.baseline,
		);
		const share =
			baseline && baseline !== server && !baseline.failed
				? `${Math.round((rate / median(baseline.samples[index]!)) * 100)}%`
				: "";

		output += `| ${server.runtime} | ${server.name} | ${thousands(rate)} | ${thousands(Math.min(...samples))} to ${thousands(Math.max(...samples))} | ${median(server.cpuSamples[index]!).toFixed(2)} | ${share} |\n`;
	}
}

const failures = servers.filter((server) => server.failed);
if (failures.length > 0) {
	output += `\n## Failed\n\n`;
	for (const server of failures) {
		output += `- ${server.name} on ${server.runtime}: ${server.failed}\n`;
	}
}

console.log(`\n${output}`);
const out = path.resolve(args.out ?? "results-ws.local.md");
writeFileSync(out, output);
console.log(`Written to ${out}`);
