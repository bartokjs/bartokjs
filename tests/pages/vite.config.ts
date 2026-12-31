import { fileURLToPath } from "node:url";
import type { PagesApi, PagesOptions } from "@bartokjs/pages/vite";
import { pages as preactPages } from "@bartokjs/preact/vite";
import { pages as reactPages } from "@bartokjs/react/vite";
import preact from "@preact/preset-vite";
import react from "@vitejs/plugin-react";
import { vavite } from "vavite";
import { cloudflare } from "@cloudflare/vite-plugin";
import { fastly } from "vite-plugin-fastly";
import { createRunnableDevEnvironment, defineConfig, type Plugin } from "vite";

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

// `TARGET=fastly` is the app as a service of Fastly Compute, through
// `vite-plugin-fastly`: in development the app runs in Fastly's local
// server, which the plugin starts (on `FASTLY_PORT`), and Vite hands on to
// it. The plugin sees to the bundle (everything in it, the packages as they
// are for Fastly).
//
// Built, the plugin compiles the server's files into `app.wasm` beside
// them, once everything is built and the pages have written the manifest
// of the browser's files, which the server imports.
const compute = process.env.TARGET === "fastly";

// `TARGET=cloudflare` is the app as a Cloudflare Worker through Cloudflare's
// own plugin for Vite, which runs the worker's entry in workerd, in
// development too. (`TARGET=workerd` is the same worker built without it.)
// What it builds is in `.cloudflare/output`, whatever is said below of
// where the build goes, and `vite preview` runs it from there.
const cf = process.env.TARGET === "cloudflare";

// What a platform that makes the dependencies of the server ready (Fastly,
// Cloudflare's plugin) finds only once the app runs, since it is not in the
// app's source: what Preact's preset and the transform of JSX add, and what
// the pages look at of the browser's entry.
const late =
	renderer === "preact"
		? ["preact/debug", "preact/devtools", "preact/jsx-dev-runtime"]
		: ["react-dom/client"];

// What is built with nothing of the above is a server, and in the same
// build the app on uWebSockets.js, as a function of AWS Lambda and as a
// function of Cloud Run, each an entry beside the server's.
const plain = !worker && !compute && !cf;

const dist = worker
	? `dist/${renderer}-workerd`
	: compute
		? `dist/${renderer}-fastly`
		: `dist/${renderer}`;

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

// A plugin with what one can have beside pages: hooks before those of
// every level, a route, a function for each document that the server
// renders, hooks for the browser, and services for each side. Its modules are files of the app
// here, where a plugin that is a package names its own.
const ofQueries = (name: string) =>
	fileURLToPath(new URL(`src/plugins/queries/${name}.ts`, import.meta.url));
const queries: Plugin = {
	name: "streamed-queries",
	api: {
		bartokPages: {
			serverHooks: { module: ofQueries("server"), export: "hooks" },
			serverRoutes: { module: ofQueries("server"), export: "routes" },
			// With options, which are written into the generated routes of
			// both sides: the two halves agree on a name through them.
			serverRender: {
				module: ofQueries("server"),
				export: "render",
				options: { name: "sentQueries" },
			},
			clientHooks: {
				module: ofQueries("browser"),
				options: { name: "sentQueries" },
			},
			// The query client of each side, by one name.
			serverServices: { module: ofQueries("server"), export: "services" },
			clientServices: { module: ofQueries("browser"), export: "services" },
		} satisfies PagesApi,
	},
};

