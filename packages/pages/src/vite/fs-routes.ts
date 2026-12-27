import { readdir } from "node:fs/promises";
import { join, posix } from "node:path";
import { normalizePath, type Plugin } from "vite";
import type { PagesApi, Route } from "./routes.ts";

export interface FsRoutesOptions {
	/**
	 * The pages folder, as a path from Vite's root. By default, `src/routes`.
	 */
	dir?: string;
	/**
	 * The name of the renderer of these pages, when the app has more than one.
	 */
	renderer?: string;
	/**
	 * Function that returns each page's rendering mode when the routes are
	 * collected. It receives the page's pattern, its file, and its layouts. It
	 * runs where Vite's config runs, so the command and the environment are
	 * available.
	 *
	 * - `"hydrate"`, or `undefined`: the server renders the page, and the
	 *   browser hydrates it.
	 * - `"client"`: the browser renders the page, and its document is an empty
	 *   shell. None of the page's code runs on the server for the document.
	 * - `{ mode: "client", data: true }`: a client-rendered page whose shell
	 *   has the page's data and head. The page's hooks and load functions run
	 *   for the document.
	 * - `"none"`: the file is not a page of the app. A server function in the
	 *   file has no route then, and neither has one in a module under a layout
	 *   that only has such files.
	 */
	mode?: (route: Route) => FsRouteMode | undefined;
}

/** A page's rendering mode, as `mode` of `fsRoutes()` returns it. */
export type FsRouteMode =
	| "hydrate"
	| "client"
	| "none"
	| { mode: "hydrate" | "client"; data?: boolean };

const PAGE = /(?:^|\/)[^/]+\.page\.[cm]?[jt]sx?$/;
// With a name before it or without one.
const LAYOUT = /(?:^|\/)(?:[^/]+\.)?layout\.[cm]?[jt]sx?$/;
const PAGE_NAME = /\.page\.[^./]+$/;
// A name of either kind with the extension of a file that a plugin compiles
// to a component. Not any other extension: `layout.css` beside a layout is
// its style sheet.
const UNREAD =
	/(?:^|\/)(?:[^/]+\.page|(?:[^/]+\.)?layout)\.(?:mdx?|vue|svelte|astro)$/;

/**
 * Provides the pages of a folder by their file names. A `*.page.*` file is a
 * page, at the path that its folders and its name make. A `*.layout.*` or
 * `layout.*` file is a layout of the pages in its folder and in the folders
 * inside it.
 *
 * - `[id]` is a parameter, and `[...rest]`, at the end, is a catch-all for the
 *   rest of the path.
 * - A folder or a name in parentheses is not part of the path:
 *   `(home).page.tsx` is the index page of its folder.
 * - Two dashes in a name are a slash in the path: `project--[id].page.tsx` is
 *   at `/project/{id}`, without a folder. The dashes do not change a page's
 *   layouts, which still come from its folders.
 * - The layouts of one folder are applied in the order of their names.
 */
