// What the fixtures of the cache run, each with the `serve` of its
// runtime: checks of `cache()` behind a real server, with a client in the
// same runtime. The tests start a fixture and read what it prints.
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diskCacheStore } from "../disk-cache/disk-cache-store.ts";
import { bartok } from "../http.ts";
import { BartokResponse, json, text } from "../response.ts";
import {
	originOf,
	QUIET,
	runChecks,
	sleep,
	type Check,
	type Runtime,
} from "../serve/fixture-main.ts";
import type { ServeFn } from "../serve/serve-interface.ts";
import { memoryCacheStore } from "./memory-store.ts";
import { redisCacheStore } from "./redis-store.ts";
import { cache, type CacheOptions } from "./response-cache.ts";
import type { CacheStore } from "./store.ts";
import { webCacheStore } from "./web-cache-store.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

// What a route answers with, by the name in its path.
const answers: Record<string, (n: number) => unknown> = {
	text: (n) => text(`text ${n}`, { headers: { "x-n": String(n) } }),
	json: (n) => json({ n, text: "héllo" }),
	bytes: () => new BartokResponse(new Uint8Array([0, 255, 1, 128])),
	generator: (n) =>
		new BartokResponse(
			(async function* () {
				yield bytes("a generator ");
				await sleep(5);
				yield bytes(String(n));
			})(),
			{ headers: { "content-type": "text/plain" } },
		),
	stream: (n) =>
		new BartokResponse(
			new ReadableStream<Uint8Array>({
				async start(controller) {
					controller.enqueue(bytes("a stream "));
					await sleep(5);
					controller.enqueue(bytes(String(n)));
					controller.close();
				},
			}),
			{ headers: { "content-type": "text/plain" } },
		),
	fetch: (n) => new Response(`a response ${n}`),
	slow: async (n) => {
		await sleep(50);
		return text(`slow ${n}`);
	},
};

// A store that says when it was written to. What is kept is written behind
// the response, so a check waits for the write itself, and not for some
// time: `written(n)` ends when the store has been written to `n` times,
// whether it took the entry or failed.
function watching(store: CacheStore) {
	let settled = 0;
	const waiting: (() => void)[] = [];
	const done = () => {
		settled++;
		for (const next of waiting.splice(0)) next();
	};
	const watched: CacheStore = {
		getItem: (key) => store.getItem(key),
		setItem(key, value, ttl) {
			let result;
			try {
				result = store.setItem(key, value, ttl);
			} catch (error) {
				done();
				throw error;
			}
			return Promise.resolve(result).finally(done);
		},
	};
	if (store.removeItem) watched.removeItem = (key) => store.removeItem!(key);

	return {
		store: watched,
		async written(count: number): Promise<void> {
			while (settled < count) {
				await new Promise<void>((resolve) => waiting.push(resolve));
			}
			// And whoever wrote has seen how it went.
			await sleep(1);
		},
	};
}

// A server with a cache before its routes, which count how often each was
// asked, and a way to wait until what was to be kept is kept.
async function serving(
	serve: ServeFn,
	options: Omit<CacheOptions, "ttl" | "storage"> & { storage: CacheStore },
) {
	const asked: Record<string, number> = {};
	const reported: string[] = [];
	const { store, written } = watching(options.storage);
	let writes = 0;

	const app = bartok()
		.use(cache({ ttl: 60, ...options, storage: store }))
		.get("/{kind}", (ctx) => {
			const kind = ctx.params.kind;
			asked[kind] = (asked[kind] ?? 0) + 1;
			return answers[kind]!(asked[kind]) as BartokResponse;
		});

	const server = serve(app.createHandler(), {
		...QUIET,
		onUnhandledError: (error) => void reported.push(String(error)),
	});
	await server.ready;
	const origin = originOf(server);

	return {
		asked,
		reported,
		get: (path: string, init?: RequestInit) => fetch(origin + path, init),
		// What a response was kept as is written behind it: once for each
		// response that this is called after.
		kept: () => written(++writes),
		close: () => server.close({ force: true }),
	};
}

const kinds = ["text", "json", "generator", "stream", "fetch"];

