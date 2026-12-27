// The Fastly adapter called as a function, on Node, with an event that is
// made by hand. In a service that is compiled and run as on the platform it
// is tested in `tests/e2e`, in Viceroy.
import { describe, expect, test } from "vitest";
import { bartok } from "../http.ts";
import { empty, json, text } from "../response.ts";
import {
	createFastlyHandler,
	createFastlyListener,
	type FastlyFetchEvent,
	type FastlyListenerOptions,
} from "./fastly-listener.ts";

const app = bartok()
	.get("/hello", () => text("Hello"))
	.get("/later", async () => {
		await Promise.resolve();
		return text("later");
	})
	.get("/request{+rest}", ({ request }) =>
		json({
			path: request.path,
			queryString: request.queryString,
			scheme: request.scheme,
			rawHost: request.rawHost,
			url: request.toURL()?.href ?? null,
			remoteAddress: request.remoteAddress,
			adapter: request.adapter.name,
			signal: request.abortSignal === undefined ? "none" : "there",
			aborted: request.aborted,
		}),
	)
	.get("/own", ({ request }) => {
		const adapter = request.adapter;
		return json({
			sameEvent: adapter.name === "fastly" && adapter.event === lastEvent,
			sameRequest:
				adapter.name === "fastly" && adapter.request === lastEvent.request,
		});
	})
	.get("/wait-until", ({ request }) => {
		request.waitUntil(Promise.reject(new Error("background work failed")));
		request.reportError(new Error("reported by hand"));
		return empty();
	})
	.get("/bad-header", () => {
		const response = text("never sent");
		response.headers.set("x-bad", "line\nbreak");
		return response;
	});

// An event as the platform gives one. Its request has no signal there.
class Event implements FastlyFetchEvent {
	readonly request: Request;
	readonly client: { address: string; tlsProtocol: string | null };
	answer: Response | PromiseLike<Response> | undefined;
	waiting: Promise<unknown>[] = [];

	constructor(request: Request, tlsProtocol: string | null = null) {
		// The platform's request has no `signal` at all.
		this.request = new Proxy(request, {
			get: (target, key) => {
				if (key === "signal") return undefined;
				const value = Reflect.get(target, key, target) as unknown;
				return typeof value === "function"
					? (value.bind(target) as unknown)
					: value;
			},
		});
		this.client = { address: "203.0.113.7", tlsProtocol };
	}

	respondWith(response: Response | PromiseLike<Response>) {
		this.answer = response;
	}

	waitUntil(promise: Promise<unknown>) {
		this.waiting.push(promise);
	}
}

let lastEvent: Event;

const listenerOf = (options?: FastlyListenerOptions) => {
	const listen = createFastlyListener(
		app.createHandler({ onUnhandledError: () => {} }),
		options,
	);
	return async (
		url: string,
		init?: RequestInit,
		tlsProtocol?: string | null,
	): Promise<Response> => {
		lastEvent = new Event(new Request(url, init), tlsProtocol);
		listen(lastEvent);
		return lastEvent.answer!;
	};
};

const send = listenerOf();

describe("the Fastly adapter", () => {
	test("answers the event at once, with a response or a promise of one", async () => {
		await send("http://example.com/hello");
		expect(lastEvent.answer).toBeInstanceOf(Response);

		await send("http://example.com/later");
		expect(lastEvent.answer).toBeInstanceOf(Promise);
		expect(await (await lastEvent.answer!).text()).toBe("later");
	});

	test("the request has the address of the event's client, and no signal", async () => {
		const response = await send("http://example.com/request/a/../b?x=1", {
			headers: { host: "example.com" },
		});

		expect(await response.json()).toEqual({
			path: "/request/b",
			queryString: "?x=1",
			scheme: "http",
			rawHost: "example.com",
			url: "http://example.com/request/b?x=1",
			remoteAddress: "203.0.113.7",
			adapter: "fastly",
			signal: "none",
			aborted: false,
		});
	});

	test("the scheme is `https` for a client that came with TLS, and what the option says", async () => {
		const secure = await send(
			"http://example.com/request",
			{ headers: { host: "example.com" } },
			"TLSv1.3",
		);
		expect(await secure.json()).toMatchObject({
			scheme: "https",
			url: "https://example.com/request",
		});

		// What the URL claims is not asked.
		const claimed = await send("https://example.com/request", {
			headers: { host: "example.com" },
		});
		expect(await claimed.json()).toMatchObject({ scheme: "http" });

		const told = await listenerOf({ scheme: "https" })(
			"http://example.com/request",
			{ headers: { host: "example.com" } },
		);
		expect(await told.json()).toMatchObject({ scheme: "https" });
	});

	test("a Host header that the platform put into the URL as it came does not move the path", async () => {
		// As the platform makes it: the header, then the target.
		lastEvent = new Event(new Request("http://localhost/"));
		const event = Object.assign(lastEvent, {
			request: {
				url: "http://evil/hello?/request/a?x=1",
				method: "GET",
				headers: new Headers({ host: "evil/hello?" }),
				body: null,
			} as unknown as Request,
		});
		// An app in place of its handler, as `serve()` takes one.
		createFastlyListener(app)(event);

		const response = await event.answer!;
		expect(await response.json()).toMatchObject({
			path: "/request/a",
			queryString: "?x=1",
			rawHost: "evil/hello?",
			url: null,
		});
	});

	test("the adapter has the event and its request", async () => {
		const response = await send("http://example.com/own");

		expect(await response.json()).toEqual({
			sameEvent: true,
			sameRequest: true,
		});
	});

	test("`waitUntil()` is that of the event, with promises that do not reject", async () => {
		const errors: unknown[] = [];
		const watched = listenerOf({
			onUnhandledError: (error) => errors.push(error),
		});

		const response = await watched("http://example.com/wait-until");

		expect(response.status).toBe(204);
		expect(lastEvent.waiting).toHaveLength(1);
		await expect(lastEvent.waiting[0]).resolves.toBeUndefined();
		expect(errors.map(String)).toEqual([
			"Error: reported by hand",
			"Error: background work failed",
		]);
	});

	test("`createFastlyHandler` returns the response and leaves the event unanswered", async () => {
		const respond = createFastlyHandler(app);

		const first = new Event(new Request("http://example.com/hello"));
		const now = respond(first);
		expect(now).toBeInstanceOf(Response);
		expect(await (now as Response).text()).toBe("Hello");
		expect(first.answer).toBeUndefined();

		const second = new Event(
			new Request("http://example.com/request", {
				headers: { host: "example.com" },
			}),
			"TLSv1.3",
		);
		const later = await respond(second);
		expect(await later.json()).toMatchObject({
			scheme: "https",
			remoteAddress: "203.0.113.7",
			adapter: "fastly",
		});
		expect(second.answer).toBeUndefined();
	});

	test("a response that cannot be made is a bare 500, and reported", async () => {
		const errors: unknown[] = [];
		const watched = listenerOf({
			onUnhandledError: (error) => errors.push(error),
		});

		const response = await watched("http://example.com/bad-header");

		expect(response.status).toBe(500);
		expect(await response.text()).toBe("");
		expect(errors).toHaveLength(1);
	});
});
