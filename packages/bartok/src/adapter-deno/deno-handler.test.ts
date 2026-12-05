import { describe, expect, test } from "vitest";
import { describeFetchAdapter } from "../adapter-fetch/suite.ts";

describeFetchAdapter({
	title: "on Deno",
	adapter: "deno",
	command: "deno",
	args: ["run", "-A", new URL("fixture.ts", import.meta.url).pathname],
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
