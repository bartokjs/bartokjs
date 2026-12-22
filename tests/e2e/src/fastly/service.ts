// A service for the tests of the Fastly adapter: compiled with the compiler
// of `@fastly/js-compute` and run in Viceroy by
// `fastly.test.ts`. Nothing of Node is used here.
//
// A service is started anew for every request, so it cannot keep what it
// saw for a test to ask about later: what is to be seen is printed, and the
// test reads what Viceroy logs.
import { bartok } from "../../../../packages/bartokjs/src/http.ts";
import { parseJson } from "../../../../packages/bartokjs/src/parse-json.ts";
import { proxy } from "../../../../packages/bartokjs/src/proxy/proxy.ts";
import {
	BartokResponse,
	empty,
	json,
	text,
} from "../../../../packages/bartokjs/src/response.ts";
import {
	serverSentEvents,
	ServerSentEventsSource,
} from "../../../../packages/bartokjs/src/sse/sse.ts";
import { timeout } from "../../../../packages/bartokjs/src/timeout/timeout.ts";
import {
	createFastlyListener,
	type FastlyFetchEvent,
} from "../../../../packages/bartokjs/src/adapter-fastly/fastly-listener.ts";

declare function addEventListener(
	type: "fetch",
	listener: (event: FastlyFetchEvent) => void,
): void;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const encode = (value: string) => new TextEncoder().encode(value);

// What a module keeps is what it was when the service was built.
let requests = 0;

// Two events, and that is all.
const events = new ServerSentEventsSource({
	open(peer) {
		peer.sendMessage("one");
		peer.send({ event: "last", data: "two" });
		peer.close();
	},
});

// A service asks another server as a backend, which has a name: the one
// of the tests is `other` (`fastly.toml`, which the tests write). The
// host of the URL is then no more than what the other server is told.
const ofOther = (url: string, init: RequestInit) =>
	fetch(url, { ...init, backend: "other" } as RequestInit);
const toOther = proxy("http://other.test", { fetch: ofOther });
const toOtherInTime = proxy("http://other.test", {
	fetch: ofOther,
	timeout: 300,
});

const app = bartok()
	// The platform has no `AbortController`. A request that asks for one is
	// given a polyfill before anything else runs, as a service that needs
	// one imports it first: every request has the service anew, so the next
	// one is without it again.
	.beforeHandler(async ({ request }) => {
		if (request.headers.get("x-polyfill")) await import("./polyfill.ts");
	})
	.get("/hello", () => text("Hello"))
	.get("/controller", () => text(typeof globalThis.AbortController))
	.get("/events", events.handler)
	.get("/events-iterable", ({ request }) =>
		serverSentEvents(
			request,
			(async function* () {
				yield { data: "one" };
				await sleep(5);
				yield { event: "last", data: "two" };
			})(),
		),
	)
	.get("/events-function", ({ request }) =>
		serverSentEvents(request, async function* (signal) {
			yield { data: String(signal.aborted) };
		}),
	)
	// The prefix of these routes is `/`: the path is passed as it is.
	.all("/proxy{+rest}", (ctx) => toOther.handler(ctx))
	.all("/proxy-in-time{+rest}", (ctx) => toOtherInTime.handler(ctx))
	// With no backend named, of a server that each request names.
	.all("/proxy-unnamed{+rest}", (ctx) =>
		proxy(ctx.request.headers.get("x-target")!).handler(ctx),
	)
	.use(timeout(1000))
	.get("/timeout-signal", (ctx) =>
		json({ aborted: ctx.timeout.signal.aborted, ms: ctx.timeout.ms }),
	)
	.get("/timeout-late", async () => {
		await sleep(1500);
		return text("late");
	})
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
			signal: request.abortSignal === undefined ? "none" : "there",
			requests: ++requests,
		}),
	)
	.get("/own", ({ request }) => {
		const adapter = request.adapter;
		return json(
			adapter.name === "fastly"
				? {
						address: adapter.event.client.address,
						sameRequest: adapter.request === adapter.event.request,
					}
				: {},
		);
	})
	.post("/echo", parseJson(), (ctx) => json({ got: ctx.body }, { status: 201 }))
	.post("/limited", async ({ request }) => {
		try {
			return json({ length: (await request.text(16)).length });
		} catch (error) {
			return text(String(error), { status: 413 });
		}
	})
	.post("/chunks", async ({ request }) => {
		let length = 0;
		for await (const chunk of request.stream) length += chunk.byteLength;
		return json({ length });
	})
	.get("/headers", () => {
		const response = text("with headers");
		response.headers.append("set-cookie", "a=1");
		response.headers.append("set-cookie", "b=2");
		return response;
	})
	.get(
		"/stream",
		() =>
			new BartokResponse(
				(async function* () {
					yield encode("one ");
					await sleep(10);
					yield encode("two");
				})(),
			),
	)
	.get(
		"/fails-first",
		() =>
			new BartokResponse(
				// eslint-disable-next-line require-yield
				(async function* (): AsyncGenerator<Uint8Array> {
					await sleep(5);
					throw new Error("failed before the first chunk");
				})(),
				{ status: 201 },
			),
	)
	.get("/wait-until", ({ request }) => {
		request.waitUntil(
			sleep(30).then(() => {
				console.error("seen: the work after the response is done");
			}),
		);
		request.waitUntil(Promise.reject(new Error("background work failed")));
		return empty();
	})
	// The event takes a promise while its response is being made, while the
	// body is being sent and while a promise before is pending: so after an
	// `await`, in the middle of a body, and not from what outlived the
	// response with nothing that holds it.
	.get("/wait-until/after-await", async ({ request }) => {
		await sleep(5);
		request.waitUntil(
			sleep(30).then(() => {
				console.error("seen: the work that began after an await is done");
			}),
		);
		return empty();
	})
	.get(
		"/wait-until/in-a-body",
		({ request }) =>
			new BartokResponse(
				(async function* () {
					await sleep(20);
					yield encode("one");
					await sleep(20);
					request.waitUntil(
						sleep(30).then(() => {
							console.error("seen: the work that began in a body is done");
						}),
					);
					yield encode("two");
				})(),
			),
	)
	.get("/wait-until/late", ({ request }) => {
		setTimeout(() => {
			try {
				request.waitUntil(sleep(1));
				console.error("seen: late: taken");
			} catch (error) {
				console.error(`seen: late: ${String(error)}`);
			}
		}, 0);
		return empty();
	})
	.get("/throws", () => {
		throw new Error("thrown by the route");
	})
	.get("/fetch-response", () => new Response("from fetch", { status: 202 }));

addEventListener(
	"fetch",
	createFastlyListener(
		app.createHandler({
			onUnhandledError: (error) =>
				console.error(`seen: in the run: ${String(error)}`),
		}),
		{
			onUnhandledError: (error) =>
				console.error(`seen: reported: ${String(error)}`),
		},
	),
);
