import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { describeFetchAdapter } from "../adapter-fetch/suite.ts";
import { chain } from "../http.ts";
import { RequestAbortedError } from "../request.ts";
import { BartokResponse, FILE, text } from "../response.ts";
import { createDenoHandler, type DenoServeInfo } from "./deno-handler.ts";

// Deno makes the signal of a request when it is first read, and one that is
// made after the client left is not aborted. The adapter leaves it alone
// unless told to read it for every request; that the flag is then right for
// a handler that looks late is in the suite, whose fixture tells it. Here is
// who reads the signal.
describe("the signal of a request", () => {
	const info: DenoServeInfo = {
		remoteAddr: { hostname: "127.0.0.1" },
		completed: Promise.resolve(),
	};

	function watched() {
		const request = new Request("http://example.com/");
		const signal = request.signal;
		const seen = { request, reads: 0 };
		Object.defineProperty(request, "signal", {
			get() {
				seen.reads++;
				return signal;
			},
		});
		return seen;
	}

	const quiet = chain().createHandler(() => text("x"));
	const asking = chain().createHandler(({ request }) =>
		text(String(request.aborted)),
	);

	test("is not read until the program reads it", async () => {
		const first = watched();
		const answer = await createDenoHandler(quiet)(first.request, info);
		expect(await answer.text()).toBe("x");
		expect(first.reads).toBe(0);

		const second = watched();
		const response = await createDenoHandler(asking)(second.request, info);
		expect(await response.text()).toBe("false");
		expect(second.reads).toBe(1);
	});

	// Deno prints a notice when a signal is first read, and a signal costs
	// a request about 6 µs.
	test("is not read for an error that nothing handled, unless the program read it", async () => {
		const throwing = chain().createHandler(() => {
			throw new Error("a bug");
		});
		const options = { onUnhandledError: () => {} };

		const first = watched();
		const answer = await createDenoHandler(throwing, options)(
			first.request,
			info,
		);
		expect(answer.status).toBe(500);
		expect(first.reads).toBe(0);

		// A read of the body that fails is known by itself.
		const failing = chain().createHandler(() => {
			throw new RequestAbortedError();
		});
		const second = watched();
		const response = await createDenoHandler(failing, options)(
			second.request,
			info,
		);
		expect(response.status).toBe(499);
		expect(second.reads).toBe(0);
	});

	test("is read for every request with `lazyAbort: false`", async () => {
		const seen = watched();
		const response = await createDenoHandler(quiet, { lazyAbort: false })(
			seen.request,
			info,
		);
		expect(await response.text()).toBe("x");
		expect(seen.reads).toBe(1);
	});
});

// Deno's own way to a file is the adapter's to say. With a `Deno` that is
// made up here: that a file is sent so by Deno itself is in the suite.
describe("a body that is a file", () => {
	const info: DenoServeInfo = {
		remoteAddr: { hostname: "127.0.0.1" },
		completed: Promise.resolve(),
	};
	const encode = (value: string) => new TextEncoder().encode(value);
	const body = (start?: number, end?: number) => ({
		[FILE]: {
			path: "/the/file",
			start: start ?? 0,
			end: end ?? 14,
			whole: start === undefined,
		},
		async *[Symbol.asyncIterator]() {
			yield encode("read as a stream");
		},
	});

	test("is opened when it is whole, and closed when no response is made", async () => {
		const opened: string[] = [];
		let closed = 0;
		(globalThis as { Deno?: unknown }).Deno = {
			openSync(path: string) {
				opened.push(path);
				return {
					readable: new Blob(["the file of Deno"]).stream(),
					close: () => closed++,
				};
			},
		};
		try {
			const ask = (path: string, method = "GET") =>
				createDenoHandler(
					chain().createHandler(({ request }) => {
						if (request.path === "/part") return new BartokResponse(body(4, 7));
						const response = new BartokResponse(body());
						if (request.path === "/refused") {
							response.headers.set("x-bad", "line\nbreak");
						}
						return response;
					}),
					{ onUnhandledError() {} },
				)(new Request(`http://example.com${path}`, { method }), info);

			const whole = await ask("/whole");
			expect(await whole.text()).toBe("the file of Deno");
			expect(opened).toEqual(["/the/file"]);

			// A part is read as a stream, and a HEAD opens nothing.
			const part = await ask("/part");
			expect(await part.text()).toBe("read as a stream");
			const head = await ask("/whole", "HEAD");
			expect(head.body).toBeNull();
			expect(opened).toHaveLength(1);
			expect(closed).toBe(0);

			// A header that the platform refuses: the file does not stay open.
			const refused = await ask("/refused");
			expect(refused.status).toBe(500);
			expect(opened).toHaveLength(2);
			expect(closed).toBe(1);
		} finally {
			delete (globalThis as { Deno?: unknown }).Deno;
		}
	});
});

describeFetchAdapter({
	title: "on Deno",
	adapter: "deno",
	command: "deno",
	args: ["run", "-A", fileURLToPath(new URL("fixture.ts", import.meta.url))],
	more({ origin, raw, chunkedPost, statusOf, bodyOf, seen }) {
		describe("what only Deno has", () => {
			// Deno has such a header in two forms, so it cannot be cut off
			// the URL.
			test.each([
				["before a slash", "\xc3\xa9/hello?"],
				["after a slash", "evil/hello?\xc3\xa9"],
				["that is a space", "example.com\xc2\xa0/hello?"],
				["that is no UTF-8", "\xe9/hello?"],
			])(
				"a Host header with a byte above ASCII %s is a 400",
				async (_name, host) => {
					const answer = await raw(
						`GET /request/a HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`,
					);

					expect(statusOf(answer)).toBe(400);
				},
			);

			test("its adapter has what Deno gave beside the request, and Deno's request", async () => {
				const response = await fetch(`${origin()}/adapter`);

				expect(await response.json()).toEqual({
					url: `${origin()}/adapter`,
					hostname: "127.0.0.1",
					same: true,
				});
			});

			test.each([
				["whole", ""],
				["in part", "Range: bytes=1-3\r\n"],
			])(
				"a file that cannot be opened is a bare 500, and is reported (%s)",
				async (_name, range) => {
					await seen();
					const answer = await raw(
						`GET /vanished HTTP/1.1\r\nHost: example.com\r\n${range}Connection: close\r\n\r\n`,
					);

					expect(statusOf(answer)).toBe(500);
					expect(bodyOf(answer)).toBe("");
					expect(answer.toLowerCase()).not.toContain("accept-ranges");
					const { reported } = await seen();
					expect(reported).toHaveLength(1);
					expect(reported[0]).toContain("nothing.txt");
				},
			);

			test("no limit of the platform: a read that takes more than the body has is not refused", async () => {
				await seen();
				const answer = await chunkedPost("/read", "x".repeat(100_000));

				expect(statusOf(answer)).toBe(200);
				expect(bodyOf(answer)).toContain('{"length":100000}');
				expect(await seen()).toEqual({ log: [], reported: [] });
			});
		});
	},
});
