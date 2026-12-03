import { describe, expect, test } from "vitest";
import { describeFetchAdapter } from "../adapter-fetch/suite.ts";

describeFetchAdapter({
	title: "on Deno",
	adapter: "deno",
	command: "deno",
	args: ["run", "-A", new URL("fixture.ts", import.meta.url).pathname],
	more({ origin, chunkedPost, statusOf, bodyOf, seen }) {
		describe("what only Deno has", () => {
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
