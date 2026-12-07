// Runs the worker of `fixture.ts` in workerd, the runtime of Cloudflare
// Workers, through Miniflare. Run with Node. It prints its port and stops
// when its input ends, as the fixtures of the other runtimes do.
//
// workerd is the runtime and not the platform: in front of a worker that is
// deployed stands Cloudflare's edge, which has parsed the request and made
// its URL, and here Miniflare puts a worker of its own in that place.
import type { Readable } from "node:stream";
import { Miniflare } from "miniflare";
import { rolldown } from "rolldown";

const bundle = await rolldown({
	input: new URL(process.argv[2] ?? "fixture.ts", import.meta.url).pathname,
	platform: "neutral",
	external: [/^node:/],
	logLevel: "silent",
});
const { output } = await bundle.generate({
	format: "esm",
	codeSplitting: false,
});
await bundle.close();

const miniflare = new Miniflare({
	modules: [{ type: "ESModule", path: "worker.mjs", contents: output[0].code }],
	compatibilityDate: "2026-07-01",
	// For the files of the suite's app, which are made with `node:fs`.
	compatibilityFlags: ["nodejs_compat"],
	bindings: { GREETING: "Hello from a binding" },
	host: "127.0.0.1",
	port: 0,
	// workerd says on its error output what it refuses by itself, which the
	// suite sends it on purpose.
	handleRuntimeStdio(stdout: Readable, stderr: Readable) {
		stdout.resume();
		stderr.resume();
	},
});

const url = await miniflare.ready;

process.stdout.write(`port ${url.port}\n`);
process.stdin.on("end", () => {
	void miniflare.dispose().then(() => process.exit(0));
});
process.stdin.resume();
