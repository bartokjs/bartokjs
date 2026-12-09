// How the tests start what they test: a program that prints its port and
// stops when its input ends, as every entry here that is a server does.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

/** What the tests talk to. */
export interface Target {
	/** The scheme, the host and the port, without a slash at the end. */
	origin: string;
	/** `fetch`, or what stands in its place for an app without a server. */
	fetch: typeof fetch;
	stop?(): void | Promise<void>;
}

/** The path of a file beside this one. */
export const here = (file: string): string =>
	fileURLToPath(new URL(file, import.meta.url));

/** Starts a program that prints `port <number>` when it listens. */
export function spawned(
	command: string,
	args: string[],
	env?: Record<string, string>,
): Promise<Target> {
	const child = spawn(command, args, {
		stdio: ["pipe", "pipe", "inherit"],
		cwd: here("../.."),
		env: { ...process.env, ...env },
	});

	return new Promise<Target>((resolve, reject) => {
		let printed = "";
		child.stdout.on("data", (chunk: Buffer) => {
			printed += chunk.toString();
			const found = /^port (\d+)$/m.exec(printed);
			if (!found) return;

			resolve({
				origin: `http://127.0.0.1:${found[1]!}`,
				fetch,
				stop() {
					child.stdin.end();
					child.kill();
				},
			});
		});
		child.once("error", reject);
		child.once("exit", (code) => {
			reject(
				new Error(
					`${command} stopped with code ${String(code)} before it listened, having printed: ${printed}`,
				),
			);
		});
	});
}
