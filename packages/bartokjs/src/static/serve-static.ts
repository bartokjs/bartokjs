import { createHash } from "node:crypto";
import {
	closeSync,
	openSync,
	readdirSync,
	readSync,
	realpathSync,
	statSync,
} from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { NO_MATCH, type NoMatch } from "../composer.ts";
import type { HeadersInit } from "../headers.ts";
import { bartok, meta } from "../http.ts";
import type { BartokRequest } from "../request.ts";
import { BartokResponse } from "../response.ts";
import { trailingSlashPolicy } from "../trailing-slash.ts";
import { contentTypeOf, file, type FileOptions } from "./file.ts";

/** A file that `serveStatic()` is about to send. */
export interface StaticFile {
	/** The file's path in the file system. */
	readonly path: string;
	/** The file's size in bytes. */
	readonly size: number;
	/**
	 * The time of the file's last change, in milliseconds since the epoch.
	 * `undefined` for a manifest's file that has an entity tag instead.
	 */
	readonly lastModified: number | undefined;
	/** The file's entity tag, if the manifest has one. */
	readonly etag: string | undefined;
}

/**
 * A directory's files, as `scanStatic()` lists them. A build can serialize
 * the manifest as JSON, and the app passes it to `serveStatic()` at run
 * time.
 */
export interface StaticManifest {
	/** The manifest format's version, which is 1. */
	readonly version: number;
	/**
	 * The files, each by its path relative to the directory, with a leading
	 * slash and slashes between the segments, such as `/css/site.css`.
	 */
	readonly files: Readonly<Record<string, StaticManifestFile>>;
}

export interface StaticManifestFile {
	/** The size in bytes. */
	readonly size: number;
	/** The entity tag, with its quotes. */
	readonly etag?: string;
	/**
	 * The time of the file's last change, in milliseconds since the epoch.
	 */
	readonly lastModified?: number;
}

export interface ScanStaticOptions {
	/**
	 * Whether the manifest includes files and directories whose names start
	 * with a dot.
	 *
	 * @default false
	 */
	dotfiles?: boolean;
	/**
	 * Whether each file is read, and gets an entity tag that is a hash of its
	 * content. The tag stays the same when the file is built again
	 * unchanged, even on another machine. With `false`, a file has the time
	 * of its last change instead, and its tag is created from that time and
	 * the size.
	 *
	 * @default true
	 */
	hash?: boolean;
}

/** An encoding of a precompressed file. */
export type StaticEncoding = "br" | "gzip" | "zstd";

// The end of the name of a file that was compressed with each.
const ENDS: Record<StaticEncoding, string> = {
	br: ".br",
	gzip: ".gz",
	zstd: ".zst",
};

