// What a page needs in its document beside what was rendered: scripts,
// modules to fetch early, style sheets. The server is told by importing:
// `./routes/layout.tsx?assets` is a module that the plugin for Vite answers,
// in development from the modules as they are, and in a build from the
// manifest of the client's build.

/** An inline style of the document, in development. */
export interface DevStyle {
	/**
	 * The module's ID in Vite's client. Vite's client adopts a `<style>`
	 * whose `data-vite-dev-id` is this ID, and does not add a second style
	 * for the module.
	 */
	readonly id: string;
	/** Imports the CSS as text (the module with `?inline`). */
	readonly css: () => Promise<{ readonly default: string }>;
}

/** Assets that a page's level, or the browser entry, needs in the document. */
export interface Assets {
	/** Modules that the page runs. */
	readonly scripts?: readonly string[];
	/** Modules that are imported later, to preload. */
	readonly preloads?: readonly string[];
	/** Style sheets. */
	readonly css?: readonly string[];
	/** Inline styles of the document, in development. */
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
 * Returns a module's assets from the client build's manifest: the module's
 * file, the files that it imports statically (not its dynamic imports), and
 * their style sheets.
 *
 * @param key The module's path from Vite's root, which is its key in the
 * manifest.
 * @param base The prefix of the files' URLs (Vite's `base`).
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
 * Result of `renderAssets()`: the tags for the head, and the tags for the
 * end of the body. `modules` lists the modules of the tags in `scripts`, for
 * a renderer that runs them in another way.
 */
export interface RenderedAssets {
	head: string;
	scripts: string;
	modules: readonly string[];
}

/**
 * Renders the tags of the assets of a page's levels, each asset once. Styles
 * and style sheets are in the order of the levels, so that an inner level's
 * rules come after an outer level's.
 *
 * @param nonce The nonce of the document's content security policy. Every
 * tag has it as its `nonce` attribute.
 */
export async function renderAssets(
	all: readonly Assets[],
	nonce?: string,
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

	const nonced =
		nonce === undefined ? "" : ` nonce="${escapeAttribute(nonce)}"`;

	let head = "";
	[...styles.keys()].forEach((id, index) => {
		head +=
			`<style type="text/css" data-vite-dev-id="${escapeAttribute(id)}"${nonced}>` +
			`${escapeStyle(texts[index]!)}</style>`;
	});

	for (const href of css) {
		head += `<link rel="stylesheet" href="${escapeAttribute(href)}"${nonced}>`;
	}

	for (const href of preloads) {
		head += `<link rel="modulepreload" href="${escapeAttribute(href)}"${nonced}>`;
	}

	let tail = "";
	for (const src of scripts) {
		tail += `<script type="module" src="${escapeAttribute(src)}"${nonced}></script>`;
	}

	return { head, scripts: tail, modules: [...scripts] };
}

export function escapeAttribute(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

// The one thing that would end the element early.
function escapeStyle(css: string): string {
	return css.replace(/<\/(style)/gi, "<\\/$1");
}
