import { mkdir, readFile, rm, rmdir, writeFile } from "node:fs/promises";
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
	 * The browser entry, as a path from Vite's root. Its `?assets` import is
	 * the only one with scripts.
	 */
	clientEntry: string;
	/**
	 * The module that exports `assetsFromManifest()`, as a path that any module
	 * can import.
	 */
	runtime: string;
}

const QUERY = "?assets";
// A module of the plugin's own, which no other plugin is to touch.
const PREFIX = "\0bartok-pages:assets:";
/**
 * The API that a plugin of the server build exposes as `api.bartokPagesBuild`,
 * to be notified of the client build.
 */
export interface BuildApi {
	/**
	 * Called before the server is built, when the same command built the
	 * client.
	 *
	 * @param chunks The code of each chunk of the client build.
	 */
	clientBuilt(chunks: readonly string[]): void;
}

const MANIFEST = "virtual:bartok-pages:client-manifest";
const MANIFEST_FILE = "bartok-pages-client-manifest.js";

/**
 * Resolves the imports that end with `?assets`, each of which returns what a
 * module needs in a document. A server requests a module's assets through such
 * an import. Every module runner resolves imports through Vite's plugins, so
 * this works whatever runtime the server runs in.
 *
 * - In development, the result is the CSS that the module reaches through its
 *   static imports (and not through its dynamic imports). Each style is written
 *   into the document with the module ID that Vite's client uses for it. For
 *   the browser entry, the result also has the scripts: Vite's client and the
 *   entry.
 * - In a build, the result is the module's part of the client build's manifest.
 *   The server's import of the manifest is left as it is, and points at a file
 *   next to the server's files. The plugin writes that file once both are
 *   built, so the server can also be built without the client. It then removes
 *   the manifest from the client build, where a host could serve it, unless
 *   the app's config asked for a manifest itself.
 *
 * The plugin builds the client before the server, and gives the code of the
 * client build's chunks to the plugins of the server build that have a
 * `BuildApi`.
 */
export function assets(options: AssetsOptions): Plugin {
	let config: ResolvedConfig;
	// Whether the manifest of the client build is the app's to keep.
	let kept: boolean | undefined;

	return {
		name: "bartok-pages:assets",

		configResolved(resolved) {
			config = resolved;
		},

		configEnvironment(name, options) {
			if (name !== "client") return;
			// The app's config, or a plugin before this one, asked for a
			// manifest, maybe at a path of its own. Asked once: a builder
			// resolves a config that was given to it as an object again for
			// each environment, with what this returned already in it.
			kept ??= !!options.build?.manifest;
			if (!kept) return { build: { manifest: true } };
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

		// The client first, then the server, and then the client's manifest
		// where the server looks for it. The server's build is told what the
		// client's has, for what it leaves out when the browser's code does
		// not use it.
		async buildApp(builder) {
			const { ssr, client } = builder.environments;
			if (!ssr || !client) return;

			if (!client.isBuilt) await builder.build(client);

			// A folder of the build is from the root, or a whole path (as
			// those are that Cloudflare's plugin sets).
			const { manifest, outDir } = client.config.build;
			const folder = resolve(config.root, outDir);
			const file = resolve(
				folder,
				typeof manifest === "string" ? manifest : ".vite/manifest.json",
			);
			const written = await readFile(file, "utf8");

			if (!ssr.isBuilt) {
				// Every chunk is in the manifest, whatever it is named.
				const files = new Set(
					Object.values(JSON.parse(written) as Record<string, { file: string }>)
						.map((entry) => entry.file)
						.filter((file) => /\.[cm]?js$/.test(file)),
				);
				const chunks = await Promise.all(
					[...files].map((file) => readFile(resolve(folder, file), "utf8")),
				);
				for (const plugin of ssr.plugins) {
					(
						plugin.api as { bartokPagesBuild?: BuildApi } | undefined
					)?.bartokPagesBuild?.clientBuilt(chunks);
				}

				await builder.build(ssr);
			}

			const target = resolve(
				config.root,
				ssr.config.build.outDir,
				MANIFEST_FILE,
			);
			await mkdir(dirname(target), { recursive: true });
			await writeFile(target, `export default ${written};\n`);

			// The client's folder is what a host serves, and the manifest has
			// the path of every module of the source. The server has its copy.
			if (!kept) {
				await rm(file);
				// Vite's folder for such files, when nothing else is in it.
				await rmdir(dirname(file)).catch(() => {});
			}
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
