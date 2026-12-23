import { relative } from "node:path";
import {
	createFilter,
	normalizePath,
	type FilterPattern,
	type Plugin,
} from "vite";

export interface ModuleIdOptions {
	/**
	 * Modules that get an ID.
	 * @default every `.js`, `.jsx`, `.ts`, and `.tsx` module, also with `m` or
	 * `c` at the start of the extension (`.mjs`, `.cts`)
	 */
	include?: FilterPattern;
	/**
	 * Modules that get no ID.
	 * @default the modules in `node_modules`
	 */
	exclude?: FilterPattern;
}

/**
 * Adds an export with the module's ID to each module on the server:
 *
 * ```ts
 * export const $moduleId = "src/routes/(home).page.tsx";
 * ```
 *
 * The ID is the module's path from Vite's root, with forward slashes. The ID is
 * also the module's key in the client build's manifest, which names the
 * module's built file. With a slash before it, the ID is the module's URL in
 * Vite's development server. A server that rendered a page can then tell the
 * client which module to import for the page.
 *
 * The path of a module outside the root begins with `../`, as it does in the
 * manifest. The development server serves such a module at `/@fs/` followed by
 * its absolute path, which the ID does not contain.
 *
 * Only applies to the server's environments, and adds nothing to the browser's
 * modules.
 */
export function moduleId(options: ModuleIdOptions = {}): Plugin {
	const filter = createFilter(
		options.include ?? /\.[cm]?[jt]sx?$/,
		options.exclude ?? /\/node_modules\//,
	);

	return {
		name: "playground:module-id",

		applyToEnvironment: (environment) =>
			environment.config.consumer === "server",

		transform(code, id) {
			// What has a query is another thing made of the module (`?raw`,
			// `?url`), but for the queries that only say which version it is.
			const mark = id.indexOf("?");
			const file = mark < 0 ? id : id.slice(0, mark);
			if (mark >= 0 && !/^\?(?:[vt]=[^&]*&?)*$/.test(id.slice(mark))) return;
			if (!filter(file)) return;

			const name = normalizePath(relative(this.environment.config.root, file));

			// At the end, so that every line is where it was: the map of what
			// came before still holds.
			return {
				code: `${code}\nexport const $moduleId = ${JSON.stringify(name)};\n`,
				map: null,
			};
		},
	};
}
