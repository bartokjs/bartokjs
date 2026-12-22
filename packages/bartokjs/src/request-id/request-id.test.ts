import { describe, expect, expectTypeOf, it } from "vitest";
import { createFetchHandler } from "../adapter-fetch/index.ts";
import { bartok, fail, text } from "../index.ts";
import { requestId, type RequestIdOptions } from "./index.ts";

const UUID =
	/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function client(options?: RequestIdOptions) {
	const app = bartok()
		.use(requestId(options))
		.get("/", (ctx) => {
			expectTypeOf(ctx.requestId).toEqualTypeOf<string>();
			return text(ctx.requestId);
		})
		.get("/throws", () => {
			throw new Error("boom");
		})
		.get("/fails", (ctx) => fail(ctx, "notFound", 404));
	const handle = createFetchHandler(
		app.createHandler({ onUnhandledError: () => {} }),
	);
	return async (path = "/", headers: Record<string, string> = {}) => {
		const response = await handle(new Request("http://x" + path, { headers }));
		return { headers: response.headers, body: await response.text() };
	};
}

describe("an ID that is made up", () => {
	it("is a UUID, another for each request", async () => {
		const get = client();
		const first = (await get()).body;
		const second = (await get()).body;
		expect(first).toMatch(UUID);
		expect(second).toMatch(UUID);
		expect(second).not.toBe(first);
	});

	it("is what generate says, which is given the context", async () => {
		let n = 0;
		const get = client({
			generate: (ctx) => `${ctx.request.method}-${++n}`,
		});
		expect((await get()).body).toBe("GET-1");
		expect((await get()).body).toBe("GET-2");
	});

	it("is not looked for in a header that was not named", async () => {
		const get = client();
		expect((await get("/", { "x-request-id": "theirs" })).body).toMatch(UUID);
	});
});

describe("an ID that the request came with", () => {
	it("is used again, from the header that is named", async () => {
		const get = client({ from: "CF-Ray" });
		expect((await get("/", { "cf-ray": "8f2a1b3c4d5e6f70-IST" })).body).toBe(
			"8f2a1b3c4d5e6f70-IST",
		);
	});

	it("is made up where the request has none, or an empty one", async () => {
		const get = client({ from: "cf-ray" });
		expect((await get()).body).toMatch(UUID);
		expect((await get("/", { "cf-ray": "" })).body).toMatch(UUID);
	});

	it("is the first of a list that the request has", async () => {
		const get = client({ from: ["x-request-id", "cf-ray"] });
		expect((await get("/", { "cf-ray": "ray" })).body).toBe("ray");
		expect(
			(await get("/", { "cf-ray": "ray", "x-request-id": "id" })).body,
		).toBe("id");
	});

	it("is cut at 128 characters", async () => {
		const get = client({ from: "x-request-id" });
		const answer = await get("/", { "x-request-id": "a".repeat(500) });
		expect(answer.body).toBe("a".repeat(128));
	});

	it("is not taken with anything but visible ASCII in it", async () => {
		const get = client({ from: ["x-request-id", "cf-ray"] });
		for (const bad of ["two words", "tab\there", "café", '"q"\u007f']) {
			expect((await get("/", { "x-request-id": bad })).body).toMatch(UUID);
			// The next of the list is asked.
			expect(
				(await get("/", { "x-request-id": bad, "cf-ray": "ray" })).body,
			).toBe("ray");
		}
		// What trace headers have is taken.
		const trace = "Root=1-67891233-abcdef012345678912345678;Sampled=1";
		expect((await get("/", { "x-request-id": trace })).body).toBe(trace);
	});

	it("comes from a function, as it is, for what is in no header", async () => {
		const get = client({
			from: (ctx) => ctx.request.headers.get("x-from") ?? undefined,
		});
		expect((await get("/", { "x-from": "as it is" })).body).toBe("as it is");
		expect((await get()).body).toMatch(UUID);

		// On AWS Lambda, as the reference has it.
		requestId({
			from: (ctx) => {
				const adapter = ctx.request.adapter;
				return adapter.name === "aws-lambda"
					? adapter.context.awsRequestId
					: undefined;
			},
		});
	});
});

describe("the header of the response", () => {
	it("is not set unasked", async () => {
		const get = client({ from: "x-request-id" });
		const answer = await get("/", { "x-request-id": "id" });
		expect(answer.headers.get("x-request-id")).toBeNull();
	});

	it("is x-request-id when asked for, on every response of the routes", async () => {
		const get = client({ header: true });
		const ok = await get();
		expect(ok.headers.get("x-request-id")).toBe(ok.body);
		expect((await get("/throws")).headers.get("x-request-id")).toMatch(UUID);
		expect((await get("/fails")).headers.get("x-request-id")).toMatch(UUID);
	});

	it("has the name that was given", async () => {
		const get = client({ from: "cf-ray", header: "X-Trace" });
		const answer = await get("/", { "cf-ray": "ray" });
		expect(answer.headers.get("x-trace")).toBe("ray");
		expect(answer.headers.get("x-request-id")).toBeNull();
	});
});
