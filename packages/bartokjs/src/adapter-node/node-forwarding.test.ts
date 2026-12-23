// The Node adapter behind a proxy: what a request says of itself with
// `origin` and `proxy`. What the options mean header by header is in
// `forwarding.test.ts`.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, describe, expect, test } from "vitest";
import type { ForwardingOptions } from "../forwarding.ts";
import { bartok } from "../http.ts";
import { json } from "../response.ts";
import { createNodeListener, createNodeMiddleware } from "./node-listener.ts";

const app = bartok()
	.get("/request", ({ request }) =>
		json({
			scheme: request.scheme,
			rawHost: request.rawHost,
			remoteAddress: request.remoteAddress,
			url: request.toURL()?.href ?? null,
			webUrl: request.toWebRequest().url,
			connection: (
				request.adapter as { req: { socket: { remoteAddress?: string } } }
			).req.socket.remoteAddress,
		}),
	)
	.post("/echo", async ({ request }) => {
		const made = request.toWebRequest();
		return json({ url: made.url, body: await made.text() });
	});

const servers: Server[] = [];

afterAll(() => {
	for (const server of servers) server.close();
});

async function serverWith(
	options: ForwardingOptions,
	middleware = false,
): Promise<string> {
	const handler = app.createHandler();
	const server = createServer(
		middleware
			? (req, res) => {
					createNodeMiddleware(handler, options)(req, res, () => {
						res.statusCode = 404;
						res.end("next");
					});
				}
			: createNodeListener(handler, options),
	);
	servers.push(server);

	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const forwarded = {
	"x-forwarded-for": "1.1.1.1, 203.0.113.7",
	"x-forwarded-proto": "https",
	"x-forwarded-host": "example.com",
};

describe("the Node adapter behind a proxy", () => {
	test("without the options nothing is believed", async () => {
		const base = await serverWith({});
		const response = await fetch(base + "/request", { headers: forwarded });

		expect(await response.json()).toMatchObject({
			scheme: "http",
			rawHost: new URL(base).host,
			remoteAddress: "127.0.0.1",
			webUrl: base + "/request",
		});
	});

	test("one proxy is believed for the address and the scheme, and for the host when it is asked for", async () => {
		const base = await serverWith({ proxy: 1 });
		const host = new URL(base).host;

		expect(
			await (await fetch(base + "/request", { headers: forwarded })).json(),
		).toEqual({
			scheme: "https",
			rawHost: host,
			remoteAddress: "203.0.113.7",
			url: `https://${host}/request`,
			webUrl: `https://${host}/request`,
			connection: "127.0.0.1",
		});

		const asked = await serverWith({
			proxy: { trust: ["127.0.0.1"], host: "x-forwarded-host" },
		});

		expect(
			await (await fetch(asked + "/request", { headers: forwarded })).json(),
		).toMatchObject({
			scheme: "https",
			rawHost: "example.com",
			remoteAddress: "203.0.113.7",
			url: "https://example.com/request",
			webUrl: "https://example.com/request",
		});
	});

	test("a proxy that is not in the list is not believed", async () => {
		const base = await serverWith({ proxy: ["10.0.0.0/8"] });
		const response = await fetch(base + "/request", { headers: forwarded });

		expect(await response.json()).toMatchObject({
			scheme: "http",
			remoteAddress: "127.0.0.1",
		});
	});

	test("an origin is the scheme and the host of every request", async () => {
		const base = await serverWith({ origin: "https://example.com:8443" });

		expect(
			await (await fetch(base + "/request", { headers: forwarded })).json(),
		).toMatchObject({
			scheme: "https",
			rawHost: "example.com:8443",
			remoteAddress: "127.0.0.1",
			url: "https://example.com:8443/request",
			webUrl: "https://example.com:8443/request",
		});

		// The body goes with the request that is made of it.
		const echo = await fetch(base + "/echo", { method: "POST", body: "hello" });
		expect(await echo.json()).toEqual({
			url: "https://example.com:8443/echo",
			body: "hello",
		});
	});

	test("the middleware takes the same options", async () => {
		const base = await serverWith(
			{ origin: "https://example.com", proxy: 1 },
			true,
		);

		expect(
			await (await fetch(base + "/request", { headers: forwarded })).json(),
		).toMatchObject({
			url: "https://example.com/request",
			remoteAddress: "203.0.113.7",
		});
		expect(await (await fetch(base + "/nothing")).text()).toBe("next");
	});

	test("options that are wrong are refused when the listener is made", () => {
		const handler = app.createHandler();

		expect(() => createNodeListener(handler, { proxy: true as never })).toThrow(
			/`true` is not accepted/,
		);
		expect(() =>
			createNodeListener(handler, { origin: "example.com" }),
		).toThrow(TypeError);
	});
});
