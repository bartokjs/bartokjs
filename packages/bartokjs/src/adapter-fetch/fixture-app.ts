// The app that the adapters for runtimes with the Fetch API are tested
// with. Each has a fixture of its own that serves it, with the routes that
// only that adapter has.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { negotiate } from "../accept.ts";
import { bartok } from "../http.ts";
import { mount } from "../mount.ts";
import { parseJson } from "../parse-json.ts";
import { parseBytes, parseText } from "../parse-raw.ts";
import { RequestAbortedError, type BaseContext } from "../request.ts";
import { BartokResponse, empty, html, json, text } from "../response.ts";
import { file } from "../static/file.ts";
import { serveStatic } from "../static/serve-static.ts";
import { dispatch, parentOf, selfFetch } from "./dispatch.ts";

// What the server lets through, which the adapter is told.
export const SERVER_LIMIT = 64 * 1024;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const encode = (value: string) => new TextEncoder().encode(value);

// What the handlers saw, for the tests to ask about afterwards.
export const log: string[] = [];
export const reported: string[] = [];

// What a run reports, for each fixture to give to `createHandler()`. It
// is kept for the routes of a client that leaves alone, among what they
// logged: the other tests ask what the adapter was given.
export const unhandled = (error: unknown, ctx: BaseContext): void => {
	if (ctx.request.path.startsWith("/leaving/")) {
		log.push(`leaving: reported ${String(error)}`);
	}
};

// "compressed by the app", as gzip: a body that the app compressed itself,
// which a runtime is not to compress again.
const COMPRESSED = new Uint8Array([
	31, 139, 8, 0, 0, 0, 0, 0, 2, 19, 75, 206, 207, 45, 40, 74, 45, 46, 78, 77,
	81, 72, 170, 84, 40, 201, 72, 85, 72, 44, 40, 0, 0, 241, 236, 231, 24, 21, 0,
	0, 0,
]);

// A file for `file()` to send.
const dir = mkdtempSync(join(tmpdir(), "bartok-fetch-"));
const letters = join(dir, "letters.txt");
writeFileSync(letters, "abcdefghijklmnopqrstuvwxyz");

// A directory for `serveStatic()`. The large file is more than a runtime
// reads at once.
const site = join(dir, "site");
mkdirSync(join(site, "css"), { recursive: true });
mkdirSync(join(site, "empty"));
writeFileSync(join(site, "index.html"), "<h1>Home</h1>");
writeFileSync(join(site, "css", "site.css"), "body { margin: 0 }");
writeFileSync(join(site, "a b.txt"), "with a space");
writeFileSync(join(site, ".env"), "SECRET=1");
const LARGE_FILE = 300 * 1024 + 7;
writeFileSync(
	join(site, "large.bin"),
	Uint8Array.from({ length: LARGE_FILE }, (_, i) => i % 251),
);

// A response with a body that is going to fail, and what a response that
// was not sent must not leave behind.
function failing(body: AsyncIterable<Uint8Array>): BartokResponse {
	const response = new BartokResponse(body, { status: 201 });
	response.headers.set("x-ok", "1");
	return response;
}

// A handler of the Fetch API that says what it was given.
const seen = async (request: Request): Promise<Response> =>
	Response.json({
		method: request.method,
		url: request.url,
		header: request.headers.get("x-test"),
		body: request.body ? await request.text() : null,
	});

