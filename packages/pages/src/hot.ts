// Development alone: how an export of a page or a layout that is no
// component reaches the page that is shown, when the module is edited.
//
// A refresh of components (React's, Preact's) takes an edited module in the
// place of the one before it and tells nobody who imported that. So what
// the pages read of a module beside its components would be the old one
// until the document is loaded again. The plugin for the routes therefore
// adds to every level, in Vite's development server, what `hotCode()`
// writes: the module says which one it is, and gives its next self to
// whoever listens here. `browser.ts` listens.

/**
 * Exports of a level that the pages read in the browser and that are not
 * components. The pages show an edit of one of these exports themselves.
 */
export const HOT_EXPORTS: readonly string[] = [
	"common",
	"head",
	"boundaryHead",
	"load",
	"clientLoad",
	"beforeLoad",
	"clientBeforeLoad",
];

/**
 * Exports of `HOT_EXPORTS` that the page's data is built with. An edit of
 * one of these exports is shown by loading the page again, with its data.
 * The other exports are read again as they are.
 */
export const HOT_DATA_EXPORTS: readonly string[] = [
	"common",
	"load",
	"clientLoad",
	"beforeLoad",
	"clientBeforeLoad",
];

/** Name of the export that the plugin adds to a level, to identify it. */
export const HOT_MODULE = "__bartokPagesModule";

interface Hot {
	/** The levels, each by its module's ID in Vite. */
	levels: Set<string>;
	/** Called with a level's new module when it replaces the old one. */
	changed?: (next: Readonly<Record<string, unknown>>) => void;
	/**
	 * Called when Vite has applied an update to the document, whatever
	 * modules it changed. Called once for every level that is loaded.
	 */
	updated?: () => void;
	/**
	 * Called when a module that the server runs was edited, with the time of
	 * the edit as Vite numbers it. Called once for every level that is
	 * loaded, and for every environment of the server that has the module,
	 * with the same number.
	 */
	serverChanged?: (at: number) => void;
}

/**
 * Name of the event that the routes plugin sends the browser when a module
 * that the server runs was edited. Its data is `{ at }`.
 */
export const HOT_SERVER_EVENT = "bartok-pages:server-changed";

const GLOBAL = "__bartokPagesHot";

/** Returns the state that the levels and the client share in a document. */
export function hot(): Hot {
	const holder = globalThis as { [GLOBAL]?: Hot };
	return (holder[GLOBAL] ??= { levels: new Set() });
}

/**
 * Returns the exports of a module that component refresh must ignore: the
 * exports that the pages handle themselves when the module is a level, and
 * none otherwise. For a renderer whose refresh gives up on a module with an
 * export that is not a component, as React's does.
 *
 * @param id The module's ID in Vite.
 */
export function hotExportsOf(id: string): readonly string[] {
	return hot().levels.has(id) ? IGNORED : NONE;
}

const IGNORED: readonly string[] = [...HOT_EXPORTS, HOT_MODULE];
const NONE: readonly string[] = [];

/**
 * Returns whether two values of an export are written the same, as far as
 * can be told. Functions are compared by their source, and other values by
 * their JSON.
 */
export function sameExport(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (typeof a === "function" || typeof b === "function") {
		return typeof a === typeof b && String(a) === String(b);
	}

	try {
		return JSON.stringify(a) === JSON.stringify(b);
	} catch {
		return false;
	}
}

/**
 * Returns the code that the plugin adds to a level's module in development.
 *
 * @param module The module's path from Vite's root.
 * @param id The module's ID in Vite.
 */
export function hotCode(module: string, id: string): string {
	return (
		`\nexport const ${HOT_MODULE} = ${JSON.stringify(module)};\n` +
		`if (import.meta.hot) {\n` +
		`	const hot = (globalThis.${GLOBAL} ??= { levels: new Set() });\n` +
		`	hot.levels.add(${JSON.stringify(id)});\n` +
		`	import.meta.hot.accept((next) => {\n` +
		`		if (next) hot.changed?.(next);\n` +
		`	});\n` +
		`	import.meta.hot.on("vite:afterUpdate", () => hot.updated?.());\n` +
		`	import.meta.hot.on(${JSON.stringify(HOT_SERVER_EVENT)}, (data) => hot.serverChanged?.(data.at));\n` +
		`}\n`
	);
}