async function keepsAll(
	serve: ServeFn,
	options: { storage: CacheStore },
): Promise<void> {
	const server = await serving(serve, options);
	try {
		const first: Record<string, string> = {};
		for (const kind of kinds) {
			const response = await server.get(`/${kind}`);
			assert.equal(response.status, 200);
			assert.equal(response.headers.get("age"), null, kind);
			first[kind] = await response.text();
			await server.kept();
		}

		for (const kind of kinds) {
			const response = await server.get(`/${kind}`);
			assert.equal(await response.text(), first[kind], kind);
			// By the `Date` of the response, which has whole seconds.
			assert.match(response.headers.get("age")!, /^[01]$/, kind);
			assert.equal(server.asked[kind], 1, kind);
		}

		// A request that has what is kept gets a 304, whatever the body was
		// made of.
		for (const kind of kinds) {
			const whole = await server.get(`/${kind}`);
			const tag = whole.headers.get("etag") ?? "";
			await whole.text();
			assert.match(tag, /^W\/"[0-9a-f]+-[0-9a-f]{16}"$/, kind);

			const same = await server.get(`/${kind}`, {
				headers: { "if-none-match": tag },
			});
			assert.equal(same.status, 304, kind);
			assert.equal(await same.text(), "", kind);
			assert.equal(same.headers.get("etag"), tag, kind);
			assert.equal(same.headers.get("content-type"), null, kind);
			assert.equal(server.asked[kind], 1, kind);
		}

		const typed = await server.get("/json");
		assert.equal(typed.headers.get("content-type"), "application/json");
		assert.deepEqual(await typed.json(), { n: 1, text: "héllo" });
		assert.equal((await server.get("/text")).headers.get("x-n"), "1");

		// Bytes that are no text come back as they were.
		await (await server.get("/bytes")).arrayBuffer();
		await server.kept();
		assert.deepEqual(
			new Uint8Array(await (await server.get("/bytes")).arrayBuffer()),
			new Uint8Array([0, 255, 1, 128]),
		);
		assert.equal(server.asked.bytes, 1);

		// A `HEAD` is answered from what a `GET` left.
		const head = await server.get("/text", { method: "HEAD" });
		assert.match(head.headers.get("age")!, /^[01]$/);
		assert.equal(server.asked.text, 1);

		assert.deepEqual(server.reported, []);
	} finally {
		await server.close();
	}
}