export const app = bartok()
	.use("/mounted", mount(seen))
	.use("/mounted-whole", mount(seen, { stripPrefix: false }))
	// Responses whose headers cannot be changed on some runtimes, behind a
	// hook that sets one.
	.use(
		"/unchangeable",
		bartok()
			.afterSerialization((response) => {
				response.headers.set("x-hooked", "yes");
			})
			.get("/redirect", () => Response.redirect("https://example.com/", 302))
			.get("/fetched", () => fetch("data:text/plain,fetched")),
	)
	// A client that disconnects while the run waits for it: what the hooks
	// are given, and the response that nobody receives.
	.use(
		"/leaving",
		bartok()
			.afterSerialization((response) => {
				log.push(`leaving: status ${response.status}`);
			})
			.onError((error) => {
				log.push(
					`leaving: ${error instanceof RequestAbortedError ? "RequestAbortedError" : String((error as Error).name)}`,
				);
			})
			.post("/text", async ({ request }) => text(await request.text(0)))
			.post("/bytes", async ({ request }) =>
				text(String((await request.bytes(1024)).byteLength)),
			)
			.post("/json", parseJson(), (ctx) => json({ got: ctx.body }))
			.post("/chunks", async ({ request }) => {
				let length = 0;
				for await (const chunk of request.stream) length += chunk.byteLength;
				return text(String(length));
			})
			// Work that was given the request's signal, and throws its
			// reason, as `fetch()` does.
			.get("/signal", async ({ request }) => {
				const signal = request.abortSignal!;
				await new Promise((resolve) =>
					signal.addEventListener("abort", resolve),
				);
				signal.throwIfAborted();
				return text("late");
			})
			// And work that throws an error of its own with the reason as
			// its cause, as Node's timers and streams do.
			.get("/signal-cause", async ({ request }) => {
				const signal = request.abortSignal!;
				await new Promise((resolve) =>
					signal.addEventListener("abort", resolve),
				);
				throw new Error("stopped", { cause: signal.reason });
			})
			// An error that has nothing to do with the client's leaving.
			.get("/bug", async ({ request }) => {
				const signal = request.abortSignal!;
				await new Promise((resolve) =>
					signal.addEventListener("abort", resolve),
				);
				throw new Error("a bug, after the client left");
			}),
	)
	.get("/own-request", ({ request }) => {
		const own = (request.adapter as { request?: Request }).request;
		return json({
			withItsPath: request.toWebRequest(request.path) === own,
			withAnother: request.toWebRequest("/other") === own,
		});
	})
	.get("/file", ({ request }) => file(request, letters))
	.use("/site", serveStatic(site))
	.use("/site-prescan", serveStatic(site, { prescan: true }))
	// A file that was there when it was looked up, which this is told, and
	// that is gone when it is to be sent.
	.get("/vanished", ({ request }) =>
		file(request, join(dir, "nothing.txt"), { size: 5 }),
	)
	.get("/fails-first", () =>
		failing(
			// oxlint-disable-next-line require-yield
			(async function* (): AsyncGenerator<Uint8Array> {
				await sleep(10);
				throw new Error("failed before the first chunk");
			})(),
		),
	)
	.get("/fails-later", () =>
		failing(
			(async function* () {
				yield encode("the first chunk");
				await sleep(20);
				throw new Error("failed after the first chunk");
			})(),
		),
	)
	.useGroup("/read", (group) =>
		group
			.afterSerialization(async (response) => {
				let read = "";
				for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
					read += new TextDecoder().decode(chunk);
				}
				return new BartokResponse(read.toUpperCase());
			})
			.get("/file", ({ request }) => file(request, letters)),
	)
	.get("/log", () => json({ log: log.splice(0), reported: reported.splice(0) }))
	.get("/hello", () => text("Hello"))
	.get("/json", () => json({ hello: "world" }, { status: 201 }))
	.get("/empty", () => empty())
	.get("/request{+rest}", ({ request }) =>
		json({
			method: request.method,
			path: request.path,
			queryString: request.queryString,
			scheme: request.scheme,
			rawHost: request.rawHost,
			url: request.toURL()?.href ?? null,
			remoteAddress: request.remoteAddress,
			adapter: request.adapter.name,
			aborted: request.aborted,
			bodyUsed: request.bodyUsed,
		}),
	)
	.get("/headers", () => {
		const response = text("with headers");
		response.headers.set("x-powered-by", "bartok");
		response.headers.append("set-cookie", "a=1");
		response.headers.append("set-cookie", "b=2");
		return response;
	})
	.get("/bad-header", () => {
		const response = text("never sent");
		response.headers.set("x-bad", "line\nbreak");
		return response;
	})
	.get("/bytes", () => new BartokResponse(encode("bytes")))
	.get(
		"/compressed",
		() =>
			new BartokResponse(COMPRESSED, {
				headers: { "content-type": "text/plain", "content-encoding": "gzip" },
			}),
	)
	.get("/stream", ({ request }) => {
		const method = request.method;
		return new BartokResponse(
			(async function* () {
				log.push(`stream started (${method})`);
				try {
					yield encode("one ");
					await sleep(10);
					yield encode("two");
				} finally {
					log.push(`stream finished (${method})`);
				}
			})(),
		);
	})
	.get("/endless", () => {
		let sent = 0;
		return new BartokResponse(
			(async function* () {
				try {
					for (;;) {
						yield encode(`chunk ${++sent}\n`);
						await sleep(20);
					}
				} finally {
					log.push(`endless stream ended after ${sent} chunks`);
				}
			})(),
		);
	})
	// Throws when it is told to stop, as a body does whose cleanup fails.
	.get("/endless-failing", () => {
		return new BartokResponse(
			(async function* () {
				try {
					for (;;) {
						yield encode("chunk\n");
						await sleep(20);
					}
				} finally {
					// oxlint-disable-next-line no-unsafe-finally -- what is tried
					throw new Error("failed while stopping");
				}
			})(),
		);
	})
	.get("/web-stream", () => {
		return new BartokResponse(
			new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(encode("from a web stream"));
					controller.close();
				},
			}) as unknown as AsyncIterable<Uint8Array>,
		);
	})
	.get("/fetch", () => new Response("from fetch", { status: 202 }))
	.get("/no-content-with-body", () => text("", { status: 204 }))
	.get("/throw", () => {
		throw new Error("thrown on purpose");
	})
	.get("/slow", async ({ request }) => {
		const signal = request.abortSignal;
		signal?.addEventListener("abort", () => log.push("slow: abort event"));
		await sleep(200);
		log.push(`slow: aborted = ${request.aborted}, signal = ${signal?.aborted}`);
		return text("late");
	})
	// Does not look at the signal before the client has left.
	.get("/slow-unwatched", async ({ request }) => {
		await sleep(200);
		log.push(`unwatched: aborted = ${request.aborted}`);
		return text("late");
	})
	.post("/echo", parseJson(), (ctx) => json({ got: ctx.body }))
	.post("/small", parseJson({ maxSize: 16 }), (ctx) => json({ got: ctx.body }))
	.post("/large", parseJson({ maxSize: SERVER_LIMIT }), (ctx) =>
		json({ length: JSON.stringify(ctx.body).length }),
	)
	.post("/read", async ({ request }) => {
		try {
			const body = await request.text(SERVER_LIMIT * 2);
			return json({ length: body.length });
		} catch (error) {
			log.push(`read failed: ${String(error)}`);
			return text("failed", { status: 418 });
		}
	})
	.post("/text", async ({ request }) => {
		const body = await request.text(0);
		return json({ length: body.length, bodyUsed: request.bodyUsed });
	})
	.get("/negotiated", (ctx) =>
		negotiate(ctx, {
			"text/html": () => html("<p>hi</p>"),
			"application/json": () => json({ hi: true }),
			"text/uri-list": () => Response.redirect("https://example.com/", 302),
		}),
	)
	.post("/parsed-text", parseText({ contentTypes: ["*"] }), (ctx) =>
		json({ got: ctx.body }),
	)
	.post("/parsed-bytes", parseBytes({ contentTypes: ["*"] }), (ctx) =>
		json({ got: [...ctx.body] }),
	)
	.post("/bytes", async ({ request }) => {
		const body = await request.bytes(1024);
		return json({ length: body.byteLength });
	})
	.post("/chunks", async ({ request }) => {
		let count = 0;
		let length = 0;
		for await (const chunk of request.stream) {
			count++;
			length += chunk.byteLength;
		}
		return json({ chunks: count > 0, length });
	})
	.post("/twice", async ({ request }) => {
		await request.text(0);
		try {
			await request.text(0);
			return text("read twice", { status: 500 });
		} catch (error) {
			return text(String(error));
		}
	})
	.post("/web-request", async ({ request }) => {
		const web = request.toWebRequest();
		return json({ body: await web.text(), bodyUsed: request.bodyUsed });
	})
	.post("/wait-until", ({ request }) => {
		request.waitUntil(Promise.reject(new Error("background work failed")));
		request.reportError(new Error("reported by hand"));
		return empty();
	})
	// Requests that are sent into the app from inside it: with a `Request`,
	// with the `fetch` that is made of that, and to a route that gives the
	// platform work and errors.
	.get("/inner", ({ request }) =>
		json({
			path: request.path,
			queryString: request.queryString,
			scheme: request.scheme,
			rawHost: request.rawHost,
			remoteAddress: request.remoteAddress,
			adapter: request.adapter.name,
			inside: parentOf(request) !== undefined,
			cookie: request.headers.get("cookie"),
		}),
	)
	.get("/outer", (ctx) =>
		dispatch(ctx, new Request(new URL("/inner?x=1", ctx.request.toURL()!))),
	)
	.get("/outer-fetch", (ctx) => selfFetch(ctx)("/inner"))
	.post("/outer-wait-until", (ctx) =>
		dispatch(
			ctx,
			new Request(new URL("/wait-until", ctx.request.toURL()!), {
				method: "POST",
			}),
		),
	);

/** Removes what the app left in the file system. */
export function cleanUp(): void {
	rmSync(dir, { recursive: true });
}

/** Prints the port for the tests, and stops when its input ends. */
export function untilInputEnds(port: number, stop: () => void): void {
	process.stdout.write(`port ${port}\n`);
	process.stdin.on("end", () => {
		cleanUp();
		stop();
	});
	process.stdin.resume();
}
