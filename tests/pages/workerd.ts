// Runs the worker that was built for a renderer in workerd, the runtime of
// Cloudflare Workers, through Miniflare, on `PORT`. Run with Node, after
// `TARGET=workerd vite build --app`.
//
// The worker is two modules (its entry and the client's manifest, which is
// written beside it after the client was built), and the client's files are
// its static assets, asked before the worker is.
import type { Readable } from "node:stream";
import { Miniflare } from "miniflare";

const renderer = process.env.RENDERER === "preact" ? "preact" : "react";
const dist = new URL(`dist/${renderer}-workerd/`, import.meta.url);

const miniflare = new Miniflare({
	modules: true,
	modulesRoot: new URL("server/", dist).pathname,
	scriptPath: new URL(`server/entry.worker.${renderer}.js`, dist).pathname,
	modulesRules: [{ type: "ESModule", include: ["**/*.js"] }],
	compatibilityDate: "2026-07-01",
	// `AsyncLocalStorage`, for the store of `src/request-context.ts`.
	compatibilityFlags: ["nodejs_compat"],
	assets: {
		directory: new URL("client/", dist).pathname,
		binding: "ASSETS",
		routerConfig: {
			has_user_worker: true,
			invoke_user_worker_ahead_of_assets: false,
		},
		assetConfig: { not_found_handling: "none" },
	},
	host: "localhost",
	port: Number(process.env.PORT ?? 3000),
	handleRuntimeStdio(stdout: Readable, stderr: Readable) {
		stdout.pipe(process.stdout);
		stderr.pipe(process.stderr);
	},
});

await miniflare.ready;

for (const signal of ["SIGTERM", "SIGINT"] as const) {
	process.on(signal, () => {
		void miniflare.dispose().then(() => process.exit(0));
	});
}
