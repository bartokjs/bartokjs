import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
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
	 * A list of paths writes a `404.html` for each of them, in the path's
	 * folder: `/404` as `404.html`, and `/es/404` as `es/404.html`. It is for
	 * a host that sends the nearest `404.html` above a path without a file,
	 * so that a site in several languages has a file for each language's
	 * folder.
	 *
	 * With this option, the build warns about a path of `paths` whose document
	 * is the same as one of these: a client-rendered catch-all page responds
	 * with the same document, and the status 200, at a path that no page has.
	 *
	 * @example
	 * notFound: ["/404", "/en/404", "/es/404"],
	 *
	 * @default false
	 */
	notFound?: boolean | string | readonly string[] | undefined;
	/**
	 * Writes a `_redirects` file into the client build, for a static file
	 * host that reads such a file, as Cloudflare Pages and Netlify do. The
	 * file has a rewrite for each client-rendered page with a path parameter:
	 * the host sends the page's shell, with the status 200, at every path
	 * that the page matches. Without the rewrite, such a path has no file,
	 * and the host sends `404.html`, with the status 404.
	 *
	 * The build requests each page's shell with `_` as every parameter's
	 * value, and writes the shells under `_app/shells`. A page has a rewrite
	 * when its mode is `"client"`, without `data`, when the server has no
	 * data for it, and when each parameter of its pattern is a whole segment
	 * (`/links/{slug}`). A page whose pattern matches the rest of the path
	 * (`{+rest}`) has none.
	 *
	 * Each page has two lines, one for its paths and one for the same paths
	 * with a trailing slash, since a page is found at both.
	 *
	 * The content of a `_redirects` file in the app's `public` folder is
	 * kept, and the rewrites come after it. A host takes the first line that
	 * matches, so the build warns about a line of that file that matches
	 * every path of a page that it writes a rewrite for.
	 *
	 * @default false
	 */
	redirectsFile?: boolean | undefined;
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
	// The paths that are asked for a not-found page, with the file of each.
	// One path is the site's `404.html`, and each path of a list is that of
	// its own folder.
	const notFound: readonly { path: string; file: string }[] =
		typeof options.notFound === "object"
			? options.notFound.map((path) => ({
					path,
					file:
						typeof path === "string"
							? `${path.slice(1, path.lastIndexOf("/") + 1)}404.html`
							: "",
				}))
			: options.notFound
				? [
						{
							path: options.notFound === true ? "/404" : options.notFound,
							file: "404.html",
						},
					]
				: [];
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
	notFound.forEach(({ path, file }, index) => {
		check(path);
		const other = notFound.find((page, at) => at < index && page.file === file);
		if (other) {
			throw new TypeError(
				`prerender: \`notFound\` has two paths in one folder, ${other.path} and ${path}. Both would be written as ${file}. Remove one of them`,
			);
		}
	});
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
				const shells = options.redirectsFile ? shellsOf(routes) : [];
				if (
					paths.length === 0 &&
					notFound.length === 0 &&
					shells.length === 0
				) {
					return;
				}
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
					const missing: { path: string; body: Uint8Array }[] = [];
					for (const { path, file } of notFound) {
						const page = await ask(new URL(path, at), "text/html", true);
						if (typeof page === "string") {
							wrong.push(`${path} (the not-found page): ${page}`);
							continue;
						}
						files.push({ file, body: page });
						missing.push({ path, body: page });
					}
					// A path that no page has is answered with a 404, and fails
					// the build above, unless the catch-all page is
					// client-rendered: its document is the same at every path,
					// and says 200.
					for (const { path, body } of documents) {
						if (missing.some((page) => page.path === path)) continue;
						const same = missing.find(
							(page) => Buffer.compare(body, page.body) === 0,
						);
						if (!same) continue;
						config.logger.warn(
							`warning: prerender: ${path} has the same document as the not-found page (${same.path}). A client-rendered catch-all page responds with that document at every path that no other page has, so the path may not be a page's. Check the path, or remove it from \`paths\``,
						);
					}
					// The shell of each page that a rewrite is for. A page that
					// has data on the server has none: at a path that is not
					// in `paths` there is no file with its data.
					const rewrites: string[] = [];
					const rewritten: Shell[] = [];
					for (const shell of shells) {
						const data = await ask(
							new URL(dataPath(shell.path), at),
							"application/json",
						);
						if (data !== NOT_FOUND) continue;
						const page = await ask(new URL(shell.path, at), "text/html");
						if (typeof page === "string") {
							wrong.push(
								`${shell.path} (the shell of ${shell.pattern}): ${page}`,
							);
							continue;
						}
						files.push({ file: `${shell.file}.html`, body: page });
						// A page is found with a slash at its end too, and on
						// Cloudflare Pages a placeholder is one segment with no
						// slash after it. A rewrite and no redirect to the path
						// without the slash: Netlify takes the two paths for
						// one, and such a redirect never ends there.
						rewrites.push(
							`${shell.source} /${shell.file} 200`,
							`${shell.source}/ /${shell.file} 200`,
						);
						rewritten.push(shell);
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
					if (rewrites.length > 0) {
						// The app's own file is in the client build already,
						// from its `public` folder.
						const target = join(outDir, "_redirects");
						const own = await readFile(target, "utf8").catch(() => "");
						// A host takes the first line that matches, and the
						// app's lines come first.
						for (const line of own.split("\n")) {
							const [source] = line.trim().split(/\s+/);
							if (!source?.startsWith("/")) continue;
							for (const shell of rewritten) {
								if (!covers(source, shell.source)) continue;
								config.logger.warn(
									`warning: prerender: the line ${JSON.stringify(line.trim())} in the app's _redirects file matches every path of the page ${shell.pattern}. It comes before the build's rewrite for that page, so the host never uses the rewrite. Remove the line if the build's rewrite replaces it`,
								);
							}
						}
						const rules = `${rewrites.join("\n")}\n`;
						await writeFile(
							target,
							own.trim() === "" ? rules : `${own.trimEnd()}\n\n${rules}`,
						);
						config.logger.info(
							`wrote ${normalizePath(relative(root, target))}`,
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

// A page that a rewrite can be written for, before the server is asked.
interface Shell {
	/** The page's pattern. */
	pattern: string;
	/** The path that its shell is requested at: `_` for each parameter. */
	path: string;
	/** What a rewrite matches, in the notation of a `_redirects` file. */
	source: string;
	/** The shell's file in the client build, without its extension. */
	file: string;
}

// The client-rendered pages with a path parameter whose pattern a line of
// a `_redirects` file can say: every parameter a whole segment, which is a
// placeholder there, and none that matches the rest of the path. The more
// specific pattern comes first, as the app finds a page: a host takes the
// first line that matches.
function shellsOf(routes: readonly ResolvedRoute[]): Shell[] {
	const shells: (Shell & { kinds: string })[] = [];
	const taken = new Set<string>();

	for (const route of routes) {
		const { pattern } = route;
		if (route.mode !== "client" || route.data === true) continue;
		if (!pattern.includes("{") || pattern.includes("{+")) continue;

		const segments = pattern.split("/").slice(1);
		const names: string[] = [];
		let whole = true;
		const source = segments.map((segment, index) => {
			const name = /^\{([^{}]+)\}$/.exec(segment)?.[1];
			if (name === undefined) {
				if (segment.includes("{")) whole = false;
				names.push(segment);
				return literal(segment);
			}
			names.push(name);
			// A placeholder's name is letters, digits and underscores.
			return `:${/^[A-Za-z_]\w*$/.test(name) ? name : `p${index}`}`;
		});
		if (!whole) continue;

		// A name that reads as the pattern does, where that is a plain
		// path, and a number otherwise or when two patterns read alike.
		let file = `_app/shells/${names.join("/")}`;
		if (!/^[\w\-/]+$/.test(file) || taken.has(file)) {
			file = `_app/shells/${shells.length}`;
		}
		taken.add(file);

		shells.push({
			pattern,
			path: `/${segments
				.map((segment) => (segment.startsWith("{") ? "_" : literal(segment)))
				.join("/")}`,
			source: `/${source.join("/")}`,
			file,
			kinds: segments
				.map((segment) => (segment.startsWith("{") ? "1" : "0"))
				.join(""),
		});
	}

	return shells.sort((a, b) =>
		a.kinds < b.kinds ? -1 : a.kinds > b.kinds ? 1 : 0,
	);
}

// Whether a line of a `_redirects` file with this source matches every path
// that a rewrite's source matches: a placeholder there is any one segment,
// and a splat is the rest of the path.
function covers(own: string, source: string): boolean {
	const theirs = own.split("/").slice(1);
	const ours = source.split("/").slice(1);
	// With a slash at its end it is the line for the same paths.
	if (theirs.length > 1 && theirs.at(-1) === "") theirs.pop();

	for (const [index, segment] of theirs.entries()) {
		if (segment === "*") return true;
		const ourSegment = ours[index];
		if (ourSegment === undefined) return false;
		if (!segment.startsWith(":") && segment !== ourSegment) return false;
	}
	return theirs.length === ours.length;
}

// A segment of a pattern as a request's path has it: what is not ASCII is
// percent-encoded, as a browser sends it, and the rest is as it is
// written, an escape too.
function literal(segment: string): string {
	return segment.replace(/[^\x21-\x7e]+/gu, (text) => encodeURIComponent(text));
}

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