export interface ServeStaticOptions {
	/**
	 * Whether the directory is read once, when `serveStatic()` is called.
	 * Requests are then handled from that list, without querying the file
	 * system. This is faster, and is meant for a directory that does not
	 * change while the server runs. A file that is added or removed
	 * afterwards is not seen, and a changed file is sent with the size that
	 * it had. With `prescan`, a missing directory is an error at startup. By
	 * default, the file system is queried on every request.
	 *
	 * @default false
	 */
	prescan?: boolean;
	/**
	 * The directory's manifest, as `scanStatic()` created it earlier, such as
	 * when the app was built. Requests are handled from it, and the directory
	 * is not read at startup. With a manifest, `prescan` and `dotfiles` are
	 * ignored. A file that is not in the manifest is not sent.
	 */
	manifest?: StaticManifest;
	/**
	 * The file that is sent for a directory, or `false` to disable index
	 * files. A request for a directory without a trailing slash is
	 * redirected to the path with one, so that the page's relative links
	 * resolve against the right path. For a rewritten request, the redirect
	 * goes to the path that the client sent (`originalPath`), and that
	 * path's trailing slash is the one that counts.
	 *
	 * An index file whose name starts with a dot is treated as any other
	 * dotfile, and is only sent with `dotfiles`.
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
	 * Whether a precompressed copy of a file is sent to a client that accepts
	 * its encoding. For `/app.js`, that is the file `/app.js.br` or
	 * `/app.js.gz` next to it, with `Content-Encoding` and
	 * `Vary: Accept-Encoding`. A build writes these files. `serveStatic()`
	 * does not compress anything, and does not check that a copy matches its
	 * original.
	 *
	 * `true` means `["br", "gzip"]`. A list names the encodings in the order
	 * of preference: `"br"` (`.br`), `"gzip"` (`.gz`), and `"zstd"`
	 * (`.zst`). The encodings that the client accepts are read from its
	 * `Accept-Encoding`, and among those the list's order decides, not the
	 * client's.
	 *
	 * The precompressed copies are found when the directory is read, so
	 * `precompressed` requires `prescan` or a `manifest`. `serveStatic()`
	 * throws without one of them.
	 *
	 * @default false
	 */
	precompressed?: boolean | readonly StaticEncoding[];
	/**
	 * Returns a file's content type, for a type that its extension does not
	 * give. Returning `undefined` leaves the type to the extension. Called on
	 * every request, or, with `prescan` or a manifest, once for each file.
	 */
	contentType?: (file: StaticFile) => string | undefined;
	/**
	 * Additional response headers, such as `cache-control`, either the same
	 * for every file, or returned by a function that receives the file. The
	 * function is called on every request, or, with `prescan` or a manifest,
	 * once for each file.
	 */
	headers?: HeadersInit | ((file: StaticFile) => HeadersInit | undefined);
	/**
	 * Whether an HTML file is also served at its path without `.html`, such
	 * as `pricing.html` at `/pricing`. The path with `.html` still works. If
	 * a directory of the same name has an index file, `/pricing` is the file
	 * and `/pricing/` is the directory's index. A file that is named
	 * `pricing`, without `.html`, takes precedence over `pricing.html`.
	 *
	 * Without `prescan` or a manifest, a path that has no file costs one
	 * more call to the file system.
	 *
	 * @default false
	 */
	cleanUrls?: boolean;
	/**
	 * Files that get routes of their own, each at its fixed path, in
	 * addition to the single route for every path: all files (`true`), or
	 * the files that a function selects. The function is called once for
	 * each file. A fixed path wins over a pattern, so such a file is sent
	 * even where an app's route with a parameter matches its path, or where
	 * a route with the same path is added later. Use it for the files whose
	 * paths the app's own routes also match, such as pages that a build
	 * wrote. Leave a directory of many files to the single route: finding a
	 * route takes the same time with thousands of these routes, but each one
	 * adds to the startup time and to the memory.
	 *
	 * `exact` requires `prescan` or a `manifest`. `serveStatic()` throws
	 * without one of them.
	 *
	 * @default false
	 */
	exact?: boolean | ((file: StaticFile) => boolean);
}

