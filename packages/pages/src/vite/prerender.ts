import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join, relative, resolve } from "node:path";
import { normalizePath, type Plugin, type ResolvedConfig } from "vite";
import { dataPath } from "../payload.ts";

/** Which pages are written as files when the app is built, and how. */
export interface PrerenderOptions {
	/**
	 * The paths of the pages, each as it is in an address: `/`, `/pricing`.
	 * `/pricing` is written as `pricing.html` and `/docs/` as
	 * `docs/index.html`, into the client's build, each with its data beside
	 * the data of the other pages.
	 */
	paths: readonly string[];
	/**
	 * The command that starts what was built, run in the root of the app
	 * when the build is over and stopped when the pages are written. It is
	 * given `PORT` (the port of `url`) and `BARTOK_PAGES_PRERENDER` (`"1"`)
	 * in its environment. `false` for a server that is running already, at
	 * `url`.
	 *
	 * @default `node` with the entry of the server's build
	 */
	command?: string | false | undefined;
	/**
	 * Where the server answers once it has started.
	 *
	 * @default `http://localhost` with a port that is free
	 */
	url?: string | undefined;
	/**
	 * How long to wait for the server's first answer, in milliseconds.
	 *
	 * @default 30000
	 */
	timeout?: number | undefined;
}

/**
 * Writes pages as files when the app has been built: starts what was built,
 * asks it for each page and for the page's data as a browser would, and
 * puts the answers into the client's build, where a host of files or
 * `serveStatic()` finds them before the app is asked.
 *
 * The server is the app's own, started by a command, so that it is what
 * runs in production: a runtime, or a platform's local server.
 */
