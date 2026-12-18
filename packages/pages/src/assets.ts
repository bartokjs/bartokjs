// What a page needs in its document beside what was rendered: scripts,
// modules to fetch early, style sheets. The server is told by importing:
// `./routes/layout.tsx?assets` is a module that the plugin for Vite answers,
// in development from the modules as they are, and in a build from the
// manifest of the client's build.

/** A style that is written into the document, in development. */
export interface DevStyle {
	/**
	 * The module's id, as Vite's client knows it. A `<style>` that has it
	 * as `data-vite-dev-id` is taken over by the client, which then adds no
	 * second one for the module.
	 */
	readonly id: string;
	/** Imports the CSS as text (the module with `?inline`). */
	readonly css: () => Promise<{ readonly default: string }>;
}

/** What a level of a page, or the entry of the browser, needs. */
export interface Assets {
	/** Modules that the page runs. */
	readonly scripts?: readonly string[];
	/** Modules that will be imported, to be fetched early. */
	readonly preloads?: readonly string[];
	/** Style sheets. */
	readonly css?: readonly string[];
	/** Styles for the document itself, in development. */
	readonly styles?: readonly DevStyle[];
}

/** An entry of the manifest that Vite writes for a build. */
export interface ManifestChunk {
	readonly file: string;
	readonly isEntry?: boolean;
	readonly imports?: readonly string[];
	readonly css?: readonly string[];
}

/**
 * What a module needs, from the manifest of the client's build: its file
 * and the files that it imports (not the ones it imports when it wants
 * to), and their style sheets.
 *
 * @param key The module's path from Vite's root: its key in the manifest.
 * @param base What the URLs of the files begin with (Vite's `base`).
 */
export function assetsFromManifest(
	manifest: Readonly<Record<string, ManifestChunk>>,
	key: string,
	base: string,
): Assets {
	const chunk = manifest[key];
	// A module that the browser never asks for has nothing.
	if (!chunk) return {};

	const files = new Set<string>();
	const css = new Set<string>();
	const seen = new Set<string>();

	const visit = (name: string) => {
		if (seen.has(name)) return;
		seen.add(name);
		const found = manifest[name];
		if (!found) return;
		files.add(base + found.file);
		for (const sheet of found.css ?? []) css.add(base + sheet);
		for (const imported of found.imports ?? []) visit(imported);
	};

	visit(key);

	const own = base + chunk.file;
	files.delete(own);
	return chunk.isEntry
		? { scripts: [own], preloads: [...files], css: [...css] }
		: { preloads: [own, ...files], css: [...css] };
}

/**
 * What `renderAssets` gives: for the head, and for the end of the body.
 * `modules` are the modules that `scripts` has the tags of, for who would
 * have them run in another way.
 */
export interface RenderedAssets {
	head: string;
	scripts: string;
	modules: readonly string[];
}

/**
 * The tags of what the levels of a page need, each thing once: styles and
 * style sheets in the order of the levels, so that an inner level's rules
 * come after an outer one's.
 */
export async function renderAssets(
	all: readonly Assets[],
): Promise<RenderedAssets> {
	const styles = new Map<string, DevStyle>();
	const css = new Set<string>();
	const preloads = new Set<string>();
	const scripts = new Set<string>();

	for (const assets of all) {
		for (const style of assets.styles ?? []) styles.set(style.id, style);
		for (const href of assets.css ?? []) css.add(href);
		for (const href of assets.preloads ?? []) preloads.add(href);
		for (const src of assets.scripts ?? []) scripts.add(src);
	}

	// A module that is run is not also fetched early.
	for (const src of scripts) preloads.delete(src);

	const texts = await Promise.all(
		[...styles.values()].map(async (style) => (await style.css()).default),
	);

	let head = "";
	[...styles.keys()].forEach((id, index) => {
		head +=
			`<style type="text/css" data-vite-dev-id="${escapeAttribute(id)}">` +
			`${escapeStyle(texts[index]!)}</style>`;
	});

	for (const href of css) {
		head += `<link rel="stylesheet" href="${escapeAttribute(href)}">`;
	}

	for (const href of preloads) {
		head += `<link rel="modulepreload" href="${escapeAttribute(href)}">`;
	}

	let tail = "";
	for (const src of scripts) {
		tail += `<script type="module" src="${escapeAttribute(src)}"></script>`;
	}

	return { head, scripts: tail, modules: [...scripts] };
}

function escapeAttribute(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

// The one thing that would end the element early.
function escapeStyle(css: string): string {
	return css.replace(/<\/(style)/gi, "<\\/$1");
}
