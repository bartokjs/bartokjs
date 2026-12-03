import { readdirSync, realpathSync, statSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NO_MATCH, type NoMatch } from "../composer.ts";
import type { HeadersInit } from "../headers.ts";
import { bartok } from "../http.ts";
import type { BartokRequest } from "../request.ts";
import { BartokResponse } from "../response.ts";
import { file, type FileOptions } from "./file.ts";

/** A file that `serveStatic` is about to send. */
export interface StaticFile {
	/** Its path in the file system. */
	readonly path: string;
	/** Its size in bytes. */
	readonly size: number;
	/** When it was last changed, in milliseconds. */
	readonly lastModified: number;
}

export interface ServeStaticOptions {
	/**
	 * Whether the directory is read once, when `serveStatic` is called,
	 * and a request is answered from what was found then, without asking
	 * the file system. It is faster, and for a directory that does not
	 * change while the server runs: a file that is added or removed
	 * afterwards is not seen, and one that is changed is sent with the size
	 * it had. A directory that is not there is then an error at the start.
	 * Without it the file system is asked for every request.
	 *
	 * @default false
	 */
	prescan?: boolean;
	/**
	 * The file that is sent for a directory, or `false` for none. A
	 * directory that is asked for without a slash at its end is answered
	 * with a redirect to the path with one, so that the links of the page
	 * are read against the right path.
	 *
	 * @default "index.html"
	 */
	index?: string | false;
	/**
	 * Whether files and directories whose names start with a dot are sent.
	 *
	 * @default false
	 */
	dotfiles?: boolean;
	/**
	 * The content type of a file, where it is not what the end of its name
	 * says. Returning nothing leaves it to the name. Called for every
	 * request, and with `prescan` once for a file.
	 */
	contentType?: (file: StaticFile) => string | undefined;
	/**
	 * More headers, such as `cache-control`: the same for every file, or
	 * from a function that is given the file. The function is called for
	 * every request, and with `prescan` once for a file.
	 */
	headers?: HeadersInit | ((file: StaticFile) => HeadersInit | undefined);
}

/**
 * An app that sends the files of a directory. It has one route, for
 * everything under the place where it is used:
 *
 * ```ts
 * const app = bartok()
 * 	.use("/assets", serveStatic("public/assets"))
 * 	.use(serveStatic("public"));
 * ```
 *
 * The file system is asked for every request, so files that are added,
 * changed or removed while the server runs are seen. With `prescan` the
 * directory is read once instead, when this is called, and a request is
 * answered from what was found then: for a directory that does not change.
 * Either way a file is sent as `file()` sends one.
 *
 * Where there is no such file, the route returns `NO_MATCH`: the request
 * goes on to the next route that matches it, and to `onNoRoute`. So is a
 * path that the directory cannot have: one with an empty segment, or with a
 * segment that stands for a slash, a backslash or a NUL once it is decoded.
 * A path cannot leave the directory. A link in the directory is followed,
 * wherever it leads.
 *
 * The directory is a path, read against the directory that the program
 * runs in, or a `file:` URL.
 */