const pagesOptions: PagesOptions = {
	file: `src/routes.${renderer}.gen.ts`,
	clientFile: `src/routes.${renderer}.client.gen.ts`,
	clientEntry: `src/entry.client.${renderer}.ts`,
	context: { module: "src/shared.ts", export: "shared" },
	// The app's own services, after the plugin's: a factory for each side.
	serverServices: "src/services.server.ts",
	clientServices: "src/services.client.ts",
	trailingSlash: "redirect",
	// One page is written as a file by the build of the server, which the
	// build starts for it: there are three entries, so it is told which.
	// With Cloudflare's plugin the build is started by `vite preview`, in
	// workerd, where the page is then one of the worker's static assets.
	// Those have no headers of the app's: a `_headers` file says that what
	// Vite built never changes.
	...(cf && {
		headersFile: true,
		prerender: {
			paths: ["/prerendered"],
			command: "pnpm exec vite preview --port $PORT --strictPort",
		},
	}),
	...(plain && {
		prerender: {
			paths: ["/prerendered"],
			command: `node ${dist}/server/entry.server.${renderer}.js`,
		},
	}),
	// Built for Fastly Compute, the page is asked of the compiled service
	// in Viceroy, which the tests name (`VICEROY`, and `FASTLY_TOML` for the
	// KV Store of this machine). The browser's files are published to that
	// store first: the service asks it before the app, and answers with a
	// 500 while it is empty. Without Viceroy the build writes no page.
	...(compute &&
		process.env.VICEROY !== undefined && {
			prerender: {
				paths: ["/prerendered"],
				command:
					"node node_modules/@fastly/compute-js-static-publish/build/cli/cli/index.js publish-content --local && " +
					`"$VICEROY" serve ${dist}/server/app.wasm -C "$FASTLY_TOML" --addr 127.0.0.1:$PORT`,
			},
		}),
	// The pages of `src/routes/client` are the browser's to render:
	// their documents are shells, those of `client/loaded` with the
	// page's data and head. One file there is no page at all. And one
	// of the pages with TanStack Query is the browser's too.
	mode: (route) =>
		route.pattern === "/client/none"
			? "none"
			: route.pattern.startsWith("/client/loaded") ||
				  route.pattern === "/theme/loaded"
				? { mode: "client", data: true }
				: route.pattern.startsWith("/client") ||
					  route.pattern === "/query/client" ||
					  route.pattern === "/theme/client" ||
					  route.pattern === "/csp/client" ||
					  // One of two pages at a path: the first of the one pair,
					  // the second of the other.
					  route.page.endsWith("(member)/shell.page.tsx") ||
					  route.page.endsWith("(visitor)/back.page.tsx")
					? "client"
					: undefined,
};

