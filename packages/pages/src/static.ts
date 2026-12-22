import { relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { serveStatic, type ServeStaticOptions } from "bartokjs/static";

/** How `staticFiles()` sends the files of the client's build. */
export interface StaticFilesOptions {
	/**
	 * The `cache-control` of each kind of file, or `false` for none. A file
	 * is sent with an entity tag in every case, so a copy that a browser
	 * asks about again is answered with a 304.
	 */
	cacheControl?: {
		/**
		 * What Vite built, in the folder of the assets: a file there has its
		 * content in its name.
		 *
		 * @default "public, max-age=31536000, immutable"
		 */
		assets?: string | false;
		/**
		 * The pages that were written when the app was built, each with its
		 * data, and every other HTML file.
		 *
		 * @default "public, max-age=0, must-revalidate"
		 */
		pages?: string | false;
		/**
		 * Everything else: what the app has in its `public` folder.
		 *
		 * @default "public, max-age=3600"
		 */
		public?: string | false;
	};
	/**
	 * The folder of what Vite built, in the client's build: `build.assetsDir`
	 * of Vite's config, where the app's own config says another.
	 *
	 * @default "_app/assets"
	 */
	assetsDir?: string;
	/** As `precompressed` of `serveStatic()`. */
	precompressed?: ServeStaticOptions["precompressed"];
}

/**
 * Sends the files of the client's build, on a runtime with a file system:
 * `serveStatic()` of Bartok, told what an app with pages has there. Use it
 * before the pages.
 *
 * - What Vite built is sent as something that never changes.
 * - A page that was written when the app was built is sent for its path
 *   (`pricing.html` for `/pricing`), and its data for the path that the
 *   browser asks for it at. Each is a route of its own, so the file is sent
 *   and the page's route is not asked. So is every file of the app's
 *   `public` folder: a page with a parameter in its path does not take the
 *   path of one.
 *
 * The folder is read once, when this is called.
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
