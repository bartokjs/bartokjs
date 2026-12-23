import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { describeFetchAdapter } from "../../bartokjs/src/adapter-fetch/suite.ts";

// What every adapter is tested with, on a server of uWebSockets.js that
// runs in a process of its own.
describeFetchAdapter({
	title: "on uWebSockets.js",
	adapter: "uwebsockets",
	command: "node",
	args: [
		"--import",
		new URL("fixture-hooks.mjs", import.meta.url).href,
		fileURLToPath(new URL("fixture.ts", import.meta.url)),
	],
	// The library answers these by itself, and the handler is not asked.
	refuses: [
		"an absolute target",
		"bytes above ASCII in the path",
		"a Host header that is no host",
	],
	noRequestOfItsOwn: true,
	more({ origin, raw, statusOf, seen }) {
		describe("what only uWebSockets.js has", () => {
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
					expect(answer).not.toMatch(/content-range|etag/i);
					expect((await seen()).reported).toEqual([
						expect.stringContaining("ENOENT"),
					]);
				},
			);

			test("its adapter has the library's request and response", async () => {
				const response = await fetch(`${origin()}/adapter`);

				expect(await response.json()).toEqual({ url: "/adapter", same: true });
			});
		});
	},
});
