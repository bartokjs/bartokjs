// What every adapter is tested with, through a stand-in for Azure
// Functions that runs in a process of its own: once with responses that
// are sent whole, and once with HTTP streams.
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
	describeFetchAdapter,
	type FetchAdapterHelpers,
} from "../adapter-fetch/suite.ts";

const fixture = fileURLToPath(new URL("fixture.ts", import.meta.url));

function more(streaming: boolean) {
	return ({ origin, seen }: FetchAdapterHelpers): void => {
		describe("what only Azure Functions has", () => {
			test("its adapter has Azure's request and the invocation's context, and no signal", async () => {
				const response = await fetch(`${origin()}/adapter/a%20b?x=1`);
				const said = (await response.json()) as { invocationId: string };

				expect(said).toEqual({
					url: `${origin()}/adapter/a%20b?x=1`,
					params: { path: "adapter/a b" },
					invocationId: expect.stringMatching(/^invocation-\d+$/),
					same: true,
					signal: true,
					aborted: false,
				});

				if (streaming) {
					expect(response.headers.get("x-ms-invocation-id")).toBe(
						said.invocationId,
					);
				}
			});

			test("one cookie stays the header that it is", async () => {
				const response = await fetch(`${origin()}/cookies/1`);

				expect(response.headers.getSetCookie()).toEqual([
					"session=a%20b; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=60",
				]);
			});

			test("several cookies all arrive, written by Azure", async () => {
				const response = await fetch(`${origin()}/cookies/3`);
				expect(await response.text()).toBe("cookies");

				// Each value was decoded for Azure, which encodes it, and what
				// Azure has no property for is gone.
				expect(response.headers.getSetCookie()).toEqual([
					"session=a%20b; Max-Age=60; Path=/; HttpOnly; Secure; SameSite=Lax",
					"plain=a%2Bb%2Fc%3D%3D; Domain=example.com; Expires=Fri, 02 Jan 1970 00:00:00 GMT",
					"chips=1; Path=/; Secure; SameSite=None",
				]);
			});

			test("what waitUntil() was given does not hold the response back, and goes on", async () => {
				await seen();
				const response = await fetch(`${origin()}/waits`);
				expect(await response.text()).toBe("answered");

				// The response is here, and the work is not done.
				expect((await seen()).reported).toEqual([]);

				let reported = (await seen()).reported;
				for (let asked = 0; asked < 300 && reported.length === 0; asked++) {
					await new Promise((resolve) => setTimeout(resolve, 10));
					reported = (await seen()).reported;
				}
				expect(reported).toEqual(["the work is done"]);
			});
		});
	};
}

// The stand-in answers these by itself, as the host does, and the function
// is not invoked.
const REFUSED = [
	"an absolute target",
	"bytes above ASCII in the path",
	"a Host header that is no host",
] as const;

describeFetchAdapter({
	title: "on Azure Functions, with a response that is whole",
	adapter: "azure-functions",
	command: "node",
	args: [fixture, "whole"],
	refuses: REFUSED,
	endsABrokenBody: true,
	keepsConnections: true,
	noAddress: true,
	noRequestOfItsOwn: true,
	noAbort: true,
	more: more(false),
});

describeFetchAdapter({
	title: "on Azure Functions, with HTTP streams",
	adapter: "azure-functions",
	command: "node",
	args: [fixture, "streaming"],
	refuses: REFUSED,
	endsABrokenBody: true,
	keepsConnections: true,
	noAddress: true,
	noRequestOfItsOwn: true,
	noAbort: true,
	more: more(true),
});