export default defineConfig({
	appType: "custom",
	// What Vite keeps of the dependencies is not the same for the two, nor
	// for a platform that has them made ready in its own way.
	cacheDir: `node_modules/.vite-${renderer}${compute ? "-fastly" : cf ? "-cloudflare" : ""}`,
	resolve: {
		alias: [
			...(renderer === "preact"
				? [{ find: /^@bartokjs\/react$/, replacement: "@bartokjs/preact" }]
				: []),
			// Fastly Compute has no `AsyncLocalStorage`.
			...(compute
				? [
						{
							find: /^node:async_hooks$/,
							replacement: new URL("src/no-async-hooks.ts", import.meta.url)
								.pathname,
						},
					]
				: []),
		],
	},
	environments: {
		client: {
			build: {
				outDir: `${dist}/client`,
				rolldownOptions: {
					input: {
						"entry.client": `/src/entry.client.${renderer}.ts`,
					},
				},
			},
		},
		ssr: {
			// Where Vite is run by Bun or by Deno, its runner is told to find
			// the lines of what was thrown by itself. Left alone it asks the
			// runtime to (`process.setSourceMapsEnabled`), since the function
			// is there: but neither does it for code that is run from a
			// string, as the runner runs a module, and a stack then has the
			// lines of what Vite made of a file.
			...(plain &&
				runtime !== "node" && {
					dev: {
						createEnvironment: (name, config) =>
							createRunnableDevEnvironment(name, config, {
								runnerOptions: { sourcemapInterceptor: "prepareStackTrace" },
							}),
					},
				}),
			build: {
				outDir: `${dist}/server`,
				...(plain && {
					rolldownOptions: {
						// vavite adds the server's entry to these.
						input: {
							[`entry.uws.${renderer}`]: `/src/entry.uws.${renderer}.ts`,
							[`entry.lambda.${renderer}`]: `/src/entry.lambda.${renderer}.ts`,
							[`entry.gcf.${renderer}`]: `/src/entry.gcf.${renderer}.ts`,
							[`entry.azure.${renderer}`]: `/src/entry.azure.${renderer}.ts`,
						},
					},
				}),
				...(worker && {
					rolldownOptions: {
						input: {
							[`entry.worker.${renderer}`]: `/src/entry.worker.${renderer}.ts`,
						},
						// workerd takes every export of a worker's entry for a
						// handler, and does not start with one that is a string.
						// Vite lets the bundler export from a server's entry what
						// another file of the build imports from it (a constant
						// that a page and a server function share): not here.
						preserveEntrySignatures: "strict",
					},
				}),
				...(compute && {
					rolldownOptions: {
						input: {
							[`entry.fastly.${renderer}`]: `/src/entry.fastly.${renderer}.ts`,
						},
					},
				}),
			},
			// Fastly's local server has 128 MB for a request, and in
			// development what the app imports is made ready as it is asked
			// for, which Vite does for the packages of `node_modules` in one
			// file each. Three things keep that under the limit with React:
			//
			// - The packages of this repository are links, which Vite takes
			//   for the app's own source: so it is told of them.
			// - `process.env` is replaced while that is done, which Vite
			//   leaves alone for a server. Without it React is there with
			//   both of its builds.
			// - The files are made small. The plugin asks for that too, in
			//   options that Vite 8 no longer reads.
			...(compute && {
				keepProcessEnv: false,
				optimizeDeps: {
					include: [
						"bartokjs",
						"bartokjs/fastly",
						"bartokjs/fetch",
						"bartokjs/cookie",
						"bartokjs/forms",
						"@bartokjs/pages",
						"@bartokjs/pages/async-context",
						"@bartokjs/pages > devalue",
						`@bartokjs/${renderer}`,
						renderer === "preact"
							? "@bartokjs/preact/server-suspense"
							: "@bartokjs/react/server",
						// And what is found late (below): a request that comes
						// while those are made ready fails.
						...late,
					],
					rolldownOptions: { output: { minify: true } },
				},
			}),
			// With Cloudflare's plugin the worker's dependencies are made ready
			// before it starts, those that Vite finds in the app's source.
			// One that it finds later has the worker loaded again, and when
			// that comes while it starts, two copies of a module can meet:
			// `bartokjs` twice, and an app that does not know the other's
			// plugin, which stops Vite. So they are named.
			...(cf && { optimizeDeps: { include: late } }),
			// React asks `process` which build of it to be, and a worker has
			// none. A server is told when it is started (`NODE_ENV`).
			...(worker && {
				define: { "process.env.NODE_ENV": JSON.stringify("production") },
			}),
		},
	},
	ssr:
		compute || cf
			? {}
			: worker
				? {
						noExternal: true,
						resolve: { conditions: ["workerd", "worker", "module"] },
					}
				: {
						// As an app outside this repository has it: left for the
						// runtime to import, which chooses the `serve()` that is its
						// own. Here Vite would put it into the bundle, as it does
						// with every package that is a link.
						//
						// And the `serve()` of uWebSockets.js, which loads a
						// library that is not JavaScript.
						external: ["bartokjs", "@bartokjs/uwebsockets"],
						// A library that is written for React is given Preact in its
						// place by an alias, and an alias is Vite's: what is left
						// outside is given React itself by the runtime, and its hooks
						// find no component of React's. So it is not left outside.
						// (An app of Preact alone says `"react": "npm:@preact/compat"`
						// in its `package.json`, and needs none of this. This one is
						// built for React too.)
						...(renderer === "preact" && {
							noExternal: ["@tanstack/react-query"],
						}),
						// In development it is Vite that finds what is left outside,
						// as Node would unless it is told: so it is told which
						// runtime runs it, for that runtime's `serve()`.
						...(runtime !== "node" && {
							resolve: { externalConditions: [runtime, "node"] },
						}),
					},
	plugins: [
		// The UI library's own plugin, which an app brings itself.
		renderer === "preact" ? preact() : react(),
		// Before the pages: built, the service is compiled before the pages
		// ask it for the page that the build writes.
		compute &&
			fastly({
				fastlyDevServerAddress: `127.0.0.1:${process.env.FASTLY_PORT ?? 7676}`,
			}),
		// The pages. The app has some with parts that wait
		// (`src/routes/stream`), which Preact on the server has to be told.
		renderer === "preact"
			? preactPages({ ...pagesOptions, suspense: true })
			: reactPages(pagesOptions),
		customRoutes,
		queries,
		cf &&
			cloudflare({
				// No file of configuration: the worker is said here.
				config: (loaded) => ({
					...loaded,
					worker: {
						...loaded.worker,
						entrypoint: `src/entry.worker.${renderer}.ts`,
						compatibilityFlags: ["nodejs_compat"],
					},
				}),
				// Nothing of an account, nothing kept, nothing written.
				remoteBindings: false,
				persistState: false,
				inspectorPort: false,
				types: { generate: false },
			}),
		plain &&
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
	],
});
