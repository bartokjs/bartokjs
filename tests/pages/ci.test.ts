// Bartok Pages as a reader meets them: one app (`src/`), for each renderer,
// in Vite's development server and built, asked with `fetch` and looked at
// in a browser. Ported from the tests of Rakkas's kitchen sink
// (`testbed/kitchen-sink/ci.test.ts`), for what the pages have of it.
//
// Built, the app runs on Node (`built`), on Bun and on Deno, each with its
// own server, on uWebSockets.js (`uwebsockets`), as a function of AWS
// Lambda behind a stand-in for a function URL, which answers whole
// (`lambda`) or streams (`lambda-streamed`), as a function of Cloud Run in
// Google's Functions Framework (`functions-framework`), which reads the
// body of every request before the app is asked, as a function in the
// Azure Functions host, which the Azure Functions Core Tools start, without
// HTTP streams (`azure-functions`) and with them (`azure-functions-streams`),
// and as a Cloudflare Worker in workerd (`workerd`). In
// development Vite is run by Node (`dev`), with the app inside its server,
// and by Bun (`dev-bun`) and by Deno (`dev-deno`), where the app listens by
// itself with the runtime's own server and Vite hands on to it. And as a
// service of Fastly Compute (`dev-fastly`), in Fastly's local server, which
// `vite-plugin-fastly` starts and Vite hands on to. And with Cloudflare's
// plugin for Vite, which runs the worker in workerd, in development
// (`dev-cloudflare`) and what it built itself (`cloudflare`).
//
// What is built for Fastly Compute (`fastly`) runs in Viceroy, Fastly's
// local server, with the browser's files in a KV Store of this machine,
// where Fastly's static publisher puts them.
//
// `TEST_RENDERERS` and `TEST_MODES` name what to run, with commas: all of
// `react,preact` and the seventeen modes unless they say otherwise.
// `TEST_OUTPUT` names a folder for what each server printed, a file for
// each renderer and mode.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import {
	chromium,
	type Browser,
	type BrowserContext,
	type Page,
} from "playwright";
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "vitest";
import {
	ASIDE_PHRASE,
	ASIDE_TITLE,
	BODY_PHRASE,
	BROKEN_PHRASE,
	FOOTER_PHRASE,
	MADE_PHRASE,
	OTHER_PHRASE,
	SHELL_PHRASE,
} from "./src/markup-content.ts";
import { SECRET } from "./src/secret.ts";

const ROOT = import.meta.dirname;
const VITE = path.join(ROOT, "node_modules/vite/bin/vite.js");
// The program that the `functions-framework` command of Google's package
// is, which the package does not export: it is beside what it does export.
const FUNCTIONS_FRAMEWORK = path.join(
	path.dirname(
		createRequire(import.meta.url).resolve("@google-cloud/functions-framework"),
	),
	"main.js",
);

const listed = (value: string | undefined, all: string[]) =>
	value ? value.split(",").filter((name) => all.includes(name)) : all;
const RENDERERS = listed(process.env.TEST_RENDERERS, ["react", "preact"]);
const ALL_MODES = [
	"dev",
	"dev-bun",
	"dev-deno",
	"dev-fastly",
	"dev-cloudflare",
	"built",
	"bun",
	"deno",
	"uwebsockets",
	"lambda",
	"lambda-streamed",
	"functions-framework",
	"azure-functions",
	"azure-functions-streams",
	"workerd",
	"cloudflare",
	"fastly",
] as const;
type Mode = (typeof ALL_MODES)[number];
const MODES = listed(process.env.TEST_MODES, [...ALL_MODES]) as Mode[];

const TITLES: Record<Mode, string> = {
	dev: "in development",
	"dev-bun": "in development, on Bun",
	"dev-deno": "in development, on Deno",
	"dev-fastly": "in development, on Fastly Compute",
	"dev-cloudflare": "in development, in workerd",
	built: "built",
	bun: "built, on Bun",
	deno: "built, on Deno",
	uwebsockets: "built, on uWebSockets.js",
	lambda: "built, as a function of AWS Lambda",
	"lambda-streamed": "built, as a function of AWS Lambda that streams",
	"functions-framework": "built, as a function in Google's Functions Framework",
	"azure-functions": "built, as a function in the Azure Functions host",
	"azure-functions-streams":
		"built, as a function in the Azure Functions host with HTTP streams",
	workerd: "built, in workerd",
	cloudflare: "built and run by Cloudflare's plugin",
	fastly: "built, on Fastly Compute",
};

// Whether a runtime other than the one of the tests can be started.
const has = (command: string, version = "--version") =>
	spawnSync(command, [version], { stdio: "ignore" }).status === 0;
const missing = new Set(
	(["bun", "deno"] as const).filter(
		(runtime) =>
			(MODES.includes(runtime) || MODES.includes(`dev-${runtime}`)) &&
			!has(runtime),
	),
);
for (const runtime of missing) {
	console.warn(`Skipping the tests of the pages on ${runtime}: not found.`);
}
// Fastly's local server is started by the plugin for Vite, through the
// Fastly CLI.
const noFastly = MODES.includes("dev-fastly") && !has("fastly", "version");
if (noFastly) {
	console.warn(
		"Skipping the tests of the pages on Fastly Compute: " +
			"the Fastly CLI was not found.",
	);
}

// The Azure Functions host is started by the Azure Functions Core Tools.
const noCoreTools =
	MODES.some((mode) => mode.startsWith("azure")) && !has("func");
if (noCoreTools) {
	console.warn(
		"Skipping the tests of the pages on Azure Functions: " +
			"the Azure Functions Core Tools were not found.",
	);
}

// What was built for Fastly Compute runs in Viceroy, Fastly's local server,
// which is not to be had from npm: on the PATH, or where the Fastly CLI
// keeps the one that it downloads (as `tests/e2e` finds it).
const FASTLY_BUILT = MODES.includes("fastly");
const viceroy = !FASTLY_BUILT
	? undefined
	: has("viceroy")
		? "viceroy"
		: [
				process.platform === "darwin"
					? path.join(
							os.homedir(),
							"Library/Application Support/fastly/viceroy",
						)
					: process.platform === "win32"
						? path.join(
								process.env.APPDATA ?? os.homedir(),
								"fastly/viceroy.exe",
							)
						: path.join(
								process.env.XDG_CONFIG_HOME ??
									path.join(os.homedir(), ".config"),
								"fastly/viceroy",
							),
			].find((kept) => fs.existsSync(kept));
if (FASTLY_BUILT && viceroy === undefined) {
	console.warn(
		"Skipping the tests of what is built for Fastly Compute: " +
			"Viceroy was not found.",
	);
}

// The browser is one that Playwright downloads, which installing the
// package does not do. Without it there is nothing to run.
const browser: Browser | undefined = await chromium.launch().catch(() => {
	console.warn(
		"Skipping the tests of the pages: Playwright has no browser. " +
			"`pnpm exec playwright install --only-shell chromium` gets one.",
	);
	return undefined;
});

afterAll(async () => {
	await browser?.close();
});

for (const renderer of RENDERERS) {
	for (const mode of MODES) {
		suite(renderer, mode);
	}
}

// Builds the app for a renderer, once for all that run what was built: a
// server for Node, Bun and Deno with the entries for uWebSockets.js and for
// AWS Lambda beside it, or a worker.
const builds = new Map<string, Promise<void>>();
function build(renderer: string, worker: boolean): Promise<void> {
	const key = `${renderer} ${String(worker)}`;
	let done = builds.get(key);
	if (!done) {
		const building = run([VITE, "build"], {
			RENDERER: renderer,
			NODE_ENV: "production",
			...(worker && { TARGET: "workerd" }),
		});
		done = building.exited.then((code) => {
			if (code !== 0) {
				throw new Error("The build failed:\n" + building.output.join(""));
			}
		});
		builds.set(key, done);
	}
	return done;
}

// A port that nothing listens on.
function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.on("error", reject);
		server.listen(0, "localhost", () => {
			const { port } = server.address() as { port: number };
			server.close(() => resolve(port));
		});
	});
}

