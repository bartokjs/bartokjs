import http, {
	createServer,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, describe, expect, test } from "vitest";
import { bartok } from "../http.ts";
import type { BaseContext } from "../request.ts";
import { BartokResponse, json, text } from "../response.ts";
import { serve } from "../serve/serve-node.ts";
import {
	createNodeListener,
	createNodeUpgradeListener,
	type NodeListenerOptions,
} from "./node-listener.ts";
import {
	errorMiddleware,
	type NodeMiddleware,
} from "./node-middleware-stack.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const encode = (value: string) => new TextEncoder().encode(value);

// What went wrong, as the listener reported it, with the path of the
// request that it was reported for.
const reported: [unknown, string][] = [];
let asked = 0;

const app = bartok()
	.get("/", () => {
		asked++;
		return text("from the app");
	})
	.get("/left", (ctx) => {
		const { adapter } = ctx.request;
		return json(
			adapter.name === "node-http"
				? (adapter.req as IncomingMessage & { left?: string }).left
				: null,
		);
	})
	.get("/missing", () => json({ error: "no such thing" }, { status: 404 }))
	.get("/throws", () => {
		throw new Error("thrown by the app");
	})
	.get(
		"/pieces",
		() =>
			new BartokResponse(
				(async function* () {
					yield encode("one ");
					await sleep(5);
					yield encode("two ");
					await sleep(5);
					yield encode("three");
				})(),
				{ headers: { "content-type": "text/plain" } },
			),
	)
	.get(
		"/slow",
		() =>
			new BartokResponse(
				(async function* () {
					yield encode("one ");
					await sleep(200);
					yield encode("two");
				})(),
				{ headers: { "content-type": "text/plain" } },
			),
	);

const handler = app.createHandler();

const servers: Server[] = [];

afterAll(() => {
	for (const server of servers) {
		server.close();
		server.closeAllConnections();
	}
});

afterEach(() => {
	reported.length = 0;
	asked = 0;
});

async function listen(
	middleware: NodeListenerOptions["middleware"],
): Promise<string> {
	const server = createServer(
		createNodeListener(handler, {
			middleware,
			onUnhandledError: (error: unknown, ctx: BaseContext) =>
				void reported.push([error, ctx.request.path]),
		}),
	);
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}

// A middleware that says that it ran, in a header that lists them.
const named =
	(name: string): NodeMiddleware =>
	(_req, res, next) => {
		const before = res.getHeader("x-ran") as string | undefined;
		res.setHeader("x-ran", before ? `${before}, ${name}` : name);
		next();
	};

const answering = errorMiddleware((error, _req, res, next) => {
	if (res.headersSent) {
		next(error);
		return;
	}

	res.statusCode = 503;
	res.end(`taken: ${String((error as Error | undefined)?.message ?? error)}`);
});

