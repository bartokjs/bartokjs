// The servers that the load can be run against, and how one is started.
// Shared by run.ts and memory.ts.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

export const exec = promisify(execFile);

export const PORT = 3000;

/** A number given on the command line as `--name value`. */
export function option(name: string, fallback: number): number {
	const at = process.argv.indexOf(`--${name}`);
	return at === -1 ? fallback : Number(process.argv[at + 1]);
}

export interface Variant {
	name: string;
	title: string;
	/** The server to start, a file next to this one. */
	file: string;
	env: Record<string, string>;
	/** Runs only when it is asked for with `--only`. */
	extra?: boolean;
	/** Runs on Bun, which has to be on the `PATH`, and not on this Node. */
	onBun?: boolean;
	/** Runs on Deno, which has to be on the `PATH`, and not on this Node. */
	onDeno?: boolean;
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
	{ name: "hono", title: "Hono", file: "server-hono.ts", env: {} },
	{ name: "elysia", title: "Elysia", file: "server-elysia.ts", env: {} },
	{
		name: "elysia-fast-jwt",
		title: "Elysia with fast-jwt",
		file: "server-elysia.ts",
		env: { TOKENS: "fast-jwt" },
		extra: true,
	},
	{
		name: "elysia-bun",
		title: "Elysia on Bun",
		file: "server-elysia.ts",
		env: {},
		extra: true,
		onBun: true,
	},
	{
		name: "elysia-bun-fast-jwt",
		title: "Elysia on Bun with fast-jwt",
		file: "server-elysia.ts",
		env: { TOKENS: "fast-jwt" },
		extra: true,
		onBun: true,
	},
	{
		name: "hono-bun",
		title: "Hono on Bun",
		file: "server-hono.ts",
		env: {},
		extra: true,
		onBun: true,
	},
	{
		name: "hono-fast-jwt",
		title: "Hono with fast-jwt",
		file: "server-hono.ts",
		env: { TOKENS: "fast-jwt" },
		extra: true,
	},
	{
		name: "hono-bun-fast-jwt",
		title: "Hono on Bun with fast-jwt",
		file: "server-hono.ts",
		env: { TOKENS: "fast-jwt" },
		extra: true,
		onBun: true,
	},
	{
		name: "bartok-bun",
		title: "Bartok on Bun, with the Bun adapter",
		file: "server.ts",
		env: { ENGINE: "plain", ADAPTER: "bun" },
		extra: true,
		onBun: true,
	},
	{
		name: "bartok-node-on-bun",
		title: "Bartok on Bun, with the Node adapter",
		file: "server.ts",
		env: { ENGINE: "plain" },
		extra: true,
		onBun: true,
	},
	{
		name: "bartok-deno",
		title: "Bartok on Deno, with the Deno adapter",
		file: "server.ts",
		env: { ENGINE: "plain", ADAPTER: "deno" },
		extra: true,
		onDeno: true,
	},
	{
		name: "bartok-node-on-deno",
		title: "Bartok on Deno, with the Node adapter",
		file: "server.ts",
		env: { ENGINE: "plain" },
		extra: true,
		onDeno: true,
	},
	{
		name: "hono-deno",
		title: "Hono on Deno",
		file: "server-hono.ts",
		env: {},
		extra: true,
		onDeno: true,
	},
	{
		name: "hono-deno-fast-jwt",
		title: "Hono on Deno with fast-jwt",
		file: "server-hono.ts",
		env: { TOKENS: "fast-jwt" },
		extra: true,
		onDeno: true,
	},
	{
		name: "bartok-uws",
		title: "Bartok on uWebSockets.js",
		file: "server.ts",
		env: { ENGINE: "plain", ADAPTER: "uws" },
		extra: true,
	},
	{
		name: "fastify-plain-json",
		title: "Fastify without response schemas",
		file: "server-fastify.ts",
		env: { RESPONSE_SCHEMAS: "off" },
		extra: true,
	},
	{
		name: "fastify-bun",
		title: "Fastify on Bun",
		file: "server-fastify.ts",
		env: {},
		extra: true,
		onBun: true,
	},
	{
		name: "fastify-bun-plain-json",
		title: "Fastify on Bun without response schemas",
		file: "server-fastify.ts",
		env: { RESPONSE_SCHEMAS: "off" },
		extra: true,
		onBun: true,
	},
];

/**
 * The servers to run: those named with `--only a,b`, or else the given
 * ones, or else all that are not extra.
 */
export function chosenVariants(fallback?: readonly string[]): Variant[] {
	const at = process.argv.indexOf("--only");
	const only = at === -1 ? fallback : process.argv[at + 1]?.split(",");
	return ALL.filter(
		(variant) => only?.includes(variant.name) ?? !variant.extra,
	);
}

/**
 * For the heading of a report: the versions of Bun and of Deno, when a
 * server runs on them.
 */
export async function bunVersion(
	variants: readonly Pick<Variant, "onBun" | "onDeno">[],
): Promise<string> {
	let versions = "";
	if (variants.some((variant) => variant.onBun)) {
		const { stdout } = await exec("bun", ["--version"]);
		versions += ` and Bun ${stdout.trim()}`;
	}
	if (variants.some((variant) => variant.onDeno)) {
		const { stdout } = await exec("deno", [
			"eval",
			"console.log(Deno.version.deno)",
		]);
		versions += ` and Deno ${stdout.trim()}`;
	}
	return versions;
}

/**
 * Starts a server and waits until it listens. It writes its targets for
 * Vegeta to the given file first.
 */
export function start(
	variant: Variant,
	targets: string,
	extra: { nodeArgs?: string[]; env?: Record<string, string> } = {},
): Promise<ChildProcess> {
	return new Promise((resolve, reject) => {
		// Deno is given every permission, and takes the flags of the engine
		// in one of its own.
		const flags = extra.nodeArgs ?? [];
		const server = spawn(
			variant.onDeno ? "deno" : variant.onBun ? "bun" : process.execPath,
			[
				...(variant.onDeno
					? ["run", "-A", ...flags.map((flag) => `--v8-flags=${flag}`)]
					: flags),
				path.join(import.meta.dirname, variant.file),
			],
			{
				env: {
					...process.env,
					// As a server that is deployed has it. Elysia looks at it,
					// and so does Bun's server.
					NODE_ENV: "production",
					...variant.env,
					...extra.env,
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

/** Stops a server that `start` gave. */
export function stop(server: ChildProcess): void {
	server.removeAllListeners("exit");
	server.kill();
}

export function median(values: number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = sorted.length >> 1;
	// Of an even number of values, what is between the two in the middle.
	return sorted.length % 2
		? sorted[middle]!
		: (sorted[middle - 1]! + sorted[middle]!) / 2;
}