// Runs a program in the app's folder, or in another, with Node unless
// another runtime is named. What it writes is kept, for when something
// goes wrong. A program that starts others which it does not stop is run
// in a group of its own (`group`), so that they can be stopped together.
function run(
	args: string[],
	env: Record<string, string>,
	command = process.execPath,
	cwd = ROOT,
	group = false,
) {
	const output: string[] = [];
	const child = spawn(command, args, {
		cwd,
		detached: group,
		env: { ...process.env, ...env },
		stdio: ["ignore", "pipe", "pipe"],
	});
	child.stdout.on("data", (chunk: Buffer) => output.push(String(chunk)));
	child.stderr.on("data", (chunk: Buffer) => output.push(String(chunk)));
	const exited = new Promise<number | null>((resolve) =>
		child.on("exit", resolve),
	);

	return { child, output, exited };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The limit of a hook, as `vitest.config.ts` has it.
const HOOK_TIMEOUT = 180_000;

function suite(renderer: string, mode: Mode) {
	const dev = mode.startsWith("dev");
	// The runtime that is not Node, where it is another.
	const runtime = mode.endsWith("bun")
		? "bun"
		: mode.endsWith("deno")
			? "deno"
			: undefined;
	const title = `${renderer}, ${TITLES[mode]}`;
	// Where the build is: a worker has a folder of its own.
	const dist =
		mode === "workerd"
			? `dist/${renderer}-workerd`
			: mode === "fastly"
				? `dist/${renderer}-fastly`
				: `dist/${renderer}`;
	// Where the browser's files are. Cloudflare's plugin has a place of its
	// own for what it builds, one for the folder.
	const clientFiles =
		mode === "cloudflare"
			? ".cloudflare/output/v1/workers/default/assets"
			: `${dist}/client`;
	// As a service of Fastly Compute, in development or built.
	const fastly = mode.endsWith("fastly");
	// As a function in the Azure Functions host.
	const azure = mode.startsWith("azure");
	const skipped =
		!browser ||
		(runtime !== undefined && missing.has(runtime)) ||
		(mode === "dev-fastly" && noFastly) ||
		(azure && noCoreTools) ||
		(mode === "fastly" && viceroy === undefined);
	describe.skipIf(skipped)(title, () => {
		let host: string;
		let server: ChildProcess | undefined;
		// What the server printed.
		let printed: string[] = [];
		// What the build for Fastly Compute wrote.
		let builtForFastly = "";
		let context: BrowserContext;
		let page: Page;
		// A browser that runs no scripts.
		let plainContext: BrowserContext;
		let plain: Page;
		// What the browser's console had as errors, since the last `open`.
		let errors: string[] = [];

		beforeAll(async () => {
			const began = Date.now();
			const port = await freePort();
			// Where `serve()` and Vite listen unless they are told otherwise.
			host = `http://localhost:${port}`;

			let started;
			if (dev) {
				const args = [VITE, "serve", "--port", String(port), "--strictPort"];
				// Vitest says `test`, which is no mode of Vite's.
				const env = { RENDERER: renderer, NODE_ENV: "development" };
				// Vite itself on the runtime, and the app with a server of its
				// own there, on a second port (`APP_PORT`, see `src/server.ts`):
				// inside Vite's server it would be asked as Node asks.
				const own = { ...env, APP_PORT: String(await freePort()) };
				started = fastly
					? // The app in Fastly's local server, which the plugin starts
						// on a port of its own. It builds what runs the app there
						// with the compiler of `@fastly/js-compute`, by its name.
						//
						// `--force`: there the packages of this repository are
						// among what Vite makes ready once and keeps
						// (`vite.config.ts`), and it does not see that one was
						// built again.
						run([...args, "--force"], {
							...env,
							TARGET: "fastly",
							FASTLY_PORT: String(await freePort()),
							PATH:
								path.join(ROOT, "node_modules/.bin") +
								path.delimiter +
								(process.env.PATH ?? ""),
						})
					: mode === "dev-cloudflare"
						? // The app as a worker in workerd, which Cloudflare's
							// plugin for Vite starts and asks.
							run(args, {
								...env,
								TARGET: "cloudflare",
								WRANGLER_SEND_METRICS: "false",
							})
						: runtime === "bun"
							? run(["--bun", ...args], own, "bun")
							: runtime === "deno"
								? run(["run", "-A", ...args], own, "deno")
								: run(args, env);
			} else if (mode === "cloudflare") {
				// Built here and not once for all: what the plugin builds has
				// one place, whichever renderer it is for. `vite preview` runs
				// it in workerd, with the browser's files as its assets.
				const env = {
					RENDERER: renderer,
					NODE_ENV: "production",
					TARGET: "cloudflare",
					WRANGLER_SEND_METRICS: "false",
				};
				const building = run([VITE, "build"], env);
				if ((await building.exited) !== 0) {
					throw new Error("The build failed:\n" + building.output.join(""));
				}
				started = run(
					[VITE, "preview", "--port", String(port), "--strictPort"],
					env,
				);
			} else if (mode === "fastly") {
				// The plugin runs the compiler of `@fastly/js-compute` by its
				// name.
				// The store of this machine, which Viceroy is told of in a
				// file: by the tests, and by the build, which starts the
				// service to ask it for the page that it writes.
				const config = path.join(ROOT, dist, "fastly.toml");
				fs.mkdirSync(path.join(ROOT, dist), { recursive: true });
				fs.writeFileSync(
					config,
					[
						"manifest_version = 3",
						'name = "bartok-pages-tests"',
						'language = "javascript"',
						"",
						"[local_server.kv_stores.bartok-pages-tests-files]",
						`file = ${JSON.stringify(path.join(ROOT, "dist/fastly-static-publisher/kvstore.json"))}`,
						'format = "json"',
						"",
					].join("\n"),
				);
				const env = {
					RENDERER: renderer,
					NODE_ENV: "production",
					TARGET: "fastly",
					VICEROY: viceroy!,
					FASTLY_TOML: config,
					PATH:
						path.join(ROOT, "node_modules/.bin") +
						path.delimiter +
						(process.env.PATH ?? ""),
				};
				const building = run([VITE, "build"], env);
				if ((await building.exited) !== 0) {
					throw new Error("The build failed:\n" + building.output.join(""));
				}
				builtForFastly = building.output.join("");

				// The browser's files once more, now with the page that the
				// build wrote, into the KV Store of this machine. A service
				// whose store has nothing answers every request with a 500.
				const publishing = run(
					[
						"node_modules/@fastly/compute-js-static-publish/build/cli/cli/index.js",
						"publish-content",
						"--local",
					],
					env,
				);
				if ((await publishing.exited) !== 0) {
					throw new Error(
						"Publishing the files failed:\n" + publishing.output.join(""),
					);
				}
				host = `http://127.0.0.1:${port}`;
				started = run(
					[
						"serve",
						path.join(ROOT, dist, "server/app.wasm"),
						"-C",
						config,
						"--addr",
						`127.0.0.1:${port}`,
					],
					{},
					viceroy,
				);
			} else if (mode === "workerd") {
				await build(renderer, true);
				started = run(["workerd.ts"], {
					RENDERER: renderer,
					PORT: String(port),
				});
			} else if (mode === "uwebsockets") {
				await build(renderer, false);
				started = run([`${dist}/server/entry.uws.${renderer}.js`], {
					PORT: String(port),
					NODE_ENV: "production",
				});
			} else if (mode === "lambda" || mode === "lambda-streamed") {
				await build(renderer, false);
				started = run(["lambda.ts"], {
					RENDERER: renderer,
					PORT: String(port),
					NODE_ENV: "production",
					STREAMED: mode === "lambda" ? "0" : "1",
				});
			} else if (mode === "functions-framework") {
				await build(renderer, false);
				started = run(
					[
						FUNCTIONS_FRAMEWORK,
						`--source=${path.join(ROOT, dist, `server/entry.gcf.${renderer}.js`)}`,
						"--target=app",
						`--port=${port}`,
					],
					{ NODE_ENV: "production" },
				);
			} else if (azure) {
				await build(renderer, false);
				// A function app: a folder with the host's configuration and
				// a `package.json` that names the function's file.
				const folder = path.join(ROOT, dist, "azure");
				fs.mkdirSync(folder, { recursive: true });
				fs.writeFileSync(
					path.join(folder, "host.json"),
					JSON.stringify({
						version: "2.0",
						extensions: { http: { routePrefix: "" } },
					}),
				);
				fs.writeFileSync(
					path.join(folder, "package.json"),
					JSON.stringify({
						type: "module",
						main: `../server/entry.azure.${renderer}.js`,
					}),
				);
				started = run(
					["start", "--port", String(port)],
					{
						NODE_ENV: "production",
						// In the place of a `local.settings.json`.
						FUNCTIONS_WORKER_RUNTIME: "node",
						FUNCTIONS_CORE_TOOLS_TELEMETRY_OPTOUT: "1",
						AZURE_HTTP_STREAMS: mode === "azure-functions" ? "0" : "1",
					},
					"func",
					folder,
					true,
				);
			} else {
				await build(renderer, false);
				const entry = `${dist}/server/entry.server.${renderer}.js`;
				const env = { PORT: String(port), NODE_ENV: "production" };
				started =
					runtime === "bun"
						? run([entry], env, "bun")
						: runtime === "deno"
							? run(["run", "-A", entry], env, "deno")
							: run([entry], env);
			}

			server = started.child;
			printed = started.output;
			let gone = false;
			void started.exited.then(() => (gone = true));

			// Before the hook's own limit, which would say nothing of what
			// the server did.
			const until = began + HOOK_TIMEOUT - 10_000;
			let last = "nothing";
			for (;;) {
				if (gone) {
					throw new Error("The server stopped:\n" + started.output.join(""));
				}

				const ready = await fetch(host + "/", {
					signal: AbortSignal.timeout(20_000),
				}).then(
					async (response) => {
						const body = await response.text();
						last = `${response.status} ${body.slice(0, 300)}`;
						return response.status === 200 && body.includes("Hello world!");
					},
					(error: unknown) => {
						last = String(error);
						return false;
					},
				);
				if (ready) break;
				if (Date.now() > until) {
					throw new Error(
						`The server did not answer in time. The last answer: ${last}\nWhat it printed:\n${started.output.join("")}`,
					);
				}
				await sleep(250);
			}

			context = await browser!.newContext({
				viewport: { width: 1200, height: 800 },
			});
			page = await context.newPage();
			page.on("console", (message) => {
				if (message.type() === "error") errors.push(message.text());
			});
			page.on("pageerror", (error) => errors.push(String(error)));

			plainContext = await browser!.newContext({ javaScriptEnabled: false });
			plain = await plainContext.newPage();

			if (dev) {
				// Vite looks at what the app depends on when it is first asked,
				// and may load the document again once it has.
				await page.goto(host + "/");
				await sleep(2_000);
			}
		});

		afterAll(async () => {
			await context?.close();
			await plainContext?.close();
			if (server && server.exitCode === null) {
				const exited = new Promise((resolve) => server!.on("exit", resolve));
				if (azure) {
					// The host does not stop when it is asked to, and has
					// started the worker.
					process.kill(-server.pid!, "SIGKILL");
				} else {
					server.kill("SIGTERM");
				}
				await exited;
			}

			// For a failure that only the server's own words explain.
			if (process.env.TEST_OUTPUT) {
				fs.mkdirSync(process.env.TEST_OUTPUT, { recursive: true });
				fs.writeFileSync(
					path.join(process.env.TEST_OUTPUT, `${renderer}-${mode}.txt`),
					printed.join(""),
				);
			}
		});

		// In development Fastly's local server runs each request in an
		// instance of its own, which asks Vite for every module of the app
		// again, each over a connection of its own (`vite-plugin-fastly`'s
		// runner): about 145 for one request of this app. A closed
		// connection keeps its port for 30 seconds on macOS, of 16,384 that
		// a machine has, and with none left a connection to Vite is refused
		// and the service answers with a 500. So a test waits there while
		// too many are kept. (Linux uses such a port again for a connection
		// of the machine to itself.)
		if (mode === "dev-fastly" && process.platform === "darwin") {
			const kept = () =>
				Number(
					spawnSync("sh", ["-c", "netstat -an -p tcp | grep -c TIME_WAIT"], {
						encoding: "utf8",
					}).stdout,
				);
			beforeEach(async () => {
				while (kept() > 11_000) await sleep(1_000);
			}, HOOK_TIMEOUT);
		}

		// Goes to a page and waits until it is the browser's.
		async function open(pathname: string) {
			errors = [];
			await page.goto(host + pathname);
			await page.locator("body.hydrated").waitFor();
		}

		// Waits until the page says something.
		const sees = (text: string, on = page) =>
			on.waitForFunction(
				(wanted) => document.body?.innerText.includes(wanted),
				text,
			);

		const get = (pathname: string, init?: RequestInit) =>
			fetch(host + pathname, init);

		// A document as text, without what React puts between two texts.
		const read = (pathname: string) =>
			get(pathname).then(async (response) => ({
				status: response.status,
				html: (await response.text()).replaceAll("<!-- -->", ""),
			}));

		// The requests for a page's data that the browser makes.
		async function dataRequests(during: () => Promise<unknown>) {
			const asked: string[] = [];
			const listen = (request: { url(): string }) => {
				const { pathname } = new URL(request.url());
				if (pathname.startsWith("/_app/data/")) asked.push(pathname);
			};
			page.on("request", listen);
			try {
				await during();
			} finally {
				page.off("request", listen);
			}

			return asked;
		}

		// The document was not loaded again if what was put on its window
		// is still there.
		const mark = () =>
			page.evaluate(() => void ((window as { marked?: true }).marked = true));
		const marked = () =>
			page.evaluate(() => (window as { marked?: true }).marked === true);
		// The next answer with a page's data says that it is of another build,
		// as after a deploy. The one alone: a document that is loaded for it
		// may ask again.
		async function fromAnotherBuild(during: () => Promise<unknown>) {
			let changed = 0;
			const data = "**/_app/data/**";
			await page.route(
				data,
				async (route) => {
					const response = await route.fetch();
					const values = (await response.json()) as [
						{ pages: number },
						...unknown[],
					];
					values[values[0].pages] = "another";
					changed++;
					await route.fulfill({ response, json: values });
				},
				{ times: 1 },
			);
			try {
				await during();
			} finally {
				await page.unroute(data);
			}

			expect(changed).toBe(1);
		}

		// Lets what waits for the tests go on, once something does: a load or
		// a part of a page (`src/hold.ts`). On Fastly Compute it goes on by
		// itself.
		async function letGo() {
			while (!fastly) {
				const released = await get("/release").then((r) => r.text());
				if (released !== "0") break;
				await sleep(50);
			}
		}

		test.runIf(mode === "fastly")("the service is compiled once", () => {
			// After the pages wrote the manifest of the browser's files,
			// which the service names its scripts and styles by.
			expect(builtForFastly.match(/Building Fastly WASM module/g)).toHaveLength(
				1,
			);
		});

		test("is asked through the adapter of what runs it", async () => {
			const adapter = await get("/adapter").then((response) => response.text());
			expect(adapter).toBe(
				mode === "workerd" || mode.endsWith("cloudflare")
					? "cloudflare"
					: fastly
						? "fastly"
						: mode === "uwebsockets"
							? "uwebsockets"
							: mode.startsWith("lambda")
								? "aws-lambda"
								: azure
									? "azure-functions"
									: (runtime ?? "node-http"),
			);
		});

		describe("a page and its data", () => {
			test("renders preloaded data", async () => {
				const { status, html } = await read("/");
				expect(status).toBe(200);
				expect(html).toContain(`<p id="metadata">Metadata: 2</p>`);
				expect(html).toContain("<title>The page title</title>");
				expect(html).toContain("This is a shared header.");
			});

			test("decodes page params", async () => {
				const response = await get("/page-params/unescape%20me");
				expect(response.status).toBe(200);
				const html = await response.text();
				expect(html).toContain(`<p id="param">unescape me</p>`);
				expect(html).toContain("<title>unescape me</title>");
				// And what a component reads with the hook.
				expect(html).toContain(`<p id="hooked">unescape me</p>`);
			});

			test("gives a component the params of its own page, after a navigation too", async () => {
				await open("/page-params/one");
				expect(await page.locator("#hooked").textContent()).toBe("one");

				await page.click("#next");
				await page.waitForFunction(
					() => document.querySelector("#hooked")?.textContent === "one next",
				);
				expect(await page.locator("#param").textContent()).toBe("one next");
				expect(errors).toEqual([]);
			});

			test("has a slash in its path for two dashes in its file's name", async () => {
				const response = await get("/page-params/dashed/a%20b/end");
				expect(response.status).toBe(200);
				expect(await response.text()).toContain(`<p id="param">a b</p>`);

				// And is the browser's: its routes find it at that path too.
				await open("/page-params/dashed/c/end");
				expect(await page.locator("#param").textContent()).toBe("c");
				expect(errors).toEqual([]);
			});

			test("doesn't unescape the rest of a path", async () => {
				const response = await get("/page-params/spread/escape%2Fme");
				expect(response.status).toBe(200);
				// With HTTP streams the Azure Functions host escapes the
				// percent sign of an escaped slash again before the function
				// has the path.
				expect(await response.text()).toContain(
					mode === "azure-functions-streams"
						? `<p id="param">/escape%252Fme</p>`
						: `<p id="param">/escape%2Fme</p>`,
				);
			});

			test("matches non-ascii paths", async () => {
				const response = await get("/non-ascii/😀");
				expect(response.status).toBe(200);
				expect(await response.text()).toContain("<h1>😀</h1>");
			});

			test("sets status and headers", async () => {
				const response = await get("/status");
				expect(response.status).toBe(400);
				expect(response.headers.get("x-custom-header")).toBe("Custom value");
				expect(response.headers.get("x-method")).toBe("GET");
			});

			test("renders interactive page", async () => {
				await open("/");
				const button = page.locator("button");
				await button.click();
				await page.waitForFunction(
					() => document.querySelector("button")?.textContent === "Clicked: 1",
				);
				expect(errors).toEqual([]);
			});

			test("useId result matches SSR", async () => {
				const html = await get("/use-id").then((response) => response.text());
				const rendered = /data-id="([^"]+)"/.exec(html)?.[1];
				expect(rendered).toBeTruthy();

				await open("/use-id");
				expect(
					await page.evaluate(() => {
						const element = document.getElementById("use-id")!;
						return [element.dataset.id, element.textContent];
					}),
				).toEqual([rendered, rendered]);
				// A page that the browser did not make the same says so there.
				expect(errors).toEqual([]);
			});

			test("a page that the build wrote is sent as a file, and taken over", async () => {
				// Where the app sends the client's files itself, the server
				// that the build started was told what it was started for. A
				// worker is not: with Cloudflare's plugin the page is written
				// all the same, and is one of the worker's static assets. Nor
				// is a service of Fastly Compute, whose page is in the KV
				// Store with the browser's files.
				const told = [
					"built",
					"bun",
					"deno",
					"uwebsockets",
					"lambda",
					"lambda-streamed",
					"functions-framework",
					"azure-functions",
					"azure-functions-streams",
				].includes(mode);
				const written = told || mode === "cloudflare" || mode === "fastly";

				const response = await get("/prerendered");
				const html = await response.text();
				expect(html).toContain(told ? ">the build<" : ">a request<");

				if (written) {
					const file = (name: string) =>
						fs.readFileSync(path.join(ROOT, clientFiles, name), "utf8");
					expect(html).toBe(file("prerendered.html"));
					expect(response.headers.get("cache-control")).toBe(
						"public, max-age=0, must-revalidate",
					);
					expect(response.headers.get("etag")).toBeTruthy();

					// Its data too, where the browser asks for it.
					const data = await get("/_app/data/prerendered/data.json");
					expect(await data.text()).toBe(
						file("_app/data/prerendered/data.json"),
					);
					expect(data.headers.get("cache-control")).toBe(
						"public, max-age=0, must-revalidate",
					);

					// And what Vite built is never asked for again: the app
					// says so where it sends the files, a `_headers` file where
					// Cloudflare does.
					const [built] = fs
						.readdirSync(path.join(ROOT, clientFiles, "_app/assets"))
						.filter((name) => name.startsWith("entry.client"));
					const asset = await get(`/_app/assets/${built}`);
					await asset.arrayBuffer();
					expect(asset.headers.get("cache-control")).toBe(
						"public, max-age=31536000, immutable",
					);
				}

				await open("/prerendered");
				await page.locator("#count").click();
				await page.waitForFunction(
					() => document.getElementById("count")?.textContent === "1",
				);
				expect(errors).toEqual([]);
			});

			test("the server's own is not sent to the browser", async () => {
				if (dev) {
					const module = await get("/src/routes/(home).page.tsx").then(
						(response) => response.text(),
					);
					expect(module).toContain("Hello world!");
					expect(module).not.toContain("serverLoad");
					expect(module).not.toContain("secret");
				} else {
					const folder = path.join(ROOT, clientFiles, "_app/assets");
					const files = fs.readdirSync(folder);
					expect(files.length).toBeGreaterThan(10);
					for (const file of files) {
						expect(
							fs.readFileSync(path.join(folder, file), "utf8"),
							file,
						).not.toContain(SECRET);
					}
				}
			});

			test("a file that is one side's alone, by its name, is names alone for the other", async () => {
				const WORD = "kept-by-the-server-alone";
				const MARK = "kept-by-the-browser-alone";

				await open("/sides");
				// The server has its own file, and of the browser's the names.
				expect(await page.locator("#server").textContent()).toBe(
					`string undefined ${WORD.length}`,
				);
				// The browser the other way. A query of the server's file is
				// still what asks the server.
				await page.waitForFunction(
					() => document.getElementById("browser")?.textContent !== "",
				);
				expect(await page.locator("#browser").textContent()).toBe(
					`undefined undefined function ${WORD.length} ${MARK}`,
				);
				expect(errors).toEqual([]);

				if (dev) {
					// Vite's own server is asked, where the app listens beside it.
					const module = await page.evaluate(() =>
						fetch("/src/routes/sides/word.server.ts").then((r) => r.text()),
					);
					expect(module).toContain("askLength");
					expect(module).not.toContain(WORD);
				} else {
					const read = (folder: string): [string, string][] =>
						fs
							.readdirSync(folder, { withFileTypes: true, recursive: true })
							.filter((entry) => entry.isFile() && /\.m?js$/.test(entry.name))
							.map((entry) => {
								const file = path.join(entry.parentPath, entry.name);
								return [file, fs.readFileSync(file, "utf8")];
							});

					const forBrowser = read(path.join(ROOT, clientFiles, "_app/assets"));
					expect(forBrowser.length).toBeGreaterThan(10);
					for (const [file, code] of forBrowser) {
						expect(code, file).not.toContain(WORD);
					}
					expect(forBrowser.some(([, code]) => code.includes(MARK))).toBe(true);
					// Nor the ID of the build, which would give the files another
					// name each time: the document says it.
					const [values] = /(?<=id="bartok-pages-data"[^>]*>).*?(?=<)/s.exec(
						await (await get("/sides")).text(),
					)!;
					const payload = JSON.parse(values) as [
						{ pages: number },
						...unknown[],
					];
					const build = payload[payload[0].pages] as string;
					expect(build).toMatch(/^[0-9a-f]{8}$/);
					for (const [file, code] of forBrowser) {
						expect(code, file).not.toContain(build);
					}

					// And the server's files, where the build has them apart.
					const server = path.join(ROOT, dist, "server");
					if (mode !== "cloudflare" && fs.existsSync(server)) {
						const forServer = read(server);
						expect(forServer.some(([, code]) => code.includes(WORD))).toBe(
							true,
						);
						for (const [file, code] of forServer) {
							expect(code, file).not.toContain(MARK);
						}
					}
				}
			});

			test("doesn't flash unstyled content", async () => {
				// Without a script, the style is there if the document has it.
				await plain.goto(host + "/css");
				expect(
					await plain
						.locator("h1")
						.evaluate((element) => getComputedStyle(element).color),
				).toBe("rgb(255, 0, 0)");
			});
		});

		describe.runIf(dev)("an edit, in development", () => {
			const file = (name: string) => path.join(ROOT, "src/routes", name);

			test("hot reloads page", { retry: 2, timeout: 40_000 }, async () => {
				await open("/");
				await page.locator("button").click();
				await page.waitForFunction(
					() => document.querySelector("button")?.textContent === "Clicked: 1",
				);

				const home = file("(home).page.tsx");
				const before = fs.readFileSync(home, "utf8");
				fs.writeFileSync(
					home,
					before.replace("Hello world!", "Hot reloadin'!"),
				);

				try {
					await page.waitForFunction(
						() =>
							document.body?.innerText.includes("Hot reloadin'!") &&
							document.querySelector("button")?.textContent === "Clicked: 1",
						undefined,
						{ timeout: 15_000 },
					);
				} finally {
					// The watcher drops a change of a file that comes within
					// 50 milliseconds of the last one.
					await sleep(100);
					fs.writeFileSync(home, before);
				}

				await sees("Hello world!");
			});

			test(
				"newly created page appears",
				{ retry: 2, timeout: 40_000 },
				async () => {
					await open("/not-yet-created");
					await sees("Not Found");

					const created = file("not-yet-created.page.tsx");
					fs.writeFileSync(
						created,
						`export default function NewPage() {\n\treturn <h1>I'm a new page!</h1>;\n}\n`,
					);

					try {
						await sees("I'm a new page!");
						fs.rmSync(created);
						await sees("Not Found");
					} finally {
						fs.rmSync(created, { force: true });
					}
				},
			);

			test(
				"a page whose file has its name decomposed is at the composed path",
				{ retry: 2, timeout: 40_000 },
				async () => {
					// What a browser sends for the word as it is typed, and
					// the name as some file systems and tools have it.
					const composed = "\u00fcr\u00fcn";
					const decomposed = composed.normalize("NFD");
					expect(decomposed).not.toBe(composed);

					await open("/non-ascii/" + composed);
					await sees("Not Found");

					const created = file(`non-ascii/${decomposed}.page.tsx`);
					fs.writeFileSync(
						created,
						`export default function ComposedPage() {\n\treturn <h1>A composed path</h1>;\n}\n`,
					);

					try {
						await sees("A composed path");
						fs.rmSync(created);
						await sees("Not Found");
					} finally {
						fs.rmSync(created, { force: true });
					}
				},
			);

			test(
				"newly created layout appears",
				{ retry: 2, timeout: 40_000 },
				async () => {
					await open("/new-layout");
					await sees("A page that may get a layout");

					const created = file("new-layout/layout.tsx");
					fs.writeFileSync(
						created,
						`import type { ReactNode } from "react";\n\n` +
							`export default function NewLayout(props: { children: ReactNode }) {\n` +
							`\treturn (\n\t\t<div id="new-layout">\n\t\t\t<h2>New layout</h2>\n\t\t\t{props.children}\n\t\t</div>\n\t);\n}\n`,
					);

					try {
						await sees("New layout");
						await sees("A page that may get a layout");
						fs.rmSync(created);
						await page.waitForFunction(
							() =>
								!document.body?.innerText.includes("New layout") &&
								document.body?.innerText.includes(
									"A page that may get a layout",
								),
						);
					} finally {
						fs.rmSync(created, { force: true });
					}
				},
			);
		});

		describe("the head", () => {
			test("sets page title", async () => {
				await open("/title");
				expect(await page.title()).toBe("Page title");
			});

			test("cascade head tags in SSR", async () => {
				const html = await get("/head").then((response) => response.text());
				expect(html).toContain("<title>The head page</title>");
				expect(html).toMatch(/<html[^>]* class="head-page"/);
				expect(html).toMatch(/<html[^>]* lang="en"/);
				expect(html).toContain(`rel="canonical"`);
			});

			test("sets head tags, and takes them away", async () => {
				await open("/head");
				await page.waitForFunction(
					() =>
						document.querySelector("link[rel=canonical]") !== null &&
						document.documentElement.lang === "en" &&
						document.documentElement.className === "head-page",
				);

				await mark();
				await page.locator("main a").click();
				await sees("Elsewhere");
				await page.waitForFunction(
					() =>
						document.querySelector("link[rel=canonical]") === null &&
						document.documentElement.lang === "en" &&
						document.documentElement.className === "",
				);
				expect(await marked()).toBe(true);
			});

			test("cascade head tags", async () => {
				await open("/head");
				await page.waitForFunction(() => document.title === "The head page");
				await page.locator("main a").click();
				await page.waitForFunction(() => document.title === "Head page 2");
			});

			test("says the title of a page that came to a screen reader", async () => {
				await open("/head");
				const said = () =>
					page.evaluate(() => {
						const region = document.getElementById("bartok-pages-announcer")!;
						return [region.getAttribute("aria-live"), region.textContent];
					});
				// A document that was loaded is the browser's to say.
				expect(await said()).toEqual(["assertive", ""]);

				await page.locator("main a").click();
				await page.waitForFunction(
					() =>
						document.getElementById("bartok-pages-announcer")!.textContent ===
						"Head page 2",
				);
				// With the focus where a new document has it.
				expect(
					await page.evaluate(() => document.activeElement?.localName),
				).toBe("body");
			});
		});

		// A layout's `head` has a script that sets the class of a dark mode
		// from the visitor's choice, or from the system's.
		describe("a dark mode by a script of the head", () => {
			interface Themed {
				themeRuns?: number;
				themeAt?: number;
			}

			const theme = () =>
				page.evaluate(() => {
					const [entry] = performance.getEntriesByType(
						"navigation",
					) as PerformanceNavigationTiming[];
					const paint = performance
						.getEntriesByType("paint")
						.find(({ name }) => name === "first-paint");
					return {
						classes: [...document.documentElement.classList].sort(),
						runs: (window as Themed).themeRuns,
						at: (window as Themed).themeAt!,
						// When the browser had read the whole document.
						read: entry!.domInteractive,
						painted: paint?.startTime,
						scripts: document.querySelectorAll(
							"head script:not([type]):not([src])",
						).length,
						background: getComputedStyle(document.body).backgroundColor,
						chosen: localStorage.getItem("theme"),
					};
				});

			afterEach(async () => {
				await page.emulateMedia({ colorScheme: null });
				await page.evaluate(() => localStorage.removeItem("theme"));
			});

			// For a page that the server renders, and for the shell of one
			// that the browser renders, with the page's data and without.
			test.each(["/theme", "/theme/loaded", "/theme/client"])(
				"the script runs before anything is painted: %s",
				async (pathname) => {
					const html = await get(pathname).then((r) => r.text());
					// Before the styles and the modules, which come after the
					// mark.
					expect(html).toMatch(
						/<html class="themed"[^>]*><head>.*<script>\(function \(\) \{.*?<\/script><meta name="bartok-pages-head-end"/s,
					);

					await page.emulateMedia({ colorScheme: "dark" });
					await open(pathname);
					const seen = await theme();
					expect(seen.classes).toEqual(["dark", "themed"]);
					expect(seen.background).toBe("rgb(0, 0, 0)");
					// Once: the browser's head takes the script as it is.
					expect(seen.runs).toBe(1);
					expect(seen.scripts).toBe(1);
					// While the document was read, so before its body was
					// there: the modules run after that.
					expect(seen.at).toBeLessThan(seen.read);
					if (seen.painted !== undefined) {
						expect(seen.at).toBeLessThan(seen.painted);
					}
					expect(errors).toEqual([]);
				},
			);

			test("a choice is kept over the system's, from page to page and in a new document", async () => {
				await page.emulateMedia({ colorScheme: "dark" });
				await open("/theme");
				expect((await theme()).classes).toEqual(["dark", "themed"]);

				await page.locator("#toggle").click();
				expect(await theme()).toMatchObject({
					classes: ["themed"],
					chosen: "light",
				});

				// To another page of the layout: the class is not the head's,
				// which leaves it alone, and the script does not run again.
				await mark();
				await page.locator("#to-theme-other").click();
				await sees("Another page with a theme");
				await page.locator("#toggle").click();
				expect(await theme()).toMatchObject({
					classes: ["dark", "themed"],
					chosen: "dark",
					runs: 1,
				});

				// To a page that the browser renders.
				await page.locator("#to-theme-client").click();
				await sees("A page of the browser with a theme");
				expect(await theme()).toMatchObject({
					classes: ["dark", "themed"],
					runs: 1,
				});

				// Out of the layout: its script and its own class go, and what
				// the script set stays.
				await page.locator("#to-title").click();
				await page.waitForFunction(() => document.title === "Page title");
				expect(await theme()).toMatchObject({
					classes: ["dark"],
					scripts: 0,
					runs: 1,
				});

				// And in again: a script that the browser's head adds runs
				// then, as any script that is put into a document.
				await page.goBack();
				await sees("A page of the browser with a theme");
				await page.waitForFunction(
					() => (window as { themeRuns?: number }).themeRuns === 2,
				);
				expect(await theme()).toMatchObject({
					classes: ["dark", "themed"],
					scripts: 1,
				});
				expect(await marked()).toBe(true);

				// A new document, for a system that is light now.
				await page.emulateMedia({ colorScheme: "light" });
				await page.reload();
				await page.locator("body.hydrated").waitFor();
				const again = await theme();
				expect(again.classes).toEqual(["dark", "themed"]);
				expect(again.at).toBeLessThan(again.read);
				expect(errors).toEqual([]);
			});
		});

		describe("going from page to page", () => {
			test("performs client-side navigation", async () => {
				// Whatever an earlier run left waiting.
				await get("/release");
				await open("/nav");
				await mark();

				await page.locator("#state").click();
				await sees("State test: 1");

				await page.locator("#to-a").click();
				// The page is on its way: its load waits for the tests.
				await sees(`Navigating to: ${host}/nav/a?hold`);
				expect(await page.evaluate(() => location.pathname)).toBe("/nav/a");
				await sees("Client-side navigation test page home");

				// Relative links are still from the page that is shown.
				expect(
					await page
						.locator("#relative-link")
						.evaluate((element) => (element as HTMLAnchorElement).href),
				).toBe(host + "/relative");

				await letGo();

				await sees("Client-side navigation test page A");
				await page.waitForFunction(
					() => !document.body.innerText.includes("Navigating to"),
				);
				// The layout was not made again, nor the document loaded.
				await sees("State test: 1");
				expect(await marked()).toBe(true);
				expect(
					await page
						.locator("#relative-link")
						.evaluate((element) => (element as HTMLAnchorElement).href),
				).toBe(host + "/nav/relative");
			});

			test("goes to a page from a transition of the app's own", async () => {
				await open("/nav");
				await mark();
				await page.locator("#to-b-in-transition").click();
				await sees("Client-side navigation test page B");
				expect(page.url()).toBe(host + "/nav/b");
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			test("follows the links of HTML that came as it is", async () => {
				await open("/nav/content");
				await mark();

				// Whether a click was taken by the app, as the document hears
				// it after everything inside: it is kept from the browser
				// there, so that nothing is followed twice.
				const taken = (id: string) =>
					page.evaluate(
						(id) =>
							new Promise<boolean>((resolve) => {
								document.addEventListener(
									"click",
									(event) => {
										resolve(event.defaultPrevented);
										event.preventDefault();
									},
									{ once: true },
								);
								document.getElementById(id)!.click();
							}),
						id,
					);

				// A link that opens elsewhere is the browser's.
				expect(await taken("new-tab")).toBe(false);
				expect(page.url()).toBe(host + "/nav/content");

				// A click on what is inside a link.
				await page.locator("#plain em").click();
				await sees("Client-side navigation test page B");
				expect(page.url()).toBe(host + "/nav/b");
				expect(await marked()).toBe(true);

				// A link of the app inside is followed once, by itself.
				await page.goBack();
				await sees("Client-side navigation test page content");
				const entries = await page.evaluate(() => history.length);
				await page.locator("#own").click();
				await sees("Client-side navigation test page B");
				expect(await page.evaluate(() => history.length)).toBe(entries);
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			test("restores scroll position", async () => {
				await open("/nav?scroll=1");
				await page.evaluate(() =>
					document.querySelector("footer")?.scrollIntoView(),
				);
				await page.waitForFunction(() => window.scrollY > 0);

				const left = await page.evaluate(() => window.scrollY);
				// Clicked by a script: a pointer would be scrolled to first.
				await page
					.locator("#to-b-below")
					.evaluate((element) => (element as HTMLElement).click());
				await sees("Client-side navigation test page B");
				// A page that is come to starts at its top.
				expect(await page.evaluate(() => window.scrollY)).toBe(0);

				await page.goBack();
				await sees("Client-side navigation test page home");
				// And one that is come back to, where it was left.
				await page.waitForFunction((y) => window.scrollY === y, left);
				expect(left).toBeGreaterThan(0);
			});

			test("hash anchors don't crash", async () => {
				await open("/hash-anchor");
				await mark();
				await page.locator("#down").click();
				await page.waitForFunction(
					() => document.documentElement.scrollTop !== 0,
				);
				expect(await page.evaluate(() => location.hash)).toBe("#bottom");

				// A link that is the browser's own.
				await page.locator("#up").click();
				await page.waitForFunction(
					() => document.documentElement.scrollTop < 200,
				);
				expect(await page.evaluate(() => location.hash)).toBe("#top");
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			test("blocks link navigation", async () => {
				await open("/blocker");
				await page.locator("input").fill("Hello");

				await page.locator("main a").click();
				await page.locator("#stay").click();
				await page.locator("#stay").waitFor({ state: "detached" });
				expect(page.url()).not.toContain("elsewhere");
				expect(await page.locator("input").inputValue()).toBe("Hello");

				await page.locator("main a").click();
				await page.locator("#leave").click();
				await sees("Elsewhere");
				expect(page.url()).toContain("elsewhere");
			});

			test("blocks back navigation", async () => {
				await open("/blocker/elsewhere");
				await page.locator("main a").click();
				await page.locator("input").fill("Hello");

				await page.goBack();
				await page.locator("#stay").click();
				await page.locator("#stay").waitFor({ state: "detached" });
				await page.waitForFunction(() => !location.href.includes("elsewhere"));
				expect(await page.locator("input").inputValue()).toBe("Hello");

				await page.goBack();
				await page.locator("#leave").click();
				await sees("Elsewhere");
				await page.waitForFunction(() => location.href.includes("elsewhere"));
			});
		});

		describe("redirects", () => {
			test("sets redirect status", async () => {
				const response = await get("/redirect/shallow", {
					redirect: "manual",
				});
				expect(response.status).toBe(302);
				expect(response.headers.get("location")).toBe("/redirect/target");
			});

			test("redirects", async () => {
				await page.goto(host + "/redirect/shallow");
				await sees("Redirected");
				expect(page.url()).toBe(host + "/redirect/target");
			});

			test("redirects with client-side nav", async () => {
				await open("/redirect/links");
				await mark();
				await page.locator("main a").click();
				await sees("Redirected");
				expect(page.url()).toBe(host + "/redirect/target");
				expect(await marked()).toBe(true);

				// The page that redirects is not an entry of the history.
				await page.goBack();
				await sees("A page that redirects");
			});
		});

		describe("a slash at the end of a page's path", () => {
			test("is redirected in a document's URL", async () => {
				const response = await get("/redirect/target/?a=1", {
					redirect: "manual",
				});
				expect(response.status).toBe(308);
				expect(response.headers.get("location")).toBe("/redirect/target?a=1");
				// A catch-all page too.
				expect((await get("/page-params/spread/a/")).url).toBe(
					host + "/page-params/spread/a",
				);
			});

			test("does not reach the address bar on a navigation", async () => {
				await open("/redirect/links");
				await mark();
				await page.locator("main a").evaluate((link) => {
					(link as HTMLAnchorElement).href = "/redirect/target/?a=1";
				});
				await page.locator("main a").click();
				await sees("Redirected");
				expect(page.url()).toBe(host + "/redirect/target?a=1");
				expect(await marked()).toBe(true);
			});
		});

		describe("a page that is not there", () => {
			test("handles 404", async () => {
				const response = await get("/not-found");
				expect(response.status).toBe(404);
				const body = await response.text();
				expect(body).toContain("Not Found");
				expect(body).toContain("This is a shared header.");
			});

			test("handles 404 with layout", async () => {
				const response = await get("/404/deep/missing");
				expect(response.status).toBe(404);
				const body = await response.text();
				expect(body).toContain("This is a shared header.");
				expect(body).toContain("Deep 404");
			});

			test("handles 404 with client-side nav", async () => {
				await open("/404/deep/found");
				await mark();
				await page.locator("main a").click();
				await sees("Deep 404");
				expect(await marked()).toBe(true);
			});

			test("disables guarded catch-all route", async () => {
				const response = await get("/guarded-catch-all/anything");
				expect(response.status).toBe(404);
				const body = await response.text();
				expect(body).not.toContain("be here!");
				expect(body).toContain("Not Found");
			});
		});

		describe("a page that fails", () => {
			test("handles error", async () => {
				const response = await get("/error");
				expect(response.status).toBe(500);
				const body = await response.text();
				expect(body).toContain("Internal Error");
				expect(body).toContain("This is a shared header.");
				// What was thrown is the server's to know, but in development,
				// where the browser is told, to show it over the page.
				expect(body.includes("Thrown by a load")).toBe(dev);
			});

			// What Vite's client shows an error in, and what it says.
			const overlay = () =>
				page.evaluate(() => {
					const shown = document.querySelector("vite-error-overlay");
					return shown
						? [
								shown.shadowRoot!.querySelector(".message-body")!.textContent,
								shown.shadowRoot!.querySelector(".stack")!.textContent,
							]
						: null;
				});

			test.runIf(dev)(
				"shows what was thrown over the page, in development",
				async () => {
					await open("/error");
					await sees("Internal Error");
					await page.waitForSelector("vite-error-overlay", {
						state: "attached",
					});
					const [message, stack] = (await overlay())!;
					expect(message).toBe("Thrown by a load, for the tests");
					// Where it was thrown: the file, and its line as the file
					// is written, where what runs the modules says the line so.
					// Vite's runner does on Node and in workerd, and on Bun and
					// on Deno since it is told to (`vite.config.ts`). In
					// Fastly's server the line is the one of what Vite made of
					// the file.
					expect(stack).toContain("(error).page.tsx");
					if (mode !== "dev-fastly") {
						expect(stack).toContain("(error).page.tsx:2:");
					}

					// It goes when it is clicked away, and the page is there.
					await page.keyboard.press("Escape");
					expect(await overlay()).toBe(null);
					await sees("This is a shared header.");

					// And for a page that came without a document.
					await open("/error/intro");
					await mark();
					await page.locator("main a").click();
					await sees("Internal Error");
					await page.waitForSelector("vite-error-overlay", {
						state: "attached",
					});
					expect((await overlay())![0]).toBe("Thrown by a load, for the tests");
					expect(await marked()).toBe(true);

					// What a component threw while the server rendered it.
					await open("/error/server-render");
					await page.waitForSelector("vite-error-overlay", {
						state: "attached",
					});
					expect((await overlay())![0]).toContain("Thrown while rendering");
				},
			);

			test.runIf(!dev)("shows nothing of what was thrown, built", async () => {
				await open("/error");
				await sees("Internal Error");
				expect(await overlay()).toBe(null);
				expect(await page.content()).not.toContain("Thrown by a load");
			});

			test("handles error with message", async () => {
				await open("/error");
				await sees("Internal Error");
			});

			test("handles error with client-side nav", async () => {
				await open("/error/intro");
				await mark();
				await page.locator("main a").click();
				await sees("Internal Error");
				await sees("This is a shared header.");
				expect(await marked()).toBe(true);
			});

			test("handles an error of rendering on the server", async () => {
				const response = await get("/error/server-render");
				expect(response.status).toBe(500);
				const body = await response.text();
				expect(body).toContain("Internal Error");
				expect(body).toContain("This is a shared header.");
				// Neither what was thrown (but in development) nor what the
				// page had loaded.
				expect(body.includes("Thrown while rendering")).toBe(dev);
				expect(body).not.toContain("What the load of the page");

				// The browser takes over the boundary, and never renders the
				// page: nothing is thrown there. What its console has is that
				// the document came with a 500.
				await open("/error/server-render");
				await sees("Internal Error");
				await sees("This is a shared header.");
				expect(
					errors.filter((text) => !text.includes("status of 500")),
				).toEqual([]);
			});

			test("handles an error of rendering in the browser", async () => {
				await open("/error/render");
				await sees("Fine so far");
				await mark();
				await page.locator("#throw").click();
				await sees("Internal Error");
				await sees("This is a shared header.");
				expect(await marked()).toBe(true);
				expect(page.url()).toBe(host + "/error/render");
			});
		});

		// React sends such a page bit by bit. Preact has no stream: the app
		// tells its plugin that parts wait (`suspense: true`), and the
		// document waits for them.
		describe("a page of which a part waits", () => {
			const streams = renderer === "react";
			// A function of AWS Lambda that answers with a whole response has
			// all of a stream before it sends any of it.
			const comesInBits =
				streams && mode !== "lambda" && mode !== "azure-functions";
			const SLOW = "This part was there later.";
			const FALLBACK = "Waiting for the part.";
			// As it is, so that nothing on the way keeps a part back to make
			// it smaller.
			const plainly = { headers: { "accept-encoding": "identity" } };

			test.runIf(comesInBits)(
				"is sent bit by bit: what is there at once with a fallback, and the part when it is there",
				async () => {
					// Whatever an earlier run left waiting.
					await get("/release");
					const response = await get("/stream/slow", plainly);
					expect(response.status).toBe(200);
					const reader = response
						.body!.pipeThrough(new TextDecoderStream())
						.getReader();

					let text = "";
					while (!text.includes(FALLBACK)) {
						const { done, value } = await reader.read();
						if (done) break;
						text += value;
					}

					// The head and the data came before anything of the page.
					expect(text).toContain("<title>A part that waits</title>");
					expect(text).toContain('id="bartok-pages-data"');
					expect(text).toContain("This part was there at once.");
					expect(text).toContain(FALLBACK);
					expect(text).not.toContain(SLOW);

					await letGo();
					for (;;) {
						const { done, value } = await reader.read();
						if (done) break;
						text += value;
					}

					expect(text).toContain(SLOW);
					expect(text).toContain("</html>");
				},
			);

			// Not in workerd as Miniflare runs it by itself: a browser asks for
			// the page made smaller (gzip), and nothing of a stream that
			// workerd makes smaller is sent before its end, so the browser has
			// no page to take over until the part is there. (Seen with a
			// browser against it; a test cannot have Chromium ask otherwise.)
			// Behind Cloudflare's plugin the same worker sends it as it comes,
			// and what Cloudflare itself does is to be seen on a deployment.
			test.runIf(comesInBits && mode !== "workerd")(
				"is the browser's while the part is on its way",
				async () => {
					await get("/release");
					errors = [];
					// Not until it has loaded: that is when the part has come.
					await page.goto(host + "/stream/slow", { waitUntil: "commit" });
					await page.locator("body.hydrated").waitFor();
					expect(await page.locator("#fallback").count()).toBe(1);
					await page.locator("#count").click();
					await sees("Clicked: 1");
					expect(await page.locator("#slow").count()).toBe(0);

					await letGo();
					await sees(SLOW);
					await page.locator("#fallback").waitFor({ state: "detached" });
					// What the page had become stays.
					await sees("Clicked: 1");
					expect(errors).toEqual([]);
				},
			);

			test.runIf(streams && !comesInBits)(
				"comes at once and with all of it, where nothing can be sent before the rest",
				async () => {
					await get("/release");
					const asked = get("/stream/slow", plainly);
					await letGo();
					const response = await asked;
					expect(response.status).toBe(200);
					// What the stream was: the fallback, and the part after it.
					const text = await response.text();
					expect(text).toContain(FALLBACK);
					expect(text).toContain(SLOW);
					expect(text.indexOf(SLOW)).toBeGreaterThan(text.indexOf(FALLBACK));

					errors = [];
					const going = page.goto(host + "/stream/slow");
					await letGo();
					await going;
					await page.locator("body.hydrated").waitFor();
					await sees(SLOW);
					await page.locator("#fallback").waitFor({ state: "detached" });
					await page.locator("#count").click();
					await sees("Clicked: 1");
					expect(errors).toEqual([]);
				},
			);

			// Where it is told not to be a stream, and with Preact everywhere.
			const WHOLE = streams
				? ["/stream/whole"]
				: ["/stream/whole", "/stream/slow"];

			test.each(WHOLE)(
				"is sent whole where it is no stream: %s",
				async (pathname) => {
					await get("/release");
					const asked = get(pathname, plainly);
					await letGo();
					const response = await asked;
					expect(response.status).toBe(200);
					const text = await response.text();
					expect(text).toContain("This part was there at once.");
					expect(text).toContain(SLOW);
					expect(text).not.toContain(FALLBACK);

					// And is the browser's with the part in it.
					errors = [];
					const going = page.goto(host + pathname);
					await letGo();
					await going;
					await page.locator("body.hydrated").waitFor();
					await sees(SLOW);
					await page.locator("#count").click();
					await sees("Clicked: 1");
					await sees(SLOW);
					expect(errors).toEqual([]);
				},
			);

			test("is rendered by the browser after a navigation there", async () => {
				await open("/stream");
				await mark();
				await page.locator("#to-slow").click();
				await sees("This part was there at once.");
				await sees(SLOW);
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			test("has a fallback for a part that throws on the server, which the browser renders; unless the page is sent whole, and failed", async () => {
				const { status, html } = await read("/stream/broken");
				if (streams) {
					expect(status).toBe(200);
					expect(html).toContain("This part is fine.");
					expect(html).toContain("Not here yet.");
					expect(html).not.toContain("rendered in the browser");

					await open("/stream/broken");
					await sees("This part was rendered in the browser.");
					await sees("This part is fine.");
				} else {
					// Nothing was sent when the part threw: the page failed, and
					// has its boundary.
					expect(status).toBe(500);
					expect(html).toContain("Internal Error");
					expect(html).not.toContain("This part is fine.");
				}
			});

			test("fails where it is sent whole and told to fail of a part that throws", async () => {
				const { status, html } = await read("/stream/broken-whole");
				expect(status).toBe(500);
				expect(html).toContain("Internal Error");
				expect(html).toContain("This is a shared header.");
				expect(html).not.toContain("Not here yet.");
				expect(html).not.toContain("This part is fine.");
			});
		});

		describe("a part that the browser alone renders (`ClientOnly`)", () => {
			const SERVER = "Rendered on the server.";
			const WAITING = "Waiting for the browser.";

			test("is its fallback in the document, and nothing without one", async () => {
				const { status, html } = await read("/only-browser");
				expect(status).toBe(200);
				expect(html).toContain(SERVER);
				expect(html).toContain(WAITING);
				expect(html).not.toContain("Rendered in the browser");
				expect(html).not.toContain("loaded in the browser");
				expect(html).not.toContain("No fallback.");
			});

			test("is rendered once the page is taken over, with a part that waits", async () => {
				await open("/only-browser");
				await sees("Rendered in the browser at /only-browser.");
				await sees("This part was loaded in the browser.");
				await sees("No fallback.");
				expect(await page.locator("#where").count()).toBe(1);
				expect(await page.locator("#late").count()).toBe(1);
				// The page around it was the server's, and is the browser's.
				await page.locator("#count").click();
				await sees("Clicked: 1");
				expect(errors).toEqual([]);
			});

			test("is rendered at once on a page that the browser navigates to", async () => {
				await open("/only-browser/from");
				await mark();
				// Whatever is on the screen at any time, from now on.
				await page.evaluate((fallback) => {
					const seen = window as { fallbackSeen?: boolean };
					seen.fallbackSeen = false;
					new MutationObserver(() => {
						if (document.body.innerText.includes(fallback)) {
							seen.fallbackSeen = true;
						}
					}).observe(document.body, {
						childList: true,
						subtree: true,
						characterData: true,
					});
				}, SERVER);
				await page.locator("#to-only-browser").click();
				await sees("Rendered in the browser at /only-browser.");
				await sees("This part was loaded in the browser.");
				await sees("No fallback.");
				expect(
					await page.evaluate(
						() => (window as { fallbackSeen?: boolean }).fallbackSeen,
					),
				).toBe(false);
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});
		});

		describe("a page that the browser renders", () => {
			const titled = (title: string) =>
				page.waitForFunction((wanted) => document.title === wanted, title);

			test("has a shell for its document, and is rendered in the browser", async () => {
				const { status, html } = await read("/client");
				expect(status).toBe(200);
				expect(html).toContain(`<div id="root"></div>`);
				expect(html).not.toContain("bartok-pages-data");
				expect(html).not.toContain("Rendered in a browser");
				// Of the head, what its levels say without the page's data: a
				// `head` that is an object, as this page's is.
				expect(html).toContain("<title>A page of the browser</title>");
				expect(html).toMatch(/<html[^>]* lang="en"/);
				// What its levels need is there: built, their style sheets.
				if (!dev) expect(html).toMatch(/<link rel="stylesheet" href="[^"]+">/);

				const asked = await dataRequests(async () => {
					await open("/client");
					await sees("Rendered in a browser");
				});
				// Nothing of the server, so nothing to ask for.
				expect(asked).toEqual([]);
				await titled("A page of the browser");
				// The layout read what only a browser has, when it was imported.
				expect(
					await page.locator("#client-layout").getAttribute("data-born-in"),
				).toBe("text/html");
				expect(
					await page
						.locator("h1")
						.evaluate((element) => getComputedStyle(element).color),
				).toBe("rgb(0, 0, 255)");

				await page.locator("main button").click();
				await page.waitForFunction(
					() =>
						document.querySelector("main button")?.textContent === "Clicked: 1",
				);
				expect(errors).toEqual([]);
			});

			test("asks for its data, of which its document has none", async () => {
				const { status, html } = await read("/client/data?name=Ada");
				expect(status).toBe(200);
				expect(html).toContain(`<div id="root"></div>`);
				expect(html).not.toContain("Ada");

				const asked = await dataRequests(async () => {
					await open("/client/data?name=Ada");
					await sees("Hello, Ada!");
				});
				expect(asked).toEqual(["/_app/data/client/data/data.json"]);
				await titled("Hello, Ada!");
				expect(errors).toEqual([]);
			});

			test("is guarded where its data is asked for", async () => {
				// The shell is the same whoever asks, and whatever for.
				expect((await get("/client/data?refuse")).status).toBe(200);
				expect(
					(await get("/client/data?redirect", { redirect: "manual" })).status,
				).toBe(200);

				await page.goto(host + "/client/data?refuse");
				await sees("Refused: 403 Not for you");
				await titled("Refused 403");

				await page.goto(host + "/client/data?redirect");
				await sees("Redirected");
				expect(page.url()).toBe(host + "/redirect/target");
			});

			test("is gone to and come back from without a document being loaded", async () => {
				await open("/client");
				await mark();

				await page.locator("#to-data").click();
				await sees("Hello, Ada!");
				// To a page that the server renders, and back from it.
				await page.locator("#to-home").click();
				await sees("Hello world!");
				await page.goBack();
				await sees("Hello, Ada!");
				await page.locator("#to-client").click();
				await sees("Rendered in a browser");

				expect(await marked()).toBe(true);
			});

			// The build is said by the data in a document, and by a tag in a
			// shell without data.
			test.each([
				["with data", "/client/loaded?name=Eve", "Hello, Eve!"],
				["without data", "/client", "Rendered in a browser"],
			])(
				"is loaded in full from a document %s when its data is of another build",
				async (_name, from, text) => {
					await open(from);
					await sees(text);
					await mark();

					await fromAnotherBuild(async () => {
						await page.locator("#to-data").click();
						await sees("Hello, Ada!");
					});
					expect(await marked()).toBe(false);
				},
			);

			test("has its data and its head in the shell where it is loaded for its document", async () => {
				const response = await get("/client/loaded?name=Ada");
				expect(response.status).toBe(200);
				expect(response.headers.get("x-loaded")).toBe("for the document");
				const html = await response.text();
				expect(html).toContain("<title>Hello, Ada!</title>");
				expect(html).toContain(`<div id="root"></div>`);
				expect(html).toContain('id="bartok-pages-data"');
				expect(html).not.toContain(`<p id="greeting">`);

				// The status of a refusal, with the head of the boundary, and a
				// redirect that is one.
				const refusal = await get("/client/loaded?refuse");
				expect(refusal.status).toBe(403);
				expect(await refusal.text()).toContain("<title>Refused 403</title>");
				const redirect = await get("/client/loaded?redirect", {
					redirect: "manual",
				});
				expect(redirect.status).toBe(302);
				expect(redirect.headers.get("location")).toBe("/redirect/target");

				const asked = await dataRequests(async () => {
					await open("/client/loaded?name=Ada");
					await sees("Hello, Ada!");
				});
				// It is in the document.
				expect(asked).toEqual([]);
				expect(errors).toEqual([]);

				await page.goto(host + "/client/loaded?refuse");
				await sees("Refused: 403 Not for you");
			});

			test("sends a server form", async () => {
				await open("/client/form");
				await mark();

				await page.locator("input[name=name]").fill("wrong");
				await page.locator("button[type=submit]").click();
				await sees("Incorrect name");

				await page.locator("input[name=name]").fill("correct");
				await page.locator("button[type=submit]").click();
				await sees("Thank you for your feedback!");

				expect(await marked()).toBe(true);
				expect(page.url()).toBe(host + "/client/form");
			});

			test("a page of no mode is no page of the app", async () => {
				const response = await get("/client/none");
				expect(response.status).toBe(404);
				expect(await response.text()).not.toContain("Not a page");
			});
		});

		describe("a page's data, asked for again", () => {
			const stamp = () => page.locator("#stamp").textContent();
			// Waits until the page has other data than it had.
			const another = (was: string | null) =>
				page.waitForFunction(
					(old) => document.getElementById("stamp")?.textContent !== old,
					was,
				);
			// What has become of the reader's session, as the page's load
			// reads it.
			const session = (value?: string) =>
				page.evaluate((said) => {
					document.cookie =
						said === undefined
							? "refetch=; path=/; max-age=0"
							: `refetch=${said}; path=/`;
				}, value);

			test("is shown in the place of what the page had, and the page stays", async () => {
				await open("/refetch");
				await mark();
				const first = await stamp();
				await page.locator("#typed").fill("kept");

				await page.locator("#refetch").click();
				await another(first);
				await sees("fresh");
				expect(await page.locator("#typed").inputValue()).toBe("kept");
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			test("shows what comes in its place as a navigation to the page would", async () => {
				await open("/refetch");
				await mark();
				try {
					// The session ended: the page's load refuses, and the
					// boundary is shown.
					await session("refuse");
					await page.locator("#refetch").click();
					await sees("Internal Error");
					expect(page.url()).toBe(host + "/refetch");
					expect(await marked()).toBe(true);
				} finally {
					await session();
				}

				await open("/refetch");
				await mark();
				try {
					// A redirect is followed.
					await session("redirect");
					await page.locator("#refetch").click();
					await sees("Redirected");
					expect(page.url()).toBe(host + "/redirect/target");
					expect(await marked()).toBe(true);
				} finally {
					await session();
				}
			});

			test("is shown, and a redirect followed, when a transition waits for it", async () => {
				await open("/refetch");
				await mark();
				const first = await stamp();

				await page.locator("#refetch-in-transition").click();
				await another(first);
				await sees("settled");

				try {
					// The page that the redirect leads to is shown in a
					// transition of the renderer's own, which React keeps back
					// until the one that waits here is over.
					await session("redirect");
					await page.locator("#refetch-in-transition").click();
					await sees("Redirected");
					expect(page.url()).toBe(host + "/redirect/target");
					expect(await marked()).toBe(true);
					expect(errors).toEqual([]);
				} finally {
					await session();
				}
			});

			test("is asked for once more when it is asked for while an answer is on its way", async () => {
				await open("/refetch");
				await mark();
				await sees("Said: nothing");

				// The first answer is the server's at once, and the browser
				// hears of it when the test says so.
				const data = "**/_app/data/refetch/**";
				let asked = 0;
				let release: (() => void) | undefined;
				await page.route(data, async (route) => {
					const first = ++asked === 1;
					const response = await route.fetch();
					if (first) await new Promise<void>((resolve) => (release = resolve));
					await route.fulfill({ response });
				});

				try {
					await page.locator("#refetch").click();
					while (!release) await sleep(20);

					// Something is saved, and the page is asked for again, as
					// after a mutation: the answer that is on its way is from
					// before.
					await page.evaluate(() => {
						document.cookie = "said=later; path=/";
					});
					await page.locator("#refetch").click();
					release();

					await sees("Said: later");
					await sees("fresh");
					expect(asked).toBe(2);
					expect(await marked()).toBe(true);
					expect(errors).toEqual([]);
				} finally {
					await page.unroute(data);
					await page.evaluate(() => {
						document.cookie = "said=; path=/; max-age=0";
					});
				}
			});

			test("leaves a page that stays as it is when anything else comes, and says what", async () => {
				await open("/refetch?stay");
				await mark();
				const first = await stamp();
				await page.locator("#typed").fill("kept");

				try {
					// The session ended: the page's load refuses.
					await session("refuse");
					await page.locator("#refetch").click();
					await sees("error 401 Session ended");
					expect(await stamp()).toBe(first);
					expect(await page.locator("#typed").inputValue()).toBe("kept");

					// A redirect is said, and not followed.
					await session("redirect");
					await page.locator("#refetch").click();
					await sees(`error 302 ${host}/redirect/target`);
					expect(await stamp()).toBe(first);
					expect(page.url()).toBe(host + "/refetch?stay");
				} finally {
					await session();
				}

				await page.locator("#refetch").click();
				await another(first);
				await sees("fresh");
				expect(await page.locator("#typed").inputValue()).toBe("kept");
				expect(await marked()).toBe(true);
			});

			test("is asked for by itself, every so often and when the document is looked at again", async () => {
				await open("/refetch?interval=300");
				const first = await stamp();
				await another(first);
				const second = await stamp();
				await another(second);

				await open("/refetch?focus");
				const before = await stamp();
				await sleep(500);
				expect(await stamp()).toBe(before);
				await page.evaluate(
					() => void document.dispatchEvent(new Event("visibilitychange")),
				);
				await another(before);
			});
		});

		describe("HTML as a value of a page's data", () => {
			const streams = renderer === "react";
			const times = (text: string, part: string) => text.split(part).length - 1;
			// An element of the HTML is marked, to see later whether it is
			// still the same element.
			const keep = (selector: string) =>
				page.evaluate((selector) => {
					const element = document.querySelector(selector);
					if (!element) throw new Error(`Nothing is at ${selector}`);
					(element as { kept?: true }).kept = true;
				}, selector);
			const kept = (selector: string) =>
				page.evaluate(
					(selector) =>
						(document.querySelector(selector) as { kept?: true } | null)
							?.kept === true,
					selector,
				);

			test("is in the document once: in the page, or at its end when the page did not show it", async () => {
				const { status, html } = await read("/markup");
				expect(status).toBe(200);
				// In the element, and not in the page's data again.
				expect(times(html, BODY_PHRASE)).toBe(1);
				expect(times(html, FOOTER_PHRASE)).toBe(1);
				expect(html).toMatch(
					/<div id="body" data-bartok-pages-markup="\d+"><h2>/,
				);

				// What no component rendered, after the page, in a script
				// that it cannot end.
				expect(times(html, ASIDE_PHRASE)).toBe(1);
				expect(html.indexOf(ASIDE_PHRASE)).toBeGreaterThan(
					html.indexOf('<script id="bartok-pages-markup"'),
				);
				expect(html).not.toContain(ASIDE_TITLE);
			});

			test("is in the page's data itself, where the browser asks for that", async () => {
				const response = await get("/_app/data/markup/data.json");
				expect(response.status).toBe(200);
				const data = await response.text();
				for (const phrase of [BODY_PHRASE, ASIDE_PHRASE, FOOTER_PHRASE]) {
					expect(times(data, phrase), phrase).toBe(1);
				}
			});

			test("is the browser's from the document, with nothing asked for", async () => {
				const asked = await dataRequests(async () => {
					await open("/markup");
					expect(await page.locator("#body em").textContent()).toBe("ağır");

					// What the page did not show at first.
					await page.locator("#toggle").click();
					await sees(ASIDE_PHRASE);
				});

				expect(asked).toEqual([]);
				expect(await page.locator("#aside p").getAttribute("title")).toBe(
					ASIDE_TITLE,
				);
				expect(
					await page.evaluate(() => (window as { bad?: true }).bad),
				).toBeUndefined();
				expect(errors).toEqual([]);
			});

			test("is left as it is when the same HTML comes again, and replaced when other HTML does", async () => {
				await open("/markup");
				await keep("#body em");
				await keep("#footer b");
				await keep("#stamp b");
				const stamp = await page.locator("#stamp b").textContent();

				await page.locator("#refetch").click();
				await page.waitForFunction(
					(old) => document.querySelector("#stamp b")?.textContent !== old,
					stamp,
				);
				expect(await kept("#body em")).toBe(true);
				expect(await kept("#footer b")).toBe(true);
				expect(await kept("#stamp b")).toBe(false);
				expect(errors).toEqual([]);
			});

			test("has links that go to their pages without loading a document", async () => {
				await open("/markup");
				await mark();
				await keep("#footer b");

				await page.locator("#body #inside").click();
				await sees(OTHER_PHRASE);
				expect(await page.locator("#body h2").count()).toBe(1);
				// The layout's, which is the same HTML for both pages.
				expect(await kept("#footer b")).toBe(true);

				// And back, to HTML that the browser had from the document.
				await page.locator("#body #inside").click();
				await sees(BODY_PHRASE);
				expect(await page.locator("#body em").textContent()).toBe("ağır");
				await page.goBack();
				await sees(OTHER_PHRASE);
				await page.goBack();
				await sees(BODY_PHRASE);
				expect(await kept("#footer b")).toBe(true);
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			test("is in the data of a shell, for a page that the browser renders", async () => {
				const { status, html } = await read("/client/loaded/markup");
				expect(status).toBe(200);
				expect(times(html, SHELL_PHRASE)).toBe(1);
				expect(html).not.toContain("data-bartok-pages-markup");
				expect(html).not.toContain('id="bartok-pages-markup"');

				await open("/client/loaded/markup");
				expect(await page.locator("#body p").textContent()).toBe(SHELL_PHRASE);
				expect(errors).toEqual([]);
			});

			test("is what a function of the server answered with", async () => {
				await open("/markup");
				await page.locator("#make").click();
				await page.locator("#result #made").waitFor();
				expect(await page.locator("#made").textContent()).toBe(MADE_PHRASE);
				expect(errors).toEqual([]);
			});

			test("is not in what is built for the browser", async () => {
				const PHRASES = [
					BODY_PHRASE,
					ASIDE_PHRASE,
					OTHER_PHRASE,
					FOOTER_PHRASE,
					SHELL_PHRASE,
					MADE_PHRASE,
				];
				if (dev) {
					for (const file of [
						"/src/routes/markup/(markup).page.tsx",
						"/src/routes/markup/layout.tsx",
						"/src/mutations.ts",
					]) {
						const module = await get(file).then((response) => response.text());
						expect(module, file).not.toContain("markup-content");
						for (const phrase of PHRASES) {
							expect(module, file).not.toContain(phrase);
						}
					}
				} else {
					const folder = path.join(ROOT, clientFiles, "_app/assets");
					for (const file of fs.readdirSync(folder)) {
						const text = fs.readFileSync(path.join(folder, file), "utf8");
						for (const phrase of PHRASES) {
							expect(text, file).not.toContain(phrase);
						}
					}
				}
			});

			// With Preact, which sends a page whole, such a page failed.
			test.runIf(streams)(
				"that the server rendered in a part which then threw is asked for with the page's data",
				async () => {
					// The server took the value for one that the document has.
					const { status, html } = await read("/markup/broken");
					expect(status).toBe(200);
					expect(html).toContain("Not here yet.");
					expect(html).not.toContain(BROKEN_PHRASE);

					const asked = await dataRequests(async () => {
						await page.goto(host + "/markup/broken");
						await page.locator("body.hydrated").waitFor();
						await sees("This part was rendered in the browser.");
						await sees(BROKEN_PHRASE);
					});
					expect(asked).toEqual(["/_app/data/markup/broken/data.json"]);
				},
			);

			// As the test of a page that is the browser's while a part of it
			// is on its way.
			test.runIf(
				streams &&
					mode !== "lambda" &&
					mode !== "azure-functions" &&
					mode !== "workerd",
			)(
				"that is first shown before the document has ended is asked for when it has",
				async () => {
					await get("/release");
					errors = [];
					let seen: Promise<unknown>;
					const asked = await dataRequests(async () => {
						await page.goto(host + "/markup/slow", { waitUntil: "commit" });
						await page.locator("body.hydrated").waitFor();
						expect(await page.locator("#fallback").count()).toBe(1);

						// The end of the document has the HTML, and has not come.
						await page.locator("#toggle").click();
						await page.locator("#aside").waitFor({ state: "attached" });
						expect(await page.locator("#aside").innerHTML()).toBe("");

						seen = sees(ASIDE_PHRASE);
						await letGo();
						await seen;
					});

					expect(asked).toEqual(["/_app/data/markup/slow/data.json"]);
					await sees("This part was there later.");
					expect(errors).toEqual([]);
				},
			);
		});

		describe("a level's load of the browser", () => {
			// What only the browser has, which the page's load reads.
			const store = (value?: string) =>
				page.evaluate((said) => {
					if (said === undefined) localStorage.removeItem("client-load");
					else localStorage.setItem("client-load", said);
				}, value);
			const titled = (title: string) =>
				page.waitForFunction((wanted) => document.title === wanted, title);

			test("adds to the server's page once the browser has taken it over", async () => {
				// The server renders with what it has.
				const { html } = await read("/stored");
				expect(html).toContain("From the server");
				expect(html).toContain("Stored: not yet");
				expect(html).toContain("<title>Not yet</title>");

				await open("/");
				await store("a draft");
				try {
					await open("/stored?box=in");
					await sees("Stored: a draft, box: in");
					await titled("Stored: a draft");
					expect(await page.locator("#from").textContent()).toBe(
						"From the server",
					);
					// Nothing says that the page is not what the server rendered.
					expect(errors).toEqual([]);

					// A navigation has it from the page's first render.
					await mark();
					await page.locator("#to-box").click();
					await sees("Stored: a draft, box: out");
					expect(await marked()).toBe(true);
					expect(errors).toEqual([]);
				} finally {
					await store();
				}
			});

			test("can send the browser elsewhere, and refuse", async () => {
				await open("/");
				try {
					await store("redirect");
					await page.goto(host + "/stored");
					await sees("Redirected");
					expect(page.url()).toBe(host + "/redirect/target");

					await store("refuse");
					await page.goto(host + "/stored");
					await sees("Internal Error");
					expect(page.url()).toBe(host + "/stored");
				} finally {
					await store();
				}
			});

			test("says whether the server is asked, where every level of the server has one", async () => {
				// The server renders with its own, and the browser has its
				// own once it has taken the page over, without a request.
				expect((await read("/stored/cached")).html).toContain(
					"From the server",
				);
				const first = await dataRequests(async () => {
					await open("/stored/cached");
					await sees("From the browser");
				});
				expect(first).toEqual([]);
				expect(errors).toEqual([]);

				// A navigation asks nothing either, until the load asks.
				await open("/stored");
				await mark();
				const cached = await dataRequests(async () => {
					await page.locator("#to-cached").click();
					await sees("From the browser");
				});
				expect(cached).toEqual([]);

				const fresh = await dataRequests(async () => {
					await page.locator("#to-fresh").click();
					await sees("From the server");
				});
				expect(fresh).toEqual(["/_app/data/stored/cached/data.json"]);
				expect(await marked()).toBe(true);
			});

			test("comes after the before-load of the browser, which the server is asked after, or not at all", async () => {
				await open("/stored");
				await mark();

				// The layout's before-load lets the page be, and then the
				// server is asked for it.
				const plain = await dataRequests(async () => {
					await page.locator("#to-plain").click();
					await sees("Plainly from the server");
				});
				expect(plain).toEqual(["/_app/data/stored/plain/data.json"]);

				// It sends the browser elsewhere, and nothing is asked.
				await open("/stored");
				await mark();
				const left = await dataRequests(async () => {
					await page.locator("#to-leave").click();
					await sees("Redirected");
				});
				expect(left).toEqual([]);
				expect(page.url()).toBe(host + "/redirect/target");
				expect(await marked()).toBe(true);

				// The server knows nothing of it and renders the page, which
				// the browser leaves once it has taken it over.
				expect((await read("/stored/plain?leave")).html).toContain(
					"Plainly from the server",
				);
				await page.goto(host + "/stored/plain?leave");
				await sees("Redirected");
				expect(page.url()).toBe(host + "/redirect/target");
			});

			test("has the server's data where that is here already, and can return it", async () => {
				// For a document the server made it, and the browser makes
				// nothing again.
				const first = await dataRequests(async () => {
					await open("/stored/same");
					await sees("Made on the server");
				});
				expect(first).toEqual([]);
				await sleep(200);
				expect(await page.locator("#made").textContent()).toBe(
					"Made on the server",
				);
				expect(errors).toEqual([]);

				// For a navigation the browser does, and the server is not
				// asked.
				await open("/stored");
				const next = await dataRequests(async () => {
					await page.locator("#to-same").click();
					await sees("Made in the browser");
				});
				expect(next).toEqual([]);
			});

			test("is all the data of a page that the browser renders, from its first render", async () => {
				await open("/");
				await store("a draft");
				try {
					await open("/client/stored");
					await sees("Stored: a draft");

					// With the server's data, where the shell has it.
					await open("/client/loaded/stored");
					await sees("Stored: a draft");
					expect(await page.locator("#from").textContent()).toBe(
						"From the server",
					);

					await open("/stored");
					await mark();
					await page.locator("#to-stored").click();
					await sees("Stored: a draft");
					expect(page.url()).toBe(host + "/client/stored");
					expect(await marked()).toBe(true);
					expect(errors).toEqual([]);
				} finally {
					await store();
				}
			});
		});

		describe("a server form outside what guards a page", () => {
			const stamp = () => page.locator("#stamp").textContent();
			// The reader's session, as the layout of the folder reads it.
			const session = (value?: string) =>
				page.evaluate((said) => {
					document.cookie =
						said === undefined
							? "session=; path=/; max-age=0"
							: `session=${said}; path=/`;
				}, value);

			test("is run for a page that would be refused, which stays as it was", async () => {
				await open("/");
				await session("in");
				try {
					await open("/session");
					await mark();
					const first = await stamp();
					await page.locator("#typed").fill("kept");

					// The session ends. The page hears of it and stays.
					await session();
					await page.locator("#refetch").click();
					await sees("Your session has ended");
					expect(await stamp()).toBe(first);
					expect(await page.locator("#typed").inputValue()).toBe("kept");

					// The form goes to the page's own address, where the folder's
					// layout refuses: its server form runs before that. One that
					// it refuses leaves the page as it is as well.
					await page.locator("#sign-in input").fill("wrong");
					await page.locator("#sign-in button").click();
					await sees("Wrong password");
					expect(await stamp()).toBe(first);
					expect(await page.locator("#typed").inputValue()).toBe("kept");

					await page.locator("#sign-in input").fill("correct");
					await page.locator("#sign-in button").click();
					await page.waitForFunction(
						(old) =>
							document.getElementById("stamp")?.textContent !== old &&
							!document.getElementById("sign-in"),
						first,
					);
					expect(page.url()).toBe(host + "/session");
					expect(await page.locator("#typed").inputValue()).toBe("kept");
					expect(await marked()).toBe(true);
					// The browser's own word on the answers that said so.
					expect(errors).toEqual([
						expect.stringContaining("401"),
						expect.stringContaining("401"),
					]);
				} finally {
					await session();
				}
			});

			test("and without a script, with a redirect to the page", async () => {
				const refusedOne = await get("/session");
				expect(refusedOne.status).toBe(401);

				const signedIn = await get("/session", {
					headers: { cookie: "session=in" },
				});
				expect(signedIn.status).toBe(200);
				const [, action] = /data-sign-in="([^"]+)"/.exec(
					await signedIn.text(),
				)!;
				expect(action).toMatch(/^\/session\?_action=\w+$/);

				const sent = await get(action!, {
					method: "POST",
					body: new URLSearchParams({ password: "correct" }),
					redirect: "manual",
				});
				expect(sent.status).toBe(303);
				expect(sent.headers.get("location")).toBe("/session");
				expect(sent.headers.get("set-cookie")).toContain("session=in");
			});
		});

		describe("a function of the server that the browser calls", () => {
			const result = () => page.locator("#result").textContent();
			// Clicks, and waits for what became of the call.
			async function call(id: string) {
				const before = await result();
				await page.locator("#" + id).click();
				await page.waitForFunction(
					(old) => document.getElementById("result")?.textContent !== old,
					before,
				);
				return result();
			}

			// What the browser asks of the server meanwhile, but for what a
			// module in development brings.
			async function asked(during: () => Promise<unknown>) {
				const urls: string[] = [];
				const listen = (request: { url(): string; method(): string }) => {
					const { pathname, search } = new URL(request.url());
					if (pathname.startsWith("/_app/")) {
						urls.push(`${request.method()} ${pathname}${search}`);
					}
				};
				page.on("request", listen);
				try {
					await during();
				} finally {
					page.off("request", listen);
				}

				return urls;
			}

			test("gives what the function returned, and asks nothing else", async () => {
				await open("/mutate");
				await mark();

				let said;
				const requests = await asked(async () => {
					said = await call("add");
				});
				// A date came back as one.
				expect(said).toBe('gave "5 at 1970-01-01T00:00:00.000Z"');
				// One request, to the function's own address: the page's data
				// is not asked for again.
				expect(requests).toEqual([
					expect.stringMatching(/^POST \/_app\/fn\/[0-9a-f]{10}$/),
				]);
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			// Each of the first four is a bare number as devalue writes it,
			// which is JSON, and which a host that reads a JSON body before
			// the app (Google's Functions Framework) takes for none: the
			// value is sent with a type of its own, which such a host leaves
			// alone.
			test("is called with a number that JSON has no notation for", async () => {
				await open("/mutate");

				const sent: (string | undefined)[] = [];
				const listen = (request: {
					url(): string;
					headers(): Record<string, string>;
				}) => {
					if (new URL(request.url()).pathname.startsWith("/_app/fn/")) {
						sent.push(request.headers()["content-type"]);
					}
				};
				page.on("request", listen);
				try {
					expect(await call("special")).toBe(
						'gave "NaN Infinity -Infinity -0 1.5"',
					);
				} finally {
					page.off("request", listen);
				}
				expect(sent).toEqual(Array(5).fill("application/vnd.devalue+json"));
				expect(errors).toEqual([]);
			});

			test("is rejected with what the schema found, or the function refused with", async () => {
				await open("/mutate");

				expect(await call("bad")).toBe(
					'rejected 422 [{"message":"A number is needed","path":["b"]}]',
				);
				expect(await call("decline")).toBe('rejected 409 "Not today"');
				expect(page.url()).toBe(host + "/mutate");
			});

			test("is guarded by the layouts above its module, whoever calls", async () => {
				await open("/mutate");
				// Behind the layout of a folder that this page is not in.
				expect(await call("touch")).toBe('rejected 401 "Signed out"');

				await page.evaluate(() => {
					document.cookie = "session=in; path=/";
				});
				try {
					expect(await call("touch")).toBe('gave "touched"');
				} finally {
					await page.evaluate(() => {
						document.cookie = "session=; path=/; max-age=0";
					});
				}
			});

			test("has the parameters of the page that calls it, in its address", async () => {
				await open("/mutate/acme%20%26%20co");

				let said;
				const requests = await asked(async () => {
					said = await call("rename");
				});
				expect(said).toBe('gave {"org":"acme & co","name":"Ada"}');
				expect(requests).toEqual([
					expect.stringMatching(
						/^POST \/_app\/fn\/[0-9a-f]{10}\?_params=%7B%22org%22%3A%22acme%20%26%20co%22%7D$/,
					),
				]);
				expect(errors).toEqual([]);

				// What the layout's before-load found is what the function has.
				await open("/mutate/other");
				expect(await call("rename")).toBe('rejected 403 "Owners only"');

				// A page that is not under the folder has no organisation to
				// call it with.
				await open("/mutate");
				expect(await call("elsewhere")).toContain(
					"from a page that is not under /mutate/{org}",
				);
			});

			test("is called for the page at an address, from a page that is not under its folder", async () => {
				// A page of another folder, with an `org` of its own in its
				// path: that is not the function's.
				await open("/mutate/elsewhere/acme");
				expect(await call("rename")).toContain(
					"from a page that is not under /mutate/{org}",
				);

				let said;
				const requests = await asked(async () => {
					said = await call("rename-at");
				});
				expect(said).toBe('gave {"org":"acme & co","name":"Ada"}');
				expect(requests).toEqual([
					expect.stringMatching(
						/^POST \/_app\/fn\/[0-9a-f]{10}\?_params=%7B%22org%22%3A%22acme%20%26%20co%22%7D$/,
					),
				]);

				// An address that is no page under the folder is none to call
				// it for.
				expect(await call("rename-nowhere")).toContain(
					"which is not a page under",
				);
				expect(errors).toEqual([]);
			});

			test("is sent the query string of the address that it is called for, and none of the page's that calls it", async () => {
				// The layout's before-load reads an invitation from it.
				await open("/mutate/elsewhere/acme");
				let said;
				const requests = await asked(async () => {
					said = await call("role-at");
				});
				expect(said).toBe('gave {"org":"other","role":"owner"}');
				expect(requests).toEqual([
					expect.stringMatching(
						/^GET \/_app\/fn\/org-role\/[0-9a-z]{14}\.json\?_params=%7B%22org%22%3A%22other%22%7D&invite=yes$/,
					),
				]);

				// The page itself is asked for with one, and its call has none.
				await open("/mutate/other?invite=yes");
				expect(await call("role")).toBe('gave {"org":"other","role":"guest"}');
			});

			test("sends the browser where the server redirects to, unless it is to stay", async () => {
				await open("/mutate");
				await mark();

				expect(await call("leave-stay")).toBe(
					`rejected 302 ${JSON.stringify(host + "/redirect/target")}`,
				);
				expect(page.url()).toBe(host + "/mutate");

				await page.locator("#leave").click();
				await page.waitForURL(host + "/redirect/target");
				await sees("Redirected");
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			test("that only reads is asked with a GET, at an address of what it is called with", async () => {
				await open("/mutate");
				await mark();

				let said;
				const requests = await asked(async () => {
					said = await call("shout");
				});
				expect(said).toBe('gave "ADA & CO at 1970-01-01T00:00:00.000Z"');
				// The path ends with a name for the value, and the value is in
				// the query string.
				expect(requests).toHaveLength(1);
				const [, address] = /^GET (\S+)$/.exec(requests[0]!)!;
				expect(address).toMatch(
					/^\/_app\/fn\/[0-9a-f]{10}\/[0-9a-z]{14}\.json\?_input=[^&]+$/,
				);
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);

				// Anything that can ask with a GET is given the same answer,
				// whatever name the path ends with.
				const again = await get(address!);
				expect(again.status).toBe(200);
				expect(again.headers.get("content-type")).toContain("application/json");
				const renamed = await get(
					address!.replace(/[0-9a-z]{14}\.json/, "other.json"),
				);
				expect(await renamed.text()).toBe(await again.text());

				// Called with nothing: one address, always the same.
				const one = await asked(async () => {
					said = await call("motto");
				});
				expect(said).toBe('gave "Festina lente"');
				expect(one).toEqual([
					expect.stringMatching(
						/^GET \/_app\/fn\/[0-9a-f]{10}\/0toijjq0j8d6g1\.json$/,
					),
				]);
			});

			test("that only reads posts what would make too long an address", async () => {
				await open("/mutate");

				let said;
				const requests = await asked(async () => {
					said = await call("shout-long");
				});
				expect(said).toBe("gave 600");
				expect(requests).toEqual([
					expect.stringMatching(
						/^POST \/_app\/fn\/[0-9a-f]{10}\/[0-9a-z]{14}\.json$/,
					),
				]);
				expect(errors).toEqual([]);

				expect(await call("shout-bad")).toBe(
					'rejected 422 [{"message":"A text is needed","path":["text"]}]',
				);
			});

			test("that only reads is behind its layouts too, with the page's parameters", async () => {
				await open("/mutate/acme%20%26%20co");

				let said;
				const requests = await asked(async () => {
					said = await call("role");
				});
				expect(said).toBe('gave {"org":"acme & co","role":"owner"}');
				expect(requests).toEqual([
					expect.stringMatching(
						/^GET \/_app\/fn\/org-role\/[0-9a-z]{14}\.json\?_params=%7B%22org%22%3A%22acme%20%26%20co%22%7D$/,
					),
				]);

				await open("/mutate/other");
				expect(await call("role")).toBe('gave {"org":"other","role":"guest"}');
			});

			test("that is in the module of a catch-all page has the rest of the path that the page has", async () => {
				for (const path of ["/a%20b/c", "/escape%2Fme", ""]) {
					await open("/page-params/spread" + path);
					const rest = await page.locator("#param").textContent();

					let said;
					const requests = await asked(async () => {
						said = await call("where");
					});
					expect(said).toBe(`gave ${JSON.stringify({ rest })}`);
					expect(requests).toEqual([
						expect.stringMatching(
							/^GET \/_app\/fn\/[0-9a-f]{10}\/[0-9a-z]{14}\.json\?_params=[^&]+$/,
						),
					]);
					expect(errors).toEqual([]);
				}
			});

			test("is asked with a POST, and is not there under another name", async () => {
				expect(
					(await get("/_app/fn/0123456789", { method: "POST" })).status,
				).toBe(404);
				expect(
					(await get("/_app/fn/org-role", { method: "POST" })).status,
				).toBe(404);
			});

			test("is there for anything that asks, with the parameters of its folder", async () => {
				const role = async (query: string) => {
					const response = await get(`/_app/fn/org-role/key.json${query}`);
					return [response.status, await response.text()];
				};
				const params = (given: object) =>
					"?_params=" + encodeURIComponent(JSON.stringify(given));

				const [status, text] = await role(params({ org: "acme" }));
				expect(status).toBe(200);
				expect(text).toContain('"acme"');
				expect((await role(""))[0]).toBe(400);
				expect((await role(params({ org: ".." })))[0]).toBe(400);
			});

			// TanStack Query, with the functions of the server as what its
			// queries and mutations ask (`src/routes/query`). The notes are in
			// a cookie.
			describe("as what TanStack Query asks", () => {
				const kept = (notes: string[]) =>
					encodeURIComponent(JSON.stringify(notes));
				const keep = async (notes: string[]) => {
					await context.clearCookies({ name: "notes" });
					await context.addCookies([
						{ name: "notes", value: kept(notes), url: host },
					]);
				};
				const notes = () => page.locator("#notes li").allTextContents();
				const says = (id: string, wanted: string) =>
					page.waitForFunction(
						([id, wanted]) =>
							document.getElementById(id)?.textContent === wanted,
						[id, wanted] as const,
					);
				const calls = (requests: string[]) =>
					requests.filter((request) => request.includes(" /_app/fn/"));

				test("a query begins with what the server loaded, and is asked again when a mutation says so", async () => {
					await keep(["first"]);
					const { html } = await get("/query", {
						headers: { cookie: `notes=${kept(["first"])}` },
					}).then(async (response) => ({ html: await response.text() }));
					expect(html).toContain("<li>first</li>");

					// The browser takes the page over with the same notes, and
					// asks nothing: what the server loaded is new enough.
					let requests = await asked(async () => {
						await open("/query");
						await says("count", "1 notes");
					});
					expect(calls(requests)).toEqual([]);
					expect(errors).toEqual([]);
					await mark();

					requests = await asked(async () => {
						await page.locator("#text").fill("second");
						await page.locator("#add").click();
						await says("count", "2 notes");
					});
					expect(await notes()).toEqual(["first", "second"]);
					await says("added", "added, 2 now");
					// The mutation, and then the query, since the mutation said
					// that what it has is old.
					expect(calls(requests)).toEqual([
						expect.stringMatching(/^POST \/_app\/fn\/[0-9a-f]{10}$/),
						expect.stringMatching(
							/^GET \/_app\/fn\/[0-9a-f]{10}\/[0-9a-z]+\.json$/,
						),
					]);
					expect(await marked()).toBe(true);

					// The server has them too, for a document.
					await open("/query");
					expect(await notes()).toEqual(["first", "second"]);

					await page.locator("#clear").click();
					await says("count", "0 notes");
				});

				test("a mutation that is refused is the mutation's error", async () => {
					await keep([]);
					await open("/query");
					await page.locator("#add").click();
					await says("added", 'refused 422 "A note says something"');
					await says("count", "0 notes");
				});

				test("a query with a value is asked once for each value", async () => {
					await keep(["first", "second", "third"]);
					await open("/query");

					const requests = await asked(async () => {
						await page.locator("#word").fill("ir");
						await says("found", "ir: first, third");
						await page.locator("#word").fill("sec");
						await says("found", "sec: second");
						// What was asked a moment ago is still there.
						await page.locator("#word").fill("ir");
						await says("found", "ir: first, third");
					});
					const gets = calls(requests);
					expect(gets).toHaveLength(2);
					expect(gets[0]).toMatch(/^GET .*\.json\?_input=/);
					expect(gets[0]).not.toBe(gets[1]);
				});

				// On Fastly Compute too, which has no `AbortController` for the
				// library's client: the app's entry for it brings one.
				test("what the server's own client was filled with is the browser's client's too", async () => {
					await keep(["first"]);
					const { html } = await get("/query/dehydrated", {
						headers: { cookie: `notes=${kept(["first"])}` },
					}).then(async (response) => ({ html: await response.text() }));
					expect(html).toContain("<li>first</li>");
					expect(html).toContain(`<p id="state">there</p>`);
					// A part that would wait for the query has it, and did not ask.
					expect(html).toContain(`<p id="suspended">1 in all</p>`);

					const requests = await asked(async () => {
						await open("/query/dehydrated");
						await says("state", "there");
					});
					expect(await notes()).toEqual(["first"]);
					expect(calls(requests)).toEqual([]);
					expect(errors).toEqual([]);

					// And by a link, with the browser's client as it is by then.
					await open("/query");
					await mark();
					await page.locator("#text").fill("second");
					await page.locator("#add").click();
					await says("count", "2 notes");
					await page.locator("#to-dehydrated").click();
					await sees("Dehydrated notes");
					expect(await notes()).toEqual(["first", "second"]);
					await says("suspended", "2 in all");
					expect(await marked()).toBe(true);
					expect(errors).toEqual([]);
				});

				test("a page that the browser renders asks its queries there", async () => {
					await keep(["first"]);
					const { html } = await read("/query/client");
					expect(html).not.toContain("Notes in a browser");

					const requests = await asked(async () => {
						await open("/query/client");
						await says("state", "there");
						// A part of the page that waits for a query.
						await says("motto", "Festina lente");
					});
					expect(await notes()).toEqual(["first"]);
					expect(calls(requests)).toHaveLength(2);
					expect(errors).toEqual([]);
				});
			});
		});

		// A plugin of the app's own (`src/plugins/queries`): TanStack Query
		// around every page, with a client for each request, whose queries
		// are sent to the browser when they have their data, while the page
		// streams.
		describe("a plugin with hooks, a route and a hand in the document", () => {
			const streams = renderer === "react";
			const comesInBits =
				streams && mode !== "lambda" && mode !== "azure-functions";
			// As each library writes a text into a page.
			const PROVERB = streams
				? "Slow &amp; steady &lt;wins&gt; the race"
				: "Slow &amp; steady &lt;wins> the race";
			const SENT = "<script>(self.sentQueries??=[]).push(";
			const plainly = { headers: { "accept-encoding": "identity" } };
			// What the browser asks of the functions of the server.
			async function calls(during: () => Promise<unknown>) {
				const urls: string[] = [];
				const listen = (request: { url(): string; method(): string }) => {
					const { pathname } = new URL(request.url());
					if (pathname.startsWith("/_app/fn/")) {
						urls.push(`${request.method()} ${pathname}`);
					}
				};
				page.on("request", listen);
				try {
					await during();
				} finally {
					page.off("request", listen);
				}

				return urls;
			}

			test("its route is beside the pages", async () => {
				const response = await get("/plugin/ping");
				expect(response.status).toBe(200);
				expect(await response.text()).toBe("pong from the plugin");
			});

			test.runIf(comesInBits)(
				"a query that settles while the page streams is sent before the part that waited for it, and after what was sent first",
				async () => {
					await get("/release");
					const response = await get("/plugin/streamed", plainly);
					expect(response.status).toBe(200);
					const reader = response
						.body!.pipeThrough(new TextDecoderStream())
						.getReader();

					let text = "";
					while (!text.includes("Asking.")) {
						const { done, value } = await reader.read();
						if (done) break;
						text += value;
					}

					// Nothing to send yet.
					expect(text).not.toContain(SENT);
					expect(text).not.toContain(PROVERB);

					await letGo();
					for (;;) {
						const { done, value } = await reader.read();
						if (done) break;
						text += value;
					}

					// Once, between two parts: in the root element, after the
					// fallback, and before what React sends in its place.
					expect(text.split(SENT)).toHaveLength(2);
					expect(text.indexOf(SENT)).toBeGreaterThan(text.indexOf("Asking."));
					expect(text.indexOf(SENT)).toBeLessThan(text.indexOf(PROVERB));
					// As a script has it.
					expect(text).toContain("Slow & steady \\u003cwins> the race");
				},
			);

			test.runIf(!comesInBits)(
				"a query that settled before the page was sent comes with it",
				async () => {
					await get("/release");
					const asked = get("/plugin/streamed", plainly);
					await letGo();
					const text = await (await asked).text();
					expect(text.split(SENT)).toHaveLength(2);
					expect(text.indexOf(SENT)).toBeLessThan(text.indexOf(PROVERB));
					// A page that is whole has it before the root element.
					if (!streams) {
						expect(text.indexOf(SENT)).toBeLessThan(
							text.indexOf('<div id="root">'),
						);
						expect(text).not.toContain("Asking.");
					}
				},
			);

			// Not in workerd by itself, as for any stream (see above).
			test.runIf(mode !== "workerd")(
				"the browser has the query when it takes the part over, and asks nothing",
				async () => {
					await get("/release");
					errors = [];
					const requests = await calls(async () => {
						const going = page.goto(host + "/plugin/streamed", {
							waitUntil: "commit",
						});
						if (comesInBits) {
							await going;
							await page.locator("body.hydrated").waitFor();
							expect(await page.locator("#proverb-waiting").count()).toBe(1);
						}

						await letGo();
						await going;
						await page.locator("body.hydrated").waitFor();
						await sees("Slow & steady <wins> the race");
						await page
							.locator("#proverb-waiting")
							.waitFor({ state: "detached" });
						// What the plugin wrote beside the script is in the
						// document, and applies.
						expect(
							await page
								.locator("#proverb")
								.evaluate((element) => getComputedStyle(element).fontStyle),
						).toBe("italic");
						expect(await page.locator("style[data-sent-with]").count()).toBe(1);
					});
					expect(requests).toEqual([]);
					expect(errors).toEqual([]);
				},
			);

			test("the browser asks for the query itself after a navigation, behind the plugin's hooks, and the plugin hears of each page once", async () => {
				const navigations = () =>
					page.evaluate(
						() => (window as { navigations?: string[] }).navigations,
					);

				await open("/plugin?from=tests");
				expect(await navigations()).toEqual(["/plugin?from=tests"]);

				// The same page with other data is no navigation.
				const before = await page.locator("#loaded").textContent();
				await page.locator("#again").click();
				await page.waitForFunction(
					(before) => document.getElementById("loaded")?.textContent !== before,
					before,
				);
				expect(await navigations()).toEqual(["/plugin?from=tests"]);

				const requests = await calls(async () => {
					await page.locator("#to-streamed").click();
					await sees("Slow & steady <wins> the race");
				});
				expect(requests).toEqual([
					expect.stringMatching(
						/^GET \/_app\/fn\/[0-9a-f]{10}\/[0-9a-z]+\.json$/,
					),
				]);
				expect(await navigations()).toEqual([
					"/plugin?from=tests",
					"/plugin/streamed",
				]);
				expect(errors).toEqual([]);
			});

			// `src/routes/plugin/called`: a query that the page's load calls
			// with its context, and that a component calls while the page is
			// rendered, with the context that the renderer's hook gave it. On
			// the server such a call is a request into the app: the query says
			// where it was asked from. With React the component calls after
			// the document was begun, and after the app answered.
			describe("a query that the server calls", () => {
				const LOADED = "BETA LOADED at 0 for a reader from the server</p>";
				const RENDERED = "BETA RENDERED at 0 for a reader from the server</p>";
				const cookie = { headers: { cookie: "visitor=a reader" } };

				test("a load and a component call it for a document, as the request's reader", async () => {
					const response = await get("/plugin/called/beta", cookie);
					expect(response.status).toBe(200);
					const html = (await response.text()).replaceAll("<!-- -->", "");
					expect(html).toContain(LOADED);
					expect(html).toContain(RENDERED);
					expect(html).not.toContain("without the plugin's hooks");
					// What the component asked for is sent as any query.
					expect(html.split(SENT)).toHaveLength(2);
				});

				test.runIf(comesInBits)(
					"a component calls it after the document was begun",
					async () => {
						const response = await get("/plugin/called/beta", {
							headers: { ...plainly.headers, ...cookie.headers },
						});
						const reader = response
							.body!.pipeThrough(new TextDecoderStream())
							.getReader();

						let text = "";
						while (!text.includes("Asking.")) {
							const { done, value } = await reader.read();
							if (done) break;
							text += value;
						}

						expect(text).toContain("BETA LOADED");
						expect(text).not.toContain("BETA RENDERED");

						for (;;) {
							const { done, value } = await reader.read();
							if (done) break;
							text += value;
						}

						expect(text).toContain(RENDERED);
					},
				);

				test("a load calls it for a page's data", async () => {
					const response = await get(
						"/_app/data/plugin/called/gamma/data.json",
						cookie,
					);
					expect(response.status).toBe(200);
					const data = await response.text();
					expect(data).toContain("GAMMA LOADED");
					expect(data).toContain("the server");
					expect(data).not.toContain("the browser");
				});

				// Not in workerd by itself, as for any stream (see above).
				test.runIf(mode !== "workerd")(
					"the browser takes the page over and asks nothing",
					async () => {
						await context.addCookies([
							{ name: "visitor", value: "someone", url: host },
						]);
						try {
							errors = [];
							const requests = await calls(async () => {
								await page.goto(host + "/plugin/called/beta");
								await page.locator("body.hydrated").waitFor();
								await sees("BETA RENDERED at 0 for someone from the server");
								await sees("BETA LOADED at 0 for someone from the server");
							});
							expect(requests).toEqual([]);
							expect(errors).toEqual([]);
						} finally {
							await context.clearCookies({ name: "visitor" });
						}
					},
				);

				test("after a navigation the load's call is the server's, and the component's is the browser's", async () => {
					await open("/plugin");
					await mark();
					const requests = await calls(async () => {
						await page.locator("#to-called").click();
						await sees("BETA RENDERED at 0 for nobody from the browser");
						await sees("BETA LOADED at 0 for nobody from the server");
					});
					expect(requests).toEqual([
						expect.stringMatching(
							/^GET \/_app\/fn\/[0-9a-f]{10}\/[0-9a-z]+\.json$/,
						),
					]);
					expect(await marked()).toBe(true);
					expect(errors).toEqual([]);
				});
			});

			// `src/routes/plugin/plain.page.tsx`: the same queries, called as
			// the browser calls them. The app runs every request inside the
			// store of `@bartokjs/pages/async-context` (`src/shared.ts`), where
			// a query finds the request's context: in a load, and in a
			// component that calls after the document was begun.
			// Fastly Compute has no `AsyncLocalStorage` to keep it in.
			describe.skipIf(fastly)(
				"a query that the server calls plainly, with the request's context in a store",
				() => {
					test("a load and a component call it for a document", async () => {
						const { status, html } = await read("/plugin/plain");
						expect(status).toBe(200);
						expect(html).toContain("LOADED at 0</p>");
						expect(html).toContain("Festina lente</p>");
					});

					test("after a navigation the same lines ask the server", async () => {
						await open("/plugin");
						await mark();
						const requests = await calls(async () => {
							await page.locator("#to-plain").click();
							await sees("Festina lente");
							await sees("LOADED at 0");
						});
						expect(requests).toEqual([
							expect.stringMatching(
								/^GET \/_app\/fn\/[0-9a-f]{10}\/[0-9a-z]+\.json$/,
							),
						]);
						expect(await marked()).toBe(true);
						expect(errors).toEqual([]);
					});
				},
			);
		});

		// `src/routes/both`: a level's `load`, which the server runs for a
		// document and the browser for everything else. Each of these loads
		// calls a query of the server, which says who asked it: the app
		// itself, where the load ran on the server with the request's
		// context, or the browser.
		describe("a load of both sides", () => {
			const FN = /^GET \/_app\/fn\/[0-9a-f]{10}\/[0-9a-z]+\.json$/;
			// What the browser asks of the server beside files: a page's data
			// and the functions of the server.
			async function asks(during: () => Promise<unknown>) {
				const urls: string[] = [];
				const listen = (request: { url(): string; method(): string }) => {
					const { pathname } = new URL(request.url());
					if (
						pathname.startsWith("/_app/fn/") ||
						pathname.startsWith("/_app/data/")
					) {
						urls.push(`${request.method()} ${pathname}`);
					}
				};
				page.on("request", listen);
				try {
					await during();
				} finally {
					page.off("request", listen);
				}

				return urls;
			}

			test("the server runs it for a document, with the request's context", async () => {
				const { status, html } = await read("/both/item/7?color=red");
				expect(status).toBe(200);
				expect(html).toContain("ITEM 7 at 0 from the server</p>");
				expect(html).toContain("Loaded on the server with ?color=red</p>");
				expect(html).toContain("<title>ITEM 7</title>");
			});

			test("the browser takes the page over with the server's data, and runs the load itself when the data is asked for again", async () => {
				errors = [];
				const taken = await asks(async () => {
					await page.goto(host + "/both/item/7");
					await page.locator("body.hydrated").waitFor();
					await sees("ITEM 7 at 0 from the server");
					await sees("Loaded on the server");
				});
				expect(taken).toEqual([]);

				const again = await asks(async () => {
					await page.locator("#again").click();
					await sees("ITEM 7 at 0 from the browser");
					await sees("Loaded on the browser");
				});
				// The query alone: the page has no data on the server.
				expect(again).toEqual([expect.stringMatching(FN)]);
				// The first time that it ran here.
				expect(await page.locator("#runs").textContent()).toBe("Run 1");
				expect(errors).toEqual([]);
			});

			test("the browser runs it for a navigation, and asks the server for nothing of the page", async () => {
				await open("/both");
				await mark();
				const asked = await asks(async () => {
					await page.locator("#to-item").click();
					await sees("ITEM 7 at 0 from the browser");
					await sees("Loaded on the browser");
				});
				expect(asked).toEqual([expect.stringMatching(FN)]);
				expect(await page.title()).toBe("ITEM 7");
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			test("a guard of the server around it runs for a document and for a navigation, beside which the browser loads", async () => {
				const { html } = await read("/both/guarded/7");
				expect(html).toContain("GUARDED 7 from the server</p>");
				expect(html).toContain("The guard: passed</p>");

				await open("/both");
				await mark();
				const asked = await asks(async () => {
					await page.locator("#to-guarded").click();
					await sees("GUARDED 7 from the browser");
					await sees("The guard: not here");
				});
				expect([...asked].sort()).toEqual([
					"GET /_app/data/both/guarded/7/data.json",
					expect.stringMatching(FN),
				]);
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			test("a guard that refuses is what is shown, whatever the browser loaded", async () => {
				const refused = await get("/both/guarded/7?deny");
				expect(refused.status).toBe(403);
				expect(await refused.text()).not.toContain("GUARDED 7");

				await open("/both");
				await mark();
				await page.locator("#to-refused").click();
				await sees("403 Not for you");
				expect(await page.locator("#item").count()).toBe(0);
				expect(await marked()).toBe(true);
			});

			test("a query that is given the load's argument is called for the page that is loaded, and not for the one that is left", async () => {
				const { html } = await read("/both/shelf/a");
				expect(html).toContain("Shelf a from the server</p>");

				// From a page that the query is not for.
				await open("/both");
				await mark();
				await page.locator("#to-shelf").click();
				await sees("Shelf a from the browser");
				// And from a page with another parameter.
				const asked = await asks(async () => {
					await page.locator("#other").click();
					await sees("Shelf b from the browser");
				});
				expect(asked).toEqual([expect.stringMatching(FN)]);
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			// Fastly Compute has no `AsyncLocalStorage` for the context.
			test.skipIf(fastly)(
				"calls a query plainly on both sides, where the app keeps the request's context in a store",
				async () => {
					const { html } = await read("/both/plain");
					expect(html).toContain("Festina lente</p>");

					await open("/both");
					const asked = await asks(async () => {
						await page.locator("#to-plain").click();
						await sees("Festina lente");
					});
					expect(asked).toEqual([expect.stringMatching(FN)]);
					expect(errors).toEqual([]);
				},
			);

			test("fills the query client of its side: the request's for a document, which the browser's starts with, and the browser's for a navigation", async () => {
				const { html } = await read("/plugin/both");
				expect(html).toContain("CACHED from the server</p>");

				// The server's query came with the document, so the browser
				// asks for nothing when it takes the page over.
				const taken = await asks(async () => {
					await page.goto(host + "/plugin/both");
					await page.locator("body.hydrated").waitFor();
					await sees("CACHED from the server");
				});
				expect(taken).toEqual([]);

				// A navigation fills the browser's client, once: what it has
				// is fresh the second time.
				await open("/both");
				await mark();
				const first = await asks(async () => {
					await page.locator("#to-cached").click();
					await sees("CACHED from the browser");
				});
				expect(first).toEqual([expect.stringMatching(FN)]);

				const second = await asks(async () => {
					await page.goBack();
					await sees("Loads of both sides");
					await page.locator("#to-cached").click();
					await sees("CACHED from the browser");
				});
				expect(second).toEqual([]);
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			test("begins a query that it does not wait for, which a part of the page waits for on either side", async () => {
				const { html } = await read("/plugin/begun");
				expect(html).toContain("BEGUN BY THE LOAD from the server</p>");

				// The server's query came with the document.
				errors = [];
				const taken = await asks(async () => {
					await page.goto(host + "/plugin/begun");
					await page.locator("body.hydrated").waitFor();
					await sees("BEGUN BY THE LOAD from the server");
				});
				expect(taken).toEqual([]);
				expect(errors).toEqual([]);

				// In the browser the load asks, once, and the part of the page
				// waits for that.
				await open("/both");
				await mark();
				const asked = await asks(async () => {
					await page.locator("#to-begun").click();
					await sees("BEGUN BY THE LOAD from the browser");
				});
				expect(asked).toEqual([expect.stringMatching(FN)]);
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			// What the browser's console says of a response with that status.
			const MISSING =
				"Failed to load resource: the server responded with a status of 404 (Not Found)";

			test("declines and rewrites as a route of the server does: the server for a document, and the browser for a navigation, at the same address", async () => {
				expect((await read("/both/passed/thing/5")).html).toContain(
					"Thing 5, loaded on the server</p>",
				);

				// The next page at the path, and the page of another path.
				const declined = await read("/both/passed/thing/0?color=red");
				expect(declined.status).toBe(404);
				expect(declined.html).toContain(
					"Nothing at /thing/0 with ?color=red</p>",
				);
				const rewritten = await read("/both/passed/thing/9?color=red");
				expect(rewritten.status).toBe(200);
				expect(rewritten.html).toContain(
					"The target, rendered for /both/passed/target?color=red, loaded on the server for /both/passed/thing/9</p>",
				);

				await open("/both");
				await mark();
				const whenDeclined = await asks(async () => {
					await page.locator("#to-declined").click();
					// The server is told which page declined, beside the page's
					// own query string.
					await page.waitForFunction(() =>
						/Nothing at \/thing\/0 with \?color=red&_declined=\d+$/.test(
							document.getElementById("other")?.textContent ?? "",
						),
					);
				});
				// The data of the next page alone: the one that declined has
				// nothing on the server.
				expect(whenDeclined).toEqual([
					"GET /_app/data/both/passed/thing/0/data.json",
				]);
				expect(new URL(page.url()).pathname).toBe("/both/passed/thing/0");
				expect(await page.title()).toBe("Nothing there");

				await page.goBack();
				await sees("Loads of both sides");
				const whenRewritten = await asks(async () => {
					await page.locator("#to-rewritten").click();
					await sees(
						"The target, rendered for /both/passed/target?color=red, loaded on the browser for /both/passed/thing/9",
					);
				});
				expect(whenRewritten).toEqual([]);
				expect(page.url()).toBe(host + "/both/passed/thing/9?color=red");

				// A thing that does neither, after both.
				await page.goBack();
				await sees("Loads of both sides");
				await page.locator("#to-thing").click();
				await sees("Thing 5, loaded on the browser");
				expect(await marked()).toBe(true);
				// The next page is a 404, and so is its data.
				expect(errors).toEqual([MISSING]);
			});

			test("a load of the browser that declines leaves the page to the next one: once the server's page was taken over, and at once after a navigation", async () => {
				// Nothing of the server declines, so the server renders it.
				const { status, html } = await read("/both/passed/kept/0");
				expect(status).toBe(200);
				expect(html).toContain("Kept by the server</p>");

				errors = [];
				await page.goto(host + "/both/passed/kept/0");
				await sees("Nothing at /kept/0");
				expect(new URL(page.url()).pathname).toBe("/both/passed/kept/0");
				expect(errors).toEqual([MISSING]);

				await open("/both");
				await mark();
				const asked = await asks(async () => {
					await page.locator("#to-kept").click();
					await sees("Nothing at /kept/0");
				});
				// The page's own data, and then the next page's, from a
				// request that names the page that declined.
				expect(asked).toEqual([
					"GET /_app/data/both/passed/kept/0/data.json",
					"GET /_app/data/both/passed/kept/0/data.json",
				]);
				expect(await page.locator("#kept").count()).toBe(0);
				expect(await marked()).toBe(true);
				expect(errors).toEqual([MISSING]);
			});

			test("a before-load of both sides runs on the server for a document and in the browser for a navigation, and the loads under it have what it returned", async () => {
				// Where the server ran it, a query that it calls is asked from
				// inside the app, and a function that it returned is the load's
				// to call: nothing writes it into the document.
				const { status, html } = await read("/both/passed/before");
				expect(status).toBe(200);
				expect(html).toContain(
					"The before-load ran on the server and asked from the server, and the load on the server: made!</p>",
				);

				// Taken over with what the server's run gave: neither runs again.
				errors = [];
				const taken = await asks(async () => {
					await page.goto(host + "/both/passed/before");
					await sees(
						"The before-load ran on the server and asked from the server, and the load on the server: made!",
					);
					// The server wrote that text. The button below does nothing
					// until the page is taken over: Preact drops a click that
					// comes before, where React keeps it for later.
					await page.locator("body.hydrated").waitFor();
					await mark();
				});
				expect(taken).toEqual([]);
				// Asked again, both are the browser's.
				const again = await asks(async () => {
					await page.locator("#before-again").click();
					await sees(
						"The before-load ran on the browser and asked from the browser, and the load on the browser: made!",
					);
				});
				expect(again).toEqual([expect.stringMatching(FN)]);
				expect(await page.locator("#before-runs").textContent()).toBe("Run 1");
				expect(await marked()).toBe(true);

				await open("/both");
				await mark();
				const navigated = await asks(async () => {
					await page.locator("#to-before").click();
					await sees(
						"The before-load ran on the browser and asked from the browser, and the load on the browser: made!",
					);
				});
				// The query alone: no level has data of the server.
				expect(navigated).toEqual([expect.stringMatching(FN)]);
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			test("a before-load of both sides redirects, refuses, declines and rewrites: the server in the document's own answer, and the browser without asking the server for the page", async () => {
				const at = "/both/passed/before";
				const redirected = await fetch(host + at + "?as=nobody", {
					redirect: "manual",
				});
				expect(redirected.status).toBe(302);
				expect(redirected.headers.get("location")).toBe(
					"/both/passed/target?from=before",
				);
				const refusedAt = await read(at + "?as=refused");
				expect(refusedAt.status).toBe(403);
				expect(refusedAt.html).toContain("403 Not for you</p>");
				expect(refusedAt.html).not.toContain('id="before-ran"');
				const gone = await read(at + "?as=gone");
				expect(gone.status).toBe(404);
				expect(gone.html).toContain("Nothing at /before with ?as=gone</p>");
				const other = await read(at + "?as=other");
				expect(other.status).toBe(200);
				expect(other.html).toContain(
					"The target, rendered for /both/passed/target?as=other, loaded on the server for /both/passed/before</p>",
				);

				await open("/both");
				await mark();
				// A page with data of the server under it: the before-load is
				// first, and nothing is asked for a page that is not shown.
				const led = await asks(async () => {
					await page.locator("#to-before-nobody").click();
					await sees(
						"The target, rendered for /both/passed/target?from=before, loaded on the browser for /both/passed/target",
					);
				});
				expect(led).toEqual([]);
				expect(page.url()).toBe(host + "/both/passed/target?from=before");

				await page.goBack();
				await sees("Loads of both sides");
				const refusedIn = await asks(async () => {
					await page.locator("#to-before-refused").click();
					await sees("403 Not for you");
				});
				expect(refusedIn).toEqual([]);
				expect(await page.locator("#before-ran").count()).toBe(0);

				await page.goBack();
				await sees("Loads of both sides");
				const declined = await asks(async () => {
					await page.locator("#to-before-gone").click();
					await page.waitForFunction(() =>
						/Nothing at \/before with \?as=gone&_declined=\d+$/.test(
							document.getElementById("other")?.textContent ?? "",
						),
					);
				});
				expect(declined).toEqual([
					"GET /_app/data/both/passed/before/data.json",
				]);
				expect(page.url()).toBe(host + at + "?as=gone");

				await page.goBack();
				await sees("Loads of both sides");
				const rewritten = await asks(async () => {
					await page.locator("#to-before-other").click();
					await sees(
						"The target, rendered for /both/passed/target?as=other, loaded on the browser for /both/passed/before",
					);
				});
				expect(rewritten).toEqual([]);
				expect(page.url()).toBe(host + at + "?as=other");

				expect(await marked()).toBe(true);
				// The next page of the path that declined is a 404, and so is
				// its data.
				expect(errors).toEqual([MISSING]);
			});

			test("the server's data of a page under a before-load of both sides is asked for once that has let the page go on, and has nothing of what it returned", async () => {
				// For a document the server ran both.
				expect((await read("/both/passed/before/served")).html).toContain(
					"Served with no locals</p>",
				);

				await open("/both");
				await mark();
				const asked = await asks(async () => {
					await page.locator("#to-before-served").click();
					await sees("Served with no locals");
				});
				// The before-load's query, and then the page's data.
				expect(asked).toEqual([
					expect.stringMatching(FN),
					"GET /_app/data/both/passed/before/served/data.json",
				]);

				await page.goBack();
				await sees("Loads of both sides");
				const stopped = await asks(async () => {
					await page.locator("#to-before-served-nobody").click();
					await sees(
						"The target, rendered for /both/passed/target?from=before",
					);
				});
				expect(stopped).toEqual([]);
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			test("a load says a value of the common data on both sides, for the layout above it", async () => {
				// The server's run of the load, for a document.
				const { html } = await read("/both/said/load");
				expect(html).toContain("Section: Said by a load</p>");
				expect(html).toContain("Loaded on the server</p>");

				// And the browser's, for a navigation.
				await open("/both");
				await mark();
				const asked = await asks(async () => {
					await page.locator("#to-said").click();
					await sees("Loaded on the browser");
				});
				expect(asked).toEqual([]);
				expect(await page.locator("#said").textContent()).toBe(
					"Section: Said by a load",
				);

				// A page's `common` export says one without a load, and a load
				// of the browser says one where the page is.
				await page.locator("#said-fixed").click();
				await sees("Section: Said without a load");
				await page.locator("#said-client").click();
				await sees("Section: Said by the browser");
				await page.locator("#said-load").click();
				await sees("Section: Said by a load");

				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			test("a load of the browser says a value of the common data once the server's page was taken over", async () => {
				// The server ran no such load: the layout's default.
				expect((await read("/both/said/client")).html).toContain(
					"Section: Nowhere</p>",
				);

				errors = [];
				await page.goto(host + "/both/said/client");
				await page.locator("body.hydrated").waitFor();
				await sees("Section: Said by the browser");
				expect(errors).toEqual([]);
			});

			test("the services of each side are every load's and every component's, the plugin's and the app's own", async () => {
				// On the server a load of both sides has the request's: its
				// client of the API asks the app itself, for the visitor.
				const answer = await get("/services/loaded", {
					headers: { cookie: "visitor=ada" },
				});
				expect(answer.status).toBe(200);
				expect(await answer.text()).toContain(
					"Loaded for ada with the services of the server</p>",
				);

				await open("/services");
				await page.evaluate(() => {
					document.cookie = "visitor=grace; path=/";
				});
				try {
					// In the browser it has the browser's, and asks the network.
					await mark();
					const asked = await asks(async () => {
						await page.locator("#to-loaded").click();
						await sees("Loaded for grace with the services of the browser");
					});
					expect(asked).toEqual([]);
					// And so has a component, whatever rendered it first.
					await page.locator("#ask").click();
					await sees("Asked for grace with the services of the browser");

					await page.goto(host + "/services/loaded");
					await page.locator("body.hydrated").waitFor();
					await sees("Loaded for grace with the services of the server");
					await page.locator("#ask").click();
					await sees("Asked for grace with the services of the browser");
				} finally {
					await page.evaluate(() => {
						document.cookie = "visitor=; path=/; max-age=0";
					});
				}

				// A load of one side has the services of its side, the same
				// ones as the before-load of that side. The browser's are
				// made once for a document, however many pages it shows.
				await open("/services");
				await mark();
				await page.locator("#to-kinds").click();
				await sees("Of the server, the before-load's own");
				await sees("Of the browser, the before-load's own, made 1 time(s)");
				await page.goBack();
				await page.locator("#to-kinds").waitFor();
				await page.locator("#to-kinds").click();
				await sees("Of the browser, the before-load's own, made 1 time(s)");
				expect(await marked()).toBe(true);

				expect(errors).toEqual([]);
			});

			test("a load asks the app's own API with the `fetch` of its argument, for the visitor on both sides", async () => {
				// The server's run asks the app itself, with the cookie of the
				// request for the document.
				const answer = await get("/both/fetched", {
					headers: { cookie: "visitor=ada" },
				});
				expect(answer.status).toBe(200);
				expect(await answer.text()).toContain(
					"Fetched for ada and ada on the server</p>",
				);
				expect((await read("/both/fetched")).html).toContain(
					"Fetched for nobody and nobody on the server</p>",
				);

				// The browser's run asks over the network, with its own cookie.
				await open("/both");
				await page.evaluate(() => {
					document.cookie = "visitor=grace; path=/";
				});
				try {
					await mark();
					const asked = await asks(async () => {
						await page.locator("#to-fetched").click();
						await sees("Fetched for grace and grace on the browser");
					});
					// Nothing of the page's is on the server.
					expect(asked).toEqual([]);
					expect(await marked()).toBe(true);

					// And the document that the browser loads there.
					await page.goto(host + "/both/fetched");
					await page.locator("body.hydrated").waitFor();
					await sees("Fetched for grace and grace on the server");
				} finally {
					await page.evaluate(() => {
						document.cookie = "visitor=; path=/; max-age=0";
					});
				}

				expect(errors).toEqual([]);
			});

			test("a load of the server is given its own level's locals and the page's address, for a document and for a navigation", async () => {
				const given = [
					// The layout further in gave another `tenant`, which the
					// outer layout's load has nothing of.
					'The outer layout was given {"tenant":"outer","plan":"free"}</p>',
					"The inner layout was given inner, under outer, free</p>",
					// The page's own address, and not that of its data.
					"The page was given acme of the inner tenant at /given/acme?tab=members</p>",
					"No locals on the context</p>",
				];

				const { html } = await read("/given/acme?tab=members");
				const text = html.replaceAll("&quot;", '"');
				for (const line of given) expect(text).toContain(line);

				await open("/given");
				await mark();
				await page.locator("#to-given-org").click();
				await sees("The organization ACME");
				const shown = await page.locator("body").innerHTML();
				for (const line of given) {
					expect(shown.replaceAll("&quot;", '"')).toContain(line);
				}

				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);
			});

			// Of Bartok itself the browser has `NO_MATCH`, and the route
			// matcher in a file that is loaded when a page first declines.
			test.runIf(!dev)(
				"the browser's files have nothing of Bartok's server, and its route matcher in a file of its own",
				() => {
					const files = fs
						.readdirSync(path.join(ROOT, clientFiles, "_app/assets"), {
							withFileTypes: true,
							recursive: true,
						})
						.filter((entry) => entry.isFile() && /\.m?js$/.test(entry.name))
						.map((entry): [string, string] => [
							entry.name,
							fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8"),
						]);
					expect(files.length).toBeGreaterThan(10);

					// What the router and the app say when they fail.
					for (const [file, code] of files) {
						expect(code, file).not.toContain(
							"The request was rewritten more than",
						);
						expect(code, file).not.toContain("An app cannot be used in itself");
					}

					// What the matcher says of a pattern.
					const matcher = files.filter(([, code]) =>
						code.includes("Invalid route pattern"),
					);
					expect(matcher.map(([file]) => file)).toEqual([
						expect.stringMatching(/^next-match-/),
					]);
					// Imported when it is asked for, and by nothing before that.
					const [name] = matcher[0]!;
					for (const [file, code] of files) {
						if (file === name) continue;
						expect(code, file).not.toMatch(
							new RegExp(`from\\s*["'\`]\\./${name.replaceAll(".", "\\.")}`),
						);
					}
					expect(
						files.some(([, code]) =>
							new RegExp(
								`import\\(["'\`]\\./${name.replaceAll(".", "\\.")}`,
							).test(code),
						),
					).toBe(true);
				},
			);

			test("the browser runs it for the shell of a page that it renders, and not where the shell came with the page's data", async () => {
				// Nothing of the page ran for the shell.
				const shell = await read("/client/both");
				expect(shell.status).toBe(200);
				expect(shell.html).not.toContain("SHELL");

				const alone = await asks(async () => {
					await open("/client/both");
					await sees("SHELL from the browser, loaded on the browser");
				});
				expect(alone).toEqual([expect.stringMatching(FN)]);
				expect(errors).toEqual([]);

				const withData = await asks(async () => {
					await open("/client/loaded/both");
					await sees("LOADED SHELL from the server, loaded on the server");
				});
				expect(withData).toEqual([]);
				expect(errors).toEqual([]);

				// A navigation to either is the browser's.
				await open("/both");
				await page.locator("#to-shell").click();
				await sees("SHELL from the browser, loaded on the browser");
			});
		});

		// The pages under `/csp` are sent with a policy that names a nonce,
		// and nothing else that would let a script run or a style apply
		// (`src/shared.ts`). What the browser refuses it says as an error of
		// the console, so a page there with no error had the nonce on
		// everything: the entry and the modules, the styles of the app, what
		// a level says of the head, the renderer's own scripts for a part
		// that comes later, and what a plugin writes.
		describe("a content security policy with a nonce", () => {
			const streams = renderer === "react";
			const comesInBits =
				streams && mode !== "lambda" && mode !== "azure-functions";
			const PROVERB = "Slow & steady <wins> the race";
			const plainly = { headers: { "accept-encoding": "identity" } };

			interface Signed {
				cspHead?: number;
				cspNext?: number;
				cspUnsigned?: true;
			}

			// A document, for which the page of `/csp` is let go.
			async function document(pathname: string) {
				await get("/release");
				const asked = get(pathname, plainly);
				if (pathname === "/csp") await letGo();
				const response = await asked;
				const policy = response.headers.get("content-security-policy") ?? "";
				return {
					status: response.status,
					policy,
					nonce: /^script-src 'nonce-([^']+)'/.exec(policy)?.[1],
					html: await response.text(),
				};
			}

			// What of a document a policy is asked about: every script that
			// runs, every style, and a link to a style sheet or to what is
			// fetched early.
			const held = (html: string) =>
				(html.match(/<(?:script|style|link)\b[^>]*>/g) ?? []).filter((tag) =>
					tag.startsWith("<link")
						? /\srel="(?:stylesheet|modulepreload|preload)"/.test(tag)
						: !tag.includes('type="application/json"'),
				);

			// Whether the policy is in force: a script without the nonce is
			// not run, and the console says so.
			async function refuses() {
				errors = [];
				const ran = await page.evaluate(() => {
					const script = window.document.createElement("script");
					script.textContent = "window.cspUnsigned = true";
					window.document.head.append(script);
					script.remove();
					return (window as Signed).cspUnsigned === true;
				});
				expect(ran).toBe(false);
				expect(errors.join("\n")).toMatch(/Content Security Policy/);
				errors = [];
			}

			const styleOf = (selector: string, property: string) =>
				page
					.locator(selector)
					.evaluate(
						(element, property) =>
							getComputedStyle(element).getPropertyValue(property),
						property,
					);

			test.each(["/csp", "/csp/next", "/csp/client"])(
				"is on every script, style and preload of a document, and is another for each: %s",
				async (pathname) => {
					const first = await document(pathname);
					expect(first.status).toBe(200);
					expect(first.nonce).toMatch(/^[0-9a-f-]{36}$/);
					expect(first.policy).toContain(`style-src 'nonce-${first.nonce}'`);

					const tags = held(first.html);
					// At least the entry, the layout's script and its style.
					expect(tags.length).toBeGreaterThanOrEqual(3);
					for (const tag of tags) {
						expect(tag).toContain(` nonce="${first.nonce}"`);
					}
					// Where the browser's head and Vite's client read it.
					expect(first.html).toContain(
						`<meta property="csp-nonce" nonce="${first.nonce}">`,
					);
					// What a plugin wrote before the page, or before a part of it.
					if (pathname === "/csp") {
						expect(first.html).toContain(
							`<script nonce="${first.nonce}">(self.sentQueries??=[]).push(`,
						);
					}

					const second = await document(pathname);
					expect(second.nonce).not.toBe(first.nonce);
					expect(second.html).not.toContain(first.nonce);
				},
			);

			test("is none where the app says none", async () => {
				const response = await get("/title");
				expect(response.headers.has("content-security-policy")).toBe(false);
				expect(await response.text()).not.toContain("nonce");
			});

			// Not in workerd by itself, as for any stream (see above).
			test.runIf(mode !== "workerd")(
				"a page is taken over under it, with a part that comes later and what a plugin sends before that part",
				async () => {
					await get("/release");
					errors = [];
					const going = page.goto(host + "/csp", { waitUntil: "commit" });
					if (comesInBits) {
						await going;
						await page.locator("body.hydrated").waitFor();
						expect(await page.locator("#proverb-waiting").count()).toBe(1);
					}

					await letGo();
					await going;
					await page.locator("body.hydrated").waitFor();
					await sees(PROVERB);
					await page.locator("#proverb-waiting").waitFor({ state: "detached" });

					// The page is the browser's.
					await page.locator("#csp-count").click();
					await sees("Clicked 1");
					// The script of the layout's head ran, once.
					expect(await page.evaluate(() => (window as Signed).cspHead)).toBe(1);
					// The style of the head, the app's own CSS, and the style that
					// the plugin wrote before the part.
					expect(await styleOf("#csp-inline", "text-transform")).toBe(
						"uppercase",
					);
					expect(await styleOf("#csp-file", "font-weight")).toBe("700");
					expect(await styleOf("#proverb", "font-style")).toBe("italic");
					expect(errors).toEqual([]);

					await refuses();
				},
			);

			test("a script and a style that the browser's head adds have it", async () => {
				await open("/csp/client");
				await mark();
				expect(await page.evaluate(() => (window as Signed).cspNext)).toBe(
					undefined,
				);

				await page.locator("#to-csp-next").click();
				await sees("A head of its own");
				await page.waitForFunction(() => (window as Signed).cspNext === 1);
				expect(await styleOf("#csp-next", "font-style")).toBe("italic");
				expect(await marked()).toBe(true);
				expect(errors).toEqual([]);

				// The policy is the document's, and so is the nonce: the data
				// of the page came with another, which nothing was made of.
				await refuses();
			});

			test("the shell of a page that the browser renders is rendered under it", async () => {
				const { html } = await document("/csp/client");
				expect(html).toContain(`<div id="root"></div>`);

				await open("/csp/client");
				await sees("A page of the browser under a policy");
				await page.locator("#csp-count").click();
				await sees("Clicked 1");
				expect(await page.evaluate(() => (window as Signed).cspHead)).toBe(1);
				expect(await styleOf("#csp-inline", "text-transform")).toBe(
					"uppercase",
				);
				expect(await styleOf("#csp-file", "font-weight")).toBe("700");
				expect(errors).toEqual([]);

				await refuses();
			});
		});

		describe("guards", () => {
			const CASES = [
				["none", "/guard", "Not Found"],
				["outer", "/guard?allow-outer", "Not Found"],
				["inner", "/guard?allow-inner", "Not Found"],
				["both", "/guard?allow-outer&allow-inner", "Found!"],
				["rewrite", "/guard?allow-outer&rewrite", "Rewritten!"],
				["redirect", "/guard?allow-outer&redirect", "Redirected!"],
			] as const;

			test("route guards work", async () => {
				for (const [, pathname, text] of CASES) {
					await page.goto(host + pathname);
					await sees(text);
					await page.locator("body.hydrated").waitFor();
					// Still there once the browser has taken the page over.
					await sees(text);
				}

				expect((await get("/guard")).status).toBe(404);
				expect((await get("/guard?allow-outer&allow-inner")).status).toBe(200);
			});

			test("route guards work with client-side nav", async () => {
				for (const [id, , text] of CASES) {
					await open("/guard-links");
					await page.locator("#" + id).click();
					await sees(text);
				}

				expect(page.url()).toBe(host + "/guard/redirected?allow-outer");
			});

			test("a page after a rewrite is told the URL that it was rendered for, beside the browser's", async () => {
				const told = async () => [
					await page.locator("#shown-at").textContent(),
					await page.locator("#rendered-for").textContent(),
					await page.title(),
				];
				const TOLD = [
					"/guard?allow-outer&rewrite",
					"/guard/rewritten?allow-outer&rewrite",
					"/guard as /guard/rewritten",
				];

				// The server says it in the document.
				const document = await (await get("/guard?allow-outer&rewrite")).text();
				expect(document).toContain("<title>/guard as /guard/rewritten</title>");
				expect(document).toMatch(
					/<p id="rendered-for">\/guard\/rewritten\?allow-outer&amp;rewrite<\/p>/,
				);

				// The browser takes the page over with the same.
				await open("/guard?allow-outer&rewrite");
				expect(await told()).toEqual(TOLD);
				expect(errors).toEqual([]);

				// And a navigation is told by the page's data.
				await open("/guard-links");
				await page.locator("#rewrite").click();
				await sees("Rewritten!");
				expect(await told()).toEqual(TOLD);

				// At its own address the page was rendered for that address.
				await open("/guard/rewritten?allow-outer");
				expect(await told()).toEqual([
					"/guard/rewritten?allow-outer",
					"/guard/rewritten?allow-outer",
					"/guard/rewritten as /guard/rewritten",
				]);
				expect(errors).toEqual([]);
			});

			// Two pages at one path: the first, by its file's name, says
			// that it is not there, and the second answers.
			const PAIR = [
				["member", "/conditional?member", "For a member"],
				["visitor", "/conditional", "For a visitor"],
			] as const;

			test("one of two pages at a path answers", async () => {
				for (const [, pathname, text] of PAIR) {
					const response = await get(pathname);
					expect(response.status).toBe(200);
					expect(await response.text()).toContain(`<h1>${text}</h1>`);

					await page.goto(host + pathname);
					await sees(text);
					await page.locator("body.hydrated").waitFor();
					// Still there once the browser has taken the page over.
					await sees(text);
				}
			});

			test("one of two pages at a path answers with client-side nav", async () => {
				for (const [id, pathname, text] of PAIR) {
					await open("/guard-links");
					await page.locator("#" + id).click();
					await sees(text);
					expect(page.url()).toBe(host + pathname);
				}
			});

			// One of the two is the browser's to render: its document is a
			// shell, for which nothing of a page runs.
			const SHELLS = [
				// The first is the browser's: the shell is the answer for
				// everybody, and who the page is for is said with its data.
				[
					"shell-member",
					"/conditional/shell?member",
					"In a browser, for a member",
					true,
				],
				[
					"shell-visitor",
					"/conditional/shell",
					"After a shell, for a visitor",
					true,
				],
				// The second is the browser's: the first answers for a
				// member, and the shell for anybody else.
				[
					"back-member",
					"/conditional/back?member",
					"Rendered for a member",
					false,
				],
				[
					"back-visitor",
					"/conditional/back",
					"In a browser, for a visitor",
					true,
				],
			] as const;

			test("one of two pages at a path answers when one is the browser's to render", async () => {
				for (const [, pathname, text, shell] of SHELLS) {
					const response = await get(pathname);
					expect(response.status).toBe(200);
					const html = await response.text();
					if (shell) expect(html).not.toContain("<h1>");
					else expect(html).toContain(`<h1>${text}</h1>`);

					errors = [];
					await page.goto(host + pathname);
					await sees(text);
					await page.locator("body.hydrated").waitFor();
					await sees(text);
					expect(errors).toEqual([]);
				}
			});

			test("one of two pages at a path answers when one is the browser's to render with client-side nav", async () => {
				for (const [id, pathname, text] of SHELLS) {
					await open("/guard-links");
					await page.locator("#" + id).click();
					await sees(text);
					expect(page.url()).toBe(host + pathname);
					expect(errors).toEqual([]);
				}
			});
		});

		describe("a hook of the app's before the pages", () => {
			test("redirect works on the server", async () => {
				const response = await get("/before-route/redirect", {
					redirect: "manual",
				});
				expect(response.status).toBe(302);
				expect(response.headers.get("location")).toBe(
					"/before-route/redirected",
				);
			});

			test("redirect works on the client", async () => {
				await open("/before-route/redirect");
				await sees("Redirected");
				expect(page.url()).toBe(host + "/before-route/redirected");
			});

			// The browser asks for the data of the page that it takes the
			// address for (the app has a page for every address: the one for
			// what is not found), at the path of that data. The hook asks
			// which page that is (`pagePathOf`), and what it answers is no
			// data, so the document is loaded.
			test("redirect works with client-side navigation", async () => {
				await open("/before-route/links");
				await page.locator("#redirect").click();
				await sees("Redirected");
				expect(page.url()).toBe(host + "/before-route/redirected");
			});

			test("rewrite works on the server", async () => {
				const response = await get("/before-route/rewrite");
				expect(response.status).toBe(200);
				expect(await response.text()).toContain("Rewritten");
			});

			test("rewrite works on the client", async () => {
				await open("/before-route/rewrite");
				await sees("Rewritten");
				expect(page.url()).toBe(host + "/before-route/rewrite");
			});

			test("rewrite works with client-side navigation", async () => {
				await open("/before-route/links");
				await page.locator("#rewrite").click();
				await sees("Rewritten");
				expect(page.url()).toBe(host + "/before-route/rewrite");
			});
		});

		// The store is the one of the reference of `bartokjs`: nothing of the
		// pages. What is seen here is that a page's load is inside it, for
		// a document and for the data that a navigation asks for.
		// Fastly Compute has no `AsyncLocalStorage` to keep it in.
		describe.skipIf(fastly)(
			"the request's context, from a function that is not given it",
			() => {
				test("in a load, for a document", async () => {
					const { html } = await read("/request-context");
					expect(html).toContain("Asked with GET /request-context");
				});

				test("in a load, for a navigation in the browser", async () => {
					await open("/request-context/elsewhere");
					await mark();
					await page.locator("main a").click();
					await sees("Asked with GET /request-context");
					expect(await marked()).toBe(true);
					expect(errors).toEqual([]);
				});
			},
		);

		describe("a page that a plugin gives, and no file of the routes", () => {
			test("renders custom pages", async () => {
				const { status, html } = await read("/custom");
				expect(status).toBe(200);
				expect(html).not.toContain("This is a shared header.");

				await open("/custom");
				expect(await page.evaluate(() => document.body.textContent)).toContain(
					"Custom Layout OuterCustom Layout InnerCustom Page",
				);

				await page.locator("button").click();
				await sees("Clicked: 1");
				expect(errors).toEqual([]);
			});

			test("headers work on custom routes", async () => {
				const response = await get("/custom");
				expect(response.headers.get("x-custom-header")).toBe("custom");
			});

			test.runIf(dev)("the load is stripped from the client", async () => {
				const module = await get("/src/custom-routes/custom-page.tsx").then(
					(response) => response.text(),
				);
				expect(module).toContain("Custom Page");
				expect(module).not.toContain("serverLoad");
				expect(module).not.toContain("X-Custom-Header");
			});
		});

		describe("a form", () => {
			test("a server form works", async () => {
				await open("/form");
				await mark();

				await page.locator("input[name=name]").fill("wrong");
				await page.locator("button[type=submit]").click();
				await sees("Incorrect name");

				await page.locator("input[name=name]").fill("correct");
				await page.locator("button[type=submit]").click();
				await sees("Thank you for your feedback!");
				await page.locator("#error").waitFor({ state: "detached" });

				expect(await marked()).toBe(true);
				expect(page.url()).toBe(host + "/form");
			});

			test("sent to a server of another build is not said to have failed", async () => {
				await open("/form/listed");
				await mark();
				const stamp = () => page.locator("#stamp").textContent();
				const first = await stamp();

				// Refused: the page and what was typed stay.
				await page.locator("input[name=name]").fill("wrong");
				await fromAnotherBuild(async () => {
					await page.locator("button[type=submit]").click();
					await sees("Incorrect name");
				});
				expect(await page.locator("input[name=name]").inputValue()).toBe(
					"wrong",
				);
				expect(await stamp()).toBe(first);
				expect(await marked()).toBe(true);

				// Accepted: the page is loaded again, for what it has now.
				await page.locator("input[name=name]").fill("correct");
				await fromAnotherBuild(async () => {
					await page.locator("button[type=submit]").click();
					await page.waitForFunction(
						(before) =>
							![before, undefined].includes(
								document.getElementById("stamp")?.textContent ?? undefined,
							),
						first!,
					);
				});
				expect(await marked()).toBe(false);
				expect(page.url()).toBe(host + "/form/listed");
				// The browser says of the refusal that it was a 422.
				expect(
					errors.filter((text) => !text.includes("status of 422")),
				).toEqual([]);
			});

			test("a server form works without a script", async () => {
				await plain.goto(host + "/form");

				await plain.locator("input[name=name]").fill("wrong");
				await plain.locator("button[type=submit]").click();
				await sees("Incorrect name", plain);

				await plain.locator("input[name=name]").fill("correct");
				await plain.locator("button[type=submit]").click();
				await sees("Thank you for your feedback!", plain);
				expect(await plain.locator("#error").count()).toBe(0);
			});

			test("a form that was not taken has what was typed, without a script", async () => {
				await plain.goto(host + "/form");
				await plain.locator("input[name=name]").fill("wrong");
				await plain.locator("input[name=note]").fill(`A "note" <here>`);
				await plain.locator("input[name=secret]").fill("hunter2");
				await plain.locator("button[type=submit]").click();
				await sees("Incorrect name", plain);

				expect(await plain.locator("input[name=name]").inputValue()).toBe(
					"wrong",
				);
				expect(await plain.locator("input[name=note]").inputValue()).toBe(
					`A "note" <here>`,
				);
				// What its server form does not keep is not in the document.
				expect(await plain.locator("input[name=secret]").inputValue()).toBe("");
				expect(await plain.content()).not.toContain("hunter2");

				// A form that was taken is a new one.
				await plain.locator("input[name=name]").fill("correct");
				await plain.locator("button[type=submit]").click();
				await sees("Thank you for your feedback!", plain);
				expect(await plain.locator("input[name=note]").inputValue()).toBe("");
			});

			test("a form that the browser sent before its script ran is taken over with what was typed", async () => {
				await open("/form");
				await page.locator("input[name=name]").fill("wrong");
				await page.locator("input[name=note]").fill("kept");
				// Sent as the browser sends it, past the script.
				await page
					.locator("form")
					.evaluate((form) => HTMLFormElement.prototype.submit.call(form));
				await sees("Incorrect name");
				await page.locator("body.hydrated").waitFor();
				await page.waitForFunction(() => !location.search.includes("_action"));

				expect(await page.locator("input[name=note]").inputValue()).toBe(
					"kept",
				);
				// The browser rendered what the server did: nothing to say but
				// the status of the document.
				expect(
					errors.filter((text) => !text.includes("status of 422")),
				).toEqual([]);

				// And the form goes on as one that a script sends.
				await mark();
				await page.locator("input[name=name]").fill("correct");
				await page.locator("button[type=submit]").click();
				await sees("Thank you for your feedback!");
				expect(await marked()).toBe(true);
			});

			test("a form that the browser sent is answered with a page that is taken over", async () => {
				// The form's own address, as the browser without a script
				// has it.
				await plain.goto(host + "/form");
				const action = await plain.locator("form").getAttribute("action");
				expect(action).toMatch(/^\/form\?_action=\w+$/);

				const response = await get(action!, {
					method: "POST",
					body: new URLSearchParams({ name: "wrong" }),
				});
				expect(response.status).toBe(422);
				expect(await response.text()).toContain("Incorrect name");
			});
		});
	});
}
