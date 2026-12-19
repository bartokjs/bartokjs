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
 * The exports of a level that the pages read in the browser and that are
 * no components. The pages bring an edit of one of them to the screen
 * themselves.
 */
export const HOT_EXPORTS: readonly string[] = [
	"common",
	"head",
	"boundaryHead",
	"clientLoad",
	"clientBeforeLoad",
];

/**
 * Those of them that the page's data is made with: an edit of one is
 * shown by putting the page together again, with its data. The others are
 * read again as they are.
 */
export const HOT_DATA_EXPORTS: readonly string[] = [
	"common",
	"clientLoad",
	"clientBeforeLoad",
];

/** The export that the plugin adds to a level: which module it is. */
export const HOT_MODULE = "__bartokPagesModule";

interface Hot {
	/** The levels, each by what Vite calls the module. */
	levels: Set<string>;
	/** Called with a level's module that took the place of the one before. */
	changed?: (next: Readonly<Record<string, unknown>>) => void;
	/**
	 * Called when Vite has brought edited modules to the document, whichever
	 * they are: once for every level that is loaded.
	 */
	updated?: () => void;
}

const GLOBAL = "__bartokPagesHot";

/** What the levels and the client share, in a document. */
export function hot(): Hot {
	const holder = globalThis as { [GLOBAL]?: Hot };
	return (holder[GLOBAL] ??= { levels: new Set() });
}

/**
 * The exports of a module that a refresh of components is not to judge the
 * module by: those that the pages look after themselves, where the module
 * is a level, and none where it is not. For a renderer whose refresh gives
 * a module up for an export that is no component, as React's does.
 *
 * @param id What Vite calls the module.
 */
export function hotExportsOf(id: string): readonly string[] {
	return hot().levels.has(id) ? IGNORED : NONE;
}

const IGNORED: readonly string[] = [...HOT_EXPORTS, HOT_MODULE];
const NONE: readonly string[] = [];

/**
 * Whether two values of an export are written the same, as far as can be
 * told: a function by its source, anything else by what it is as JSON.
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
 * What the plugin adds to a level's module in development.
 *
 * @param module The module's path from Vite's root.
 * @param id What Vite calls the module.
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
		`}\n`
	);
}