export function prerender(options: PrerenderOptions): Plugin {
	for (const path of options.paths) {
		if (!path.startsWith("/") || /[?#]/.test(path)) {
			throw new TypeError(
				`prerender: ${JSON.stringify(path)} is not a valid page path: a path must begin with a slash, and have no query string and no hash`,
			);
		}
	}
	if (options.command === false && options.url === undefined) {
		throw new TypeError(
			"prerender: `url` is required when `command` is false, since the plugin starts no server then",
		);
	}

	let config: ResolvedConfig;
	// The entries of the server's build, for the command that nobody gave.
	let entries: string[] = [];

	return {
		name: "bartok-pages:prerender",
		apply: "build",
		// After a platform's plugin has put its build together.
		enforce: "post",
		// One plugin for the builds of all environments: the server's tells
		// its entries to the hook that runs after both.
		sharedDuringBuild: true,

		configResolved(resolved) {
			config = resolved;
		},

		writeBundle(_, bundle) {
			if (this.environment.name !== "ssr") return;
			entries = Object.values(bundle)
				.filter((chunk) => chunk.type === "chunk" && chunk.isEntry)
				.map((chunk) => chunk.fileName);
		},

		buildApp: {
			order: "post",
			async handler(builder) {
				const { client, ssr } = builder.environments;
				if (!client || options.paths.length === 0) return;
				const root = config.root;

				// What no other plugin has built yet, the server first: Vite
				// builds what is left only after the last hook.
				if (ssr && !ssr.isBuilt) await builder.build(ssr);
				for (const environment of Object.values(builder.environments)) {
					if (!environment.isBuilt) await builder.build(environment);
				}

				let command = options.command;
				if (command === undefined) {
					const [entry] = entries;
					if (!ssr || entry === undefined || entries.length > 1) {
						throw new Error(
							`prerender: the server's build has ${entries.length} entries, so the plugin cannot tell which one to run with node: set prerender.command to the command that starts the server`,
						);
					}
					const file = normalizePath(
						relative(root, resolve(root, ssr.config.build.outDir, entry)),
					);
					command = `node ${/\s/.test(file) ? JSON.stringify(file) : file}`;
				}

				const url = new URL(
					options.url ?? `http://localhost:${await freePort()}`,
				);

				const output: Buffer[] = [];
				let child: ChildProcess | undefined;
				if (command !== false) {
					child = spawn(command, {
						cwd: root,
						shell: true,
						// A group of its own, so that what the shell started is
						// stopped with it.
						detached: process.platform !== "win32",
						stdio: ["ignore", "pipe", "pipe"],
						env: {
							...process.env,
							...(url.port !== "" && { PORT: url.port }),
							BARTOK_PAGES_PRERENDER: "1",
						},
					});
					child.stdout!.on("data", (chunk: Buffer) => output.push(chunk));
					child.stderr!.on("data", (chunk: Buffer) => output.push(chunk));
				}
				const kill = () => {
					if (child) signal(child, "SIGKILL");
				};
				process.once("exit", kill);

				const said = () => {
					const text = Buffer.concat(output).toString().trim();
					return text === ""
						? ""
						: `\nWhat ${JSON.stringify(command)} wrote:\n${text}`;
				};

				try {
					const at = await ready(url, child, options.timeout ?? 30_000).catch(
						(error: unknown) => {
							throw new Error(
								`prerender: ${(error as Error).message}${
									options.command === undefined
										? `. The server was started with ${JSON.stringify(command)}. If that is not the right command, set prerender.command`
										: ""
								}${said()}`,
							);
						},
					);

					// All of them first: the server may send the files of
					// the folder that they are written into.
					const files: { file: string; body: Uint8Array }[] = [];
					const wrong: string[] = [];
					for (const path of options.paths) {
						const page = await ask(new URL(path, at), "text/html");
						if (typeof page === "string") {
							wrong.push(`${path}: ${page}`);
							continue;
						}
						files.push({
							file:
								path === "/"
									? "index.html"
									: path.endsWith("/")
										? `${path.slice(1)}index.html`
										: `${path.slice(1)}.html`,
							body: page,
						});

						// A page with nothing of the server's has no data there,
						// and no browser asks for it.
						const address = dataPath(path);
						const data = await ask(new URL(address, at), "application/json");
						if (data === NOT_FOUND) continue;
						if (typeof data === "string") {
							wrong.push(`${address} (the data of ${path}): ${data}`);
							continue;
						}
						files.push({ file: address.slice(1), body: data });
					}
					if (wrong.length > 0) {
						throw new Error(
							`prerender: the server did not answer with a page for\n${wrong
								.map((line) => `  ${line}`)
								.join("\n")}${said()}`,
						);
					}

					const outDir = resolve(root, client.config.build.outDir);
					for (const { file, body } of files) {
						const target = join(outDir, decodeURI(file));
						await mkdir(dirname(target), { recursive: true });
						await writeFile(target, body);
						config.logger.info(
							`prerendered ${normalizePath(relative(root, target))}`,
						);
					}
				} finally {
					process.off("exit", kill);
					if (child) await stop(child);
				}
			},
		},
	};
}

const NOT_FOUND = "status 404";

// The body of a page or of its data, or what was wrong with the answer.
async function ask(url: URL, type: string): Promise<Uint8Array | string> {
	let response: Response;
	try {
		response = await fetch(url, {
			headers: { accept: type },
			redirect: "manual",
		});
	} catch (error) {
		return `no answer (${(error as Error).message})`;
	}
	const body = new Uint8Array(await response.arrayBuffer());
	if (response.status !== 200) {
		const to = response.headers.get("location");
		return response.status === 404
			? NOT_FOUND
			: `status ${response.status}${to === null ? "" : `, to ${to}`}`;
	}
	const said = response.headers.get("content-type") ?? "nothing";
	return said.startsWith(type) ? body : `the content type is ${said}`;
}

// Waits for any answer at all: the server is there. Gives back where it
// answered, which is asked from then on.
//
// For `localhost` that may be one of its two addresses. A server that is
// told `localhost` listens at one of them, and `fetch()` does not ask both
// everywhere: on Linux with no IPv6 address but the loopback's (a
// container, a runner of CI), Vite's servers listen at `::1` and `fetch()`
// asks `127.0.0.1` alone.
async function ready(
	url: URL,
	child: ChildProcess | undefined,
	timeout: number,
): Promise<URL> {
	const places = [url];
	if (url.hostname === "localhost") {
		for (const host of ["127.0.0.1", "[::1]"]) {
			const place = new URL(url);
			place.hostname = host;
			places.push(place);
		}
	}

	const until = Date.now() + timeout;
	for (;;) {
		if (child && (child.exitCode !== null || child.signalCode !== null)) {
			throw new Error(
				`the server stopped before it answered (${
					child.signalCode ?? `exit code ${child.exitCode}`
				})`,
			);
		}
		for (const place of places) {
			try {
				const response = await fetch(place, {
					redirect: "manual",
					signal: AbortSignal.timeout(Math.max(timeout, 1000)),
				});
				await response.body?.cancel();
				return place;
			} catch {
				// Not there, or not yet.
			}
		}
		if (Date.now() > until) {
			throw new Error(
				`nothing answered at ${url.href} within ${timeout / 1000} seconds`,
			);
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

async function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(0, () => {
			const { port } = server.address() as { port: number };
			server.close(() => resolve(port));
		});
	});
}

// The process and what it started: its group, or its tree on Windows.
function signal(child: ChildProcess, name: "SIGTERM" | "SIGKILL"): void {
	if (child.pid === undefined) return;
	if (process.platform === "win32") {
		spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
			stdio: "ignore",
		});
		return;
	}
	try {
		process.kill(-child.pid, name);
	} catch {
		child.kill(name);
	}
}

async function stop(child: ChildProcess): Promise<void> {
	if (child.exitCode !== null || child.signalCode !== null) return;
	await new Promise<void>((resolve) => {
		// A server that waits for its connections is not waited for.
		const timer = setTimeout(() => signal(child, "SIGKILL"), 5000);
		child.once("exit", () => {
			clearTimeout(timer);
			resolve();
		});
		signal(child, "SIGTERM");
	});
}
