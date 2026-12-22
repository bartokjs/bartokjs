// Runs a service of Fastly Compute here: it is bundled, compiled as one for
// the platform is, with the compiler of `@fastly/js-compute`, and run in
// Viceroy, the platform's local server.
//
// The compiler is a development dependency. Viceroy is not to be had from
// npm: it is looked for on the PATH, and where the Fastly CLI keeps the one
// that it downloads for `fastly compute serve`. The environment variable
// `BARTOK_TEST_FASTLY` names another, as JSON: `{ "viceroy": "<the path of
// the binary>" }`, and with `"compiler"` another compiler (the path of
// `dist/cli/js-compute-runtime-cli.js`). Without a Viceroy the tests that
// need one are skipped.
//
// Viceroy is not Fastly's edge: what stands in front of a service that is
// deployed is not here.
import { execFile, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { bundle } from "../bundle.ts";

export interface FastlyTools {
	viceroy: string;
	compiler: string;
}

/** The tools, or `undefined` where there is no Viceroy. */
export function fastlyTools(): FastlyTools | undefined {
	const named = process.env.BARTOK_TEST_FASTLY
		? (JSON.parse(process.env.BARTOK_TEST_FASTLY) as Partial<FastlyTools>)
		: {};

	const viceroy = named.viceroy ?? findViceroy();
	if (viceroy === undefined) {
		if (process.env.CI === "true") {
			throw new Error(
				"Viceroy is not there to run the tests of Fastly Compute with, and in CI they are not skipped",
			);
		}
		return undefined;
	}

	// By its place among this package's dependencies: the compiler's
	// package does not let its files be asked for by name.
	const compiler =
		named.compiler ??
		fileURLToPath(
			new URL(
				"../../node_modules/@fastly/js-compute/dist/cli/js-compute-runtime-cli.js",
				import.meta.url,
			),
		);

	return { viceroy, compiler };
}

function findViceroy(): string | undefined {
	if (spawnSync("viceroy", ["--version"]).status === 0) return "viceroy";

	// Where the Fastly CLI keeps its own.
	const kept =
		process.platform === "darwin"
			? join(homedir(), "Library/Application Support/fastly/viceroy")
			: process.platform === "win32"
				? join(process.env.APPDATA ?? homedir(), "fastly/viceroy.exe")
				: join(
						process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"),
						"fastly/viceroy",
					);

	return existsSync(kept) ? kept : undefined;
}

export interface RunningService {
	origin: string;
	port: number;
	/** What the service and Viceroy printed since the last call. */
	printed(): string;
	stop(): void;
}

/** Compiles the service whose entry is the file at `input`, and runs it. */
export async function startInViceroy(
	input: string,
	tools: FastlyTools,
	/** The servers that the service may ask, each by its name, as URLs. */
	backends: Record<string, string> = {},
): Promise<RunningService> {
	const dir = mkdtempSync(join(tmpdir(), "bartok-fastly-"));

	// What `fastly.toml` says of the local server.
	writeFileSync(
		join(dir, "fastly.toml"),
		Object.entries(backends)
			.map(
				([name, url]) =>
					`[local_server.backends.${name}]\nurl = ${JSON.stringify(url)}\n`,
			)
			.join("\n"),
	);

	writeFileSync(
		join(dir, "service.js"),
		await bundle(input, { conditions: ["fastly"] }),
	);

	await promisify(execFile)(process.execPath, [
		tools.compiler,
		join(dir, "service.js"),
		join(dir, "service.wasm"),
	]);

	const port = await new Promise<number>((resolve) => {
		const probe = createServer().listen(0, "127.0.0.1", () => {
			const free = (probe.address() as { port: number }).port;
			probe.close(() => resolve(free));
		});
	});
	const origin = `http://127.0.0.1:${String(port)}`;

	let output = "";
	const viceroy = spawn(
		tools.viceroy,
		[
			"serve",
			join(dir, "service.wasm"),
			"--config",
			join(dir, "fastly.toml"),
			"--addr",
			`127.0.0.1:${String(port)}`,
			"--log-stdout",
			"--log-stderr",
		],
		{ stdio: ["ignore", "pipe", "pipe"] },
	);
	viceroy.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
	viceroy.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));

	let exited = false;
	viceroy.once("exit", () => (exited = true));

	const stop = () => {
		viceroy.kill();
		rmSync(dir, { recursive: true });
	};

	// Viceroy compiles the module before it listens: a second on a fast
	// machine, and more than ten on a busy one with few cores.
	for (let tries = 0; ; tries++) {
		try {
			await (await fetch(origin)).arrayBuffer();
			break;
		} catch (error) {
			if (exited || tries === 600) {
				stop();
				throw new Error(`Viceroy does not answer. It printed: ${output}`, {
					cause: error,
				});
			}
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	}

	return {
		origin,
		port,
		printed() {
			const all = output;
			output = "";
			return all;
		},
		stop,
	};
}
