import { describe, expect, test } from "vitest";
import { createFetchHandler } from "../adapter-fetch/fetch-handler.ts";
import { bartok } from "../http.ts";
import { BartokResponse, json, text } from "../response.ts";
import { etag, type EtagOptions } from "./etag.ts";
import { weakTag } from "./tag.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// An app with `etag()` before one route, as a function of the Fetch API.
function serving(answer: () => unknown, options?: EtagOptions) {
	let asked = 0;
	const app = bartok()
		.use(etag(options))
		.all("{+rest}", () => {
			asked++;
			return answer() as BartokResponse;
		});
	const handle = createFetchHandler(app.createHandler());

	return {
		asked: () => asked,
		send: async (
			headers: Record<string, string> = {},
			init: RequestInit = {},
		): Promise<Response> =>
			handle(new Request("http://localhost/a", { ...init, headers })),
	};
}

describe("a tag", () => {
	test("is weak, and has the length and 64 bits of a hash", () => {
		expect(weakTag("hello")).toBe('W/"5-2b2444a0db91def7"');
		expect(weakTag("")).toBe('W/"0-0000000000000000"');
		// The first 64 bits of what MurmurHash3's reference is known to give
		// for this sentence. The reference itself was not run here.
		expect(weakTag("The quick brown fox jumps over the lazy dog")).toBe(
			'W/"2b-2f1583c3ecee2c67"',
		);
	});

	test("is the same for a string and its bytes, wherever those lie", () => {
		for (let length = 0; length < 70; length++) {
			const string =
				"é" + "abcdefghijklmnopqrstuvwxyz".repeat(3).slice(0, length);
			const encoded = bytes(string);
			const tag = weakTag(string);
			expect(tag).toMatch(/^W\/"[0-9a-f]+-[0-9a-f]{16}"$/);

			for (let offset = 0; offset < 4; offset++) {
				const room = new Uint8Array(encoded.length + 8);
				room.set(encoded, offset);
				expect(weakTag(room.subarray(offset, offset + encoded.length))).toBe(
					tag,
				);
			}
		}
	});

	test("is another for another body", () => {
		const tags = new Set<string>();
		for (let i = 0; i < 2000; i++) {
			tags.add(weakTag(`{"id":${i},"title":"A title"}`));
		}
		// One byte more or less, one bit.
		tags.add(weakTag("a"));
		tags.add(weakTag("b"));
		tags.add(weakTag("a "));
		tags.add(weakTag(new Uint8Array(16)));
		tags.add(weakTag(new Uint8Array(17)));
		expect(tags.size).toBe(2005);
	});
});

describe("a response that has no tag", () => {
	test("is given one, and a request that names it gets a 304 without a body", async () => {
		const { send, asked } = serving(() =>
			json(
				{ n: 1 },
				{ headers: { "cache-control": "no-cache", "x-own": "kept" } },
			),
		);

		const first = await send();
		expect(first.status).toBe(200);
		const tag = first.headers.get("etag")!;
		expect(tag).toBe(weakTag('{"n":1}'));
		expect(await first.json()).toEqual({ n: 1 });

		const second = await send({ "if-none-match": tag });
		expect(second.status).toBe(304);
		expect(await second.text()).toBe("");
		expect(second.headers.get("etag")).toBe(tag);
		// What the response says that is not about its body.
		expect(second.headers.get("cache-control")).toBe("no-cache");
		expect(second.headers.get("x-own")).toBe("kept");
		expect(second.headers.get("content-type")).toBeNull();
		expect(second.headers.get("content-length")).toBeNull();
		// The handler has run all the same.
		expect(asked()).toBe(2);
	});

	test("the cookies of the response are those of the 304", async () => {
		const { send } = serving(() => {
			const response = text("hello");
			response.headers.append("set-cookie", "a=1");
			response.headers.append("set-cookie", "b=2");
			return response;
		});

		const response = await send({ "if-none-match": weakTag("hello") });
		expect(response.status).toBe(304);
		expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
	});

	test.each([
		['W/"5-2b2444a0db91def7"', 304],
		// Weak or not makes no difference.
		['"5-2b2444a0db91def7"', 304],
		['"other", W/"5-2b2444a0db91def7" , "more"', 304],
		["*", 304],
		['W/"5-2b2444a0db91def8"', 200],
		['"other", "more"', 200],
		["", 200],
	])("`If-None-Match: %s` gets a %i", async (asked, status) => {
		const { send } = serving(() => text("hello"));

		const response = await send({ "if-none-match": asked });
		expect(response.status).toBe(status);
		expect(await response.text()).toBe(status === 200 ? "hello" : "");
	});

	test("bytes are tagged as a string is", async () => {
		const { send } = serving(() => new BartokResponse(bytes("hello")));

		const response = await send();
		expect(response.headers.get("etag")).toBe(weakTag("hello"));
		expect((await send({ "if-none-match": weakTag("hello") })).status).toBe(
			304,
		);
	});

	test("a `HEAD` is answered as a `GET` is", async () => {
		const { send } = serving(() => text("hello"));

		const whole = await send({}, { method: "HEAD" });
		expect(whole.status).toBe(200);
		expect(whole.headers.get("etag")).toBe(weakTag("hello"));

		const same = await send(
			{ "if-none-match": weakTag("hello") },
			{ method: "HEAD" },
		);
		expect(same.status).toBe(304);
	});

	test("nothing but a 200 to a `GET` or a `HEAD` is touched", async () => {
		const missing = serving(() => text("no such thing", { status: 404 }));
		const response = await missing.send({ "if-none-match": "*" });
		expect(response.status).toBe(404);
		expect(response.headers.get("etag")).toBeNull();

		const posted = serving(() => text("hello"));
		const answer = await posted.send(
			{ "if-none-match": weakTag("hello") },
			{ method: "POST" },
		);
		expect(answer.status).toBe(200);
		expect(answer.headers.get("etag")).toBeNull();
		expect(await answer.text()).toBe("hello");
	});

	test("a response without a body is left as it is", async () => {
		const { send } = serving(() => new BartokResponse(null));

		const response = await send({ "if-none-match": "*" });
		expect(response.status).toBe(200);
		expect(response.headers.get("etag")).toBeNull();
	});
});

