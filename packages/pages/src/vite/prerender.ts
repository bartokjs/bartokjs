import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join, relative, resolve } from "node:path";
import { normalizePath, type Plugin, type ResolvedConfig } from "vite";
import { dataPath } from "../payload.ts";
import type { PagesApi, ResolvedRoute } from "./routes.ts";

/**
 * Options of `prerender()`, which writes pages as files when the app is built.
 */
export interface PrerenderOptions {
	/**
	 * The paths of the pages, as in a URL: `/`, `/pricing`. The build writes
	 * `/pricing` as `pricing.html` and `/docs/` as `docs/index.html` into the
	 * client build, with each page's data file under `_app/data`.
	 *
	 * A function receives the app's pages, as `routes()` collected them, and
	 * returns the paths. It is called once, when the app is built. A page's
	 * `pattern` is its path in Bartok's notation (`/links/{slug}`), so a
	 * pattern without a brace is the path of a page without parameters.
	 *
	 * @example
	 * // Every page without a path parameter, and one page for each post.
	 * paths: async (routes) => [
	 *   ...routes
	 *     .map((route) => route.pattern)
	 *     .filter((pattern) => !pattern.includes("{")),
	 *   ...(await slugs()).map((slug) => `/blog/${slug}`),
	 * ],
	 */
	paths:
		| readonly string[]
		| ((
				routes: readonly ResolvedRoute[],
		  ) => readonly string[] | Promise<readonly string[]>);
	/**
	 * Writes `404.html` into the client build, for a static file host that
	 * sends that file for a path without a file. The build requests this path
	 * for it, `/404` when the option is `true`, and expects an HTML document
	 * with the status 404 or 200. A catch-all page responds at a path that no
	 * other page has.
	 *
	 * With this option, the build warns about a path of `paths` whose document
	 * is the same as this one: a client-rendered catch-all page responds with
	 * the same document, and the status 200, at a path that no page has.
	 *
	 * @default false
	 */
	notFound?: boolean | string | undefined;
	/**
	 * The command that starts the built server. It runs in the app's root after
	 * the build, and is stopped when the pages are written. Its environment has
	 * `PORT` (the port of `url`) and `BARTOK_PAGES_PRERENDER` (`"1"`). `false`
	 * starts nothing, for a server that is already running at `url`.
	 *
	 * @default `node` with the server build's entry
	 */
	command?: string | false | undefined;
	/**
	 * The URL at which the server responds once it has started.
	 *
	 * @default `http://localhost` with a free port
	 */
	url?: string | undefined;
	/**
	 * Milliseconds to wait for the server's first response.
	 *
	 * @default 30000
	 */
	timeout?: number | undefined;
}

/**
 * Writes pages as files after the app is built. Starts the built server,
 * requests each page and the page's data as a browser would, and writes the
 * responses into the client build. A static file host or `staticFiles()` serves
 * those files before the app handles the request.
 *
 * A command starts the app's own server, so that the prerendered pages come
 * from what runs in production: a runtime, or a platform's local server.
 */
export function prerender(options: PrerenderOptions): Plugin {
	const notFound =
		options.notFound === true ? "/404" : options.notFound || undefined;
	const check = (path: string) => {
		if (
			typeof path !== "string" ||
			!path.startsWith("/") ||
			/[?#]/.test(path)
		) {
			throw new TypeError(
				`prerender: ${JSON.stringify(path)} is not a valid page path: a path must begin with a slash, and have no query string and no hash`,
			);
		}
	};
	// Those of a function are checked when it is called, in the build.
	if (typeof options.paths !== "function") options.paths.forEach(check);
	if (notFound !== undefined) check(notFound);
	if (options.command === false && options.url === undefined) {
		throw new TypeError(
			"prerender: `url` is required when `command` is false, since the plugin starts no server then",
		);
	}

	let config: ResolvedConfig;
	// The entries of the server's build, for the command that nobody gave.
	let entries: string[] = [];
	// The app's pages, for a function that makes the paths of them.
	let routes: readonly ResolvedRoute[] = [];

	return {
		name: "bartok-pages:prerender",
		apply: "build",
		// After a platform's plugin has put its build together.
		enforce: "post",
		// One plugin for the builds of all environments: the server's tells
		// its entries to the hook that runs after both.
		sharedDuringBuild: true,

		api: {
			bartokPages: {
				routesResolved(all) {
					routes = all;
				},
			} satisfies PagesApi,
		},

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
				if (!client) return;
				const paths =
					typeof options.paths === "function"
						? await options.paths(routes)
						: options.paths;
				if (typeof options.paths === "function") {
					if (!Array.isArray(paths)) {
						throw new TypeError(
							"prerender: `paths` must return an array of page paths",
						);
					}
					paths.forEach(check);
				}
				if (paths.length === 0 && notFound === undefined) return;
				const root = config.root;

				// `vite build` without `--app` has the client alone. Said before
				// anything is built, so that the client build of the last time
				// is still there.
				if (!ssr && options.command === undefined) {
					throw new Error(
						"prerender: the server was not built, so there is no server to start. Run `vite build --app`, which builds the client and the server: `vite build` only builds the client",
					);
				}

				// What no other plugin has built yet, the server first: Vite
				// builds what is left only after the last hook.
				if (ssr && !ssr.isBuilt) await builder.build(ssr);
				for (const environment of Object.values(builder.environments)) {
					if (!environment.isBuilt) await builder.build(environment);
				}

				let command = options.command;
				if (command === undefined) {
					const [entry] = entries;
					// `ssr` for the checker: without it this was thrown above.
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
					const documents: { path: string; body: Uint8Array }[] = [];
					for (const path of paths) {
						const page = await ask(new URL(path, at), "text/html");
						if (typeof page === "string") {
							wrong.push(`${path}: ${page}`);
							continue;
						}
						documents.push({ path, body: page });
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
					// What a host of files sends for a path without a file. A
					// page that says 404 is right here, and so is the shell of
					// a page that the browser renders, which says 200.
					if (notFound !== undefined) {
						const page = await ask(new URL(notFound, at), "text/html", true);
						if (typeof page === "string") {
							wrong.push(`${notFound} (the not-found page): ${page}`);
						} else {
							files.push({ file: "404.html", body: page });
							// A path that no page has is answered with a 404, and
							// fails the build above, unless the catch-all page is
							// client-rendered: its document is the same at every
							// path, and says 200.
							for (const { path, body } of documents) {
								if (path === notFound || Buffer.compare(body, page) !== 0) {
									continue;
								}
								config.logger.warn(
									`prerender: ${path} has the same document as the not-found page (${notFound}). A client-rendered catch-all page responds with that document at every path that no other page has, so the path may not be a page's. Check the path, or remove it from \`paths\``,
								);
							}
						}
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
// A not-found page may say 404, and has to be a document all the same.
async function ask(
	url: URL,
	type: string,
	notFound = false,
): Promise<Uint8Array | string> {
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
	if (response.status !== 200 && !(notFound && response.status === 404)) {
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
