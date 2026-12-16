// What the fixtures of the timeout run, each with the `serve` of its
// runtime: checks of an app behind a real server, with the `fetch` of the
// same runtime. The tests start a fixture and read what it prints.
import assert from "node:assert/strict";
import { bartok } from "../http.ts";
import { BartokResponse, text } from "../response.ts";
import {
	originOf,
	QUIET,
	runChecks,
	sleep,
	type Check,
	type Runtime,
} from "../serve/fixture-main.ts";
import type { ServeFn } from "../serve/serve-interface.ts";
import { timeout } from "./timeout.ts";

const checks: Record<string, Check> = {
	"a request that is in time is answered": async (serve) => {
		const app = bartok()
			.use(timeout(500))
			.get("/", async () => {
				await sleep(10);
				return text("in time");
			});
		const server = serve(app, QUIET);
		await server.ready;
		try {
			const response = await fetch(originOf(server) + "/");
			assert.equal(response.status, 200);
			assert.equal(await response.text(), "in time");
		} finally {
			await server.close();
		}
	},

	"one that takes too long is answered 503 when the time is up, and the handler runs on":
		async (serve) => {
			const log: string[] = [];
			const app = bartok()
				.afterSerialization((response) => {
					response.headers.set("x-before", String(response.status));
				})
				.wrap(() => ({ onCleanup: () => void log.push("cleanup") }))
				.use(timeout(60))
				.get("/", async (ctx) => {
					await sleep(300);
					log.push(`handler done, expired: ${ctx.timeout.expired}`);
					return text("late");
				});
			const server = serve(app, QUIET);
			await server.ready;
			try {
				const started = performance.now();
				const response = await fetch(originOf(server) + "/");
				const took = performance.now() - started;
				assert.equal(response.status, 503);
				assert.equal(response.headers.get("x-before"), "503");
				assert.equal(await response.text(), "");
				assert.ok(took < 250, `answered after ${took} ms`);
				assert.deepEqual(log, []);

				await sleep(350);
				assert.deepEqual(log, ["handler done, expired: true", "cleanup"]);
			} finally {
				await server.close();
			}
		},

	"a fetch that was given the signal is stopped, with a TimeoutError": async (
		serve,
	) => {
		// A server that does not answer in time, for the app to ask.
		const slow = serve(
			bartok().get("/", async () => {
				await sleep(1000);
				return text("never read");
			}),
			QUIET,
		);
		await slow.ready;

		const seen: string[] = [];
		const app = bartok()
			.use(timeout(60))
			.get("/", async (ctx) => {
				try {
					await fetch(originOf(slow) + "/", { signal: ctx.timeout.signal });
					seen.push("answered");
				} catch (error) {
					seen.push((error as Error).name);
				}
				return text("late");
			});
		const server = serve(app, QUIET);
		await server.ready;
		try {
			const response = await fetch(originOf(server) + "/");
			assert.equal(response.status, 503);
			await sleep(100);
			assert.deepEqual(seen, ["TimeoutError"]);
		} finally {
			await server.close();
			await slow.close();
		}
	},

	"a body that is streamed is not cut": async (serve) => {
		const app = bartok()
			.use(timeout(60))
			.get("/", () => {
				async function* body() {
					yield new TextEncoder().encode("a");
					await sleep(200);
					yield new TextEncoder().encode("b");
				}
				return new BartokResponse(body());
			});
		const server = serve(app, QUIET);
		await server.ready;
		try {
			const response = await fetch(originOf(server) + "/");
			assert.equal(response.status, 200);
			assert.equal(await response.text(), "ab");
		} finally {
			await server.close();
		}
	},
};

export const CHECKS = Object.keys(checks);

export function main(serve: ServeFn, runtime: Runtime): Promise<never> {
	return runChecks(checks, serve, runtime);
}
