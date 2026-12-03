// A server for the tests of the Bun adapter, which run it with Bun and
// talk to it over a socket. It prints its port and stops when its input
// ends.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bartok } from "../http.ts";
import { parseJson } from "../parse-json.ts";
import { BartokResponse, empty, json, text } from "../response.ts";
import { file } from "../static/file.ts";
import { createBunHandler, type BunServer } from "./bun-handler.ts";

declare const Bun: {
	serve(options: {
		port: number;
		maxRequestBodySize?: number;
		fetch(request: Request, server: BunServer): Response | Promise<Response>;
	}): BunServer & { port: number; stop(force?: boolean): Promise<void> };
};

// What the server lets through, which the adapter is told.
const SERVER_LIMIT = 64 * 1024;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const encode = (value: string) => new TextEncoder().encode(value);

// What the handlers saw, for the tests to ask about afterwards.
const log: string[] = [];
const reported: string[] = [];

// A file for `file()` to send.
const dir = mkdtempSync(join(tmpdir(), "bartok-bun-"));
const letters = join(dir, "letters.txt");
writeFileSync(letters, "abcdefghijklmnopqrstuvwxyz");

const app = bartok()
	.get("/file", ({ request }) => file(request, letters))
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
	.get("/adapter", ({ request }) => {
		const adapter = request.adapter;
		if (adapter.name !== "bun") return text("not Bun", { status: 500 });
		return json({
			url: adapter.request.url,
			protocol: adapter.server.protocol,
			same: request.adapter === adapter,
		});
	})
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
	});

const server = Bun.serve({
	port: 0,
	maxRequestBodySize: SERVER_LIMIT,
	fetch: createBunHandler(app.createHandler({ onUnhandledError: () => {} }), {
		maxRequestBodySize: SERVER_LIMIT,
		onUnhandledError: (error) => reported.push(String(error)),
	}),
});

process.stdout.write(`port ${server.port}\n`);
process.stdin.on("end", () => {
	rmSync(dir, { recursive: true });
	void server.stop(true);
});
process.stdin.resume();
