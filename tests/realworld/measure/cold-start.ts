/* oxlint-disable no-console */
// Says how long a server takes from the start of its process to its first
// answers: until it listens, then for a first GET, then for a first POST
// with a JSON body. For each framework there are two programs: two routes
// (`cold/hello-*.ts`), which is what the framework itself costs, and the
// RealWorld API on an empty store (`cold/*.ts`), which is what an app
// costs with the libraries that it uses: there the POST registers a user,
// with a body that is checked and a token that is signed.
//
// Each is started from its sources, with what it imports in node_modules,
// on Node, on Bun and on Deno where it runs there; and on Node once more as
// one file that a bundler made of it, as it would be deployed to a
// function. `none` is the runtime's own server without a framework: what a
// process costs before anything of an app.
//
// The files are in the system's cache by the time it counts (the first
// round is thrown away): this is a process that starts, not a machine.
//
// Usage: node measure/cold-start.ts [--runs 20]
//                                   [--only none,hello-bartok,hono-bun]
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { rolldown } from "rolldown";
import { bunVersion, exec, median, option, PORT } from "../load/servers.ts";

const RUNS = option("runs", 20);

type Framework = "bartok" | "fastify" | "hono" | "elysia";

interface Variant {
	name: string;
	title: string;
	/** The entry, a file of `cold/`. */
	entry: string;
	/** The two requests, and the statuses of their answers. */
	get: [url: string, status: number];
	post: [url: string, status: number];
	onBun?: boolean;
	onDeno?: boolean;
	/** Started as one file that a bundler made, on Node. */
	bundled?: boolean;
}

const TITLES = {
	bartok: "Bartok",
	fastify: "Fastify",
	hono: "Hono",
	elysia: "Elysia",
};

type Where = "" | "bun" | "deno" | "bundled";

const where = (on: Where) => ({
	onBun: on === "bun",
	onDeno: on === "deno",
	bundled: on === "bundled",
});

// The runtime's own server: what a process costs before anything of an app.
const none = (on: Where): Variant => ({
	name: on ? `none-${on}` : "none",
	title: "No framework",
	entry: "none",
	get: ["/", 404],
	post: ["/echo", 404],
	...where(on),
});

// Two routes: what the framework itself costs.
const hello = (framework: Framework, on: Where): Variant => ({
	name: on ? `hello-${framework}-${on}` : `hello-${framework}`,
	title: `${TITLES[framework]}, two routes`,
	entry: `hello-${framework}`,
	get: ["/", 200],
	post: ["/echo", 200],
	...where(on),
});

// The RealWorld API: what an app costs, with the libraries that it uses.
const conduit = (framework: Framework, on: Where): Variant => ({
	name: on ? `${framework}-${on}` : framework,
	title: `${TITLES[framework]}, the RealWorld API`,
	entry: framework,
	get: ["/api/tags", 200],
	post: ["/api/users", 201],
	...where(on),
});

const on = (place: Where, frameworks: Framework[]): Variant[] => [
	none(place),
	...frameworks.map((framework) => hello(framework, place)),
	...frameworks.map((framework) => conduit(framework, place)),
];

const ALL: Variant[] = [
	...on("", ["bartok", "fastify", "hono", "elysia"]),
	...on("bundled", ["bartok", "fastify", "hono", "elysia"]),
	...on("bun", ["bartok", "fastify", "hono", "elysia"]),
	...on("deno", ["bartok", "hono"]),
];

const at = process.argv.indexOf("--only");
const only = at === -1 ? undefined : process.argv[at + 1]?.split(",");
const VARIANTS = ALL.filter((v) => only?.includes(v.name) ?? true);

const dir = mkdtempSync(path.join(tmpdir(), "bartok-cold-"));
const entry = (app: string) =>
	path.join(import.meta.dirname, "cold", `${app}.ts`);

// One file of an app and all that it imports, for Node. Its size is told
// too, as it is and compressed.
const bundles = new Map<
	Variant,
	{ file: string; size: number; gzip: number }
>();
for (const v of VARIANTS.filter((v) => v.bundled)) {
	const build = await rolldown({
		input: entry(v.entry),
		platform: "node",
		logLevel: "silent",
	});
	const { output } = await build.generate({
		format: "esm",
		codeSplitting: false,
		minify: true,
	});
	await build.close();

	const file = path.join(dir, `${v.entry}.mjs`);
	const code = output[0].code;
	writeFileSync(file, code);
	bundles.set(v, {
		file,
		size: Buffer.byteLength(code),
		gzip: gzipSync(code).length,
	});
}

