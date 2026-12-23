// What the fixtures of the proxy run, each with the `serve` of its runtime:
// an app with a proxy in front of a server of `node:http`, which every one
// of the runtimes has, asked by a client of `node:http`, which changes
// nothing in what it sends and decodes nothing of what it is given.
import assert from "node:assert/strict";
import {
	createServer,
	request as nodeRequest,
	type IncomingMessage,
	type Server as NodeServer,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { gunzipSync, gzipSync } from "node:zlib";
import { bartok } from "../http.ts";
import { parseText } from "../parse-raw.ts";
import { json, text } from "../response.ts";
import {
	originOf,
	QUIET,
	runChecks,
	sleep,
	within,
	type Check,
	type Runtime,
} from "../serve/fixture-main.ts";
import type { ServeFn, Server } from "../serve/serve-interface.ts";
import type { proxy as Proxy, ProxyOptions } from "./proxy.ts";

// The `proxy()` of the runtime's entry, as the package's conditions give
// it: Node's on Node, Bun's on Bun, and the one of `fetch` on Deno.
let proxy: typeof Proxy;

const PLAIN = "a body that is worth compressing. ".repeat(200);
const GZIPPED = gzipSync(PLAIN);

// What the other server saw of the last request to `/slow` and `/breaks`.
const seen = { closedEarly: false };

function other(req: IncomingMessage, res: ServerResponse): void {
	const url = new URL(req.url!, "http://other");

	switch (url.pathname) {
		case "/v2/compressed": {
			// As a server does it: for who takes it.
			const taken = String(req.headers["accept-encoding"] ?? "");
			if (taken.includes("gzip")) {
				res.writeHead(200, {
					"content-type": "text/plain",
					"content-encoding": "gzip",
					"content-length": GZIPPED.length,
					vary: "accept-encoding",
				});
				res.end(GZIPPED);
			} else {
				res.writeHead(200, {
					"content-type": "text/plain",
					"content-length": Buffer.byteLength(PLAIN),
					vary: "accept-encoding",
				});
				res.end(PLAIN);
			}
			return;
		}

		case "/v2/cookies":
			res.writeHead(302, {
				location: "/elsewhere?x=1",
				"set-cookie": [
					"a=1; Expires=Wed, 21 Oct 2037 07:28:00 GMT; Path=/",
					"b=2; HttpOnly",
				],
			});
			res.end();
			return;

		case "/v2/hops":
			res.writeHead(200, {
				connection: "x-only-here, keep-alive",
				"x-only-here": "1",
				"keep-alive": "timeout=5",
				"x-for-all": "1",
			});
			res.end("hops");
			return;

		case "/v2/nothing":
			res.writeHead(204, { "x-for-all": "1" });
			res.end();
			return;

		case "/v2/slow":
			seen.closedEarly = false;
			res.writeHead(200, { "content-type": "text/plain" });
			res.write("first ");
			res.on("close", () => {
				seen.closedEarly = !res.writableFinished;
			});
			setTimeout(() => res.end("last"), 600);
			return;

		case "/v2/late":
			setTimeout(() => res.end("late"), 600);
			return;

		case "/v2/breaks-before":
			req.socket.destroy();
			return;

		case "/v2/breaks":
			res.writeHead(200, {
				"content-type": "text/plain",
				"content-length": "1000",
			});
			res.write("only the beginning");
			setTimeout(() => req.socket.destroy(), 50);
			return;

		default: {
			// Says what it was asked.
			const chunks: Buffer[] = [];
			req.on("data", (chunk: Buffer) => chunks.push(chunk));
			req.on("end", () => {
				const body = JSON.stringify({
					method: req.method,
					url: req.url,
					headers: req.headers,
					body: Buffer.concat(chunks).toString(),
				});
				res.writeHead(url.pathname === "/v2/missing" ? 404 : 200, {
					"content-type": "application/json",
					"content-length": Buffer.byteLength(body),
				});
				res.end(req.method === "HEAD" ? undefined : body);
			});
		}
	}
}

interface Answer {
	status: number;
	headers: IncomingMessage["headers"];
	/** Every header as it came, names in lower case. */
	raw: [string, string][];
	body: Buffer;
	/** Whether the body came whole. */
	whole: boolean;
}

interface Asked {
	method?: string;
	headers?: Record<string, string>;
	body?: string | string[];
	/** Leaves after the first piece of the body. */
	leave?: boolean;
}

// A client that sends what it is told and nothing else.
function ask(origin: string, path: string, asked: Asked = {}): Promise<Answer> {
	let began: ((whole: boolean) => void) | undefined;

	return within(
		new Promise<Answer>((resolve, reject) => {
			const request = nodeRequest(
				origin + path,
				{ method: asked.method ?? "GET", headers: asked.headers },
				(response) => {
					const chunks: Buffer[] = [];
					const raw: [string, string][] = [];
					for (let i = 0; i < response.rawHeaders.length; i += 2) {
						raw.push([
							response.rawHeaders[i]!.toLowerCase(),
							response.rawHeaders[i + 1]!,
						]);
					}

					const done = (whole: boolean) =>
						resolve({
							status: response.statusCode!,
							headers: response.headers,
							raw,
							body: Buffer.concat(chunks),
							whole,
						});

					began = done;
					response.on("data", (chunk: Buffer) => {
						chunks.push(chunk);
						if (asked.leave) {
							request.destroy();
							done(false);
						}
					});
					response.on("end", () => done(response.complete));
					response.on("error", () => done(false));
					response.on("aborted", () => done(false));
				},
			);

			// After the answer began, a connection that breaks is an answer
			// that is not whole, which is said there.
			request.on("error", (error) => {
				if (began) began(false);
				else reject(error);
			});
			if (Array.isArray(asked.body)) {
				// In pieces, so without a length.
				for (const piece of asked.body) request.write(piece);
				request.end();
			} else {
				request.end(asked.body);
			}
		}),
		5000,
		`the answer to ${path}`,
	);
}

interface Echo {
	method: string;
	url: string;
	headers: Record<string, string | undefined>;
	body: string;
}

const echoOf = (answer: Answer) => JSON.parse(answer.body.toString()) as Echo;

interface Stage {
	/** The origin of the app with the proxy. */
	front: string;
	/** The host of the other server, as its requests name it. */
	otherHost: string;
	reported: unknown[];
}

// The other server, and an app with a proxy to it under `/api`.
async function staged(
	serve: ServeFn,
	options: ProxyOptions | undefined,
	run: (stage: Stage) => Promise<void>,
): Promise<void> {
	const upstream: NodeServer = createServer(other);
	await new Promise<void>((resolve) =>
		upstream.listen(0, "127.0.0.1", resolve),
	);
	const otherHost = `127.0.0.1:${String((upstream.address() as AddressInfo).port)}`;
	const to = proxy(`http://${otherHost}/v2`, options);
	const whole = proxy(`http://${otherHost}`, {
		...options,
		stripPrefix: false,
	});

	const reported: unknown[] = [];
	const app = bartok()
		.get("/", () => text("the app's own"))
		.get("/api/own", () => json({ own: true }))
		.use("/api", to)
		// With the prefix: the other server is asked for `/v2/…` as it is.
		.use("/v2", whole)
		.get("/one/{id}", to.handler)
		// Behind a parser, which reads what there is of a body.
		.all("/read/{id}", parseText(), to.handler);

	let server: Server | undefined;
	try {
		server = serve(app, {
			...QUIET,
			onUnhandledError: (error) => void reported.push(error),
		});
		await server.ready;
		await run({ front: originOf(server), otherHost, reported });
	} finally {
		await server?.close({ force: true });
		upstream.closeAllConnections();
		upstream.close();
	}
}

const checks: Record<string, Check> = {
	"the method, the path after the target's, the query and the headers are passed on":
		(serve) =>
			staged(serve, undefined, async ({ front, otherHost }) => {
				const answer = await ask(front, "/api/users/1?page=2&q=a%20b", {
					method: "DELETE",
					headers: { "x-mine": "1", cookie: "a=1; b=2" },
				});
				assert.equal(answer.status, 200);

				const echo = echoOf(answer);
				assert.equal(echo.method, "DELETE");
				assert.equal(echo.url, "/v2/users/1?page=2&q=a%20b");
				assert.equal(echo.headers["x-mine"], "1");
				assert.equal(echo.headers.cookie, "a=1; b=2");
				// The other server is asked by its own name.
				assert.equal(echo.headers.host, otherHost);
			}),

	"a route of the app comes first, and the app's own are its own": (serve) =>
		staged(serve, undefined, async ({ front }) => {
			assert.equal(
				(await ask(front, "/api/own")).body.toString(),
				'{"own":true}',
			);
			assert.equal((await ask(front, "/")).body.toString(), "the app's own");
		}),

	"with the prefix when told, and by a route of an ordinary app": (serve) =>
		staged(serve, undefined, async ({ front }) => {
			assert.equal(echoOf(await ask(front, "/v2/a/b?c")).url, "/v2/a/b?c");
			assert.equal(echoOf(await ask(front, "/one/7")).url, "/v2/one/7");
			assert.equal(
				(await ask(front, "/one/7", { method: "POST" })).status,
				405,
			);
		}),

	"the other server is told who asked, by what the request says of itself": (
		serve,
	) =>
		staged(serve, undefined, async ({ front }) => {
			const echo = echoOf(
				await ask(front, "/api/who", {
					headers: {
						"x-forwarded-for": "203.0.113.9",
						"x-forwarded-host": "claimed.example",
						forwarded: "for=203.0.113.9",
					},
				}),
			);

			assert.equal(echo.headers["x-forwarded-for"], "127.0.0.1");
			assert.equal(echo.headers["x-forwarded-host"], new URL(front).host);
			assert.equal(echo.headers["x-forwarded-proto"], "http");
			assert.equal(echo.headers.forwarded, undefined);
		}),

	"and is told nothing with forwarded: false, where the client's are passed on":
		(serve) =>
			staged(serve, { forwarded: false }, async ({ front }) => {
				const bare = echoOf(await ask(front, "/api/who"));
				assert.equal(bare.headers["x-forwarded-for"], undefined);
				assert.equal(bare.headers["x-forwarded-host"], undefined);

				const claimed = echoOf(
					await ask(front, "/api/who", {
						headers: { "x-forwarded-for": "203.0.113.9" },
					}),
				);
				assert.equal(claimed.headers["x-forwarded-for"], "203.0.113.9");
			}),

	"what is said to the next server alone is not passed on": (serve) =>
		staged(serve, undefined, async ({ front }) => {
			const echo = echoOf(
				await ask(front, "/api/said", {
					headers: {
						connection: "x-only-here, keep-alive",
						"x-only-here": "1",
						"keep-alive": "timeout=5",
						te: "trailers",
						"proxy-authorization": "Basic abc",
						upgrade: "websocket",
					},
				}),
			);

			for (const name of [
				"x-only-here",
				"keep-alive",
				"te",
				"proxy-authorization",
				"upgrade",
			]) {
				assert.equal(echo.headers[name], undefined, name);
			}
		}),

	"headers of the options come over those of the request": (serve) =>
		staged(
			serve,
			{ headers: { "X-Key": "the proxy's", "x-mine": "the proxy's" } },
			async ({ front }) => {
				const echo = echoOf(
					await ask(front, "/api/keyed", { headers: { "x-mine": "mine" } }),
				);
				assert.equal(echo.headers["x-key"], "the proxy's");
				assert.equal(echo.headers["x-mine"], "the proxy's");
			},
		),

	"a header of the options that is null is taken out, and one that is undefined is the request's":
		(serve) =>
			staged(
				serve,
				{ headers: { "X-Out": null, "x-left": undefined, "x-key": "set" } },
				async ({ front }) => {
					const echo = echoOf(
						await ask(front, "/api/keyed", {
							headers: { "x-out": "mine", "x-left": "mine", "x-other": "mine" },
						}),
					);
					assert.equal(echo.headers["x-out"], undefined);
					assert.equal(echo.headers["x-left"], "mine");
					assert.equal(echo.headers["x-other"], "mine");
					assert.equal(echo.headers["x-key"], "set");
				},
			),

	"headers of the options are those of each request, where they are a function":
		(serve) =>
			staged(
				serve,
				{
					headers: (ctx) => ({
						"X-Asked": `${ctx.request.method} ${ctx.route.pattern}`,
						"x-user": ctx.request.headers.get("x-token") ?? null,
						"x-left": undefined,
					}),
				},
				async ({ front }) => {
					const known = echoOf(
						await ask(front, "/api/keyed", {
							headers: { "x-token": "ada", "x-user": "mine", "x-left": "mine" },
						}),
					);
					assert.equal(known.headers["x-user"], "ada");
					assert.equal(known.headers["x-left"], "mine");

					const unknown = echoOf(
						await ask(front, "/one/7", { headers: { "x-user": "mine" } }),
					);
					assert.equal(unknown.headers["x-asked"], "GET /one/{id}");
					assert.equal(unknown.headers["x-user"], undefined);
				},
			),

	"a body is passed on, with its length where the runtime keeps it": (
		serve,
		runtime,
	) =>
		staged(serve, undefined, async ({ front }) => {
			const echo = echoOf(
				await ask(front, "/api/echo", {
					method: "POST",
					headers: { "content-type": "text/plain", "content-length": "11" },
					body: "hello there",
				}),
			);

			assert.equal(echo.method, "POST");
			assert.equal(echo.body, "hello there");
			assert.equal(echo.headers["content-type"], "text/plain");
			// Deno's `fetch` sends a body that is a stream in chunks.
			if (runtime !== "deno") {
				assert.equal(echo.headers["content-length"], "11");
				assert.equal(echo.headers["transfer-encoding"], undefined);
			}
		}),

	"and a body that comes in chunks, and none at all": (serve) =>
		staged(serve, undefined, async ({ front }) => {
			const chunked = echoOf(
				await ask(front, "/api/echo", {
					method: "PUT",
					body: ["one ", "two ", "three"],
				}),
			);
			assert.equal(chunked.body, "one two three");
			assert.equal(chunked.headers["content-length"], undefined);

			const none = echoOf(await ask(front, "/api/echo", { method: "POST" }));
			assert.equal(none.method, "POST");
			assert.equal(none.body, "");
		}),

	"a compressed body goes to who takes it, as it was sent where the runtime allows":
		(serve, runtime) =>
			staged(serve, undefined, async ({ front }) => {
				const answer = await ask(front, "/api/compressed", {
					headers: { "accept-encoding": "gzip" },
				});
				assert.equal(answer.status, 200);

				if (runtime === "deno") {
					// Decoded by `fetch`: sent plain, and not said to be encoded.
					assert.equal(answer.headers["content-encoding"], undefined);
					assert.equal(answer.headers["content-length"], undefined);
					assert.equal(answer.body.toString(), PLAIN);
				} else {
					assert.equal(answer.headers["content-encoding"], "gzip");
					assert.equal(
						answer.headers["content-length"],
						String(GZIPPED.length),
					);
					assert.ok(answer.body.equals(GZIPPED));
					assert.equal(gunzipSync(answer.body).toString(), PLAIN);
				}

				assert.equal(answer.headers.vary, "accept-encoding");
			}),

	"and plain to who takes none": (serve) =>
		staged(serve, undefined, async ({ front }) => {
			const answer = await ask(front, "/api/compressed");

			assert.equal(answer.headers["content-encoding"], undefined);
			assert.equal(answer.body.toString(), PLAIN);
		}),

	"with a fetch of the options a body is decoded, and no longer said to be encoded":
		(serve) =>
			staged(
				serve,
				{ fetch: (url, init) => fetch(url, init) },
				async ({ front }) => {
					const answer = await ask(front, "/api/compressed", {
						headers: { "accept-encoding": "gzip" },
					});

					assert.equal(answer.headers["content-encoding"], undefined);
					// No length, or the one of what is sent, where the server
					// had the body whole before it sent it.
					assert.notEqual(
						answer.headers["content-length"],
						String(GZIPPED.length),
					);
					assert.equal(answer.body.toString(), PLAIN);

					const head = await ask(front, "/api/compressed", {
						method: "HEAD",
						headers: { "accept-encoding": "gzip" },
					});
					assert.equal(head.headers["content-encoding"], undefined);

					// And a body goes up through it.
					const echo = echoOf(
						await ask(front, "/api/echo", {
							method: "POST",
							body: ["one ", "two"],
						}),
					);
					assert.equal(echo.body, "one two");
				},
			),

	"every set-cookie comes by itself, and a redirect is passed and not followed":
		(serve) =>
			staged(serve, undefined, async ({ front }) => {
				const answer = await ask(front, "/api/cookies");

				assert.equal(answer.status, 302);
				assert.equal(answer.headers.location, "/elsewhere?x=1");
				assert.deepEqual(answer.headers["set-cookie"], [
					"a=1; Expires=Wed, 21 Oct 2037 07:28:00 GMT; Path=/",
					"b=2; HttpOnly",
				]);
			}),

	"what the other server said to this one alone does not reach the client": (
		serve,
	) =>
		staged(serve, undefined, async ({ front }) => {
			const answer = await ask(front, "/api/hops");

			assert.equal(answer.body.toString(), "hops");
			assert.equal(answer.headers["x-for-all"], "1");
			assert.equal(answer.headers["x-only-here"], undefined);
		}),

	"a status of the other server is the client's, and an answer without a body":
		(serve) =>
			staged(serve, undefined, async ({ front }) => {
				assert.equal((await ask(front, "/api/missing")).status, 404);

				const nothing = await ask(front, "/api/nothing");
				assert.equal(nothing.status, 204);
				assert.equal(nothing.headers["x-for-all"], "1");
				assert.equal(nothing.body.length, 0);

				const head = await ask(front, "/api/anything", { method: "HEAD" });
				assert.equal(head.status, 200);
				assert.equal(head.headers["content-type"], "application/json");
				assert.equal(head.body.length, 0);
			}),

	"behind a body parser a request without a body is passed on, and one with a body is refused":
		(serve) =>
			staged(serve, undefined, async ({ front, reported }) => {
				const got = echoOf(await ask(front, "/read/7?x=1"));
				assert.equal(got.method, "GET");
				assert.equal(got.url, "/v2/read/7?x=1");
				assert.equal(got.body, "");

				const empty = echoOf(
					await ask(front, "/read/7", {
						method: "POST",
						headers: { "content-type": "text/plain", "content-length": "0" },
					}),
				);
				assert.equal(empty.method, "POST");
				assert.equal(empty.body, "");
				assert.equal(reported.length, 0);

				const refused = await ask(front, "/read/7", {
					method: "POST",
					headers: { "content-type": "text/plain", "content-length": "5" },
					body: "hello",
				});
				assert.equal(refused.status, 500);
				assert.equal(reported.length, 1);
				assert.match(String(reported[0]), /it was read already/);
			}),

	"a server that is not there is an empty 502, and reported": async (serve) => {
		// A port that nothing listens on: one that was just given back.
		const gone = createServer();
		await new Promise<void>((resolve) => gone.listen(0, "127.0.0.1", resolve));
		const port = (gone.address() as AddressInfo).port;
		await new Promise((resolve) => gone.close(resolve));

		const reported: unknown[] = [];
		const server = serve(
			bartok().use("/api", proxy(`http://127.0.0.1:${String(port)}`)),
			{ ...QUIET, onUnhandledError: (error) => void reported.push(error) },
		);
		await server.ready;

		try {
			const answer = await ask(originOf(server), "/api/x");
			assert.equal(answer.status, 502);
			assert.equal(answer.body.length, 0);
			assert.equal(reported.length, 1);
		} finally {
			await server.close({ force: true });
		}
	},

	"and one that breaks before it answers": (serve) =>
		staged(serve, undefined, async ({ front, reported }) => {
			assert.equal((await ask(front, "/api/breaks-before")).status, 502);
			assert.equal(reported.length, 1);
		}),

	"one that does not begin in time is a 504": (serve) =>
		staged(serve, { timeout: 100 }, async ({ front, reported }) => {
			const start = performance.now();
			const answer = await ask(front, "/api/late");

			assert.equal(answer.status, 504);
			assert.ok(performance.now() - start < 500);
			assert.equal(reported.length, 1);
			assert.match(
				String(reported[0]),
				/did not start its response within 100 ms/,
			);

			// A body that has begun may take longer than that.
			const slow = await ask(front, "/api/slow");
			assert.equal(slow.body.toString(), "first last");
		}),

	// As on a platform whose `fetch` takes no signal (Fastly Compute).
	"and so is one that is asked by a fetch which listens to no signal": (
		serve,
	) =>
		staged(
			serve,
			{
				timeout: 100,
				fetch: (url, init) => fetch(url, { ...init, signal: undefined }),
			},
			async ({ front, reported }) => {
				const start = performance.now();
				const answer = await ask(front, "/api/late");

				assert.equal(answer.status, 504);
				assert.ok(performance.now() - start < 500);
				assert.equal(reported.length, 1);
				assert.match(
					String(reported[0]),
					/did not start its response within 100 ms/,
				);
			},
		),

	"onError answers in place of the 502, and nothing is reported": (serve) =>
		staged(
			serve,
			{ onError: (error) => text(`mine: ${typeof error}`, { status: 503 }) },
			async ({ front, reported }) => {
				const answer = await ask(front, "/api/breaks-before");

				assert.equal(answer.status, 503);
				assert.equal(answer.body.toString(), "mine: object");
				assert.equal(reported.length, 0);
			},
		),

	"a server that breaks in the middle of its body breaks the client's": (
		serve,
	) =>
		staged(serve, undefined, async ({ front }) => {
			const answer = await ask(front, "/api/breaks");

			assert.equal(answer.status, 200);
			assert.equal(answer.whole, false);
		}),

	"a client that leaves is seen by the other server": (serve) =>
		staged(serve, undefined, async ({ front }) => {
			const answer = await ask(front, "/api/slow", { leave: true });
			assert.equal(answer.body.toString(), "first ");

			// Long before the other server would have ended by itself.
			const start = performance.now();
			while (!seen.closedEarly && performance.now() - start < 400) {
				await sleep(10);
			}
			assert.equal(seen.closedEarly, true);
		}),
};

/** The names of the checks, for the tests to have one test for each. */
export const CHECKS = Object.keys(checks);

export function main(
	serve: ServeFn,
	runtime: Runtime,
	ofRuntime: typeof Proxy,
): Promise<never> {
	proxy = ofRuntime;
	return runChecks(checks, serve, runtime);
}