export function fsRoutes(options: FsRoutesOptions = {}): Plugin {
	const dir = options.dir ?? "src/routes";
	// Each file once, and not every time the pages are collected.
	const warned = new Set<string>();

	const api: PagesApi = {
		async routes(config) {
			const found = await readdir(join(config.root, dir), {
				recursive: true,
			}).catch((error: NodeJS.ErrnoException) => {
				if (error.code === "ENOENT") return [];
				throw error;
			});

			const files = found.map(normalizePath);
			for (const file of unreadOf(files)) {
				if (warned.has(file)) continue;
				warned.add(file);
				const kind = PAGE_NAME.test(file) ? "page" : "layout";
				const extension = posix.extname(file);
				config.logger.warn(
					`${posix.join(dir, file)} is not a ${kind}: fsRoutes() only reads .js, .jsx, .ts, and .tsx files. Give the file a name that is not a ${kind}'s, and export its component from a ${kind} file, as in \`export { default } from "./content${extension}";\``,
				);
			}

			const { renderer, mode } = options;
			let routes: Route[] = routesOf(files, dir);
			if (renderer !== undefined) {
				routes = routes.map((route) => ({ ...route, renderer }));
			}

			if (!mode) return routes;
			return routes.flatMap((route): Route[] => {
				const said = mode(route);
				if (said === undefined) return [route];
				// Given all the same: a server function of its module, or of a
				// module under a layout that it alone had, has no page.
				if (said === "none") return [{ ...route, mode: "none" }];
				// What is none of these is refused where the routes are written.
				return [
					typeof said === "string"
						? { ...route, mode: said }
						: { ...route, ...said },
				];
			});
		},

		watch(changed, server) {
			const inside = normalizePath(join(server.config.root, dir)) + "/";
			// A change of a file counts too: what it exports decides what is
			// written for it.
			server.watcher.on("all", (event, file) => {
				if (event !== "add" && event !== "unlink" && event !== "change") {
					return;
				}

				const path = normalizePath(file);
				if (!path.startsWith(inside)) return;
				if (PAGE.test(path) || LAYOUT.test(path)) changed();
			});
		},
	};

	return { name: "bartok-pages:fs-routes", api: { bartokPages: api } };
}

/**
 * Returns the files that are named as a page or a layout and are neither,
 * because `fsRoutes()` does not read a file with their extension, such as
 * `about.page.mdx`.
 *
 * @param files The files' paths from the folder, with forward slashes.
 */
export function unreadOf(files: readonly string[]): string[] {
	return files.filter((file) => UNREAD.test(file));
}

/**
 * Returns the routes of the pages among a folder's files.
 *
 * @param files The files' paths from the folder, with forward slashes.
 * @param dir The folder, as a path from Vite's root.
 */
export function routesOf(
	files: readonly string[],
	dir: string,
): Omit<Route, "mode">[] {
	const layouts = files.filter((file) => LAYOUT.test(file));
	const depth = (file: string) => file.split("/").length;
	// The outermost first, and by name in a folder.
	layouts.sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : a > b ? 1 : 0));

	return files
		.filter((file) => PAGE.test(file))
		.sort()
		.map((file) => {
			const folder = posix.dirname(file);
			return {
				pattern: patternOf(file),
				page: posix.join(dir, file),
				layouts: layouts
					.filter((layout) => {
						const outer = posix.dirname(layout);
						return (
							outer === "." ||
							outer === folder ||
							folder.startsWith(outer + "/")
						);
					})
					.map((layout) => posix.join(dir, layout)),
			};
		});
}

/**
 * Returns the pattern of a page's route, from the page's path in the pages
 * folder.
 */
export function patternOf(file: string): string {
	// A name is composed (NFC), as what a browser sends nearly always is:
	// a file system may have it decomposed without anybody having chosen
	// that, and a request is matched as it came. Two dashes in a name are
	// a slash in the path.
	const segments = file
		.normalize("NFC")
		.replace(/\.page\.[^./]+$/, "")
		.split("/")
		.flatMap((name) => name.split("--"));
	let pattern = "";

	segments.forEach((segment, index) => {
		if (segment.startsWith("(") && segment.endsWith(")")) return;

		if (segment === "") {
			throw new Error(
				`${file}: "--" is a slash in the path, and must have a name on both sides`,
			);
		}

		if (/[{}]/.test(segment)) {
			throw new Error(
				`${file}: a brace cannot be in the name of a page or of its folders`,
			);
		}

		const rest = /^\[\.\.\.([^\]]+)\]$/.exec(segment);
		if (rest) {
			if (index !== segments.length - 1) {
				throw new Error(
					`${file}: \`${segment}\` matches the rest of the path, and can only be at the end of the page's name`,
				);
			}

			// The rest has its slash in it.
			pattern += `{+${rest[1]}}`;
			return;
		}

		if (segment.includes("[...")) {
			throw new Error(
				`${file}: a parameter for the rest of the path must be a whole name, as in \`[...rest].page.tsx\``,
			);
		}

		pattern += "/" + segment.replace(/\[([^\]]+)\]/g, "{$1}");
	});

	return pattern || "/";
}
