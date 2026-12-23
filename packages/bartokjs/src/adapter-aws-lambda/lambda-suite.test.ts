// What every adapter is tested with, through a stand-in for a function
// URL that runs in a process of its own: once with the handler that
// answers with a response that is whole, and once with the one that
// streams.
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
	describeFetchAdapter,
	type FetchAdapterHelpers,
} from "../adapter-fetch/suite.ts";

const fixture = fileURLToPath(new URL("fixture.ts", import.meta.url));

function more(streaming: boolean) {
	return ({ origin, seen }: FetchAdapterHelpers): void => {
		describe("what only AWS Lambda has", () => {
			test("its adapter has the event and what came beside it, and the cookies are a header", async () => {
				const response = await fetch(`${origin()}/adapter?x=1`, {
					headers: { cookie: "a=1; b=2" },
				});

				expect(await response.json()).toEqual({
					rawPath: "/adapter",
					requestId: "request-1",
					stream: streaming,
					same: true,
					cookie: "a=1; b=2",
				});
			});

			test(
				streaming
					? "what waitUntil() was given does not hold the response back, and is waited for"
					: "what waitUntil() was given holds the response back",
				async () => {
					await seen();
					const started = Date.now();
					const response = await fetch(`${origin()}/waits`);
					expect(await response.text()).toBe("answered");
					const took = Date.now() - started;

					if (streaming) {
						// The response is here, and the work is not done.
						expect((await seen()).reported).toEqual([]);
					} else {
						expect(took).toBeGreaterThanOrEqual(140);
					}

					// Until the work has said so, and not after some time.
					let reported = (await seen()).reported;
					for (let asked = 0; asked < 300 && reported.length === 0; asked++) {
						await new Promise((resolve) => setTimeout(resolve, 10));
						reported = (await seen()).reported;
					}
					expect(reported).toEqual(["the work is done"]);
				},
			);
		});
	};
}

describeFetchAdapter({
	title: "on AWS Lambda, with a response that is whole",
	adapter: "aws-lambda",
	command: "node",
	args: [fixture, "buffered"],
	scheme: "https",
	// The stand-in answers these by itself, and the function is not invoked.
	refuses: ["an absolute target", "bytes above ASCII in the path"],
	buffersResponses: true,
	noRequestOfItsOwn: true,
	noAbort: true,
	more: more(false),
});

describeFetchAdapter({
	title: "on AWS Lambda, with a response that is streamed",
	adapter: "aws-lambda",
	command: "node",
	args: [fixture, "streaming"],
	scheme: "https",
	refuses: ["an absolute target", "bytes above ASCII in the path"],
	noRequestOfItsOwn: true,
	noAbort: true,
	more: more(true),
});