export function serveStatic(
	root: string | URL,
	options: ServeStaticOptions = {},
) {
	const directory = resolve(
		root instanceof URL || root.startsWith("file:")
			? fileURLToPath(root)
			: root,
	);
	const {
		prescan = false,
		index = "index.html",
		dotfiles = false,
		contentType,
		headers,
	} = options;

	// What `file()` is told about a file, so that it does not ask.
	const told = (
		path: string,
		stats: { size: number; mtimeMs: number },
	): FileOptions & { size: number } => {
		const found: StaticFile = {
			path,
			size: stats.size,
			lastModified: stats.mtimeMs,
		};
		return {
			size: found.size,
			lastModified: found.lastModified,
			contentType: contentType?.(found),
			headers: typeof headers === "function" ? headers(found) : headers,
		};
	};

	// A directory that was asked for without a slash at its end.
	const toSlash = (request: BartokRequest) =>
		new BartokResponse(null, {
			status: 301,
			headers: { location: `${request.path}/${request.queryString}` },
		});

	let respond: (
		rest: string,
		request: BartokRequest,
	) => BartokResponse | NoMatch | Promise<BartokResponse | NoMatch>;

	if (!prescan) {
		respond = async (rest, request) => {
			const segments = toSegments(rest, dotfiles);
			if (!segments) return NO_MATCH;
			const path = join(directory, ...segments);
			// Asked for as a directory: a file is not what was meant.
			const slash = rest.endsWith("/");

			const stats = await look(path);
			if (!stats) return NO_MATCH;
			if (stats.isFile()) {
				return slash ? NO_MATCH : file(request, path, told(path, stats));
			}
			if (!stats.isDirectory() || index === false) return NO_MATCH;

			const indexPath = join(path, index);
			const indexStats = await look(indexPath);
			if (!indexStats?.isFile()) return NO_MATCH;
			if (!slash) return toSlash(request);
			return file(request, indexPath, told(indexPath, indexStats));
		};
	} else {
		const files = scan(directory, index, dotfiles, told);
		respond = (rest, request) => {
			let key = rest;
			if (rest.includes("%")) {
				const segments = toSegments(rest, dotfiles);
				if (!segments) return NO_MATCH;
				key = segments.map((name) => `/${name}`).join("");
				if (rest.endsWith("/")) key += "/";
			}
			const found = files.get(key);
			if (!found) return NO_MATCH;
			if (found === REDIRECT) return toSlash(request);
			return file(request, found.path, found.told);
		};
	}

	return bartok().get("{+rest}", (ctx) =>
		respond(ctx.params.rest, ctx.request),
	);
}

const REDIRECT = Symbol("redirect");

interface Scanned {
	path: string;
	told: FileOptions & { size: number };
}

// What a directory has, by the rest of the path that asks for it: each
// file by its names with a slash before each, the index file of a directory
// also by the directory with a slash at its end, and such a directory
// without the slash as what is redirected. So a path that is not here in
// just this form has no file, and nothing more needs checking.
function scan(
	directory: string,
	index: string | false,
	dotfiles: boolean,
	told: (
		path: string,
		stats: { size: number; mtimeMs: number },
	) => FileOptions & { size: number },
): Map<string, Scanned | typeof REDIRECT> {
	const files = new Map<string, Scanned | typeof REDIRECT>();
	// The directories that the one being read is in, by their real paths: a
	// link to one of them would be read without end.
	const above = new Set<string>([realpathSync(directory)]);

	const read = (from: string, prefix: string) => {
		for (const name of readdirSync(from)) {
			if (!dotfiles && name.startsWith(".")) continue;
			// A name that no path can ask for.
			if (/[\\\0]/.test(name)) continue;
			const path = join(from, name);
			// Nothing for a link that leads nowhere.
			const stats = statSync(path, { throwIfNoEntry: false });
			if (!stats) continue;

			if (stats.isFile()) {
				const found: Scanned = { path, told: told(path, stats) };
				files.set(`${prefix}/${name}`, found);
				if (name === index) {
					files.set(`${prefix}/`, found);
					files.set(prefix, REDIRECT);
				}
			} else if (stats.isDirectory()) {
				const real = realpathSync(path);
				if (above.has(real)) continue;
				above.add(real);
				read(path, `${prefix}/${name}`);
				above.delete(real);
			}
		}
	};
	read(directory, "");
	return files;
}

// The names that the rest of a path has, one for each segment, or nothing
// for a path that no directory has a file for.
function toSegments(rest: string, dotfiles: boolean): string[] | undefined {
	// Empty, or with a slash at its start.
	const parts = rest.split("/");
	parts.shift();
	if (parts.length !== 0 && parts[parts.length - 1] === "") parts.pop();

	const segments: string[] = [];
	for (const part of parts) {
		let name: string;
		try {
			// The rest of a path comes as it was sent, each segment encoded.
			name = decodeURIComponent(part);
		} catch {
			return undefined;
		}
		if (
			name === "" ||
			name === "." ||
			name === ".." ||
			// What would be read as more than one name, or cut the name short.
			/[/\\\0]/.test(name) ||
			(!dotfiles && name.startsWith("."))
		) {
			return undefined;
		}
		segments.push(name);
	}
	return segments;
}

// What the file system says about a path, or nothing when it has no such
// path. Another failure, such as a file that may not be read, is an error.
async function look(path: string) {
	try {
		return await stat(path);
	} catch (error) {
		const code = (error as { code?: string }).code;
		if (code === "ENOENT" || code === "ENOTDIR" || code === "ENAMETOOLONG") {
			return undefined;
		}
		throw error;
	}
}