describe("middleware before the app", () => {
	test("runs in its order, and the app answers after it with what it left on the response", async () => {
		const origin = await listen([
			named("first"),
			async (_req, _res, next) => {
				await sleep(5);
				next();
			},
			named("last"),
		]);

		const response = await fetch(origin + "/");
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("from the app");
		expect(response.headers.get("x-ran")).toBe("first, last");
		expect(response.headers.get("content-type")).toBe(
			"text/plain;charset=UTF-8",
		);
	});

	test("one that answers ends the request, and the app is not asked", async () => {
		const origin = await listen([
			named("first"),
			(req, res, next) => {
				if (req.headers["x-key"] === "right") {
					next();
				} else {
					res.statusCode = 401;
					res.end("who?");
				}
			},
			named("never"),
		]);

		const refused = await fetch(origin + "/");
		expect(refused.status).toBe(401);
		expect(await refused.text()).toBe("who?");
		expect(refused.headers.get("x-ran")).toBe("first");
		expect(asked).toBe(0);

		const let_in = await fetch(origin + "/", { headers: { "x-key": "right" } });
		expect(await let_in.text()).toBe("from the app");
		expect(asked).toBe(1);
	});

	test("what one leaves on Node's request is there for the app", async () => {
		const origin = await listen([
			(req, _res, next) => {
				(req as IncomingMessage & { left?: string }).left = "by a middleware";
				next();
			},
		]);

		expect(await (await fetch(origin + "/left")).json()).toBe(
			"by a middleware",
		);
	});

	test("one that wraps the response sees what the app writes, whole and in pieces", async () => {
		const seen: string[] = [];
		const origin = await listen([
			(_req, res, next) => {
				const write = res.write.bind(res) as (chunk: unknown) => boolean;
				const end = res.end.bind(res) as (chunk?: unknown) => ServerResponse;
				res.write = ((chunk: Uint8Array | string) => {
					seen.push(`write ${Buffer.from(chunk).toString()}`);
					return write(chunk);
				}) as ServerResponse["write"];
				res.end = ((chunk?: Uint8Array | string) => {
					seen.push(`end ${chunk ? Buffer.from(chunk).toString() : ""}`);
					return end(chunk);
				}) as ServerResponse["end"];
				next();
			},
		]);

		expect(await (await fetch(origin + "/")).text()).toBe("from the app");
		expect(seen).toEqual(["end from the app"]);

		seen.length = 0;
		expect(await (await fetch(origin + "/pieces")).text()).toBe(
			"one two three",
		);
		expect(seen).toEqual(["write one ", "write two ", "write three", "end "]);
	});

	test("an empty list is no middleware at all", async () => {
		const origin = await listen({ before: [], after: [] });
		expect(await (await fetch(origin + "/")).text()).toBe("from the app");
		expect((await fetch(origin + "/nothing")).status).toBe(404);
	});
});

describe("an error of a middleware", () => {
	const failing: Record<string, NodeMiddleware> = {
		"what it throws": () => {
			throw new Error("on purpose");
		},
		"what a promise of it rejects with": async () => {
			await sleep(1);
			throw new Error("on purpose");
		},
		"what it gives to next": (_req, _res, next) => {
			next(new Error("on purpose"));
		},
	};

	for (const [what, fails] of Object.entries(failing)) {
		test(`${what} goes to the middleware for errors, past the others and the app`, async () => {
			const origin = await listen({
				before: [answering, fails, named("never")],
				after: [named("never"), answering],
			});

			const response = await fetch(origin + "/");
			expect(response.status).toBe(503);
			expect(await response.text()).toBe("taken: on purpose");
			expect(response.headers.get("x-ran")).toBeNull();
			expect(asked).toBe(0);
			expect(reported).toEqual([]);
		});
	}

	test("that nothing takes is reported with its request, and answered with a bare 500", async () => {
		const origin = await listen([named("first"), failing["what it throws"]!]);

		const response = await fetch(origin + "/?a=1");
		expect(response.status).toBe(500);
		expect(await response.text()).toBe("");
		expect(response.headers.get("content-length")).toBe("0");
		// What was left on the response is not sent with it.
		expect(response.headers.get("x-ran")).toBeNull();
		expect(asked).toBe(0);

		expect(reported).toHaveLength(1);
		expect((reported[0]![0] as Error).message).toBe("on purpose");
		expect(reported[0]![1]).toBe("/");
	});

	test("that comes when the response has begun breaks the connection off", async () => {
		const origin = await listen([
			async (_req, res) => {
				res.write("the beginning");
				await sleep(5);
				throw new Error("in the middle");
			},
		]);

		const response = await fetch(origin + "/");
		expect(response.status).toBe(200);
		await expect(response.text()).rejects.toThrow();
		expect(reported).toHaveLength(1);
	});

	test("that is nothing at all is an error still", async () => {
		const origin = await listen([
			() => {
				throw undefined;
			},
		]);

		expect((await fetch(origin + "/")).status).toBe(500);
		expect((reported[0]![0] as Error).message).toBe(
			"A middleware threw null or undefined",
		);
	});

	test("is taken by one for errors that passes the request on: the app answers", async () => {
		const origin = await listen([
			failing["what it throws"]!,
			errorMiddleware((_error, _req, res, next) => {
				res.setHeader("x-mended", "yes");
				next();
			}),
		]);

		const response = await fetch(origin + "/");
		expect(await response.text()).toBe("from the app");
		expect(response.headers.get("x-mended")).toBe("yes");
	});

	test("that is taken after the app and passed on without an answer is a 404", async () => {
		const origin = await listen({
			before: [failing["what it throws"]!],
			after: [
				errorMiddleware((_error, _req, _res, next) => {
					next();
				}),
			],
		});

		const response = await fetch(origin + "/");
		expect(response.status).toBe(404);
		expect(asked).toBe(0);
	});

	test("a middleware for errors is passed by while there is none", async () => {
		const origin = await listen({ before: [answering], after: [answering] });
		expect(await (await fetch(origin + "/")).text()).toBe("from the app");
		expect((await fetch(origin + "/nothing")).status).toBe(404);
	});

	test("a second call of next does nothing, and an error that comes with it is reported", async () => {
		const origin = await listen([
			(_req, _res, next) => {
				next();
				next();
				next(new Error("too late"));
			},
		]);

		const response = await fetch(origin + "/");
		expect(await response.text()).toBe("from the app");
		expect(asked).toBe(1);
		expect(reported).toHaveLength(1);
		expect((reported[0]![0] as Error).message).toBe("too late");
	});

	test("what goes wrong in the app is the app's: no middleware hears of it", async () => {
		let heard = 0;
		const origin = await listen({
			before: [named("first")],
			after: [
				errorMiddleware((_error, _req, _res, next) => {
					heard++;
					next();
				}),
			],
		});

		const response = await fetch(origin + "/throws");
		expect(response.status).toBe(500);
		expect(heard).toBe(0);
		expect(reported).toHaveLength(1);
		expect((reported[0]![0] as Error).message).toBe("thrown by the app");
	});
});

