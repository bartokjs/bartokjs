// What the fixtures of `serve()` run, each with the `serve` of its runtime:
// the tests start a fixture with the runtime and read what it prints.
//
// `checks` runs the checks below inside the runtime and prints a line of
// JSON for each. `serve <options as JSON>` starts one server and leaves it
// to the tests to talk to it and to send it signals.
import assert from "node:assert/strict";
import {
	existsSync,
	lstatSync,
	readFileSync,
	renameSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { connect } from "node:http2";
import {
	connect as connectTcp,
	createServer as createTcpServer,
} from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { bartok } from "../http.ts";
import { BartokResponse, empty, json, text } from "../response.ts";
import { file } from "../static/file.ts";
import type { Servable, Server, ServerOptions } from "./serve-interface.ts";

/**
 * What a `serve()` runs on. That of `@bartokjs/uwebsockets` runs these
 * checks too: it is on Node, with a server that is not Node's.
 */
export type Runtime = "node" | "bun" | "deno" | "uwebsockets";

/**
 * The `serve()` of a runtime, with whatever it takes as the options of its
 * own: a check that gives some looks at the runtime first.
 */
export type AnyServe = (
	app: Servable,
	options?: ServerOptions,
	platform?: any,
) => Server;

export type Check = (serve: AnyServe, runtime: Runtime) => Promise<void>;

export const sleep = (ms: number) =>
	new Promise((resolve) => setTimeout(resolve, ms));

// A server for a check: on a free port, and quiet.
export const QUIET: ServerOptions = {
	hostname: "127.0.0.1",
	port: 0,
	silent: true,
	gracefulShutdown: false,
};

export const originOf = (server: Server) =>
	`http://127.0.0.1:${server.address!.port}`;

// A check must not wait forever for what never happens.
export function within<T>(
	promise: Promise<T>,
	ms: number,
	what: string,
): Promise<T> {
	return Promise.race([
		promise,
		sleep(ms).then(() => {
			throw new Error(`Timed out after ${ms} ms: ${what}`);
		}),
	]);
}

export function gate(): { promise: Promise<void>; open(): void } {
	let open!: () => void;
	const promise = new Promise<void>((resolve) => (open = resolve));
	return { promise, open };
}

const hello = bartok().get("/hello", () => text("Hello"));

const checks: Record<string, Check> = {
	"starts, answers and closes": async (serve, runtime) => {
		const server = serve(hello, QUIET);
		assert.equal(server.runtime, runtime === "uwebsockets" ? "node" : runtime);
		assert.equal(server.isSecure, false);
		assert.equal(server.closingReason, null);
		assert.equal(server.closingSignal.aborted, false);

		await server.ready;
		assert.equal(server.state, "listening");
		assert.ok(server.address!.port > 0);

		const response = await fetch(`${originOf(server)}/hello`);
		assert.equal(await response.text(), "Hello");

		await within(server.close(), 2000, "close()");
		assert.equal(server.state, "closed");
		await server.closed;
		await assert.rejects(fetch(`${originOf(server)}/hello`));
	},

	"takes a handler as well as an app": async (serve) => {
		const server = serve(hello.createHandler(), QUIET);
		await server.ready;
		const response = await fetch(`${originOf(server)}/hello`);
		assert.equal(await response.text(), "Hello");
		await within(server.close(), 2000, "close()");
	},

	"a request has the adapter of the runtime": async (serve, runtime) => {
		const app = bartok().get("/info", ({ request }) =>
			json({ adapter: request.adapter.name, scheme: request.scheme }),
		);
		const server = serve(app, QUIET);
		await server.ready;
		const response = await fetch(`${originOf(server)}/info`);
		assert.deepEqual(await response.json(), {
			adapter: runtime === "node" ? "node-http" : runtime,
			scheme: "http",
		});
		await within(server.close(), 2000, "close()");
	},

	"behind a proxy, a request says what the proxy says": async (serve) => {
		const app = bartok().get("/request", ({ request }) =>
			json({
				scheme: request.scheme,
				rawHost: request.rawHost,
				remoteAddress: request.remoteAddress,
				url: request.toURL()?.href ?? null,
				webUrl: request.toWebRequest().url,
			}),
		);

		const headers = {
			"x-forwarded-for": "1.1.1.1, 203.0.113.7",
			"x-forwarded-proto": "https",
			"x-forwarded-host": "example.com",
		};

		const ask = async (options: ServerOptions) => {
			const server = serve(app, { ...QUIET, ...options });
			await server.ready;
			try {
				const response = await fetch(`${originOf(server)}/request`, {
					headers,
				});
				const said = (await response.json()) as Record<string, string | null>;
				said.own = `127.0.0.1:${server.address!.port}`;
				return said;
			} finally {
				await within(server.close(), 2000, "close()");
			}
		};

		// Nothing is believed until it is asked for.
		let said = await ask({});
		assert.equal(said.scheme, "http");
		assert.equal(said.rawHost, said.own);
		assert.equal(said.remoteAddress, "127.0.0.1");
		assert.equal(said.webUrl, `http://${said.own}/request`);

		// One proxy: the address and the scheme, and not the host.
		said = await ask({ proxy: 1 });
		assert.equal(said.scheme, "https");
		assert.equal(said.rawHost, said.own);
		assert.equal(said.remoteAddress, "203.0.113.7");
		assert.equal(said.url, `https://${said.own}/request`);
		assert.equal(said.webUrl, `https://${said.own}/request`);

		// By its address, and the host as well.
		said = await ask({
			proxy: { trust: ["127.0.0.0/8"], host: "x-forwarded-host" },
		});
		assert.equal(said.remoteAddress, "203.0.113.7");
		assert.equal(said.url, "https://example.com/request");
		assert.equal(said.webUrl, "https://example.com/request");

		said = await ask({ proxy: ["10.0.0.0/8"] });
		assert.equal(said.scheme, "http");
		assert.equal(said.remoteAddress, "127.0.0.1");

		// An origin, with no header believed.
		said = await ask({ origin: "https://example.com:8443" });
		assert.equal(said.url, "https://example.com:8443/request");
		assert.equal(said.webUrl, "https://example.com:8443/request");
		assert.equal(said.remoteAddress, "127.0.0.1");

		// The environment, for what the options do not say.
		process.env.TRUST_PROXY = "1";
		process.env.ORIGIN = "https://env.example";
		try {
			said = await ask({});
			assert.equal(said.url, "https://env.example/request");
			assert.equal(said.remoteAddress, "203.0.113.7");

			said = await ask({ proxy: 0, origin: "http://option.example" });
			assert.equal(said.url, "http://option.example/request");
			assert.equal(said.remoteAddress, "127.0.0.1");

			process.env.TRUST_PROXY = "yes";
			assert.throws(
				() => serve(app, QUIET),
				/The environment variable TRUST_PROXY/,
			);
		} finally {
			delete process.env.TRUST_PROXY;
			delete process.env.ORIGIN;
		}

		assert.throws(
			() => serve(app, { ...QUIET, proxy: true as never }),
			TypeError,
		);
	},

	"HOST of the environment is the hostname, unless the option gives one":
		async (serve) => {
			const withoutHostname = { ...QUIET, hostname: undefined };
			const before = process.env.HOST;

			// `serve()` reads the environment before it returns, so the
			// variable is set for no other check.
			let fromEnv: Server;
			let fromOption: Server;
			try {
				process.env.HOST = " 127.0.0.1 ";
				fromEnv = serve(hello, withoutHostname);
				// No address of this machine: a server that listened there would
				// fail.
				process.env.HOST = "192.0.2.1";
				fromOption = serve(hello, QUIET);
			} finally {
				if (before === undefined) delete process.env.HOST;
				else process.env.HOST = before;
			}

			await fromEnv.ready;
			assert.equal(fromEnv.address!.hostname, "127.0.0.1");
			await fromOption.ready;
			assert.equal(fromOption.address!.hostname, "127.0.0.1");

			await within(fromEnv.close(), 2000, "close()");
			await within(fromOption.close(), 2000, "close()");
		},

	"a port that is taken rejects ready, and the server is closed": async (
		serve,
	) => {
		const first = serve(hello, QUIET);
		await first.ready;

		const second = serve(hello, { ...QUIET, port: first.address!.port });
		await assert.rejects(within(second.ready, 2000, "ready"));
		assert.equal(second.state, "closed");
		assert.equal(second.address, null);
		assert.equal(second.closingSignal.aborted, false);
		await within(second.closed, 2000, "closed");
		await within(second.close(), 2000, "close()");

		await within(first.close(), 2000, "close()");
	},

	"close() while starting waits for the start": async (serve) => {
		const server = serve(hello, QUIET);
		await within(server.close(), 2000, "close()");
		assert.equal(server.state, "closed");
	},

	"close() waits for a request in flight": async (serve) => {
		const inside = gate();
		const release = gate();
		const app = bartok().get("/wait", async () => {
			inside.open();
			await release.promise;
			return text("done");
		});
		const server = serve(app, QUIET);
		await server.ready;

		const answer = fetch(`${originOf(server)}/wait`).then((r) => r.text());
		await within(inside.promise, 2000, "the request");

		let closed = false;
		const closing = server.close().then(() => (closed = true));
		await sleep(100);
		assert.equal(server.state, "closing");
		assert.equal(server.closingReason, "close");
		assert.equal(server.closingTimeoutMs, 0);
		assert.equal(server.closingSignal.aborted, true);
		assert.equal(closed, false);

		release.open();
		assert.equal(await within(answer, 2000, "the answer"), "done");
		await within(closing, 2000, "close()");
		assert.equal(server.state, "closed");
	},

	"close({ force: true }) does not wait for a request in flight": async (
		serve,
	) => {
		const inside = gate();
		const never = gate();
		const app = bartok().get("/wait", async () => {
			inside.open();
			await never.promise;
			return text("never");
		});
		const server = serve(app, QUIET);
		await server.ready;

		const answer = fetch(`${originOf(server)}/wait`).then(
			() => "answered",
			() => "cut off",
		);
		await within(inside.promise, 2000, "the request");

		await within(server.close({ force: true }), 2000, "close()");
		assert.equal(server.state, "closed");
		assert.equal(await within(answer, 2000, "the answer"), "cut off");
	},

	"a second close() with force does not wait for a request in flight": async (
		serve,
		runtime,
	) => {
		const inside = gate();
		const never = gate();
		const app = bartok().get("/wait", async () => {
			inside.open();
			await never.promise;
			return text("never");
		});
		const server = serve(app, QUIET);
		await server.ready;

		const answer = fetch(`${originOf(server)}/wait`).then(
			() => "answered",
			() => "cut off",
		);
		await within(inside.promise, 2000, "the request");

		void server.close();
		await sleep(100);
		assert.equal(server.state, "closing");

		await within(server.close({ force: true }), 2000, "close()");
		assert.equal(server.state, "closed");
		// Deno cannot close a connection once it waits for the requests:
		// the server is closed there, and the request is left to itself.
		if (runtime !== "deno") {
			assert.equal(await within(answer, 2000, "the answer"), "cut off");
		}
	},

	"close() waits for the promises of waitUntil()": async (serve) => {
		const work = gate();
		const app = bartok().post("/work", ({ request }) => {
			request.waitUntil(work.promise);
			return empty();
		});
		const server = serve(app, QUIET);
		await server.ready;

		const response = await fetch(`${originOf(server)}/work`, {
			method: "POST",
		});
		assert.equal(response.status, 204);

		let closed = false;
		const closing = server.close().then(() => (closed = true));
		await sleep(100);
		assert.equal(closed, false);
		assert.equal(server.state, "closing");

		work.open();
		await within(closing, 2000, "close()");
	},

	"a second close() with force gives up on the promises of waitUntil()": async (
		serve,
	) => {
		const never = gate();
		const app = bartok().post("/work", ({ request }) => {
			request.waitUntil(never.promise);
			return empty();
		});
		const server = serve(app, QUIET);
		await server.ready;
		await fetch(`${originOf(server)}/work`, { method: "POST" });

		let closed = false;
		void server.close().then(() => (closed = true));
		await sleep(100);
		assert.equal(closed, false);

		await within(server.close({ force: true }), 2000, "close()");
		assert.equal(server.state, "closed");
	},

	"a promise of waitUntil() that rejects is reported": async (serve) => {
		const reported: string[] = [];
		const app = bartok().post("/work", ({ request }) => {
			request.waitUntil(Promise.reject(new Error("work failed")));
			return empty();
		});
		const server = serve(app.createHandler(), {
			...QUIET,
			onUnhandledError: (error) => reported.push(String(error)),
		});
		await server.ready;
		await fetch(`${originOf(server)}/work`, { method: "POST" });
		await within(server.close(), 2000, "close()");
		assert.deepEqual(reported, ["Error: work failed"]);
	},

	"what a route throws goes to the onUnhandledError of serve(), with the context":
		async (serve) => {
			const reported: string[] = [];
			const app = bartok().get("/throws", () => {
				throw new Error("thrown by the route");
			});
			const server = serve(app, {
				...QUIET,
				onUnhandledError: (error, ctx) =>
					reported.push(`${ctx?.request.path}: ${String(error)}`),
			});
			await server.ready;
			const response = await fetch(`${originOf(server)}/throws`);
			assert.equal(response.status, 500);
			await within(server.close(), 2000, "close()");
			assert.deepEqual(reported, ["/throws: Error: thrown by the route"]);
		},

	"a body that fails is a bare 500 while nothing was sent, and is reported once":
		async (serve, runtime) => {
			const reported: string[] = [];
			const chunk = new TextEncoder().encode("the first chunk");
			const app = bartok()
				.get("/first", () => {
					const response = new BartokResponse(
						// oxlint-disable-next-line require-yield
						(async function* (): AsyncGenerator<Uint8Array> {
							await sleep(10);
							throw new Error("failed first");
						})(),
					);
					response.headers.set("x-ok", "1");
					return response;
				})
				.get(
					"/later",
					() =>
						new BartokResponse(
							(async function* () {
								yield chunk;
								await sleep(10);
								throw new Error("failed later");
							})(),
						),
				)
				// A file that was there when it was looked up, which this is
				// told, and that is gone when it is to be sent.
				.get("/vanished", ({ request }) =>
					file(request, "/nowhere/nothing.txt", { size: 5 }),
				)
				.get("/web-stream", () => {
					let pulls = 0;
					return new BartokResponse(
						new ReadableStream<Uint8Array>({
							async pull(controller) {
								if (pulls++ === 0) {
									controller.enqueue(chunk);
									return;
								}
								await sleep(10);
								throw new Error("the web stream failed");
							},
						}) as unknown as AsyncIterable<Uint8Array>,
					);
				});
			const server = serve(app.createHandler(), {
				...QUIET,
				onUnhandledError: (error) => reported.push(String(error)),
			});
			await server.ready;
			const origin = originOf(server);
			const seen = async () => {
				await sleep(50);
				return reported.splice(0);
			};

			const first = await fetch(`${origin}/first`);
			assert.equal(first.status, 500);
			assert.equal(first.headers.get("x-ok"), null);
			assert.equal(await first.text(), "");
			assert.deepEqual(await seen(), ["Error: failed first"]);

			// The status is sent: the connection breaks, so that what came is
			// not taken for the whole.
			const later = await fetch(`${origin}/later`);
			assert.equal(later.status, 200);
			await assert.rejects(later.text());
			assert.deepEqual(await seen(), ["Error: failed later"]);

			for (const range of [undefined, "bytes=1-3"]) {
				const vanished = await fetch(`${origin}/vanished`, {
					headers: range ? { range } : {},
				});
				assert.equal(vanished.status, 500);
				assert.equal(vanished.headers.get("accept-ranges"), null);
				assert.equal(await vanished.text(), "");
				const errors = await seen();
				assert.equal(errors.length, 1);
				assert.match(errors[0]!, /nothing\.txt/);
			}

			// A web stream that a handler made is read by the platform on Bun
			// and Deno. Deno tells of its error. Bun prints it and tells nobody.
			const stream = await fetch(`${origin}/web-stream`);
			assert.equal(stream.status, 200);
			await assert.rejects(stream.text());
			assert.deepEqual(
				await seen(),
				runtime === "bun" ? [] : ["Error: the web stream failed"],
			);

			await within(server.close({ force: true }), 2000, "close()");
		},

	"the callbacks are called in order": async (serve) => {
		const seen: string[] = [];
		const server = serve(hello, {
			...QUIET,
			silent: false,
			onListening: (address) => seen.push(`listening ${address.port > 0}`),
			onClosing: () => seen.push(`closing ${server.state}`),
			onClosed: () => seen.push(`closed ${server.state}`),
		});
		await server.ready;
		await within(server.close(), 2000, "close()");
		assert.deepEqual(seen, [
			"listening true",
			"closing closing",
			"closed closed",
		]);
	},

	"an onClosing that throws is reported, and the server closes": async (
		serve,
	) => {
		const seen: string[] = [];
		const server = serve(hello, {
			...QUIET,
			onClosing: () => {
				seen.push(`closing ${server.state}`);
				throw new Error("no closing");
			},
			onClosed: () => seen.push(`closed ${server.state}`),
			onUnhandledError: (error) => seen.push(`reported ${String(error)}`),
		});
		await server.ready;
		const origin = originOf(server);
		await within(server.close(), 2000, "close()");
		assert.equal(server.state, "closed");
		assert.deepEqual(seen, [
			"closing closing",
			"reported Error: no closing",
			"closed closed",
		]);
		await assert.rejects(fetch(`${origin}/hello`));

		// Also when the reporter throws.
		const second = serve(hello, {
			...QUIET,
			onClosing: () => {
				throw new Error("no closing");
			},
			onUnhandledError: () => {
				throw new Error("no reporting");
			},
		});
		await second.ready;
		await within(second.close(), 2000, "close()");
		assert.equal(second.state, "closed");
	},

	"closes at the end of an await using": async (serve) => {
		let kept: Server;
		{
			const server = serve(hello, QUIET);
			kept = server;
			await server.ready;
			await within(server[Symbol.asyncDispose](), 2000, "the disposal");
		}
		assert.equal(kept.state, "closed");
	},

	"answers HTTP/2 without TLS, and a request has the host that was asked for":
		async (serve, runtime) => {
			if (runtime === "uwebsockets") return;

			const app = bartok().get("/info", ({ request }) =>
				json({
					scheme: request.scheme,
					rawHost: request.rawHost,
					url: request.toURL()?.href ?? null,
					webUrl: request.toWebRequest().url,
				}),
			);
			// Node and Bun are told. Deno takes HTTP/2 on every server.
			const server = serve(app, { ...QUIET, http2: true });
			await server.ready;
			const own = `127.0.0.1:${server.address!.port}`;

			// One request on a connection of its own. The host goes as
			// `:authority`, and no `Host` header is sent.
			const get = (authority?: string) =>
				within(
					new Promise<unknown>((resolve, reject) => {
						const client = connect(`http://${own}`);
						client.on("error", reject);
						const request = client.request(
							authority === undefined
								? { ":path": "/info?x=1" }
								: { ":path": "/info?x=1", ":authority": authority },
						);
						let body = "";
						request.setEncoding("utf8");
						request.on("data", (chunk: string) => (body += chunk));
						request.on("end", () => {
							client.close();
							resolve(JSON.parse(body));
						});
						request.on("error", reject);
						request.end();
					}),
					2000,
					"the answer over HTTP/2",
				);

			assert.deepEqual(await get(), {
				scheme: "http",
				rawHost: own,
				url: `http://${own}/info?x=1`,
				webUrl: `http://${own}/info?x=1`,
			});
			assert.deepEqual(await get("example.com:8443"), {
				scheme: "http",
				rawHost: "example.com:8443",
				url: "http://example.com:8443/info?x=1",
				webUrl: "http://example.com:8443/info?x=1",
			});

			// HTTP/1.1 on the same port: Bun and Deno take it. Node's server
			// of HTTP/2 without TLS takes HTTP/2 alone.
			const plain = await fetch(`http://${own}/info`).then(
				(response) => response.status,
				() => "refused",
			);
			if (runtime === "node") assert.notEqual(plain, 200);
			else assert.equal(plain, 200);

			await within(server.close(), 2000, "close()");
		},

	"ipv6Only leaves IPv4 out, on Node and on Bun": async (serve, runtime) => {
		if (runtime === "deno" || runtime === "uwebsockets") return;

		// Whether it is this server that answers, and not just any: a port
		// that is taken for IPv6 alone is free for IPv4, and the system may
		// give it to the server of another check that runs meanwhile, which
		// then answers there in its own way.
		const word = `ipv6-only-${Math.random()}`;
		const app = bartok().get("/word", () => text(word));
		const reached = (origin: string) =>
			fetch(`${origin}/word`).then(
				async (response) => (await response.text()) === word,
				() => false,
			);

		const both = serve(app, { ...QUIET, hostname: "::", ipv6Only: false });
		try {
			await both.ready;
		} catch {
			// A machine without IPv6 has nothing to check this with.
			return;
		}
		const port = both.address!.port;
		assert.equal(await reached(`http://[::1]:${port}`), true);
		assert.equal(await reached(`http://127.0.0.1:${port}`), true);
		await within(both.close(), 2000, "close()");

		const one = serve(app, { ...QUIET, hostname: "::", ipv6Only: true });
		await one.ready;
		assert.equal(await reached(`http://[::1]:${one.address!.port}`), true);
		assert.equal(await reached(`http://127.0.0.1:${one.address!.port}`), false);
		await within(one.close(), 2000, "close()");
	},

	"a client of IPv4 on a server that takes both has a plain address": async (
		serve,
	) => {
		const app = bartok().get("/address", ({ request }) =>
			text(request.remoteAddress ?? "none"),
		);
		const server = serve(app, { ...QUIET, hostname: "::" });
		try {
			await server.ready;
		} catch {
			// A machine without IPv6 has nothing to check this with.
			return;
		}
		const port = server.address!.port;
		const seen = (origin: string) =>
			fetch(`${origin}/address`).then(
				(response) => response.text(),
				() => "refused",
			);

		assert.equal(await seen(`http://[::1]:${port}`), "::1");
		// A server that takes IPv6 alone, as Deno's may, is not what this is
		// about.
		const plain = await seen(`http://127.0.0.1:${port}`);
		if (plain !== "refused") assert.equal(plain, "127.0.0.1");
		await within(server.close(), 2000, "close()");
	},

	"Bun lets no body through that is over maxRequestBodySize": async (
		serve,
		runtime,
	) => {
		if (runtime !== "bun") return;

		const app = bartok().post("/body", async ({ request }) =>
			text(String((await request.bytes(0)).length)),
		);
		const server = serve(app, QUIET, { maxRequestBodySize: 1000 });
		await server.ready;

		const post = (size: number) =>
			fetch(`${originOf(server)}/body`, {
				method: "POST",
				body: "x".repeat(size),
			});
		const fits = await post(1000);
		assert.equal(fits.status, 200);
		assert.equal(await fits.text(), "1000");
		const over = await post(1001);
		assert.equal(over.status, 413);
		await over.arrayBuffer();

		await within(server.close(), 2000, "close()");
	},

	"a first look at aborted after the client left: right at once, on Deno a moment later":
		async (serve, runtime) => {
			const started = gate();
			const left = gate();
			const looked = gate();
			const seen = { first: false, second: false, told: false };

			const server = serve(
				bartok().get("/late", async (ctx) => {
					started.open();
					await left.promise;

					// Nothing has looked at the signal until here.
					seen.first = ctx.request.aborted;
					ctx.request.abortSignal?.addEventListener("abort", () => {
						seen.told = true;
					});
					if (ctx.request.abortSignal?.aborted) seen.told = true;
					await sleep(50);
					seen.second = ctx.request.aborted;

					looked.open();
					return text("late");
				}),
				QUIET,
			);
			await server.ready;

			const socket = connectTcp(server.address!.port, "127.0.0.1");
			socket.on("error", () => {});
			socket.write("GET /late HTTP/1.1\r\nHost: example.com\r\n\r\n");
			await within(started.promise, 2000, "the request");
			socket.destroy();
			await sleep(100);
			left.open();
			await within(looked.promise, 2000, "the handler's looks");
			await server.close({ force: true });

			// Deno makes the signal when it is first read, and one that is made
			// after the client left says so a moment later, not at once. This
			// is here to tell when that changes.
			assert.deepEqual(seen, {
				first: runtime !== "deno",
				second: true,
				told: true,
			});
		},

	"what serve() says itself is refused among the options of the runtime":
		async (serve, runtime) => {
			// That of uWebSockets.js has one argument for its options.
			if (runtime === "uwebsockets") return;

			const refused = (platform: object, what: RegExp) =>
				assert.throws(() => serve(hello, QUIET, platform), what);
			refused({ port: 3000 }, /port cannot be set in /);
			refused({ hostname: "::1" }, /hostname cannot be set in /);
			refused({ reusePort: true }, /reusePort cannot be set in /);
			refused({ http2: true }, /http2 cannot be set in /);
			if (runtime === "node") {
				refused({ host: "::1" }, /takes it as hostname/);
				refused({ tls: {} }, /tls cannot be set in /);
				refused({ path: "/tmp/socket" }, /takes it as unix/);
				refused({ signal: new AbortController().signal }, /server\.close/);
				refused({ shouldUpgradeCallback: () => true }, /upgrades/);
			} else if (runtime === "bun") {
				refused({ fetch: () => new Response() }, /fetch cannot be set in /);
				refused({ error: () => new Response() }, /onUnhandledError/);
				refused({ routes: {} }, /in place of the app/);
				refused({ unix: "/tmp/socket" }, /unix cannot be set in /);
				refused({ websocket: { message() {} } }, /message cannot be set in /);
			} else {
				refused({ handler: () => new Response() }, /handler cannot be set in /);
				refused({ onError: () => new Response() }, /onUnhandledError/);
				refused({ onListen() {} }, /onListening/);
				refused({ signal: new AbortController().signal }, /server\.close/);
				refused({ path: "/tmp/socket" }, /takes it as unix/);
			}
		},

	"a port is shared with reusePort, on Linux": async (serve, runtime) => {
		// The other systems refuse it or give the port to the last server
		// alone. That of uWebSockets.js has a check of its own.
		if (process.platform !== "linux" || runtime === "uwebsockets") return;

		const free = serve(hello, QUIET);
		await free.ready;
		const port = free.address!.port;
		await within(free.close(), 2000, "close()");

		const named = (name: string) =>
			serve(
				bartok().get("/name", () => text(name)),
				{ ...QUIET, port, reusePort: true },
			);
		const first = named("first");
		await first.ready;
		const second = named("second");
		await second.ready;
		assert.equal(second.address!.port, port);

		// The kernel gives a connection to either. Without the first, the
		// second has them all, so it was listening too.
		const ask = async () =>
			await (await fetch(`http://127.0.0.1:${port}/name`)).text();
		assert.match(await ask(), /^(first|second)$/);
		await within(first.close(), 2000, "close()");
		assert.equal(await ask(), "second");
		await within(second.close(), 2000, "close()");
	},

	"a key of tls is given in one place": async (serve, runtime) => {
		if (runtime === "uwebsockets") return;

		// Nothing is started: these are thrown before.
		const tls = { key: "key", cert: "cert" };
		const twice = (platform: object) =>
			assert.throws(
				() => serve(hello, { ...QUIET, tls }, platform),
				/set twice/,
			);
		if (runtime === "node") {
			twice({ key: "another" });
			twice({ cert: "another" });
		} else if (runtime === "bun") {
			twice({ tls: { key: "another" } });
			twice({ tls: [{ key: "another", cert: "another" }] });
		} else {
			twice({ key: "another", cert: "another" });
		}
	},

	"an option of the runtime reaches its server, which the server has": async (
		serve,
		runtime,
	) => {
		if (runtime === "uwebsockets") return;

		if (runtime === "node") {
			const server = serve(hello, QUIET, {
				keepAliveTimeout: 1234,
				maxHeaderSize: 1024,
				backlog: 16,
			}) as Server & {
				node: { listening: boolean; keepAliveTimeout: number };
			};
			await server.ready;
			assert.equal(server.node.listening, true);
			assert.equal(server.node.keepAliveTimeout, 1234);
			// Node answers a head that is too large itself.
			const large = await fetch(originOf(server), {
				headers: { "x-large": "x".repeat(4096) },
			});
			assert.equal(large.status, 431);
			await large.arrayBuffer();
			assert.equal((await fetch(`${originOf(server)}/hello`)).status, 200);
			await within(server.close(), 2000, "close()");
		} else if (runtime === "bun") {
			const server = serve(hello, QUIET, {
				id: "of-the-check",
				development: false,
				websocket: { maxPayloadLength: 1024 },
			}) as Server & { bun: { id: string; port: number } };
			await server.ready;
			assert.equal(server.bun.id, "of-the-check");
			assert.equal(server.bun.port, server.address!.port);
			assert.equal((await fetch(`${originOf(server)}/hello`)).status, 200);
			await within(server.close(), 2000, "close()");
		} else {
			const server = serve(hello, QUIET, { tcpBacklog: 16 }) as Server & {
				deno: { addr: { port: number } };
			};
			await server.ready;
			assert.equal(server.deno.addr.port, server.address!.port);
			assert.equal((await fetch(`${originOf(server)}/hello`)).status, 200);
			await within(server.close(), 2000, "close()");
		}
	},

	"Deno refuses the tls options that it does not have": async (
		serve,
		runtime,
	) => {
		if (runtime !== "deno") return;
		const tls = { key: "key", cert: "cert" };
		assert.throws(() => serve(hello, { ...QUIET, tls: { ...tls, ca: "ca" } }));
		assert.throws(() =>
			serve(hello, { ...QUIET, tls: { ...tls, passphrase: "secret" } }),
		);
		assert.throws(() =>
			serve(hello, { ...QUIET, tls: { ...tls, key: ["one", "two"] } }),
		);
		assert.throws(() =>
			serve(hello, { ...QUIET, tls: { ...tls, cert: ["one", "two"] } }),
		);

		// Deno serves a Unix domain socket without TLS, whatever it is given.
		const unix = socketPath();
		assert.throws(
			() => serve(hello, { ...UNIX, unix, tls }),
			/does not support TLS on a Unix domain socket/,
		);
		assert.throws(
			() => serve(hello, { ...UNIX, unix }, tls),
			/does not support TLS on a Unix domain socket/,
		);
		assert.equal(existsSync(unix), false);
	},

	"listens on a Unix domain socket, and removes its file when it closes":
		async (serve) => {
			if (process.platform === "win32") return;
			const unix = socketPath();

			const server = serve(asked, { ...UNIX, unix });
			await server.ready;
			assert.deepEqual(server.address, { hostname: "", port: 0, unix });
			assert.ok(lstatSync(unix).isSocket());

			// Nothing is believed of what a proxy would say.
			const answer = await askUnix(unix, "/request?a=1", {
				"x-forwarded-for": "203.0.113.7",
				"x-forwarded-proto": "https",
			});
			assert.equal(answer.status, 200);
			assert.deepEqual(JSON.parse(answer.body), {
				scheme: "http",
				rawHost: "example.com",
				remoteAddress: null,
				url: "http://example.com/request?a=1",
				path: "/request",
			});

			await within(server.close(), 2000, "close()");
			assert.equal(existsSync(unix), false);
		},

	"onListening is told the path of a Unix domain socket": async (serve) => {
		if (process.platform === "win32") return;
		const unix = socketPath();

		const seen: unknown[] = [];
		const server = serve(asked, {
			...UNIX,
			unix,
			silent: false,
			onListening: (address) => seen.push(address),
		});
		await server.ready;
		assert.deepEqual(seen, [{ hostname: "", port: 0, unix }]);
		await within(server.close(), 2000, "close()");
	},

	"the file of a Unix domain socket that nobody listens on is replaced": async (
		serve,
	) => {
		if (process.platform === "win32") return;
		const unix = socketPath();
		await leaveSocket(unix);
		assert.ok(lstatSync(unix).isSocket());

		const server = serve(asked, { ...UNIX, unix });
		await within(server.ready, 2000, "ready");
		assert.equal((await askUnix(unix, "/request")).status, 200);

		await within(server.close(), 2000, "close()");
		assert.equal(existsSync(unix), false);
	},

	"a Unix domain socket that a server listens on rejects ready": async (
		serve,
	) => {
		if (process.platform === "win32") return;
		const unix = socketPath();
		const first = serve(asked, { ...UNIX, unix });
		await first.ready;

		const second = serve(asked, { ...UNIX, unix });
		await assert.rejects(within(second.ready, 2000, "ready"));
		assert.equal(second.state, "closed");
		assert.equal(second.address, null);
		await within(second.close(), 2000, "close()");

		// The first one still has its socket.
		assert.equal((await askUnix(unix, "/request")).status, 200);
		await within(first.close(), 2000, "close()");
		assert.equal(existsSync(unix), false);
	},

	"a file that is no socket is not taken for a Unix domain socket": async (
		serve,
	) => {
		if (process.platform === "win32") return;
		const unix = socketPath();
		writeFileSync(unix, "kept");
		try {
			const server = serve(asked, { ...UNIX, unix });
			await assert.rejects(within(server.ready, 2000, "ready"));
			assert.equal(server.state, "closed");
			assert.equal(readFileSync(unix, "utf8"), "kept");
		} finally {
			unlinkSync(unix);
		}
	},

	"unixMode is the mode of the file of a Unix domain socket": async (serve) => {
		if (process.platform === "win32") return;
		for (const unixMode of [0o600, 0o666]) {
			const unix = socketPath();
			const server = serve(asked, { ...UNIX, unix, unixMode });
			await server.ready;
			assert.equal(lstatSync(unix).mode & 0o777, unixMode);
			assert.equal((await askUnix(unix, "/request")).status, 200);
			await within(server.close(), 2000, "close()");
		}
	},

	"unix is given without a host and a port, and unixMode with unix": async (
		serve,
	) => {
		const unix = socketPath();
		const refused = (options: ServerOptions, what: RegExp) => {
			assert.throws(() => serve(asked, { ...UNIX, ...options }), what);
			assert.equal(existsSync(unix), false);
		};
		refused({ unix, port: 3000 }, /port cannot be given with unix/);
		refused({ unix, port: 0 }, /port cannot be given with unix/);
		refused({ unix, hostname: "::1" }, /hostname cannot be given with unix/);
		refused({ unix, reusePort: true }, /reusePort cannot be given with unix/);
		refused({ unix, ipv6Only: true }, /ipv6Only/);
		refused({ unix: "" }, /the path of a Unix domain socket/);
		refused({ unix: 3000 as never }, /the path of a Unix domain socket/);
		refused({ unixMode: 0o660 }, /unixMode requires unix/);
	},

	"behind a proxy, what connects on a Unix domain socket is believed": async (
		serve,
	) => {
		if (process.platform === "win32") return;
		const headers = {
			"x-forwarded-for": "1.1.1.1, 203.0.113.7",
			"x-forwarded-proto": "https",
			"x-forwarded-host": "links.example",
		};

		const ask = async (options: ServerOptions) => {
			const unix = socketPath();
			const server = serve(asked, { ...UNIX, ...options, unix });
			await server.ready;
			try {
				const answer = await askUnix(unix, "/request", headers);
				return JSON.parse(answer.body) as Record<string, unknown>;
			} finally {
				await within(server.close(), 2000, "close()");
			}
		};

		const believed = {
			scheme: "https",
			rawHost: "example.com",
			remoteAddress: "203.0.113.7",
			url: "https://example.com/request",
			path: "/request",
		};
		assert.deepEqual(await ask({ proxy: 1 }), believed);
		// A list has no address for what connects on a socket: it is for
		// the proxies before that one.
		assert.deepEqual(await ask({ proxy: ["10.0.0.0/8"] }), believed);
		assert.deepEqual(await ask({ proxy: ["203.0.113.0/24"] }), {
			...believed,
			remoteAddress: "1.1.1.1",
		});
		assert.deepEqual(await ask({ proxy: 2 }), {
			...believed,
			remoteAddress: "1.1.1.1",
		});
		// A function is asked about the proxies before it alone.
		const hops: [string | null, number][] = [];
		assert.deepEqual(
			await ask({
				proxy: (address, hop) => {
					hops.push([address, hop]);
					return false;
				},
			}),
			believed,
		);
		// Once for each thing that is read of the request.
		assert.deepEqual([...new Set(hops.map(String))], ["203.0.113.7,1"]);

		assert.deepEqual(
			await ask({ proxy: { trust: ["10.0.0.0/8"], host: "x-forwarded-host" } }),
			{
				...believed,
				rawHost: "links.example",
				url: "https://links.example/request",
			},
		);

		// An origin by itself believes nobody.
		assert.deepEqual(await ask({ origin: "https://links.example" }), {
			...believed,
			rawHost: "links.example",
			url: "https://links.example/request",
			remoteAddress: null,
		});
	},
};

// A server for a check on a Unix domain socket: quiet.
const UNIX: ServerOptions = { silent: true, gracefulShutdown: false };

const asked = bartok().get("/request", ({ request }) =>
	json({
		scheme: request.scheme,
		rawHost: request.rawHost,
		remoteAddress: request.remoteAddress,
		url: request.toURL()?.href ?? null,
		path: request.path,
	}),
);

// A path for a socket that is short enough to be one: the limit is about a
// hundred bytes.
let sockets = 0;
const socketPath = () =>
	join(tmpdir(), `bartok-${process.pid}-${sockets++}.sock`);

// One request on a Unix domain socket, as a proxy on the machine sends it.
function askUnix(
	path: string,
	target: string,
	headers: Record<string, string> = {},
): Promise<{ status: number; body: string }> {
	return within(
		new Promise((resolve, reject) => {
			const socket = connectTcp(path);
			let received = "";
			socket.setEncoding("utf8");
			socket.on("data", (chunk: string) => (received += chunk));
			socket.on("error", reject);
			socket.on("close", () => {
				const end = received.indexOf("\r\n\r\n");
				resolve({
					status: Number(received.slice(9, 12)),
					body: received.slice(end + 4),
				});
			});
			socket.write(
				[
					`GET ${target} HTTP/1.1`,
					"Host: example.com",
					"Connection: close",
					...Object.entries(headers).map(
						([name, value]) => `${name}: ${value}`,
					),
					"",
					"",
				].join("\r\n"),
			);
		}),
		2000,
		`a request on ${path}`,
	);
}

// Leaves the file of a socket that nobody listens on, as a server does
// that ended without closing: a server of Node removes the file that it
// listened on by its name, and this one has another name by then.
async function leaveSocket(path: string): Promise<void> {
	const first = `${path}.first`;
	const server = createTcpServer();
	await new Promise<void>((resolve) => server.listen(first, resolve));
	renameSync(first, path);
	await new Promise((resolve) => server.close(resolve));
}

/** The names of the checks, for the tests to have one test for each. */
export const CHECKS = Object.keys(checks);

/**
 * What `serve <options>` is given: the options, files for `tls`, and
 * whether a second server is started that nothing is asked of.
 */
export interface FixtureOptions extends Omit<ServerOptions, "tls"> {
	tls?: { keyFile: string; certFile: string };
	idle?: boolean;
	/**
	 * An `onClosed` that has something to close, which takes so many
	 * milliseconds or is never done. It says when it begins and when it is
	 * done.
	 */
	closes?: number | "never";
	/** The third argument of `serve()`: the options of its runtime alone. */
	platform?: Record<string, unknown>;
}

let held = 0;

// The app of `serve <options>`.
const served = bartok()
	.get("/info", ({ request }) =>
		json({
			adapter: request.adapter.name,
			scheme: request.scheme,
			rawHost: request.rawHost,
			url: request.toURL()?.href ?? null,
			remoteAddress: request.remoteAddress,
		}),
	)
	.get("/slow", async () => {
		held++;
		await sleep(300);
		held--;
		return text("late");
	})
	.get("/hang", () => {
		held++;
		return new Promise<never>(() => {});
	})
	// How many requests the two routes above hold, for a test that sends a
	// signal once its request is here, and not after some time.
	.get("/held", () => text(String(held)));

/** Runs checks one by one, prints a line of JSON for each, and exits. */
export async function runChecks(
	all: Record<string, Check>,
	serve: AnyServe,
	runtime: Runtime,
): Promise<never> {
	for (const [name, check] of Object.entries(all)) {
		let error: string | undefined;
		try {
			await within(check(serve, runtime), 10_000, "the check");
		} catch (thrown) {
			error =
				thrown instanceof Error
					? (thrown.stack ?? String(thrown))
					: String(thrown);
		}
		process.stdout.write(`${JSON.stringify({ name, error })}\n`);
	}
	process.exit(0);
}

/**
 * `tlsOf` makes of the files of the tests what a server is given for TLS,
 * as options of `serve()` and as options of its runtime, for a `serve()`
 * that does not take what is in the files.
 */
export async function main(
	serve: AnyServe,
	runtime: Runtime,
	tlsOf: (files: { keyFile: string; certFile: string }) => {
		options?: object;
		platform?: object;
	} = (files) => ({
		options: {
			tls: {
				key: readFileSync(files.keyFile, "utf8"),
				cert: readFileSync(files.certFile, "utf8"),
			},
		},
	}),
): Promise<void> {
	const mode = process.argv[2];

	if (mode === "checks") return runChecks(checks, serve, runtime);

	if (mode === "serve") {
		const { tls, idle, platform, closes, ...options } = JSON.parse(
			process.argv[3]!,
		) as FixtureOptions;
		const secure = tls ? tlsOf(tls) : {};
		const closing: ServerOptions =
			closes === undefined
				? {}
				: {
						onClosed: () => {
							process.stdout.write("closing the rest\n");
							return closes === "never"
								? new Promise<never>(() => {})
								: sleep(closes).then(() => {
										process.stdout.write("the rest is closed\n");
									});
						},
					};
		if (idle) {
			// As a server for metrics beside the app: it has nothing to wait
			// for when a signal comes.
			await serve(served, {
				hostname: "127.0.0.1",
				port: 0,
				gracefulShutdown: options.gracefulShutdown,
				silent: true,
			}).ready;
		}

		serve(
			served,
			{
				...(options.unix === undefined
					? { hostname: "127.0.0.1", port: 0 }
					: {}),
				...options,
				...closing,
				...secure.options,
			},
			{ ...platform, ...secure.platform },
		);
		return;
	}

	if (mode === "taken") {
		// A server on a port that is taken, in a program that waits for
		// `ready` ("read") or that never looks at it.
		const first = serve(served, {
			hostname: "127.0.0.1",
			port: 0,
			silent: true,
			gracefulShutdown: false,
		});
		await first.ready;

		const second = serve(served, {
			hostname: "127.0.0.1",
			port: first.address!.port,
			silent: true,
			gracefulShutdown: false,
		});
		if (process.argv[3] === "read") {
			await second.ready.catch(() => {
				process.stdout.write("ready rejected\n");
			});
		}
		await second.closed;
		await first.close();
		return;
	}

	throw new Error(`Unknown mode: ${mode}`);
}