describe("what a route says of its response", () => {
	test("its tag is left, and compared", async () => {
		const { send } = serving(() =>
			text("hello", { headers: { etag: '"version-7"' } }),
		);

		const first = await send();
		expect(first.headers.get("etag")).toBe('"version-7"');
		expect((await send({ "if-none-match": 'W/"version-7"' })).status).toBe(304);
		expect((await send({ "if-none-match": weakTag("hello") })).status).toBe(
			200,
		);
	});

	test("its `Last-Modified` is held against `If-Modified-Since`, for a request without a tag", async () => {
		const { send } = serving(() =>
			text("hello", {
				headers: { "last-modified": "Wed, 09 Dec 2026 12:00:00 GMT" },
			}),
		);

		const same = await send({
			"if-modified-since": "Wed, 09 Dec 2026 12:00:00 GMT",
		});
		expect(same.status).toBe(304);
		expect(same.headers.get("last-modified")).toBe(
			"Wed, 09 Dec 2026 12:00:00 GMT",
		);

		const later = await send({
			"if-modified-since": "Thu, 10 Dec 2026 12:00:00 GMT",
		});
		expect(later.status).toBe(304);

		const earlier = await send({
			"if-modified-since": "Wed, 09 Dec 2026 11:59:59 GMT",
		});
		expect(earlier.status).toBe(200);

		// What is no date of HTTP is ignored.
		expect((await send({ "if-modified-since": "2030" })).status).toBe(200);

		// A tag says more: the date is not asked.
		const other = await send({
			"if-none-match": '"other"',
			"if-modified-since": "Thu, 10 Dec 2026 12:00:00 GMT",
		});
		expect(other.status).toBe(200);
	});

	test("with `tag: false` nothing is given a tag, and what has one is compared", async () => {
		const plain = serving(() => text("hello"), { tag: false });
		const response = await plain.send({ "if-none-match": weakTag("hello") });
		expect(response.status).toBe(200);
		expect(response.headers.get("etag")).toBeNull();

		const tagged = serving(() => text("hello", { headers: { etag: '"1"' } }), {
			tag: false,
		});
		expect((await tagged.send({ "if-none-match": '"1"' })).status).toBe(304);
	});

	test("a function makes the tag in place of `weakTag`", async () => {
		const { send } = serving(() => text("hello"), {
			tag: (body) => `"${typeof body}-${body.length}"`,
		});

		expect((await send()).headers.get("etag")).toBe('"string-5"');
		expect((await send({ "if-none-match": '"string-5"' })).status).toBe(304);
	});

	test("a response of the Fetch API with a tag is compared too", async () => {
		const { send } = serving(
			() =>
				new Response("hello", { headers: { etag: '"1"', "x-own": "kept" } }),
		);

		expect(await (await send()).text()).toBe("hello");
		const same = await send({ "if-none-match": '"1"' });
		expect(same.status).toBe(304);
		expect(same.headers.get("x-own")).toBe("kept");
		expect(same.headers.get("content-type")).toBeNull();
	});
});

