import {
	bartok,
	errorMap,
	json,
	responses,
	type StandardSchema,
	type Undeclared,
} from "bartokjs";
import { describe, expect, expectTypeOf, test } from "vitest";
import {
	createFetchHandler,
	fetchHandler,
} from "../../bartokjs/src/adapter-fetch/fetch-handler.ts";
import { webSocket, WebSocketHub } from "./index.ts";

// What a client sends to ask for a WebSocket.
const asking = {
	connection: "Upgrade",
	upgrade: "websocket",
	"sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
	"sec-websocket-version": "13",
};

describe("a hub", () => {
	test("refuses an origin that is not written as a browser sends it", () => {
		expect(
			() => new WebSocketHub({ origins: ["https://app.example.com/"] }),
		).toThrow(/is not a valid origin/);
		expect(() => new WebSocketHub({ origins: "app.example.com" })).toThrow(
			TypeError,
		);
		expect(
			() => new WebSocketHub({ origins: "https://app.example.com" }),
		).not.toThrow();
	});

	test("has no peers before a client connects", () => {
		const hub = new WebSocketHub();
		expect(hub.peers.size).toBe(0);
		// To nobody.
		hub.broadcast("hello");
	});
});

describe("on a platform without WebSockets", () => {
	// The plain adapter of the Fetch API, on Node: nothing here can make a
	// connection of a `Request`.
	const upgraded: unknown[] = [];
	const app = bartok()
		.get("/socket", ({ request }) => webSocket(request))
		.get(
			"/hub",
			new WebSocketHub({
				upgrade(ctx) {
					upgraded.push(ctx.request.path);
				},
			}).handler,
		);
	const handle = createFetchHandler(app.createHandler());

	test("a request for one is answered with a 501, and nothing is asked", async () => {
		const response = await handle(
			new Request("http://example.com/hub", { headers: asking }),
		);

		expect(response.status).toBe(501);
		expect(upgraded).toEqual([]);
	});

	test("a request for none is answered with a 426 all the same", async () => {
		const response = await handle(new Request("http://example.com/socket"));

		expect(response.status).toBe(426);
		expect(response.headers.get("upgrade")).toBe("websocket");
	});

	test("so is a request with another method", async () => {
		const post = bartok().post("/socket", ({ request }) => webSocket(request));
		const response = await createFetchHandler(post.createHandler())(
			new Request("http://example.com/socket", {
				method: "POST",
				headers: asking,
			}),
		);

		expect(response.status).toBe(426);
	});
});

// Behind the plain adapter of the Fetch API, the way to a connection is
// that of the runtime which the adapter says: its entry was told by the
// conditions of the core's package, and nothing asks the runtime.
describe("behind the plain adapter of a runtime that it says", () => {
	const app = bartok().get("/socket", ({ request }) => webSocket(request));

	test("on Deno the request is upgraded as Deno does it, whatever else is there", async () => {
		const upgraded: Request[] = [];
		(globalThis as { Deno?: unknown }).Deno = {
			upgradeWebSocket(request: Request) {
				upgraded.push(request);
				return {
					// A socket that nothing happens to.
					socket: {
						binaryType: "blob",
						readyState: 0,
						send() {},
						close() {},
						addEventListener() {},
					},
					response: new Response("the answer of Deno"),
				};
			},
		};
		try {
			const asked = new Request("http://example.com/socket", {
				headers: asking,
			});

			// Said by the entry: Deno's way.
			const response = await fetchHandler(
				app.createHandler(),
				{},
				{
					runtime: "deno",
				},
			)(asked);
			expect(await response!.text()).toBe("the answer of Deno");
			expect(upgraded).toEqual([asked]);

			// Not said: no way, though there is a `Deno` to be found.
			const plain = await createFetchHandler(app.createHandler())(
				new Request("http://example.com/socket", { headers: asking }),
			);
			expect(plain.status).toBe(501);
			expect(upgraded).toHaveLength(1);
		} finally {
			delete (globalThis as { Deno?: unknown }).Deno;
		}
	});
});

describe("the type of a route of WebSockets", () => {
	const Problem = {} as StandardSchema<{ code: string }, { code: string }>;

	test("has no response for an app to declare", () => {
		const hub = new WebSocketHub();
		const app = bartok()
			.get("/echo", ({ request }) => webSocket(request))
			.get("/hub", hub.handler)
			.get("/said", responses({ 101: true, 426: true }), hub.handler);
		expectTypeOf<Undeclared<typeof app>>().toEqualTypeOf<{}>();
		expect(app).toBeDefined();
	});

	test("has the error of a page of another origin, as the error map answers it", () => {
		const app = bartok()
			.use(
				errorMap({
					crossSiteRequest: responses({ 403: Problem }, () =>
						json({ code: "another_origin" }, { status: 403 }),
					),
				}),
			)
			.get("/echo", ({ request }) => webSocket(request));
		expectTypeOf<Undeclared<typeof app>>().toEqualTypeOf<{}>();
		type Answer = Extract<
			(typeof app)["$app"]["routes"],
			{ pattern: "/echo" }
		>["response"];
		expectTypeOf<Answer["status"]>().toEqualTypeOf<403>();
		expect(app).toBeDefined();
	});
});
