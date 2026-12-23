import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { describeFetchAdapter } from "../adapter-fetch/suite.ts";
import { chain } from "../http.ts";
import { BartokResponse, FILE } from "../response.ts";
import { createBunHandler, type BunServer } from "./bun-handler.ts";

// Bun's own ways are the adapter's to say. With a `Bun` that is made up
// here: that Bun itself sends a file so, and what it does with a stream
// that failed, is in the suite.
describe("what the adapter says of Bun for a response", () => {
	const server: BunServer = { requestIP: () => null, protocol: "http" };
	const encode = (value: string) => new TextEncoder().encode(value);

	test("a body that is a file is given to Bun as a file of Bun's, or a part of one", async () => {
		const asked: string[] = [];
		(globalThis as { Bun?: unknown }).Bun = {
			file(path: string) {
				asked.push(path);
				return new Blob(["the file of Bun"]);
			},
		};
		try {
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
			const ask = (path: string, method = "GET") =>
				createBunHandler(
					chain().createHandler(
						({ request }) =>
							new BartokResponse(
								request.path === "/part" ? body(4, 7) : body(),
							),
					),
				)(new Request(`http://example.com${path}`, { method }), server);

			expect(await (await ask("/whole")).text()).toBe("the file of Bun");
			expect(await (await ask("/part")).text()).toBe("file");
			expect(asked).toEqual(["/the/file", "/the/file"]);

			// Not for a HEAD.
			expect((await ask("/whole", "HEAD")).body).toBeNull();
			expect(asked).toHaveLength(2);
		} finally {
			delete (globalThis as { Bun?: unknown }).Bun;
		}
	});

	test("a stream whose body failed ends with no error, which Bun would print", async () => {
		const error = new Error("broke while streaming");
		const reported: unknown[] = [];
		const response = await createBunHandler(
			chain().createHandler(
				() =>
					new BartokResponse(
						(async function* () {
							yield encode("x");
							throw error;
						})(),
					),
			),
			{ onUnhandledError: (thrown) => void reported.push(thrown) },
		)(new Request("http://example.com/"), server);

		await expect(response.text()).rejects.toBeUndefined();
		expect(reported).toEqual([error]);
	});
});

describeFetchAdapter({
	title: "on Bun",
	adapter: "bun",
	command: "bun",
	args: [fileURLToPath(new URL("fixture.ts", import.meta.url))],
	more({ origin, raw, post, chunkedPost, statusOf, bodyOf, seen }) {
		describe("what only Bun has", () => {
			test("its adapter has Bun's server and Bun's request", async () => {
				const response = await fetch(`${origin()}/adapter`);

				expect(await response.json()).toEqual({
					url: `${origin()}/adapter`,
					protocol: "http",
					same: true,
				});
			});

			// Bun opens a file when it sends it, and answers by itself for
			// one that it cannot open: with what the `error` function of the
			// server gives, which the fixture has as `serve()` does.
			test.each([
				["whole", ""],
				["in part", "Range: bytes=1-3\r\n"],
			])(
				"a file that cannot be opened is answered by the server's error function (%s)",
				async (_name, range) => {
					const answer = await raw(
						`GET /vanished HTTP/1.1\r\nHost: example.com\r\n${range}Connection: close\r\n\r\n`,
					);

					expect(statusOf(answer)).toBe(500);
					expect(bodyOf(answer)).toBe("from the error function");
				},
			);

			// The server of the fixture lets through 64 KiB, and the adapter
			// is told so.
			test("a body in chunks over the server's limit is a 413, and no error is reported", async () => {
				await seen();
				const answer = await chunkedPost(
					"/large",
					JSON.stringify("x".repeat(100_000)),
				);
				await new Promise((resolve) => setTimeout(resolve, 30));

				expect(statusOf(answer)).toBe(413);
				expect((await seen()).reported).toEqual([]);
			});

			test("the read of such a body fails as one that is too large", async () => {
				await seen();
				const answer = await chunkedPost("/read", "x".repeat(100_000));

				// Bun has answered by itself: what the handler says is not sent.
				expect(statusOf(answer)).toBe(413);
				// The handler's read fails behind that answer: the app is asked
				// until it has said so, and not after some time.
				let said = await seen();
				for (let asked = 0; asked < 300 && said.log.length === 0; asked++) {
					await new Promise((resolve) => setTimeout(resolve, 10));
					said = await seen();
				}
				expect(said).toEqual({
					log: ["read failed: RangeError: Max size exceeded"],
					reported: [],
				});
			});

			test("a body with a length over the server's limit does not reach the handler", async () => {
				await seen();
				const response = await post("/read", "x".repeat(100_000));

				expect(response.status).toBe(413);
				expect((await seen()).log).toEqual([]);
			});
		});
	},
});
