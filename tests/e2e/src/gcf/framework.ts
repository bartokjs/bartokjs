// Runs a function in Google's Functions Framework for Node.js, the program
// that runs one on Cloud Run functions too: an app of Express that reads
// the body of every request before it calls the function.
//
// The framework is the runtime and not the platform: in front of a function
// that is deployed stands Google's front end, which is seen on Google Cloud.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createServer, type AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import type { Target } from "../testbed/launch.ts";

// The program that the package's `functions-framework` command is, which
// the package does not export: it is beside what it does export.
const MAIN = join(
	dirname(
		createRequire(import.meta.url).resolve("@google-cloud/functions-framework"),
	),
	"main.js",
);

// The framework says the port that it was told, so one that is free is
// found first.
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
 * Starts the framework with the function that a file registers under a
 * name.
 */
export async function startInFramework(
	source: string,
	target: string,
): Promise<Target> {
	const port = await freePort();
	const child = spawn(
		"node",
		[MAIN, `--source=${source}`, `--target=${target}`, `--port=${port}`],
		{
			stdio: ["ignore", "pipe", "inherit"],
			// What says that it listens is printed outside production alone.
			env: { ...process.env, NODE_ENV: "development" },
		},
	);

	return new Promise<Target>((resolve, reject) => {
		let printed = "";
		child.stdout.on("data", (chunk: Buffer) => {
			printed += chunk.toString();
			if (!/^URL: /m.test(printed)) return;

			resolve({
				origin: `http://127.0.0.1:${port}`,
				fetch,
				stop: () => void child.kill(),
			});
		});
		child.once("error", reject);
		child.once("exit", (code) => {
			reject(
				new Error(
					`The Functions Framework stopped with code ${String(code)} before it listened, having printed: ${printed}`,
				),
			);
		});
	});
}