/**
 * Creates an app that serves the files of a directory. The app has a single
 * route for every path under its mount point, and with `exact`, one more
 * route for each selected file:
 *
 * ```ts
 * const app = bartok()
 * 	.use("/assets", serveStatic("public/assets"))
 * 	.use(serveStatic("public"));
 * ```
 *
 * By default, the file system is queried on every request, so files that
 * are added, changed, or removed while the server runs are seen. With
 * `prescan`, the directory is read once instead, when `serveStatic()` is
 * called, and requests are handled from that list. That is meant for a
 * directory that does not change. With `manifest`, the directory is not
 * read at all, and the manifest that `scanStatic()` created earlier is
 * used. In every case, a file is sent as `file()` sends it.
 *
 * When there is no file for a path, the route returns `NO_MATCH`. The
 * request then continues to the next route that matches it, and to
 * `onNoRoute`. A path that cannot name a file in the directory also gets
 * `NO_MATCH`: a path with an empty segment, or with a segment that contains
 * a slash, a backslash, or a NUL once it is decoded. On Windows, so does a
 * name that Windows reads as a different name: a name with a colon, a name
 * that ends with a dot or a space, a device name, or a file's short name
 * (`GITIGN~1`). A path cannot leave the directory. A symbolic link in the
 * directory is followed, wherever it points.
 *
 * The directory is a path, which is resolved against the program's working
 * directory, or a `file:` URL.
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
		manifest,
		index = "index.html",
		dotfiles = false,
		contentType,
		headers,
		cleanUrls = false,
		exact = false,
	} = options;

	const encodings: readonly StaticEncoding[] =
		options.precompressed === true
			? ["br", "gzip"]
			: options.precompressed || [];
	if (encodings.length !== 0 && !prescan && !manifest) {
		throw new Error(
			"serveStatic: `precompressed` requires `prescan` or a `manifest`: the precompressed files are found when the directory is scanned",
		);
	}

	if (exact !== false && !prescan && !manifest) {
		throw new Error(
			"serveStatic: `exact` requires `prescan` or a `manifest`: a file can only be a route of its own if the files are known at startup",
		);
	}

	// What `file()` is told about a file, so that it does not ask.
	const told = (found: StaticFile): FileOptions & { size: number } => ({
		size: found.size,
		lastModified: found.lastModified,
		etag: found.etag,
		contentType: contentType?.(found),
		headers: typeof headers === "function" ? headers(found) : headers,
	});

	// A directory that was asked for without a slash at its end. The path
	// that came is the one that the browser has, and reads the links of the
	// page against: for a request that was rewritten, the path that it has
	// now is where the files are for the app, and nothing that a client is
	// to be sent to.
	const toSlash = (request: BartokRequest) =>
		new BartokResponse(null, {
			status: 301,
			headers: { location: `${request.originalPath}/${request.queryString}` },
		});

	// Whether a request that was rewritten came with the slash that its path
	// lacks now: `/manual/`, rewritten to a directory without one. The
	// browser has its slash, so the index file is sent: a redirect would be
	// to the path that came with one slash more, again and again.
	const cameWithSlash = (request: BartokRequest) =>
		request.originalPath !== request.path && request.originalPath.endsWith("/");

	let respond: (
		rest: string,
		request: BartokRequest,
	) => BartokResponse | NoMatch | Promise<BartokResponse | NoMatch>;
	// The paths that are routes of their own, and what answers one.
	const fixed: string[] = [];
	let byKey: (
		key: string,
		request: BartokRequest,
	) => BartokResponse | NoMatch = () => NO_MATCH;

	if (!prescan && !manifest) {
		respond = async (rest, request) => {
			const segments = toSegments(rest, dotfiles);
			if (!segments) return NO_MATCH;
			if (
				WINDOWS &&
				segments.some((name) => SHORT_NAME.test(name)) &&
				!(await listed(directory, segments, cleanUrls))
			) {
				return NO_MATCH;
			}
			const path = join(directory, ...segments);
			// Asked for as a directory: a file is not what was meant.
			const slash = rest.endsWith("/");

			const stats = await look(path);
			if (stats?.isFile()) {
				if (slash) return NO_MATCH;
				return file(
					request,
					path,
					told({
						path,
						size: stats.size,
						lastModified: stats.mtimeMs,
						etag: undefined,
					}),
				);
			}
			if (cleanUrls && !slash && segments.length > 0) {
				// The page of that name, before a directory of that name.
				const htmlPath = `${path}.html`;
				const htmlStats = await look(htmlPath);
				if (htmlStats?.isFile()) {
					return file(
						request,
						htmlPath,
						told({
							path: htmlPath,
							size: htmlStats.size,
							lastModified: htmlStats.mtimeMs,
							etag: undefined,
						}),
					);
				}
			}
			if (!stats) return NO_MATCH;
			if (!stats.isDirectory() || index === false) return NO_MATCH;
			// As where the directory is read at the start, which leaves such
			// a file out.
			if (!dotfiles && index.startsWith(".")) return NO_MATCH;

			const indexPath = join(path, index);
			const indexStats = await look(indexPath);
			if (!indexStats?.isFile()) return NO_MATCH;
			if (!slash && !cameWithSlash(request)) return toSlash(request);
			return file(
				request,
				indexPath,
				told({
					path: indexPath,
					size: indexStats.size,
					lastModified: indexStats.mtimeMs,
					etag: undefined,
				}),
			);
		};
	} else {
		const known = manifest ?? scanStatic(directory, { dotfiles, hash: false });
		if (known.version !== 1) {
			throw new Error(
				`serveStatic: unsupported manifest version ${known.version}. This version of Bartok reads version 1`,
			);
		}

		// By the rest of the path that asks for it: each file, the index
		// file of a directory also by the directory with a slash at its end,
		// and such a directory without the slash as what is redirected. So a
		// path that is not here in just this form has no file, and nothing
		// more needs checking.
		const files = new Map<string, Known | typeof REDIRECT>();
		const indexEnd = index === false ? undefined : `/${index}`;
		const own = new Set<Known>();
		for (const [key, entry] of Object.entries(known.files)) {
			const path = join(directory, key);
			const said: StaticFile = {
				path,
				size: entry.size,
				lastModified: entry.lastModified,
				etag: entry.etag,
			};
			const found: Known = { path, told: told(said), encoded: undefined };
			files.set(key, found);
			if (exact === true || (exact !== false && exact(said))) own.add(found);

			for (const encoding of encodings) {
				const other = known.files[key + ENDS[encoding]];
				if (!other) continue;
				// The same file in another form: what is said of the file is
				// said of it, but for its size and for what tells a copy of
				// it from one of the other.
				(found.encoded ??= []).push({
					encoding,
					path: path + ENDS[encoding],
					told: {
						size: other.size,
						lastModified: other.lastModified,
						etag: other.etag,
						contentType: found.told.contentType ?? contentTypeOf(path),
						headers: withHeaders(found.told.headers, [
							["content-encoding", encoding],
							["vary", "accept-encoding"],
						]),
					},
				});
			}

			if (found.encoded) {
				// Which of them is sent hangs on the request: something that
				// keeps answers has to know.
				found.told.headers = withHeaders(found.told.headers, [
					["vary", "accept-encoding"],
				]);
			}
			if (indexEnd !== undefined && key.endsWith(indexEnd)) {
				const above = key.slice(0, -indexEnd.length);
				files.set(`${above}/`, found);
				// But where a page of that name is sent for the path.
				if (!files.has(above)) files.set(above, REDIRECT);
			} else if (cleanUrls && key.endsWith(".html")) {
				// Not where a file has that very name.
				const without = key.slice(0, -".html".length);
				if (!(without in known.files)) files.set(without, found);
			}
		}

		for (const [key, found] of files) {
			const sent = found === REDIRECT ? files.get(`${key}/`) : found;
			// A name with a brace would be read as a parameter of a pattern:
			// such a file is left to the one route.
			if (own.has(sent as Known) && !/[{}]/.test(key)) fixed.push(key);
		}

		respond = (rest, request) => {
			let key = rest;
			if (rest.includes("%")) {
				// Whether a name with a dot at its start is sent was said
				// when the directory was read.
				const segments = toSegments(rest, true);
				if (!segments) return NO_MATCH;
				key = segments.map((name) => `/${name}`).join("");
				if (rest.endsWith("/")) key += "/";
			}
			return byKey(key, request);
		};

		byKey = (key, request) => {
			let found = files.get(key);
			if (found === REDIRECT) {
				if (!cameWithSlash(request)) return toSlash(request);
				// The index file, which is there under the path with a slash.
				found = files.get(`${key}/`) as Known | undefined;
			}
			if (!found) return NO_MATCH;

			if (found.encoded) {
				const taken = request.headers.get("accept-encoding");
				const other = taken && firstTaken(found.encoded, taken);
				if (other) {
					const response = file(request, other.path, other.told);
					// A copy that is still good is not sent, so nothing is
					// encoded.
					if (response.status === 304) {
						response.headers.delete("content-encoding");
					}
					return response;
				}
			}

			return file(request, found.path, found.told);
		};
	}

	const all = bartok().get("{+rest}", (ctx) =>
		respond(ctx.params.rest, ctx.request),
	);
	if (fixed.length === 0) return all;

	// A route for each such path, written as an address has it. A pattern
	// has no slash at its end and matches a path with one too, so a
	// directory and its index file are one route, and the path that came
	// says which of the two is asked for. The app's type says the one
	// route alone: a path of these is in no type.
	let app = all as unknown as WithGet;
	// `trailingSlash()` would send `/docs/` to `/docs`, and this back again.
	const slashIsOurs = meta(trailingSlashPolicy, "ignore");
	const bases = new Set(fixed.map((key) => key.replace(/\/$/, "")));
	for (const base of bases) {
		const pattern = base.split("/").map(encodeURIComponent).join("/") || "/";
		app = app.get(pattern, slashIsOurs, (ctx) =>
			byKey(ctx.request.path.endsWith("/") ? `${base}/` : base, ctx.request),
		);
	}
	return app as unknown as typeof all;
}

interface WithGet {
	get(
		pattern: string,
		hooks: ReturnType<typeof meta>,
		handler: (ctx: { request: BartokRequest }) => BartokResponse | NoMatch,
	): WithGet;
}

const REDIRECT = Symbol("redirect");

interface Known {
	path: string;
	told: FileOptions & { size: number };
	/** The file's precompressed copies, in the order of preference. */
	encoded: Encoded[] | undefined;
}