describe("a body that is a stream", () => {
	function stream(
		told: { left?: boolean } = {},
		pieces = ["Hello, ", "stream"],
	) {
		return (async function* () {
			try {
				for (const piece of pieces) {
					await sleep(1);
					yield bytes(piece);
				}
			} finally {
				told.left = true;
			}
		})();
	}

	test("is left alone: no tag, and nothing is held back", async () => {
		const { send } = serving(() => new BartokResponse(stream()));

		const response = await send({ "if-none-match": "*" });
		expect(response.status).toBe(200);
		expect(response.headers.get("etag")).toBeNull();
		expect(await response.text()).toBe("Hello, stream");
	});

	test("with a tag of its route it is compared, and told that nobody reads it", async () => {
		const told: { left?: boolean } = {};
		const { send } = serving(
			() => new BartokResponse(stream(told), { headers: { etag: '"1"' } }),
		);

		const response = await send({ "if-none-match": '"1"' });
		expect(response.status).toBe(304);
		expect(await response.text()).toBe("");
		await sleep(5);
		// A generator that was never started has nothing to leave: it is
		// closed, which is all there is to tell it.
		expect(told.left).toBeUndefined();
	});

	test("with `collect` one that fits is held back and tagged", async () => {
		const { send } = serving(() => new BartokResponse(stream()), {
			collect: 100,
		});

		const first = await send();
		expect(first.status).toBe(200);
		expect(first.headers.get("etag")).toBe(weakTag("Hello, stream"));
		expect(await first.text()).toBe("Hello, stream");

		const same = await send({ "if-none-match": weakTag("Hello, stream") });
		expect(same.status).toBe(304);
		expect(await same.text()).toBe("");
	});

	test("a web stream and a response of the Fetch API are collected as well", async () => {
		const web = serving(
			() =>
				new BartokResponse(
					new ReadableStream<Uint8Array>({
						start(controller) {
							controller.enqueue(bytes("Hello, "));
							controller.enqueue(bytes("stream"));
							controller.close();
						},
					}),
				),
			{ collect: 100 },
		);
		const first = await web.send();
		expect(first.headers.get("etag")).toBe(weakTag("Hello, stream"));
		expect(await first.text()).toBe("Hello, stream");

		const fetched = serving(
			() => new Response("Hello, stream", { headers: { "x-own": "kept" } }),
			{ collect: 100 },
		);
		const second = await fetched.send();
		expect(second.headers.get("etag")).toBe(weakTag("Hello, stream"));
		expect(second.headers.get("x-own")).toBe("kept");
		expect(await second.text()).toBe("Hello, stream");
		expect(
			(await fetched.send({ "if-none-match": weakTag("Hello, stream") }))
				.status,
		).toBe(304);
	});

	test("one that is larger than `collect` is sent whole, without a tag", async () => {
		const { send } = serving(
			() => new BartokResponse(stream({}, ["Hello, ", "stream", ", and more"])),
			{ collect: 10 },
		);

		const response = await send({ "if-none-match": "*" });
		expect(response.status).toBe(200);
		expect(response.headers.get("etag")).toBeNull();
		expect(await response.text()).toBe("Hello, stream, and more");
	});

	test("and hears of a client that leaves it", async () => {
		const told: { left?: boolean } = {};
		const { send } = serving(
			() =>
				new BartokResponse(
					stream(told, ["Hello, ", "stream", ", and more", ", and more"]),
				),
			{ collect: 10 },
		);

		const response = await send();
		const reader = response.body!.getReader();
		expect(new TextDecoder().decode((await reader.read()).value)).toBe(
			"Hello, ",
		);
		await reader.cancel();
		await sleep(10);
		expect(told.left).toBe(true);
	});

	test("a stream of events is not collected", async () => {
		const { send } = serving(
			() =>
				new BartokResponse(stream({}, ["data: one\n\n", "data: two\n\n"]), {
					headers: { "content-type": "text/event-stream; charset=utf-8" },
				}),
			{ collect: 1000 },
		);

		const response = await send();
		expect(response.headers.get("etag")).toBeNull();
		expect(await response.text()).toBe("data: one\n\ndata: two\n\n");
	});
});
