import { relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { serveStatic, type ServeStaticOptions } from "bartokjs/static";

/** Options of `staticFiles()`. */
export interface StaticFilesOptions {
	/**
	 * The `cache-control` header of each kind of file, or `false` for none.
	 * Every file is sent with an `ETag`, so a conditional request for a copy
	 * that the browser has gets a 304 response.
	 */
	cacheControl?: {
		/**
		 * Files that Vite built, in the assets folder. A file there has a hash
		 * of its content in its name.
		 *
		 * @default "public, max-age=31536000, immutable"
		 */
		assets?: string | false;
		/**
		 * Prerendered pages, their data files, and every other HTML file.
		 *
		 * @default "public, max-age=0, must-revalidate"
		 */
		pages?: string | false;
		/**
		 * Every other file, which is the content of the app's `public` folder.
		 *
		 * @default "public, max-age=3600"
		 */
		public?: string | false;
	};
	/**
	 * Folder of the files that Vite built, in the client build. Set it to the
	 * app's `build.assetsDir` when the app's Vite config changes that option.
	 *
	 * @default "_app/assets"
	 */
	assetsDir?: string;
	/** The `precompressed` option of `serveStatic()`. */
	precompressed?: ServeStaticOptions["precompressed"];
}

/**
 * Serves the client build's files, on a runtime with a file system. It is
 * Bartok's `serveStatic()`, configured for an app with pages. Use it before
 * the pages.
 *
 * - The files that Vite built are sent as immutable.
 * - A prerendered page is sent at its path (`pricing.html` at `/pricing`),
 *   and its data file at the path that the browser requests. Each of these
 *   files has a route of its own, so the file is sent and the page's route
 *   does not handle the request. Every file of the app's `public` folder
 *   has a route of its own too, so a page with a parameter in its path does
 *   not handle the file's path.
 *
 * The folder is read once, when `staticFiles()` is called.
 */
export function staticFiles(
	root: string | URL,
	options: StaticFilesOptions = {},
) {
	const directory = resolve(
		root instanceof URL || root.startsWith("file:")
			? fileURLToPath(root)
			: root,
	);
	const assets = `${(options.assetsDir ?? "_app/assets").replace(/^\/+|\/+$/g, "")}/`;
	const {
		assets: forAssets = "public, max-age=31536000, immutable",
		pages: forPages = "public, max-age=0, must-revalidate",
		public: forPublic = "public, max-age=3600",
	} = options.cacheControl ?? {};

	// A file's path in the folder, with forward slashes.
	const within = (path: string) =>
		relative(directory, path).split(sep).join("/");

	return serveStatic(directory, {
		prescan: true,
		cleanUrls: true,
		// Not the many files that no page's path can be.
		exact: (file) => !within(file.path).startsWith(assets),
		headers(file) {
			const name = within(file.path);
			const value = name.startsWith(assets)
				? forAssets
				: name.endsWith(".html") || name.startsWith(DATA)
					? forPages
					: forPublic;
			return value === false ? undefined : { "cache-control": value };
		},
		...(options.precompressed !== undefined && {
			precompressed: options.precompressed,
		}),
	});
}

// Where the data of a page is, in the client's build (`DATA_PREFIX`).
const DATA = "_app/data/";