interface Encoded {
	encoding: StaticEncoding;
	path: string;
	told: FileOptions & { size: number };
}

// Headers with more after them.
function withHeaders(
	init: HeadersInit | undefined,
	more: [string, string][],
): [string, string][] {
	const all: [string, string][] = [];
	if (init) {
		if (Symbol.iterator in init) {
			for (const [name, value] of init) all.push([name, value]);
		} else {
			for (const name in init) all.push([name, init[name]!]);
		}
	}

	all.push(...more);
	return all;
}

// The first of the forms of a file that an `Accept-Encoding` takes: one
// that it names, or that its `*` stands for, with a weight that is not 0.
function firstTaken(encoded: Encoded[], header: string): Encoded | undefined {
	let any = false;
	const named = new Map<string, boolean>();
	for (const part of header.split(",")) {
		const [name, ...parameters] = part.split(";");
		const coding = name!.trim().toLowerCase();
		if (coding === "") continue;

		let taken = true;
		for (const parameter of parameters) {
			const [key, value] = parameter.split("=");
			if (key!.trim().toLowerCase() === "q") {
				// Not a number is not a weight: the encoding is not taken.
				taken = Number(value?.trim() || "x") > 0;
			}
		}

		if (coding === "*") any = taken;
		else named.set(coding, taken);
	}

	for (const one of encoded) {
		if (named.get(one.encoding) ?? any) return one;
	}

	return undefined;
}