describe("middleware after the app", () => {
	const files: NodeMiddleware = (req, res, next) => {
		if (req.url === "/robots.txt" && req.method === "GET") {
			res.setHeader("content-type", "text/plain");
			res.end("User-agent: *");
		} else {
			next();
		}
	};

	test("gets what no route takes, and answers it", async () => {
		const origin = await listen({ before: [named("first")], after: [files] });

		const response = await fetch(origin + "/robots.txt");
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("User-agent: *");
		expect(response.headers.get("x-ran")).toBe("first");

		// A route is the app's still.
		expect(await (await fetch(origin + "/")).text()).toBe("from the app");
	});

	test("and the plain answer of the app is sent when it passes the request on", async () => {
		const origin = await listen({ after: [named("after"), files] });

		const nothing = await fetch(origin + "/nothing");
		expect(nothing.status).toBe(404);
		expect(await nothing.text()).toBe("");
		expect(nothing.headers.get("x-ran")).toBe("after");

		const refused = await fetch(origin + "/", { method: "DELETE" });
		expect(refused.status).toBe(405);
		expect(refused.headers.get("allow")).toBe("GET, HEAD");
	});

	test("does not get what a route answered, whatever its status", async () => {
		const origin = await listen({ after: [named("after"), files] });

		const missing = await fetch(origin + "/missing");
		expect(missing.status).toBe(404);
		expect(await missing.json()).toEqual({ error: "no such thing" });
		expect(missing.headers.get("x-ran")).toBeNull();
	});

	test("an error of it is reported and answered with a bare 500", async () => {
		const origin = await listen({
			after: [
				() => {
					throw new Error("after the app");
				},
			],
		});

		expect((await fetch(origin + "/nothing")).status).toBe(500);
		expect(reported).toHaveLength(1);
		expect(reported[0]![1]).toBe("/nothing");
	});
});

