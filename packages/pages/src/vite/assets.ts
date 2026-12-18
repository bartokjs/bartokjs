import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, posix, relative, resolve } from "node:path";
import {
	isCSSRequest,
	normalizePath,
	type DevEnvironment,
	type Plugin,
	type ResolvedConfig,
} from "vite";

export interface AssetsOptions {
	/**
	 * The module that the browser runs, from Vite's root. Asked for its
	 * assets, it is the one that has scripts.
	 */
	clientEntry: string;
	/**
	 * The module that has `assetsFromManifest`, as a path that can be
	 * imported from anywhere.
	 */
	runtime: string;
}

const QUERY = "?assets";
// A module of the plugin's own, which no other plugin is to touch.
const PREFIX = "\0bartok-pages:assets:";
const MANIFEST = "virtual:bartok-pages:client-manifest";
const MANIFEST_FILE = "bartok-pages-client-manifest.js";

/**
 * Answers the imports that end in `?assets`: what a module needs in a
 * document. It is how a server asks, whatever it runs in: an import is the
 * one thing that every runner brings back here.
 *
 * - In development the answer is the CSS that the module imports, through
 *   whatever it imports (not what it imports when it wants to), each as a
 *   style to write into the document with the id that Vite's client knows
 *   it by. For the entry of the browser it is also the scripts: Vite's
 *   client and the entry.
 * - In a build it is the module's part of the manifest of the client's
 *   build. The server is built first, so its import of the manifest is left
 *   as it is, pointed at a file beside the server's own, and the file is
 *   written when the client has been built.
 */
export function assets(options: AssetsOptions): Plugin {
	let config: ResolvedConfig;

	return {
		name: "bartok-pages:assets",

		configResolved(resolved) {
			config = resolved;
		},

		configEnvironment(name) {
			if (name === "client") return { build: { manifest: true } };
		},

		resolveId: {
			// Before Vite's own, which would find the file and keep the query.
			order: "pre",
			async handler(source, importer, resolveOptions) {
				if (source === MANIFEST) return { id: MANIFEST, external: true };
				if (!source.endsWith(QUERY)) return;

				const resolved = await this.resolve(
					source.slice(0, -QUERY.length),
					importer,
					resolveOptions,
				);
				return resolved ? PREFIX + resolved.id : undefined;
			},
		},

		async load(id) {
			if (!id.startsWith(PREFIX)) return;
			const file = id.slice(PREFIX.length);
			const fromRoot = normalizePath(relative(config.root, file));

			if (config.command === "build") {
				return [
					`import manifest from ${JSON.stringify(MANIFEST)};`,
					`import { assetsFromManifest } from ${JSON.stringify(normalizePath(options.runtime))};`,
					`export default assetsFromManifest(manifest, ${JSON.stringify(fromRoot)}, ${JSON.stringify(config.base)});`,
				].join("\n");
			}

			const url = fromRoot.startsWith("..")
				? "/@fs/" + normalizePath(file).replace(/^\//, "")
				: "/" + fromRoot;

			const styles = await stylesOf(
				this.environment as DevEnvironment,
				url,
				// The list is made again when a module that was read changes:
				// its imports may be others then.
				(watched) => this.addWatchFile(watched),
			);

			const scripts =
				fromRoot === normalizePath(options.clientEntry)
					? [config.base + "@vite/client", config.base + fromRoot]
					: undefined;

			return [
				`export default {`,
				...(scripts ? [`\tscripts: ${JSON.stringify(scripts)},`] : []),
				`\tstyles: [`,
				...styles.map(
					(style) =>
						`\t\t{ id: ${JSON.stringify(style.id)}, css: () => import(${JSON.stringify(style.url + "?inline")}) },`,
				),
				`\t],`,
				`};`,
			].join("\n");
		},

		renderChunk(code, chunk) {
			if (!code.includes(MANIFEST)) return;
			let path = posix.relative(posix.dirname(chunk.fileName), MANIFEST_FILE);
			if (!path.startsWith(".")) path = "./" + path;
			return { code: code.replaceAll(MANIFEST, path), map: null };
		},

		// The server first, then the client, and then the client's manifest
		// where the server looks for it.
		async buildApp(builder) {
			const { ssr, client } = builder.environments;
			if (!ssr || !client) return;

			if (!ssr.isBuilt) await builder.build(ssr);
			if (!client.isBuilt) await builder.build(client);

			// A folder of the build is from the root, or a whole path (as
			// those are that Cloudflare's plugin sets).
			const { manifest, outDir } = client.config.build;
			const written = await readFile(
				resolve(
					config.root,
					outDir,
					typeof manifest === "string" ? manifest : ".vite/manifest.json",
				),
				"utf8",
			);

			const target = resolve(
				config.root,
				ssr.config.build.outDir,
				MANIFEST_FILE,
			);
			await mkdir(dirname(target), { recursive: true });
			await writeFile(target, `export default ${written};\n`);
		},
	};
}

// What is not the CSS of a module: the text, the URL or the file of it.
const NOT_A_STYLE = /[?&](?:inline|url|raw)\b/;

interface Style {
	id: string;
	url: string;
}

// The CSS modules that a module reaches through what it imports at its
// top. Each module is transformed on the way, so that what it imports is
// known though nobody has asked for it yet.
async function stylesOf(
	environment: DevEnvironment,
	start: string,
	watch: (file: string) => void,
): Promise<Style[]> {
	const seen = new Set<string>();
	const styles = new Map<string, Style>();

	const visit = async (url: string): Promise<void> => {
		if (seen.has(url)) return;
		seen.add(url);

		// What was made up by a plugin, or left to the runtime to import.
		if (!url.startsWith("/") || url.startsWith("/@id/")) return;
		if (url.endsWith(QUERY) || NOT_A_STYLE.test(url)) return;

		if (isCSSRequest(url)) {
			const id =
				(await environment.moduleGraph.getModuleByUrl(url))?.id ??
				(await environment.pluginContainer.resolveId(url))?.id;
			if (id !== undefined) styles.set(id, { id, url });
			return;
		}

		const result = await environment.transformRequest(url);
		const file = (await environment.moduleGraph.getModuleByUrl(url))?.file;
		if (file) watch(file);

		for (const dep of result?.deps ?? []) await visit(dep);
	};

	await visit(start);
	return [...styles.values()];
}
