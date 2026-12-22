import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Plugin, ResolvedConfig } from "vite";

/**
 * Writes a `_headers` file into the client's build, which says that what
 * Vite built is never to be asked for again: the file that Cloudflare reads
 * for a worker's static assets (and Netlify for a site's files), which are
 * sent before the app is asked and so have no headers of the app's. The
 * other files are left to the host, which has them asked about every time.
 *
 * A `_headers` file of the app's own, in its `public` folder, is kept, with
 * this after it.
 */
export function headersFile(): Plugin {
	let config: ResolvedConfig;

	return {
		name: "bartok-pages:headers-file",
		apply: "build",

		configResolved(resolved) {
			config = resolved;
		},

		async generateBundle() {
			if (this.environment.name !== "client") return;

			const base = config.base.startsWith("/") ? config.base : "/";
			const folder = this.environment.config.build.assetsDir.replace(
				/^\/+|\/+$/g,
				"",
			);
			const rule = `${base}${folder}/*\n  Cache-Control: public, max-age=31536000, immutable\n`;

			const own =
				config.publicDir === ""
					? ""
					: await readFile(join(config.publicDir, "_headers"), "utf8").catch(
							() => "",
						);

			this.emitFile({
				type: "asset",
				fileName: "_headers",
				source: own.trim() === "" ? rule : `${own.trimEnd()}\n\n${rule}`,
			});
		},
	};
}