const checks: Record<string, Check> = {
	"responses of every kind of body are kept in memory, and given again as they were":
		(serve) => keepsAll(serve, { storage: memoryCacheStore() }),

	"they are kept as strings and given again as they were": async (serve) => {
		const strings = new Map<string, string>();
		await keepsAll(serve, {
			storage: redisCacheStore({
				get: async (key) => strings.get(key) ?? null,
				setex: async (key, _seconds, value) => void strings.set(key, value),
				del: async (key) => void strings.delete(key),
			}),
		});
		assert.equal(strings.size, kinds.length + 1);
	},

	"requests at the same time for what is not kept are answered by one run of the route":
		async (serve) => {
			const server = await serving(serve, { storage: memoryCacheStore() });
			try {
				const all = await Promise.all(
					[1, 2, 3, 4].map(() => server.get("/slow")),
				);
				const texts = await Promise.all(all.map((r) => r.text()));

				assert.deepEqual(texts, ["slow 1", "slow 1", "slow 1", "slow 1"]);
				assert.equal(server.asked.slow, 1);
			} finally {
				await server.close();
			}
		},

	"a stream whose client leaves is not kept": async (serve) => {
		const store = memoryCacheStore();
		const app = bartok()
			.use(cache({ storage: store, ttl: 60 }))
			.get(
				"/long",
				() =>
					new BartokResponse(
						new ReadableStream<Uint8Array>({
							async pull(controller) {
								await sleep(10);
								controller.enqueue(bytes("x".repeat(1000)));
							},
						}),
					),
			);
		const server = serve(app.createHandler(), QUIET);
		await server.ready;
		try {
			const controller = new AbortController();
			const response = await fetch(`${originOf(server)}/long`, {
				signal: controller.signal,
			});
			const reader = response.body!.getReader();
			await reader.read();
			controller.abort();
			await reader.read().catch(() => {});
			await sleep(200);

			assert.equal(store.count, 0);
		} finally {
			await server.close({ force: true });
		}
	},

	"a response that is no longer fresh is given at once and made again behind the answer":
		async (serve, runtime: Runtime) => {
			let asked = 0;
			// What the handler behind the answer is told of its client.
			const told: string[] = [];
			const reported: string[] = [];
			const { store, written } = watching(memoryCacheStore());
			let makeAgain!: () => void;
			const again = new Promise<void>((resolve) => (makeAgain = resolve));

			const app = bartok()
				.use(cache({ storage: store, ttl: 0.2, swr: 60 }))
				.get("/made", async (ctx) => {
					const n = ++asked;
					const signal = ctx.request.abortSignal;
					// The second time, until the check has the old answer.
					await (n > 1 ? again : sleep(150));
					if (n > 1) {
						told.push(
							`aborted: ${ctx.request.aborted}, signal: ${signal?.aborted}`,
						);
					}

					return new BartokResponse(
						(async function* () {
							yield bytes("made ");
							await sleep(5);
							yield bytes(String(n));
						})(),
						{ headers: { "content-type": "text/plain" } },
					);
				});

			const server = serve(app.createHandler(), {
				...QUIET,
				onUnhandledError: (error) => void reported.push(String(error)),
			});
			await server.ready;
			const origin = originOf(server);

			try {
				assert.equal(await (await fetch(origin + "/made")).text(), "made 1");
				await written(1);
				await sleep(300);

				// The old one, at once: the route has been asked again, and
				// answers nothing before this has its answer.
				const old = await fetch(origin + "/made");
				assert.equal(await old.text(), "made 1");
				assert.equal(asked, 2);
				makeAgain();

				// What was made behind the answer is kept. It is fresh for a
				// fifth of a second, so it is asked for once it is there, and
				// is what is given whether it is still fresh by then or not.
				await written(2);
				assert.equal(asked, 2);
				assert.equal(await (await fetch(origin + "/made")).text(), "made 2");

				// The client of the request has its answer, and the handler is
				// not told that it left. But for Deno, whose signal is aborted
				// when a response has been sent (unless it runs with
				// `--unstable-no-legacy-abort`): a handler there that stops by
				// the signal makes nothing behind an answer.
				assert.deepEqual(told, [
					runtime === "deno"
						? "aborted: true, signal: true"
						: "aborted: false, signal: false",
				]);
				assert.deepEqual(reported, []);
			} finally {
				await server.close({ force: true });
			}
		},

	"the store in a directory keeps them, and sends them as files": async (
		serve,
	) => {
		const directory = await mkdtemp(join(tmpdir(), "bartok-disk-cache-"));
		try {
			await keepsAll(serve, { storage: diskCacheStore({ directory }) });

			// A body of each kind is a file there, with one beside it that
			// says what the response is.
			const names = await readdir(directory, { recursive: true });
			const headers = names.filter((name) => name.endsWith(".json"));
			assert.equal(headers.length, kinds.length + 1);
			assert.equal(
				names.filter((name) => /\.[0-9a-f]{16}$/.test(name)).length,
				headers.length,
			);
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	},

	"the cache of the platform keeps them where there is one, and where there is none that is reported and the routes answer":
		async (serve, runtime: Runtime) => {
			const has =
				typeof (globalThis as { caches?: unknown }).caches === "object";
			assert.equal(has, runtime === "deno");

			if (has) {
				// A name of its own for each run: Deno keeps a cache on a disk.
				const name = `bartok-test-${Date.now()}-${Math.random()}`;
				try {
					await keepsAll(serve, { storage: webCacheStore({ name }) });
				} finally {
					await (
						globalThis as unknown as {
							caches: { delete(name: string): Promise<boolean> };
						}
					).caches.delete(name);
				}
				return;
			}

			const server = await serving(serve, { storage: webCacheStore() });
			try {
				for (let n = 1; n <= 2; n++) {
					assert.equal(await (await server.get("/text")).text(), `text ${n}`);
					await server.kept();
				}
				assert.equal(server.reported.length, 4);
				assert.match(server.reported[0]!, /requires the Web Cache API/);
			} finally {
				await server.close();
			}
		},
};

export const CHECKS = Object.keys(checks);

export function main(serve: ServeFn, runtime: Runtime): Promise<never> {
	return runChecks(checks, serve, runtime);
}
