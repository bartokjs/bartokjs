// The app of the end-to-end tests: one app for every platform, written as a
// program that uses Bartok is, against the package by its name, so what
// runs is the package as it was built.
//
// It has nothing that only some platforms have. Files from a disk are added
// by the entries of the platforms that have one (`with-files.ts`).
import {
	bartok,
	BartokResponse,
	empty,
	html,
	json,
	parseJson,
	parseQuery,
	text,
} from "bartokjs";
import { cookie } from "bartokjs/cookie";
import { cors } from "bartokjs/cors";
import { cache, memoryCacheStore } from "bartokjs/cache";
import { selfFetch } from "bartokjs/fetch";
import { parseFormData, readFormData } from "bartokjs/forms";
import {
	EncryptedCookieStore,
	session,
	SignedCookieStore,
	type SessionStore,
} from "bartokjs/session";
import { serverSentEvents } from "bartokjs/sse";
import { webSocket } from "@bartokjs/ws";

const MEBIBYTE = 1024 * 1024;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const encode = (value: string) => new TextEncoder().encode(value);

const escape = (value: string) =>
	value.replace(
		/[&<>"']/g,
		(character) => `&#${String(character.charCodeAt(0))};`,
	);

// Without `Buffer`, which not every platform has.
function toBase64(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}

async function readAll(stream: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
	const chunks: Uint8Array[] = [];
	let length = 0;
	for await (const chunk of stream) {
		chunks.push(chunk);
		length += chunk.byteLength;
	}

	const all = new Uint8Array(length);
	let at = 0;
	for (const chunk of chunks) {
		all.set(chunk, at);
		at += chunk.byteLength;
	}

	return all;
}

// Bytes that say where they stand, for a body that is checked for being
// whole and in order.
function pattern(from: number, to: number): Uint8Array {
	const bytes = new Uint8Array(to - from);
	for (let i = from; i < to; i++) bytes[i - from] = i % 251;
	return bytes;
}

// The size that a request asks for, in its query, held to what the tests
// need.
function sizeOf(queryString: string): number {
	const size = Number(parseQuery(queryString.slice(1)).size);
	return Number.isInteger(size) && size >= 0 && size <= 8 * MEBIBYTE ? size : 0;
}

/** The error of `/throw` and of `/broken`, which the entries do not print. */
export const ON_PURPOSE = "thrown on purpose";

/**
 * What the entries give as `onUnhandledError`: prints what went wrong,
 * but for what a test made go wrong.
 */
export function report(error: unknown): void {
	if (error instanceof Error && error.message === ON_PURPOSE) return;
	console.error(error);
}

// The keys of a session's store are made of a text, which takes a promise,
// and a module of a service of Fastly Compute cannot wait for one at its
// top. So a store is made when it is first asked.
function lazily(make: () => Promise<SessionStore>): SessionStore {
	let made: Promise<SessionStore> | undefined;
	const store = () => (made ??= make());

	return {
		load: async (id, ctx) => (await store()).load(id, ctx),
		save: async (id, data, maxAge, ctx) =>
			(await store()).save(id, data, maxAge, ctx),
		destroy: async (id, ctx) => (await store()).destroy(id, ctx),
	};
}

// The keys are for these tests alone: they are in a public repository.
const encrypted = lazily(
	async () =>
		new EncryptedCookieStore(
			await EncryptedCookieStore.generateKeysFromBase64([
				"cnNwJHcQHlHHB7+/zRYOJP/m0JEXxQpoGskCs8Eg+XI=",
			]),
		),
);
const signed = lazily(
	async () =>
		new SignedCookieStore(
			await SignedCookieStore.generateKeysFromSecrets([
				"a secret that everybody can read",
			]),
		),
);

// What is kept between requests, where a platform keeps anything: the tests
// are told which do not.
let made = 0;
const worked = new Set<string>();
const left = { started: false, aborted: false, ended: false };
const notes = new Map<string, { title: string }>();

const responses = memoryCacheStore();

export const app = bartok()
	// A WebSocket that says again what it is told, and closes when it is
	// told to. Where a platform has none the answer is a 501.
	.get("/ws", ({ request }) =>
		webSocket(request, {
			onOpen: (peer) => peer.send("welcome"),
			onMessage(peer, data) {
				if (data === "bye") peer.close(4001, "asked to");
				else peer.send(data);
			},
		}),
	)
	.get("/", ({ request }) =>
		html(
			`<h1>Hello from Bartok!</h1><p>URL: <span>${escape(request.toURL()?.href ?? "")}</span></p><p>Your IP address is: <span>${escape(request.remoteAddress ?? "")}</span></p>`,
		),
	)
	.get("/platform", ({ request }) => text(`Platform: ${request.adapter.name}`))
	// Which build this is, where it was built to be deployed
	// (deploy/build.ts): the tests tell by it that what answers is what was
	// built last, and not what was deployed before.
	.get("/build", () =>
		json(
			(globalThis as { __TESTBED_BUILD__?: { target: string; at: string } })
				.__TESTBED_BUILD__ ?? null,
		),
	)
	.get("/ip-and-url", ({ request }) =>
		json({ ip: request.remoteAddress, url: request.toURL()?.href ?? null }),
	)
	// The app asked from inside it, for the reader: such a request has the
	// platform's things and the reader's cookies.
	.get("/inside", async (ctx) => {
		const fetch = selfFetch(ctx);
		const [platform, headers] = await Promise.all([
			fetch("/platform"),
			fetch("/headers"),
		]);
		return json({
			platform: await platform.text(),
			cookie:
				((await headers.json()) as Record<string, string>)["cookie"] ?? null,
		});
	})
	// The request as the app is given it.
	.get("/request{+rest}", ({ request, params }) =>
		json({
			method: request.method,
			path: request.path,
			rest: params.rest,
			queryString: request.queryString,
			scheme: request.scheme,
			rawHost: request.rawHost,
		}),
	)
	.get("/headers", ({ request }) => json(Object.fromEntries(request.headers)))
	.get("/text", () => text("Hello world!"))
	.get(
		"/binary",
		() =>
			new BartokResponse(
				encode("This is rendered as binary with non-ASCII chars 😊"),
				{ headers: { "content-type": "text/plain; charset=utf-8" } },
			),
	)
	// Bytes that say nothing of what they are.
	.get("/no-type", () => new BartokResponse(encode("untyped")))
	// A body that comes byte by byte, as an async iterable.
	.get("/bin-stream", ({ request }) => {
		const delay = Number(parseQuery(request.queryString.slice(1)).delay) || 0;
		const output = encode(
			"This is rendered as binary stream with non-ASCII chars 😊",
		);

		return new BartokResponse(
			(async function* () {
				for (const byte of output) {
					await sleep(delay);
					yield new Uint8Array([byte]);
				}
			})(),
			{ headers: { "content-type": "text/plain; charset=utf-8" } },
		);
	})
	// The same as a `Response` of the Fetch API with a stream of the web.
	.get("/web-stream", ({ request }) => {
		const delay = Number(parseQuery(request.queryString.slice(1)).delay) || 0;
		const output = encode(
			"This is rendered as a web stream with non-ASCII chars 😊",
		);
		let at = 0;

		return new Response(
			new ReadableStream<Uint8Array>({
				async pull(controller) {
					if (at >= output.length) {
						controller.close();
						return;
					}

					await sleep(delay);
					controller.enqueue(output.subarray(at, ++at));
				},
			}),
			{ headers: { "content-type": "text/plain; charset=utf-8" } },
		);
	})
	.get(
		"/large",
		({ request }) =>
			new BartokResponse(pattern(0, sizeOf(request.queryString)), {
				headers: { "content-type": "application/octet-stream" },
			}),
	)
	.get("/large-stream", ({ request }) => {
		const size = sizeOf(request.queryString);
		const CHUNK = 64 * 1024;

		return new BartokResponse(
			(async function* () {
				for (let at = 0; at < size; at += CHUNK) {
					yield pattern(at, Math.min(at + CHUNK, size));
					// Lets the platform send what it has.
					await sleep(0);
				}
			})(),
			{ headers: { "content-type": "application/octet-stream" } },
		);
	})
	.post("/echo-text", async ({ request }) =>
		text(await request.text(8 * MEBIBYTE)),
	)
	.post("/echo-bin", async ({ request }) =>
		text((await request.bytes(MEBIBYTE)).join(", ")),
	)
	.post(
		"/echo-bytes",
		async ({ request }) =>
			new BartokResponse(await request.bytes(8 * MEBIBYTE), {
				headers: { "content-type": "application/octet-stream" },
			}),
	)
	// How a body came, read as it comes.
	.post("/count", async ({ request }) => {
		let chunks = 0;
		let length = 0;
		for await (const chunk of request.stream) {
			chunks++;
			length += chunk.byteLength;
		}

		return json({ chunks, length });
	})
	.post("/json", parseJson(), (ctx) => json({ got: ctx.body }))
	.post("/json-small", parseJson({ maxSize: 16 }), (ctx) =>
		json({ got: ctx.body }),
	)
	.get("/status", ({ request }) =>
		"custom" in parseQuery(request.queryString.slice(1))
			? new BartokResponse(null, {
					status: 400,
					statusText: "Custom Status Text",
				})
			: new BartokResponse(null, { status: 400 }),
	)
	.get("/redirect", () =>
		empty({ status: 302, headers: { location: "/text" } }),
	)
	.get("/query", ({ request }) =>
		json(parseQuery(request.queryString.slice(1)).foo ?? null),
	)
	.get("/throw", () => {
		throw new Error(ON_PURPOSE);
	})
	// A body that fails after its first piece.
	.get(
		"/broken",
		() =>
			new BartokResponse(
				(async function* () {
					yield encode("the first piece");
					await sleep(50);
					throw new Error(ON_PURPOSE);
				})(),
			),
	)
	// For the typed client.
	.get("/notes/{id}", ({ params }) => {
		const note = notes.get(params.id);
		return note
			? json({ id: params.id, ...note })
			: json({ missing: params.id }, { status: 404 });
	})
	.put("/notes/{id}", parseJson(), ({ params, body }) => {
		const title = String((body as { title?: unknown }).title);
		notes.set(params.id, { title });
		return json({ id: params.id, title }, { status: 201 });
	})
	.post("/form", parseFormData(), async ({ body }) => {
		const file = body.get("file") as File;

		return json({
			text: body.get("text"),
			file: {
				name: "file",
				filename: file.name,
				contentType: file.type,
				body: toBase64(new Uint8Array(await file.arrayBuffer())),
			},
		});
	})
	// The same form, read part by part as it comes.
	.post("/streaming-form", async ({ request }) => {
		const form: Record<string, unknown> = {};

		for await (const part of readFormData(request)) {
			form[part.name] =
				part.filename === undefined
					? await part.text(64 * 1024)
					: {
							name: part.name,
							filename: part.filename,
							contentType: part.contentType,
							body: toBase64(await readAll(part.stream)),
						};
		}

		return json(form);
	})
	.get("/sse", ({ request }) =>
		serverSentEvents(request, {
			onOpen(peer) {
				peer.sendMessage("hello");
				peer.send({ event: "custom", data: "world", id: "1" });
				peer.send({ event: "multiline", data: "line1\nline2" });
				peer.send({ event: "done", data: "" });
				peer.close();
			},
		}),
	)
	// A body that goes on until the client leaves, and what was seen of its
	// leaving. It ends by itself after five seconds, for a platform that
	// tells nothing of that.
	.get("/abort", ({ request }) => {
		left.started = true;
		left.aborted = false;
		left.ended = false;

		request.abortSignal?.addEventListener("abort", () => {
			left.aborted = true;
		});

		// On Lambda nothing can be asked afterwards: a second request goes to
		// another copy of the function. Its log says what was seen.
		const logged = request.adapter.name === "aws-lambda";

		return new BartokResponse(
			(async function* () {
				let sent = 0;
				try {
					for (; sent < 100; sent++) {
						yield new Uint8Array([1, 2, 3, 4]);
						await sleep(50);
					}
				} finally {
					left.ended = true;
					if (logged) {
						console.warn(`/abort: the body ended after ${sent} of 100 chunks`);
					}
				}
			})(),
		);
	})
	.get("/abort-check", () => json(left))
	// Work that goes on behind a response.
	.post("/work/{id}", ({ request, params }) => {
		request.waitUntil(sleep(100).then(() => worked.add(params.id)));
		return empty();
	})
	.get("/work/{id}", ({ params }) => json({ done: worked.has(params.id) }))
	.use(
		"/cookies",
		bartok()
			.use(cookie())
			.get("/read", (ctx) => json(ctx.cookie.getAll()))
			.get("/set", (ctx) => {
				ctx.cookie.set("name1", "value1");
				ctx.cookie.set("name2", "value2", { httpOnly: false, maxAge: 60 });
				return text("Cookies set");
			})
			.useGroup("/session", (group) =>
				group
					.use(session({ store: encrypted, defaultData: { count: 0 } }))
					.get("/", (ctx) =>
						text(
							`You have visited this page ${++ctx.session.data.count} time(s).`,
						),
					),
			)
			.useGroup("/signed-session", (group) =>
				group
					.use(
						session({
							store: signed,
							cookieName: "signed",
							defaultData: { count: 0 },
						}),
					)
					.get("/", (ctx) =>
						text(
							`You have visited this page ${++ctx.session.data.count} time(s).`,
						),
					),
			),
	)
	.use(
		"/shared",
		bartok()
			.use(cors({ origin: "https://app.example", maxAge: 600 }))
			.get("/hello", () => text("Hello, other origin")),
	)
	.use(
		"/cached",
		bartok()
			.use(
				cache({
					storage: responses,
					ttl: 60,
					onResponse(response, { hit }) {
						response.headers.set("x-cache-status", hit ? "HIT" : "MISS");
					},
				}),
			)
			// Each run of the tests asks for a name of its own.
			.get("/{name}", () =>
				text(`call-${++made}`, { headers: { "x-from": "origin" } }),
			),
	)
	// What `compression.ts` asks, to see what a platform compresses by
	// itself. No test asks these: what a platform does there is written
	// down in the readme, and nothing here depends on it.
	.use(
		"/compress",
		bartok()
			.get("/json", () => json(ROWS))
			.get("/html", () => html(PAGE))
			.get("/small", () => text("Hello world"))
			.get("/created", () => json(ROWS, { status: 201 }))
			.get("/no-transform", () =>
				json(ROWS, { headers: { "cache-control": "no-transform" } }),
			)
			.get("/etag", () => json(ROWS, { headers: { etag: '"probe"' } }))
			// Fastly's edge compresses a response that asks for it with this
			// header, and no other.
			.get("/hint", () => json(ROWS, { headers: { "x-compress-hint": "on" } }))
			// A body that the app compressed itself, which a platform is to
			// leave alone.
			.get("/encoded", async () => {
				const stream = new Blob([JSON.stringify(ROWS)])
					.stream()
					.pipeThrough(new CompressionStream("gzip"));

				return new BartokResponse(
					new Uint8Array(await new Response(stream).arrayBuffer()),
					{
						headers: {
							"content-type": "application/json",
							"content-encoding": "gzip",
							vary: "accept-encoding",
						},
					},
				);
			})
			// A page in ten pieces, 200 ms apart: a platform that compresses
			// it either sends each piece on or holds them to the end.
			.get("/stream", () =>
				pieces("text/html; charset=utf-8", (i) =>
					i === 0
						? PAGE_PIECES[0]!
						: `<script>/* ${String(i)} */</script>${PAGE_PIECES[i]!}`,
				),
			)
			// The same for events, whose pieces are small.
			.get("/events", () =>
				pieces(
					"text/event-stream",
					(i) => `data: ${JSON.stringify(ROWS[i])}\n\n`,
				),
			),
	);

// Some 250 kB of JSON, and as much HTML, that compress as the responses of
// an app do: names that repeat, and values that do not.
const ROWS = Array.from({ length: 1500 }, (_, i) => ({
	id: i,
	slug: `link-${(i * 2654435761).toString(36)}`,
	url: `https://example.com/articles/${String(i)}/${(i * 40503).toString(16)}`,
	title: `Article number ${String(i)} of the probe`,
	tags: ["compression", i % 2 ? "odd" : "even", `group-${String(i % 17)}`],
	createdAt: new Date(1_700_000_000_000 + i * 86_400_000).toISOString(),
}));

const PAGE_PIECES = Array.from({ length: 10 }, (_, piece) => {
	const items = ROWS.slice(piece * 150, (piece + 1) * 150)
		.map(
			(row) =>
				`<li id="${row.slug}"><a href="${row.url}">${row.title}</a> <time>${row.createdAt}</time> <span>${row.tags.join(", ")}</span></li>\n`,
		)
		.join("");

	return (
		(piece === 0 ? "<!doctype html><title>Probe</title><ul>\n" : "") +
		items +
		(piece === 9 ? "</ul>\n" : "")
	);
});
const PAGE = PAGE_PIECES.join("");

// Ten pieces of a body, 200 ms apart.
function pieces(type: string, piece: (i: number) => string): BartokResponse {
	return new BartokResponse(
		(async function* () {
			for (let i = 0; i < 10; i++) {
				if (i > 0) await sleep(200);
				yield encode(piece(i));
			}
		})(),
		{ headers: { "content-type": type } },
	);
}