// A request on a connection of its own, and the status of its answer.
function call(method: string, url: string, body?: unknown): Promise<number> {
	return new Promise((resolve, reject) => {
		const text = body === undefined ? undefined : JSON.stringify(body);
		const outgoing = request(
			{
				host: "127.0.0.1",
				port: PORT,
				path: url,
				method,
				agent: false,
				headers: text
					? {
							"content-type": "application/json",
							"content-length": Buffer.byteLength(text),
						}
					: {},
			},
			(response) => {
				response.resume();
				response.on("end", () => resolve(response.statusCode ?? 0));
			},
		);
		outgoing.on("error", reject);
		outgoing.end(text);
	});
}

interface Run {
	listening: number;
	get: number;
	post: number;
	total: number;
}

async function run(v: Variant): Promise<Run> {
	const file = bundles.get(v)?.file ?? entry(v.entry);
	const started = performance.now();
	const server = spawn(
		v.onDeno ? "deno" : v.onBun ? "bun" : process.execPath,
		v.onDeno ? ["run", "-A", file] : [file],
		{
			env: { ...process.env, NODE_ENV: "production", PORT: String(PORT) },
			stdio: ["ignore", "pipe", "inherit"],
		},
	);
	const gone = new Promise<number | null>((resolve) => {
		server.once("exit", resolve);
	});

	try {
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			// Before it is ready, that is: afterwards nobody listens to this.
			void gone.then((code) => {
				reject(new Error(`${v.name} stopped with code ${code}`));
			});
			server.stdout.on("data", (chunk: Buffer) => {
				if (chunk.toString().includes("ready")) resolve();
			});
		});
		const listening = performance.now();

		const first = await call("GET", v.get[0]);
		const got = performance.now();

		// What registers a user with the RealWorld API, and is given back by
		// the two routes.
		const second = await call("POST", v.post[0], {
			user: {
				username: "John Doe",
				email: "john.doe@example.com",
				password: "topsecret",
			},
		});
		const posted = performance.now();

		// An app that answers wrongly is quick for the wrong reason.
		if (first !== v.get[1] || second !== v.post[1]) {
			throw new Error(`${v.name} answered ${first} and ${second}`);
		}

		return {
			listening: listening - started,
			get: got - listening,
			post: posted - got,
			total: posted - started,
		};
	} finally {
		server.kill("SIGKILL");
		await gone;
	}
}

const runs = new Map<Variant, Run[]>(VARIANTS.map((v) => [v, []]));
try {
	// One more round than is counted, the first.
	for (let round = 0; round <= RUNS; round++) {
		const order = VARIANTS.map(
			(_, index) => VARIANTS[(index + round) % VARIANTS.length]!,
		);
		for (const v of order) {
			const result = await run(v);
			if (round > 0) runs.get(v)!.push(result);
		}
	}
} finally {
	rmSync(dir, { recursive: true });
}

const versions = await bunVersion(VARIANTS);
const { stdout: rolldownVersion } = await exec(process.execPath, [
	"-p",
	"require('rolldown/package.json').version",
]).catch(() => ({ stdout: "" }));
console.log(
	`Node ${process.version}${versions}, ${RUNS} starts of each after one that is not counted. Medians, in ms.\n`,
);

const groups: [string, (v: Variant) => boolean][] = [
	["On Node, from its sources", (v) => !v.onBun && !v.onDeno && !v.bundled],
	[
		`On Node, as one file (Rolldown ${rolldownVersion.trim()}, minified)`,
		(v) => !!v.bundled,
	],
	["On Bun, from its sources", (v) => !!v.onBun],
	["On Deno, from its sources", (v) => !!v.onDeno],
];

for (const [title, belongs] of groups) {
	const members = VARIANTS.filter(belongs);
	if (members.length === 0) continue;

	const sized = members.some((v) => bundles.has(v));
	console.log(`${title}:\n`);
	console.log(
		`| | Until it listens | First GET | First POST | In all | Fastest and slowest in all |${sized ? " The file, KB | Compressed, KB |" : ""}`,
	);
	console.log(
		`| --- | ---: | ---: | ---: | ---: | ---: |${sized ? " ---: | ---: |" : ""}`,
	);
	for (const v of members) {
		const all = runs.get(v)!;
		const of = (key: keyof Run) => median(all.map((r) => r[key])).toFixed(1);
		const totals = all.map((r) => r.total);
		const bundle = bundles.get(v);
		console.log(
			`| ${v.title} | ${of("listening")} | ${of("get")} | ${of("post")} | ${of("total")} | ${Math.min(...totals).toFixed(0)} to ${Math.max(...totals).toFixed(0)} |${bundle ? ` ${(bundle.size / 1024).toFixed(0)} | ${(bundle.gzip / 1024).toFixed(0)} |` : ""}`,
		);
	}
	console.log();
}
