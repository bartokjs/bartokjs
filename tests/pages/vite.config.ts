import { fsRoutes, routes } from "@bartokjs/pages/vite";
import { preactRenderer } from "@bartokjs/preact/vite";
import { reactRenderer } from "@bartokjs/react/vite";
import { vavite } from "vavite";
import { defineConfig, type Plugin } from "vite";

// One app for both renderers. It is written for React; for Preact `react`
// is `preact/compat` (Preact's preset for Vite sees to that) and what the
// pages import of the renderer is Preact's.
//
// What the plugins write names the renderer, so each has files of its own,
// and an entry for the server and one for the browser that import them.
const renderer = process.env.RENDERER === "preact" ? "preact" : "react";

// `TARGET=workerd` builds a Cloudflare Worker in the place of a server: an
// entry of its own, everything in its bundle (a worker has no
// `node_modules`), each package as it is for a worker, and a folder of its
// own for what is built.
const worker = process.env.TARGET === "workerd";

// `APP_PORT` has the app listen there by itself in development, with Vite
// handing on to it what it does not answer (vavite's "runnable-server"),
// in place of the app being a listener inside Vite's own server. So the
// app is asked through the server of the runtime that runs Vite.
const appPort = process.env.APP_PORT;
const runtime =
	"Bun" in globalThis ? "bun" : "Deno" in globalThis ? "deno" : "node";
const dist = worker ? `dist/${renderer}-workerd` : `dist/${renderer}`;

// A page that no file of `src/routes` is: given by a plugin of the app's
// own, with its layouts, as the file routes give theirs.
const customRoutes: Plugin = {
	name: "custom-routes",
	api: {
		bartokPages: {
			routes: () => [
				{
					pattern: "/custom",
					layouts: [
						"src/custom-routes/custom-layout-outer.tsx",
						"src/custom-routes/custom-layout-inner.tsx",
					],
					page: "src/custom-routes/custom-page.tsx",
				},
			],
		},
	},
};

export default defineConfig({
	appType: "custom",
	// What Vite keeps of the dependencies is not the same for the two.
	cacheDir: `node_modules/.vite-${renderer}`,
	resolve: {
		alias:
			renderer === "preact"
				? [{ find: /^@bartokjs\/react$/, replacement: "@bartokjs/preact" }]
				: [],
	},
	environments: {
		client: {
			build: {
				manifest: true,
				outDir: `${dist}/client`,
				rolldownOptions: {
					input: {
						"entry.client": `/src/entry.client.${renderer}.ts`,
					},
				},
			},
		},
		ssr: {
			build: {
				outDir: `${dist}/server`,
				...(worker && {
					rolldownOptions: {
						input: {
							[`entry.worker.${renderer}`]: `/src/entry.worker.${renderer}.ts`,
						},
					},
				}),
			},
			// React asks `process` which build of it to be, and a worker has
			// none. A server is told when it is started (`NODE_ENV`).
			...(worker && {
				define: { "process.env.NODE_ENV": JSON.stringify("production") },
			}),
		},
	},
	ssr: worker
		? {
				noExternal: true,
				resolve: { conditions: ["workerd", "worker", "module"] },
			}
		: {
				// As an app outside this repository has it: left for the
				// runtime to import, which chooses the `serve()` that is its
				// own. Here Vite would put it into the bundle, as it does
				// with every package that is a link.
				external: ["bartokjs"],
				// In development it is Vite that finds what is left outside,
				// as Node would unless it is told: so it is told which
				// runtime runs it, for that runtime's `serve()`.
				...(runtime !== "node" && {
					resolve: { externalConditions: [runtime, "node"] },
				}),
			},
	plugins: [
		renderer === "preact" ? preactRenderer() : reactRenderer(),
		!worker &&
			vavite({
				entries: [
					appPort === undefined
						? { entry: `/src/entry.server.${renderer}.ts` }
						: {
								entry: `/src/entry.server.${renderer}.ts`,
								type: "runnable-server",
								proxyOptions: { target: `http://localhost:${appPort}` },
							},
				],
			}),
		fsRoutes(),
		customRoutes,
		routes({
			file: `src/routes.${renderer}.gen.ts`,
			clientFile: `src/routes.${renderer}.client.gen.ts`,
			clientEntry: `src/entry.client.${renderer}.ts`,
			context: { module: "src/shared.ts", export: "shared" },
		}),
	],
});
