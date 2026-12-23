import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Plugin, ResolvedConfig } from "vite";

/**
 * Writes a `_headers` file into the client build, with a rule that makes the
 * files that Vite built immutable. Cloudflare reads this file for a worker's
 * static assets, and Netlify for a site's files. Those platforms serve such
 * files before they invoke the app, so the app's headers do not apply to them.
 * The other files get the host's own headers, and browsers revalidate them on
 * every request.
 *
 * The content of a `_headers` file in the app's `public` folder is kept, and
 * the rule comes after it.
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
