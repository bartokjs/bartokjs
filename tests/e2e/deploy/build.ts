// Makes what a platform is given to deploy, of the testbed and the package
// as it was built: `node deploy/build.ts <platform>`, after `pnpm build` at
// the root. What it writes is not checked in. The configuration beside it
// is, and the readme says what to run then.
import { execFile } from "node:child_process";
import {
	cpSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { bundle } from "../src/bundle.ts";

const entry = (name: string) =>
	fileURLToPath(new URL(`../src/testbed/${name}`, import.meta.url));
const PUBLIC = entry("public");

// A directory of this one, emptied.
function emptied(path: string): string {
	const dir = fileURLToPath(new URL(path, import.meta.url));
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	return dir;
}

// What is built says which build it is, at `/build` of the app: the name
// that it was built by here and the time. The same is written beside the
// builds (`dist/<name>.json`, not checked in), where the tests read it, so
// that they tell a deployment of this build from the one before it.
const stamp = { target: process.argv[2] ?? "", at: new Date().toISOString() };
const stamped = (code: string) =>
	`globalThis.__TESTBED_BUILD__ = ${JSON.stringify(stamp)};\n${code}`;

// What runs on Node keeps its imports of Node's own modules, and so does
// what runs on Deno, where they are to be had by that name.
//
// The `ws` library, which `@bartokjs/ws` loads on Node alone, goes into
// every one of these whole, and does nothing where it is not loaded: left
// outside, it would be an import for the platform's own tool to find.
const NODE = { platform: "node" } as const;
// Deno is said by its condition too, by which Bartok gives it Deno's own
// way where it has one.
const DENO = { external: [/^node:/], conditions: ["deno"] };

const targets: Record<string, () => Promise<void>> = {
	// A worker, and the files of `public` as its static assets, which
	// wrangler.jsonc names where they are.
	async cloudflare() {
		const dir = emptied("cloudflare/dist");
		writeFileSync(
			`${dir}/worker.mjs`,
			stamped(
				await bundle(entry("entry-cloudflare.ts"), { conditions: ["workerd"] }),
			),
		);
	},

	// Two functions, each with `public` beside it.
	async aws() {
		for (const [name, file] of [
			["whole", "entry-lambda.ts"],
			["streaming", "entry-lambda-streaming.ts"],
		] as const) {
			const dir = emptied(`aws/dist/${name}`);
			writeFileSync(
				`${dir}/index.mjs`,
				stamped(await bundle(entry(file), NODE)),
			);
			cpSync(PUBLIC, `${dir}/public`, { recursive: true });
		}
	},

	// A site with one function behind it, which is asked for every path
	// that is not a file of the site. Netlify reads `config` out of the
	// text of the file, so it is written as it stands in their examples.
	async netlify() {
		const dir = emptied("netlify/dist");
		cpSync(PUBLIC, `${dir}/public`, { recursive: true });
		mkdirSync(`${dir}/functions`);
		writeFileSync(
			`${dir}/functions/testbed.mjs`,
			stamped(await bundle(entry("entry-fetch.ts"), NODE)) +
				'\nexport const config = { path: "/*", preferStatic: true };\n',
		);
	},

	// The same site with a function of Netlify Edge in front of it, and no
	// function behind: the one or the other is deployed.
	async "netlify-edge"() {
		const dir = emptied("netlify/dist");
		cpSync(PUBLIC, `${dir}/public`, { recursive: true });
		mkdirSync(`${dir}/edge-functions`);
		writeFileSync(
			`${dir}/edge-functions/testbed.js`,
			stamped(await bundle(entry("entry-netlify-edge.ts"), DENO)) +
				'\nexport const config = { path: "/*" };\n',
		);
	},

	// A project with one function, which vercel.json sends every path to
	// that is not a file of `public`. Vercel finds both by their names in
	// the project's own directory, so they are not in a `dist`.
	async vercel() {
		const api = emptied("vercel/api");
		writeFileSync(
			`${api}/index.mjs`,
			stamped(await bundle(entry("entry-vercel.ts"), NODE)),
		);
		cpSync(PUBLIC, emptied("vercel/public"), { recursive: true });
	},

	// A function of Cloud Run, as the folder that Google builds: one module,
	// `public` beside it, and a package.json that names the module and the
	// Functions Framework, which Google installs. The framework stays
	// outside the module: the function is registered with the copy that
	// runs it.
	async google() {
		const dir = emptied("google/dist");
		const framework = "@google-cloud/functions-framework";
		writeFileSync(
			`${dir}/index.mjs`,
			stamped(
				await bundle(entry("entry-gcf.ts"), { ...NODE, external: [framework] }),
			),
		);
		cpSync(PUBLIC, `${dir}/public`, { recursive: true });

		const own = JSON.parse(
			readFileSync(new URL("../package.json", import.meta.url), "utf8"),
		) as { devDependencies: Record<string, string> };
		writeFileSync(
			`${dir}/package.json`,
			JSON.stringify(
				{
					name: "bartok-testbed",
					private: true,
					type: "module",
					main: "index.mjs",
					dependencies: { [framework]: own.devDependencies[framework] },
				},
				null,
				2,
			) + "\n",
		);
	},

	// A function app of Azure Functions, as the folder that is published:
	// one module with Azure's library inside it, `public` beside it,
	// `host.json`, and a package.json that names the module. Nothing is
	// left to install. The one import that stays is of a module that the
	// worker for Node.js has for the library (`@azure/functions-core`).
	async azure() {
		const dir = emptied("azure/dist");
		writeFileSync(
			`${dir}/index.mjs`,
			stamped(
				await bundle(entry("entry-azure.ts"), {
					...NODE,
					external: ["@azure/functions-core"],
				}),
			),
		);
		cpSync(PUBLIC, `${dir}/public`, { recursive: true });
		cpSync(
			fileURLToPath(new URL("../src/azure/app/host.json", import.meta.url)),
			`${dir}/host.json`,
		);
		writeFileSync(
			`${dir}/package.json`,
			JSON.stringify(
				{
					name: "bartok-testbed",
					private: true,
					type: "module",
					main: "index.mjs",
				},
				null,
				2,
			) + "\n",
		);
	},

	// A service, compiled where the Fastly CLI looks for one: it runs this
	// as the build of fastly.toml.
	async fastly() {
		const dir = emptied("fastly/bin");
		writeFileSync(
			`${dir}/service.js`,
			stamped(
				await bundle(entry("entry-fastly.ts"), { conditions: ["fastly"] }),
			),
		);
		await promisify(execFile)(process.execPath, [
			fileURLToPath(
				new URL(
					"../node_modules/@fastly/js-compute/dist/cli/js-compute-runtime-cli.js",
					import.meta.url,
				),
			),
			`${dir}/service.js`,
			`${dir}/main.wasm`,
		]);
		rmSync(`${dir}/service.js`);
	},
};

const build = targets[process.argv[2] ?? ""];
if (!build) {
	console.error(
		`Usage: node deploy/build.ts <platform>, one of: ${Object.keys(targets).join(", ")}`,
	);
	process.exit(1);
}

await build();

mkdirSync(new URL("dist", import.meta.url), { recursive: true });
writeFileSync(
	new URL(`dist/${stamp.target}.json`, import.meta.url),
	JSON.stringify(stamp),
);
process.stdout.write(`Built for ${stamp.target} at ${stamp.at}\n`);
