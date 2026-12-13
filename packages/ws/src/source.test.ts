import { bartok } from "@bartokjs/bartok";
import { describe, expect, test } from "vitest";
import { createFetchHandler } from "../../bartok/src/adapter-fetch/fetch-handler.ts";
import { webSocket, WebSocketSource } from "./index.ts";

// What a client sends to ask for a WebSocket.
const asking = {
	connection: "Upgrade",
	upgrade: "websocket",
	"sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
	"sec-websocket-version": "13",
};

describe("a source", () => {
	test("refuses an origin that is not written as a browser sends it", () => {
		expect(
			() => new WebSocketSource({ origins: ["https://app.example.com/"] }),
		).toThrow(/as a browser sends it/);
		expect(() => new WebSocketSource({ origins: "app.example.com" })).toThrow(
			TypeError,
		);
		expect(
			() => new WebSocketSource({ origins: "https://app.example.com" }),
		).not.toThrow();
	});

	test("has no peers before a client connects", () => {
		const source = new WebSocketSource();
		expect(source.peers.size).toBe(0);
		// To nobody.
		source.broadcast("hello");
	});
});

describe("on a platform without WebSockets", () => {
	// The plain adapter of the Fetch API, on Node: nothing here can make a
	// connection of a `Request`.
	const upgraded: unknown[] = [];
	const app = bartok()
		.get("/socket", ({ request }) => webSocket(request))
		.get(
			"/source",
			new WebSocketSource({
				upgrade(ctx) {
					upgraded.push(ctx.request.path);
				},
			}).handler,
		);
	const handle = createFetchHandler(app.createHandler());

	test("a request for one is answered with a 501, and nothing is asked", async () => {
		const response = await handle(
			new Request("http://example.com/source", { headers: asking }),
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
