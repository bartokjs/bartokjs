// The log of requests through pino: its logger is given as it is.
import { bartok, json, text } from "@bartokjs/bartok";
import { createFetchHandler } from "@bartokjs/bartok/fetch";
import {
	logUnhandledError,
	requestLog,
	type Logger,
} from "@bartokjs/bartok/log";
import { requestId } from "@bartokjs/bartok/request-id";
import { pino } from "pino";
import { expect, expectTypeOf, test } from "vitest";

// What pino wrote, a line of JSON for each call.
function recording() {
	const lines: Record<string, unknown>[] = [];
	const logger = pino(
		{ level: "debug" },
		{
			write: (line: string) =>
				void lines.push(JSON.parse(line) as Record<string, unknown>),
		},
	);
	return { logger, lines };
}

test("a logger of pino is a logger of Bartok's, as it is", () => {
	expectTypeOf(pino()).toExtend<Logger>();
});

test("the line of a request and the lines of a handler go through pino, with the ID", async () => {
	const { logger, lines } = recording();
	const app = bartok()
		.use(requestId({ from: "x-request-id" }))
		.use(requestLog({ logger }))
		.get("/notes/{id}", (ctx) => {
			ctx.log.debug({ note: ctx.params.id }, "read");
			ctx.log.child({ part: "store" }).info("asked");
			return json({ id: ctx.params.id });
		})
		.get("/throws", () => {
			throw new Error("boom");
		})
		.get("/", () => text("ok"));

	const handle = createFetchHandler(
		app.createHandler({ onUnhandledError: logUnhandledError(logger) }),
	);
	await handle(
		new Request("http://x/notes/7", { headers: { "x-request-id": "r-1" } }),
	);

	expect(lines).toEqual([
		expect.objectContaining({
			level: 20,
			requestId: "r-1",
			note: "7",
			msg: "read",
		}),
		expect.objectContaining({
			level: 30,
			requestId: "r-1",
			part: "store",
			msg: "asked",
		}),
		expect.objectContaining({
			level: 30,
			requestId: "r-1",
			method: "GET",
			path: "/notes/7",
			route: "/notes/{id}",
			status: 200,
			msg: "request",
		}),
	]);

	// What is thrown is written by pino's own serializer for `err`.
	lines.length = 0;
	await handle(
		new Request("http://x/throws", { headers: { "x-request-id": "r-2" } }),
	);
	expect(lines).toEqual([
		expect.objectContaining({
			level: 50,
			requestId: "r-2",
			msg: "unhandled error",
			err: expect.objectContaining({ type: "Error", message: "boom" }),
		}),
		expect.objectContaining({ level: 50, requestId: "r-2", status: 500 }),
	]);
});
