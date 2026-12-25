// Runs a worker in workerd, the runtime of Cloudflare Workers, through
// Miniflare: the one of `worker.ts`, or the one whose file is named as the
// argument, by its place from here. Run with Node. It prints its port and
// stops when its input ends, as the fixtures of the other runtimes do.
//
// A second argument says what else the worker is given, as JSON. Static
// assets: the folder `directory` (by its place from here), whether the
// worker runs before the assets are looked at (`workerFirst`), and what the
// assets answer when they have nothing (`notFound`); the binding is
// `ASSETS`. And Durable Objects (`durableObjects`): the class that the
// worker exports for each binding. And namespaces of Workers KV (`kv`), by
// the names of their bindings.
//
// workerd is the runtime and not the platform: in front of a worker that is
// deployed stands Cloudflare's edge, which has parsed the request and made
// its URL, and here Miniflare puts a worker of its own in that place.
import type { Readable } from "node:stream";
import { Miniflare } from "miniflare";
import { bundle } from "../bundle.ts";

const code = await bundle(
	new URL(process.argv[2] ?? "worker.ts", import.meta.url).pathname,
	// `ws` is what `@bartokjs/ws` makes its connections with on Node, and
	// loads there alone: nothing of it belongs in a worker.
	{ external: [/^node:/, "ws"], conditions: ["workerd"] },
);

const given = process.argv[3]
	? (JSON.parse(process.argv[3]) as {
			directory?: string;
			workerFirst?: boolean;
			notFound?: "single-page-application" | "404-page" | "none";
			durableObjects?: Record<string, string>;
			kv?: string[];
		})
	: undefined;
const assets = given?.directory
	? { ...given, directory: given.directory }
	: undefined;

const miniflare = new Miniflare({
	modules: [{ type: "ESModule", path: "worker.mjs", contents: code }],
	compatibilityDate: "2026-07-01",
	// For the files of the suite's app, which are made with `node:fs`.
	compatibilityFlags: ["nodejs_compat"],
	bindings: { GREETING: "Hello from a binding" },
	...(given?.durableObjects && { durableObjects: given.durableObjects }),
	...(given?.kv && { kvNamespaces: given.kv }),
	...(assets && {
		assets: {
			directory: new URL(assets.directory, import.meta.url).pathname,
			binding: "ASSETS",
			routerConfig: {
				has_user_worker: true,
				invoke_user_worker_ahead_of_assets: assets.workerFirst === true,
			},
			assetConfig: { not_found_handling: assets.notFound ?? "none" },
		},
	}),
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
