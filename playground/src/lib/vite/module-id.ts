import { relative } from "node:path";
import {
	createFilter,
	normalizePath,
	type FilterPattern,
	type Plugin,
} from "vite";

export interface ModuleIdOptions {
	/**
	 * The modules that get an ID.
	 * @default every `.js`, `.jsx`, `.ts` and `.tsx`, with `m` or `c` or not
	 */
	include?: FilterPattern;
	/**
	 * The modules that get none.
	 * @default what is in `node_modules`
	 */
	exclude?: FilterPattern;
}

/**
 * Gives a module an export that says which module it is, on the server:
 *
 * ```ts
 * export const $moduleId = "src/routes/(home).page.tsx";
 * ```
 *
 * The ID is the path of the module from Vite's root, with forward slashes.
 * That is the key that the module has in the manifest of the client's
 * build, which names the file that was built of it, and with a slash before
 * it, it is the URL that the development server gives the module at. So a
 * server that rendered a page can tell the client which module to import
 * for it.
 *
 * A module that is not under the root has a path that begins with `../`,
 * as it does in the manifest. The development server has it at `/@fs/` and
 * its whole path, which this does not say.
 *
 * It is for the environments of the server alone, and adds nothing to what
 * a browser gets.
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
