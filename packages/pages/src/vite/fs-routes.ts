import { readdir } from "node:fs/promises";
import { join, posix } from "node:path";
import { normalizePath, type Plugin } from "vite";
import type { PagesApi, Route } from "./routes.ts";

export interface FsRoutesOptions {
	/** The folder of the pages, from Vite's root. */
	dir?: string;
	/**
	 * The name of what renders these pages, where more than one renderer
	 * is there to choose from.
	 */
	renderer?: string;
	/**
	 * Says who renders each page, from what is known of it when the routes
	 * are collected: its pattern, its file and its layouts. It runs where
	 * Vite's config does, so the command and the environment are at hand.
	 *
	 * - `"hydrate"`, or nothing: the server renders the page and the
	 *   browser takes it over.
	 * - `"client"`: the browser renders it, and its document is an empty
	 *   shell. Nothing of the page runs on the server for the document.
	 * - `{ mode: "client", data: true }`: the same, with the page's data
	 *   and head in the document: its hooks and loads run for it.
	 * - `"none"`: the page is not a page of the app at all.
	 */
	mode?: (route: Route) => FsRouteMode | undefined;
}

/** What `mode` of `fsRoutes()` says of a page. */
export type FsRouteMode =
	| "hydrate"
	| "client"
	| "none"
	| { mode: "hydrate" | "client"; data?: boolean };

const PAGE = /(?:^|\/)[^/]+\.page\.[cm]?[jt]sx?$/;
// With a name before it or without one.
const LAYOUT = /(?:^|\/)(?:[^/]+\.)?layout\.[cm]?[jt]sx?$/;

/**
 * Pages from the names of files: `*.page.*` is a page, at the path that its
 * folders and its name make, and `*.layout.*` or `layout.*` is a layout of
 * the pages in its folder and in the folders inside that.
 *
 * - `[id]` is a parameter, and `[...rest]`, as the last part, the rest of
 *   the path.
 * - A folder or a name in parentheses is not in the path: `(home).page.tsx`
 *   is the page of its folder.
 * - Two dashes in a name are a slash in the path: `project--[id].page.tsx`
 *   is at `/project/{id}`, without a folder for it. A layout is still one
 *   of its folder: the dashes say nothing of which layouts a page has.
 * - The layouts of a folder are used in the order of their names.
 */
export function fsRoutes(options: FsRoutesOptions = {}): Plugin {
	const dir = options.dir ?? "src/routes";

	const api: PagesApi = {
		async routes(config) {
			const found = await readdir(join(config.root, dir), {
				recursive: true,
			}).catch((error: NodeJS.ErrnoException) => {
				if (error.code === "ENOENT") return [];
				throw error;
			});

			const { renderer, mode } = options;
			let routes = routesOf(found.map(normalizePath), dir);
			if (renderer !== undefined) {
				routes = routes.map((route) => ({ ...route, renderer }));
			}

			if (!mode) return routes;
			return routes.flatMap((route): Route[] => {
				const said = mode(route);
				if (said === undefined) return [route];
				if (said === "none") return [];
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
 * The pages among the files of a folder.
 *
 * @param files Their paths from the folder, with forward slashes.
 * @param dir The folder, from Vite's root.
 */
export function routesOf(files: readonly string[], dir: string): Route[] {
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

/** The pattern of a page's route, from its path in the folder of pages. */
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