/**
 * Reads a directory and returns a manifest of its files. An app's build
 * script serializes the manifest as JSON, and the app passes it to
 * `serveStatic()` at run time, so that the directory is not read then.
 *
 * ```ts
 * const manifest = scanStatic("dist/client");
 * writeFileSync("dist/static.json", JSON.stringify(manifest));
 * ```
 *
 * By default, each file is read, and gets an entity tag that is a hash of
 * its content. With `hash: false`, the files are not read. Symbolic links
 * are followed. A link to a directory that contains it is left out, and so
 * is a broken link. A missing directory throws an error.
 */
export function scanStatic(
	root: string | URL,
	options: ScanStaticOptions = {},
): StaticManifest {
	const directory = resolve(
		root instanceof URL || root.startsWith("file:")
			? fileURLToPath(root)
			: root,
	);
	const { dotfiles = false, hash = true } = options;

	const files: Record<string, StaticManifestFile> = {};
	// The directories that the one being read is in, by their real paths: a
	// link to one of them would be read without end.
	const above = new Set<string>([realpathSync(directory)]);

	const read = (from: string, prefix: string) => {
		// In the order of the names, so that the same directory gives the
		// same manifest.
		for (const name of readdirSync(from).sort()) {
			if (!dotfiles && name.startsWith(".")) continue;
			// A name that no path can ask for.
			if (/[\\\0]/.test(name)) continue;
			const path = join(from, name);
			// Nothing for a link that leads nowhere.
			const stats = statSync(path, { throwIfNoEntry: false });
			if (!stats) continue;

			if (stats.isFile()) {
				files[`${prefix}/${name}`] = hash
					? { size: stats.size, etag: tagOf(path) }
					: { size: stats.size, lastModified: stats.mtimeMs };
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
	return { version: 1, files };
}

// An entity tag made of what is in a file, read a piece at a time.
function tagOf(path: string): string {
	const hash = createHash("sha256");
	const piece = new Uint8Array(65536);
	const opened = openSync(path, "r");
	try {
		for (;;) {
			const count = readSync(opened, piece, 0, piece.length, null);
			if (count === 0) break;
			hash.update(piece.subarray(0, count));
		}
	} finally {
		closeSync(opened);
	}
	return `"${hash.digest("base64url").slice(0, 22)}"`;
}

// Windows reads some names as other names, so that a file would be sent
// under a name that the checks of a path have not seen: a colon names a
// stream of a file (`app.js::$DATA` is `app.js`), a dot or a space at the
// end is dropped, and the name of a device is the device in every
// directory. No file there has such a name.
const WINDOWS = sep === "\\";
const READ_AS_ANOTHER =
	/:|[. ]$|^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i;
// And a file there can have a second, short name (`GITIGN~1` for
// `.gitignore`), which has no dot at its start.
const SHORT_NAME = /~\d/;

// Whether each name of a path that looks like a short name is the name that
// its directory lists, and so the file's own.
async function listed(
	directory: string,
	segments: string[],
	cleanUrls: boolean,
): Promise<boolean> {
	let folder = directory;
	for (const [at, name] of segments.entries()) {
		if (SHORT_NAME.test(name)) {
			let names: string[];
			try {
				names = await readdir(folder);
			} catch {
				return false;
			}
			// As the file system compares, more or less: a name that it
			// takes for another one is refused, which is the safe side.
			const lower = name.toLowerCase();
			const html = cleanUrls && at === segments.length - 1;
			if (
				!names.some((own) => {
					own = own.toLowerCase();
					return own === lower || (html && own === `${lower}.html`);
				})
			) {
				return false;
			}
		}
		folder = join(folder, name);
	}
	return true;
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
			(WINDOWS && READ_AS_ANOTHER.test(name)) ||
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
