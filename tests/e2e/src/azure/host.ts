// Runs a function in the Azure Functions host here, with the Azure
// Functions Core Tools (`func start`): the host that runs a function on
// Azure too, with the worker for Node.js and the library that a function
// of the programming model v4 is written with (`@azure/functions`, a
// development dependency).
//
// The Core Tools are looked for on the PATH (`func`): without them the
// tests that need them are skipped. They start the worker with the `node`
// of the PATH, and know which versions of Node they take.
//
// The host is not Azure's front end: what stands in front of a function
// that is deployed is seen on Azure.
import { spawn, spawnSync } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import type { Target } from "../testbed/launch.ts";

// A function app: `host.json`, and a `package.json` whose `main` is the
// testbed's entry.
const APP = fileURLToPath(new URL("app", import.meta.url));

export function hasCoreTools(): boolean {
	const found =
		spawnSync("func", ["--version"], { stdio: "ignore" }).status === 0;
	if (!found && process.env.CI === "true") {
		throw new Error(
			"The Azure Functions Core Tools are not there to run the tests of Azure Functions with, and in CI they are not skipped",
		);
	}
	return found;
}

// The host is told its port, so one that is free is found first.
function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address() as AddressInfo;
			server.close(() => resolve(port));
		});
	});
}

/**
 * Starts the host with the testbed's function, and returns when the
 * function answers.
 *
 * @param streams Whether the function turns HTTP streams on.
 */
export async function startInFunctionsHost(streams: boolean): Promise<Target> {
	const port = await freePort();
	const origin = `http://127.0.0.1:${port}`;

	let printed = "";
	let exited: number | null | undefined;

	// In a group of its own: the host starts the worker, and both are
	// stopped together.
	const child = spawn("func", ["start", "--port", String(port)], {
		cwd: APP,
		detached: true,
		stdio: ["ignore", "pipe", "pipe"],
		env: {
			...process.env,
			// In the place of a `local.settings.json`.
			FUNCTIONS_WORKER_RUNTIME: "node",
			FUNCTIONS_CORE_TOOLS_TELEMETRY_OPTOUT: "1",
			AZURE_HTTP_STREAMS: streams ? "1" : "0",
		},
	});
	child.stdout.on("data", (chunk: Buffer) => (printed += chunk.toString()));
	child.stderr.on("data", (chunk: Buffer) => (printed += chunk.toString()));
	child.once("exit", (code) => (exited = code));

	// The host does not stop when it is asked to (SIGTERM).
	const stop = () => {
		try {
			process.kill(-child.pid!, "SIGKILL");
		} catch {
			// It was gone already.
		}
	};

	// The host listens before the worker has loaded the function, and
	// answers with a 404 of its own until then.
	const deadline = Date.now() + 120_000;
	for (;;) {
		if (exited !== undefined) {
			throw new Error(
				`The Azure Functions host stopped with code ${String(exited)} before the function answered, having printed: ${printed}`,
			);
		}

		try {
			const response = await fetch(`${origin}/build`, {
				signal: AbortSignal.timeout(2000),
			});
			await response.arrayBuffer();
			if (response.ok) break;
		} catch {
			// Not listening yet.
		}

		if (Date.now() > deadline) {
			stop();
			throw new Error(
				`The Azure Functions host did not answer in two minutes, having printed: ${printed}`,
			);
		}

		await new Promise((resolve) => setTimeout(resolve, 250));
	}

	return { origin, fetch, stop };
}
