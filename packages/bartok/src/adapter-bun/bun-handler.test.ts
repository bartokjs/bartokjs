import { describe, expect, test } from "vitest";
import { describeFetchAdapter } from "../adapter-fetch/suite.ts";

describeFetchAdapter({
	title: "on Bun",
	adapter: "bun",
	command: "bun",
	args: [new URL("fixture.ts", import.meta.url).pathname],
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
				await new Promise((resolve) => setTimeout(resolve, 30));

				// Bun has answered by itself: what the handler says is not sent.
				expect(statusOf(answer)).toBe(413);
				expect(await seen()).toEqual({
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
