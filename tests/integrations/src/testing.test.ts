// What the readme says about testing an app, as tests: an app is asked
// without a server, with a `Request` or with the typed client, an app that
// needs something of the context is given a fake of it, and what a response
// does not wait for is waited for.
import {
	bartok,
	cookie,
	fail,
	json,
	text,
	type BaseContext,
} from "@bartokjs/bartok";
import { createClient } from "@bartokjs/bartok/client";
import { createFetchHandler } from "@bartokjs/bartok/fetch";
import { serve } from "@bartokjs/bartok/serve";
import { session, UnsafeMemorySessionStore } from "@bartokjs/bartok/session";
import { timeout } from "@bartokjs/bartok/timeout";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";

interface Note {
	id: string;
	text: string;
}

interface Db {
	notes: {
		get(id: string): Promise<Note | undefined>;
		add(text: string): Promise<Note>;
	};
}

// An app that says what it needs of the context.
const notes = bartok<BaseContext & { db: Db }>()
	.get("/{id}", async (ctx) => {
		const note = await ctx.db.notes.get(ctx.params.id);
		return note ? json(note) : fail(ctx, "noSuchNote", 404);
	})
	.get("/broken/{id}", () => {
		throw new Error("boom");
	});

function fakeDb(): Db {
	const all = new Map<string, Note>([["7", { id: "7", text: "Milk" }]]);
	return {
		notes: {
			get: (id) => Promise.resolve(all.get(id)),
			add: (text) => {
				const note = { id: String(all.size + 7), text };
				all.set(note.id, note);
				return Promise.resolve(note);
			},
		},
	};
}

describe("an app, asked without a server", () => {
	const app = bartok().decorate("db", fakeDb()).use("/notes", notes);
	const handle = createFetchHandler(app.createHandler());

	it("answers a Request with a Response", async () => {
		const response = await handle(new Request("http://localhost/notes/7"));
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ id: "7", text: "Milk" });
	});

	it("answers the typed client, whose results have the types of the routes", async () => {
		const client = createClient<typeof app>({
			baseUrl: "http://localhost",
			fetch: (url, init) => Promise.resolve(handle(new Request(url, init))),
		});

		const found = await client.get("/notes/{id}", { params: { id: "7" } });
		if (found.status !== 200) throw new Error(`Got a ${found.status}`);
		expectTypeOf(found.body).toEqualTypeOf<Note>();
		expect(found.body.text).toBe("Milk");

		const missing = await client.get("/notes/{id}", { params: { id: "8" } });
		expect(missing.status).toBe(404);
	});
});

describe("what a hook would have found", () => {
	it("is given in its place, as a fake of the database is", async () => {
		// In the program a session finds the user.
		const account = bartok<BaseContext & { user: { name: string } }>().get(
			"/me",
			(ctx) => text(ctx.user.name),
		);
		const app = bartok().decorate("user", { name: "Ada" }).use(account);
		const handle = createFetchHandler(app.createHandler());

		const response = await handle(new Request("http://localhost/me"));
		expect(await response.text()).toBe("Ada");
	});
});

describe("what was thrown", () => {
	afterEach(() => vi.restoreAllMocks());

	it("is a 500 and is printed, unless the test takes it", async () => {
		const printed = vi.spyOn(console, "error").mockImplementation(() => {});
		const app = bartok().decorate("db", fakeDb()).use("/notes", notes);

		const loud = createFetchHandler(app.createHandler());
		const first = await loud(new Request("http://localhost/notes/broken/1"));
		expect(first.status).toBe(500);
		expect(printed).toHaveBeenCalledTimes(1);

		const thrown: unknown[] = [];
		const handle = createFetchHandler(
			app.createHandler({ onUnhandledError: (error) => thrown.push(error) }),
		);
		const second = await handle(new Request("http://localhost/notes/broken/1"));
		expect(second.status).toBe(500);
		expect(printed).toHaveBeenCalledTimes(1);
		expect(thrown).toEqual([new Error("boom")]);
	});
});

describe("what a response does not wait for", () => {
	it("is given to the waitUntil of the test", async () => {
		const sent: string[] = [];
		const app = bartok().post("/invite", (ctx) => {
			ctx.request.waitUntil(
				new Promise<void>((resolve) =>
					setTimeout(() => {
						sent.push("mail");
						resolve();
					}, 10),
				),
			);
			return text("ok");
		});

		const pending: Promise<unknown>[] = [];
		const handle = createFetchHandler(app.createHandler(), {
			waitUntil: (promise) => pending.push(promise),
		});

		const response = await handle(
			new Request("http://localhost/invite", { method: "POST" }),
		);
		expect(response.status).toBe(200);
		expect(sent).toEqual([]);
		await Promise.all(pending);
		expect(sent).toEqual(["mail"]);
	});

	it("has its cleanups run when the response is there", async () => {
		const order: string[] = [];
		const app = bartok()
			.onCleanup(async () => {
				await new Promise((resolve) => setTimeout(resolve, 5));
				order.push("cleanup");
			})
			.get("/", () => text("ok"));
		const handle = createFetchHandler(app.createHandler());

		await handle(new Request("http://localhost/"));
		order.push("answered");
		expect(order).toEqual(["cleanup", "answered"]);
	});
});

describe("a client that keeps its cookies", () => {
	it("is a test that hands the cookie on", async () => {
		const app = bartok()
			.use(cookie())
			.use(
				session({
					store: new UnsafeMemorySessionStore(),
					defaultData: { visits: 0 },
				}),
			)
			.get("/", (ctx) => text(`Visit ${++ctx.session.data.visits}`));
		const handle = createFetchHandler(app.createHandler());

		const first = await handle(new Request("http://localhost/"));
		expect(await first.text()).toBe("Visit 1");

		const kept = first.headers
			.getSetCookie()
			.map((line) => line.split(";")[0])
			.join("; ");
		const second = await handle(
			new Request("http://localhost/", { headers: { cookie: kept } }),
		);
		expect(await second.text()).toBe("Visit 2");
	});
});

describe("time", () => {
	afterEach(() => vi.useRealTimers());

	it("is the test runner's to move", async () => {
		vi.useFakeTimers();
		const app = bartok()
			.use(timeout(5_000))
			.get("/slow", () => new Promise<never>(() => {}));
		const handle = createFetchHandler(app.createHandler());

		const answer = Promise.resolve(
			handle(new Request("http://localhost/slow")),
		);
		await vi.advanceTimersByTimeAsync(5_000);
		expect((await answer).status).toBe(503);
	});
});

describe("a server, for what only one shows", () => {
	it("listens on a port that the system chose", async () => {
		// The address of the client is one thing that a `Request` does not say.
		const app = bartok().get("/", (ctx) =>
			text(String(ctx.request.remoteAddress)),
		);
		await using server = serve(app, {
			port: 0,
			hostname: "127.0.0.1",
			silent: true,
			gracefulShutdown: false,
		});
		await server.ready;

		const response = await fetch(`http://127.0.0.1:${server.address!.port}/`);
		expect(await response.text()).toBe("127.0.0.1");
	});
});