describe("a response that can be flushed", () => {
	// As what compresses does it: the response has a `flush()`.
	function flushable(counted: { flushes: number }): NodeMiddleware {
		return (_req, res, next) => {
			(res as ServerResponse & { flush(): void }).flush = () => {
				counted.flushes++;
			};
			next();
		};
	}

	test("is flushed after every piece of a body that comes in pieces", async () => {
		const counted = { flushes: 0 };
		const origin = await listen([flushable(counted)]);

		expect(await (await fetch(origin + "/pieces")).text()).toBe(
			"one two three",
		);
		expect(counted.flushes).toBe(3);
	});

	test("and not for a body that is there whole", async () => {
		const counted = { flushes: 0 };
		const origin = await listen([flushable(counted)]);

		expect(await (await fetch(origin + "/")).text()).toBe("from the app");
		expect(counted.flushes).toBe(0);
	});
});

describe("a middleware that waits for the response to close", () => {
	// The recipe of the reference: what was sent, and whether all of it.
	const closed: [string | undefined, number, boolean][] = [];
	let done: () => void = () => undefined;

	const watching: NodeMiddleware = (req, res, next) => {
		res.on("close", () => {
			closed.push([req.url, res.statusCode, res.writableFinished]);
			done();
		});
		next();
	};

	afterEach(() => {
		closed.length = 0;
	});

	async function ask(path: string): Promise<string> {
		const origin = await listen([watching]);
		const over = new Promise<void>((resolve) => (done = resolve));
		const response = await fetch(origin + path);
		const body = await response.text();
		await over;
		return body;
	}

	test("is told of a whole body that was sent", async () => {
		expect(await ask("/")).toBe("from the app");
		expect(closed).toEqual([["/", 200, true]]);
	});

	test("and of a body in pieces, after the last of them", async () => {
		expect(await ask("/pieces")).toBe("one two three");
		expect(closed).toEqual([["/pieces", 200, true]]);
	});

	test("and of what the app answers when it throws", async () => {
		await ask("/throws");
		expect(closed).toEqual([["/throws", 500, true]]);
	});

	test("and of what no route takes", async () => {
		await ask("/nothing");
		expect(closed).toEqual([["/nothing", 404, true]]);
	});

	test("a client that leaves in the middle is told apart", async () => {
		const origin = await listen([watching]);
		const over = new Promise<void>((resolve) => (done = resolve));

		await new Promise<void>((resolve) => {
			const request = http.get(origin + "/slow", (response) => {
				response.once("data", () => {
					request.destroy();
					resolve();
				});
			});
			request.on("error", () => undefined);
		});

		await over;
		expect(closed).toEqual([["/slow", 200, false]]);
	});
});

describe("where middleware is not", () => {
	test("a request for an upgrade does not pass through it", async () => {
		let ran = 0;
		const options: NodeListenerOptions = {
			middleware: [
				(_req, _res, next) => {
					ran++;
					next();
				},
			],
		};
		const server = createServer(createNodeListener(handler, options));
		server.on("upgrade", createNodeUpgradeListener(handler, options));
		servers.push(server);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);

		const status = await new Promise<number>((resolve, reject) => {
			http
				.get(
					{
						host: "127.0.0.1",
						port: (server.address() as AddressInfo).port,
						path: "/",
						headers: { connection: "upgrade", upgrade: "something" },
					},
					(response) => {
						response.resume();
						resolve(response.statusCode!);
					},
				)
				.on("error", reject);
		});

		expect(status).toBe(200);
		expect(ran).toBe(0);
		expect(asked).toBe(1);
	});
});

describe("serve() on Node", () => {
	test("takes the middleware of the listener", async () => {
		const server = serve(
			app,
			{
				hostname: "127.0.0.1",
				port: 0,
				silent: true,
				gracefulShutdown: false,
			},
			{
				middleware: {
					before: [named("first")],
					after: [
						(_req, res) => {
							res.end("after the app");
						},
					],
				},
			},
		);
		await server.ready;
		const origin = `http://127.0.0.1:${String(server.address!.port)}`;

		try {
			const own = await fetch(origin + "/");
			expect(await own.text()).toBe("from the app");
			expect(own.headers.get("x-ran")).toBe("first");

			expect(await (await fetch(origin + "/nothing")).text()).toBe(
				"after the app",
			);
		} finally {
			await server.close({ force: true });
		}
	});
});
