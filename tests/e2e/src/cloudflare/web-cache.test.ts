// `cache()` with the store of the Web Cache API in workerd, the runtime of
// Cloudflare Workers, through Miniflare: the cache is the platform's own
// there (`caches.default`, and one by name).
//
// workerd is the runtime and not the platform: what Cloudflare's edge does
// to a response that it keeps is not seen here.
import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

let child: ChildProcess;
let origin: string;

beforeAll(async () => {
	child = spawn(
		"node",
		[
			new URL("./runner.ts", import.meta.url).pathname,
			"cache-worker.ts",
			JSON.stringify({ kv: ["CACHE"] }),
		],
		{ stdio: ["pipe", "pipe", "inherit"] },
	);

	const port = await new Promise<number>((resolve, reject) => {
		child.stdout!.once("data", (chunk: Buffer) => {
			const found = /port (\d+)/.exec(chunk.toString());
			if (found) resolve(Number(found[1]));
			else reject(new Error(`Unexpected output: ${chunk.toString()}`));
		});
		child.once("exit", (code) => {
			reject(new Error(`The server stopped with code ${code}`));
		});
	});
	origin = `http://127.0.0.1:${port}`;
}, 30_000);

afterAll(async () => {
	if (child.exitCode !== null) return;
	const ended = new Promise((resolve) => child.once("exit", resolve));
	child.stdin!.end();
	await ended;
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const get = (path: string, init?: RequestInit) => fetch(origin + path, init);

// What is kept is written behind the response.
const kept = () => sleep(50);

async function seen(): Promise<{
	asked: Record<string, number>;
	reported: string[];
}> {
	return (await (await get("/seen")).json()) as never;
}

describe("the cache of the platform in workerd", () => {
	test.each(["text", "json", "generator", "stream"])(
		"keeps a response whose body is %s, and it is given again as it was",
		async (kind) => {
			const first = await get(`/default/${kind}`);
			expect(first.status).toBe(200);
			expect(first.headers.get("age")).toBeNull();
			const body = await first.text();
			await kept();

			const second = await get(`/default/${kind}`);
			expect(await second.text()).toBe(body);
			expect(second.headers.get("age")).toMatch(/^[01]$/);
			expect(second.headers.get("content-type")).toBe(
				first.headers.get("content-type"),
			);

			const { asked, reported } = await seen();
			expect(asked[`/default/${kind}`]).toBe(1);
			expect(reported).toEqual([]);
		},
	);

	test.each(["text", "json", "generator", "stream"])(
		"a request that has what is kept of %s gets a 304",
		async (kind) => {
			// Kept by the test above. Asked for as it is: Miniflare's worker
			// in front compresses what a client takes compressed.
			const whole = await get(`/default/${kind}`, {
				headers: { "accept-encoding": "identity" },
			});
			const tag = whole.headers.get("etag")!;
			await whole.text();
			// The tag of the route, or one that was made of the body.
			expect(tag).toMatch(kind === "text" ? /^"1"$/ : /^W\/"[0-9a-f]+-/);

			const same = await get(`/default/${kind}`, {
				headers: { "accept-encoding": "identity", "if-none-match": tag },
			});
			expect(same.status).toBe(304);
			expect(await same.text()).toBe("");
			expect(same.headers.get("etag")).toBe(tag);

			const { asked, reported } = await seen();
			expect(asked[`/default/${kind}`]).toBe(1);
			expect(reported).toEqual([]);
		},
	);

	test("the headers of a response are those that it had: what it said to a browser, and nothing of the platform's", async () => {
		// Kept by the test above. Asked for as it is: Miniflare's worker in
		// front compresses what a client takes compressed.
		const response = await get("/default/text", {
			headers: { "accept-encoding": "identity" },
		});
		const headers = Object.fromEntries(response.headers);
		delete headers.date;

		expect(headers).toEqual({
			age: expect.stringMatching(/^[01]$/),
			"cache-control": "public, max-age=0, must-revalidate",
			"content-length": "6",
			"content-type": "text/plain;charset=UTF-8",
			etag: '"1"',
			expires: "Thu, 01 Jan 1970 00:00:00 GMT",
			vary: "Accept-Language",
			"x-n": "1",
		});
	});

	test("keeps bytes, a response without a body, and a status that is not 200", async () => {
		for (const kind of ["bytes", "nothing", "missing"]) {
			await (await get(`/default/${kind}`)).arrayBuffer();
			await kept();
		}

		const bytes = await get("/default/bytes");
		expect(new Uint8Array(await bytes.arrayBuffer())).toEqual(
			new Uint8Array([0, 255, 1, 128]),
		);

		const nothing = await get("/default/nothing");
		expect(nothing.headers.get("x-empty")).toBe("yes");
		expect(await nothing.text()).toBe("");

		const missing = await get("/default/missing");
		expect(missing.status).toBe(404);
		expect(missing.statusText).toBe("Nowhere");
		expect(await missing.text()).toBe("missing 1");

		const { asked, reported } = await seen();
		expect(asked).toMatchObject({
			"/default/bytes": 1,
			"/default/nothing": 1,
			"/default/missing": 1,
		});
		expect(reported).toEqual([]);
	});

	test("a header of the request that the response depends on is a part of what it is kept under", async () => {
		const french = { headers: { "accept-language": "fr" } };

		// The one without the header is kept by now.
		expect((await get("/default/text", french)).headers.get("x-n")).toBe("2");
		await kept();
		expect((await get("/default/text", french)).headers.get("x-n")).toBe("2");
		expect((await get("/default/text")).headers.get("x-n")).toBe("1");
	});

	test("a `HEAD` is answered from what was kept, and its body is not read", async () => {
		const head = await get("/default/stream", { method: "HEAD" });

		expect(head.status).toBe(200);
		expect(head.headers.get("age")).toMatch(/^\d+$/);
		expect((await seen()).asked["/default/stream"]).toBe(1);
	});

	test("a cache by name keeps them as well, apart from the other", async () => {
		await (await get("/named/generator")).text();
		await kept();

		expect(await (await get("/named/generator")).text()).toBe("a generator 1");
		expect((await seen()).asked["/named/generator"]).toBe(1);

		// A response that depends on a header that its cache was not told
		// of is not kept.
		await get("/named/text");
		await kept();
		expect(await (await get("/named/text")).text()).toBe("text 2");
	});

	test("what is taken out is made again", async () => {
		await get("/named/json");
		await kept();
		await get("/remove/named/named/json", { method: "POST" });

		expect(await (await get("/named/json")).json()).toEqual({
			n: 2,
			text: "héllo",
		});
	});

	test("a response is made again when it is no longer fresh", async () => {
		const n = async () =>
			((await (await get("/short/json")).json()) as { n: number }).n;

		expect(await n()).toBe(1);
		await kept();
		expect(await n()).toBe(1);

		await sleep(1100);
		expect(await n()).toBe(2);
		expect((await seen()).reported).toEqual([]);
	});
});

describe("the store in a namespace of Workers KV in workerd", () => {
	async function inNamespace(): Promise<Record<string, number[]>> {
		return (await (await get("/kv-kept")).json()) as never;
	}

	test("keeps the body of a response as its bytes, and gives it again as it was", async () => {
		const first = await get("/kv/bytes");
		expect(new Uint8Array(await first.arrayBuffer())).toEqual(
			new Uint8Array([0, 255, 1, 128]),
		);
		await kept();

		const second = await get("/kv/bytes");
		expect(second.headers.get("age")).not.toBeNull();
		expect(new Uint8Array(await second.arrayBuffer())).toEqual(
			new Uint8Array([0, 255, 1, 128]),
		);

		// In the namespace: the byte that says so, JSON, and the body at
		// the end as it is.
		const [bytes = []] = Object.values(await inNamespace());
		expect(bytes[0]).toBe(1);
		expect(bytes.slice(-4)).toEqual([0, 255, 1, 128]);

		const { asked, reported } = await seen();
		expect(asked["/kv/bytes"]).toBe(1);
		expect(reported).toEqual([]);
	});

	test.each(["text", "json", "stream", "missing", "nothing"])(
		"keeps a response whose body is %s",
		async (kind) => {
			const first = await get(`/kv/${kind}`);
			const body = await first.text();
			await kept();

			const second = await get(`/kv/${kind}`);
			expect(second.status).toBe(first.status);
			expect(second.headers.get("content-type")).toBe(
				first.headers.get("content-type"),
			);
			expect(await second.text()).toBe(body);
			expect((await seen()).asked[`/kv/${kind}`]).toBe(1);
		},
	);

	test("a value of `computeCached()` that is bytes is kept as it is", async () => {
		expect(await (await get("/kv-value/made")).json()).toEqual([7, 0, 255]);
		await kept();
		expect(await (await get("/kv-value/made")).json()).toEqual([7, 0, 255]);

		expect((await inNamespace())["cache:made"]!.slice(-3)).toEqual([7, 0, 255]);
		expect((await seen()).reported).toEqual([]);
	});
});
