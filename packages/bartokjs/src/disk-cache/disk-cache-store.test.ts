import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	utimes,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import { createNodeListener } from "../adapter-node/node-listener.ts";
import { cache } from "../cache/response-cache.ts";
import type { CachedResponse, CacheEntry } from "../cache/store.ts";
import { bartok } from "../http.ts";
import { BartokResponse, FILE, type FileBody } from "../response.ts";
import {
	diskCacheStore,
	type DiskCacheStoreOptions,
} from "./disk-cache-store.ts";

const made: string[] = [];

afterAll(async () => {
	for (const directory of made) {
		await rm(directory, { recursive: true, force: true });
	}
});

afterEach(() => {
	vi.useRealTimers();
});

// A store in a directory of its own.
async function fresh(options: Partial<DiskCacheStoreOptions> = {}) {
	const directory = join(
		await mkdtemp(join(tmpdir(), "bartok-disk-cache-")),
		"cache",
	);
	made.push(join(directory, ".."));
	return { directory, store: diskCacheStore({ directory, ...options }) };
}

const HOUR = 60 * 60 * 1000;
const IMAGE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255, 1, 128]);

const entryOf = (
	body: CachedResponse["body"],
	more: Partial<CachedResponse> = {},
): CacheEntry<CachedResponse> => ({
	value: {
		status: 200,
		statusText: "",
		headers: [["content-type", "image/png"]],
		body,
		...more,
	},
	expiry: Date.now() + HOUR,
	delta: 12,
});

async function bytesOf(body: CachedResponse["body"]): Promise<Uint8Array> {
	const chunks: Uint8Array[] = [];
	for await (const chunk of body as AsyncIterable<Uint8Array>) {
		chunks.push(chunk);
	}
	return new Uint8Array(Buffer.concat(chunks));
}

// Every file under a directory, by its path from there.
async function filesIn(directory: string): Promise<string[]> {
	const names = await readdir(directory, {
		recursive: true,
		withFileTypes: true,
	});
	return names
		.filter((entry) => entry.isFile())
		.map((entry) =>
			join(entry.parentPath, entry.name).slice(directory.length + 1),
		)
		.sort();
}

const sleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("a response in the disk store", () => {
	test("comes back as it was stored, with a body that is a file", async () => {
		const { store, directory } = await fresh();
		const entry = entryOf(IMAGE);

		expect(await store.getItem("/images/a.png?w=640")).toBeUndefined();
		await store.setItem("/images/a.png?w=640", entry, HOUR);

		const found = (await store.getItem("/images/a.png?w=640"))!;
		expect(found.expiry).toBe(entry.expiry);
		expect(found.delta).toBe(12);
		expect(found.value.status).toBe(200);
		expect(found.value.statusText).toBe("");
		expect(found.value.headers).toEqual([
			["content-type", "image/png"],
			["content-length", "8"],
		]);

		// A file of the directory, which is the body and nothing else.
		const source = (found.value.body as FileBody)[FILE];
		expect(source).toEqual({
			path: source.path,
			start: 0,
			end: 7,
			whole: true,
		});
		expect(source.path.startsWith(directory)).toBe(true);
		expect(new Uint8Array(await readFile(source.path))).toEqual(IMAGE);
		// And what reads it as a stream reads the same.
		expect(await bytesOf(found.value.body)).toEqual(IMAGE);

		// Two files for it, in a directory of two characters.
		const files = await filesIn(directory);
		expect(files).toHaveLength(2);
		expect(files[0]).toMatch(/^[0-9a-f]{2}[\\/][0-9a-f]{62}\.[0-9a-f]{16}$/);
		expect(files[1]).toMatch(/^[0-9a-f]{2}[\\/][0-9a-f]{62}\.json$/);
	});

	test("a body that is text is stored as its bytes, and one that is none or empty has no file", async () => {
		const { store, directory } = await fresh();

		await store.setItem("text", entryOf("héllo"), HOUR);
		const text = (await store.getItem("text"))!;
		expect(new TextDecoder().decode(await bytesOf(text.value.body))).toBe(
			"héllo",
		);
		expect(text.value.headers.at(-1)).toEqual(["content-length", "6"]);

		await store.setItem("none", entryOf(null, { status: 204 }), HOUR);
		await store.setItem("empty", entryOf(""), HOUR);
		await store.setItem("no bytes", entryOf(new Uint8Array()), HOUR);
		for (const key of ["none", "empty", "no bytes"]) {
			const found = (await store.getItem(key))!;
			expect(found.value.body).toBeNull();
			expect(found.value.headers.at(-1)).toEqual(["content-length", "0"]);
		}
		expect((await store.getItem("none"))!.value.status).toBe(204);

		// One body, and four files that say what a response is.
		expect(await filesIn(directory)).toHaveLength(5);
	});

	test("the length that the response said is left as it is", async () => {
		const { store } = await fresh();
		const headers: [string, string][] = [
			["content-length", "8"],
			["etag", 'W/"8-abc"'],
		];

		await store.setItem("a", entryOf(IMAGE, { headers }), HOUR);
		expect((await store.getItem("a"))!.value.headers).toEqual(headers);
	});

	test.each([
		"",
		"/a/../../etc/passwd",
		"/images/a.png\naccept:image/avif",
		"a b\0c",
		"ñ/日本語?q=😀",
		"x".repeat(5000),
	])("the key %j is a key like any other", async (key) => {
		const { store, directory } = await fresh();

		await store.setItem(key, entryOf(IMAGE), HOUR);
		expect(await bytesOf((await store.getItem(key))!.value.body)).toEqual(
			IMAGE,
		);
		expect(await store.getItem(key + "x")).toBeUndefined();
		for (const file of await filesIn(directory)) {
			expect(file).toMatch(/^[0-9a-f]{2}[\\/][0-9a-f]{62}\.[0-9a-f.json]+$/);
		}
	});

	test("is not given when its time is up, and is not stored for no time", async () => {
		const { store, directory } = await fresh();
		vi.useFakeTimers({ toFake: ["Date"] });

		await store.setItem("a", entryOf(IMAGE), 1000);
		vi.setSystemTime(Date.now() + 999);
		expect(await store.getItem("a")).toBeDefined();
		vi.setSystemTime(Date.now() + 1);
		expect(await store.getItem("a")).toBeUndefined();
		// Its files stay for `sweep()`.
		expect(await filesIn(directory)).toHaveLength(2);

		await store.setItem("b", entryOf(IMAGE), HOUR);
		await store.setItem("b", entryOf(IMAGE), 0);
		expect(await store.getItem("b")).toBeUndefined();
		await store.setItem("c", entryOf(IMAGE), 0);
		expect(await store.getItem("c")).toBeUndefined();
	});

	test("is shared by the stores of a directory, as by two programs", async () => {
		const { store, directory } = await fresh();
		const other = diskCacheStore({ directory });

		await store.setItem("a", entryOf(IMAGE), HOUR);
		expect(await bytesOf((await other.getItem("a"))!.value.body)).toEqual(
			IMAGE,
		);

		await other.removeItem("a");
		expect(await store.getItem("a")).toBeUndefined();
	});

	test("with a body that is a stream is refused", async () => {
		const { store, directory } = await fresh();
		const stream = (async function* () {
			yield await Promise.resolve(IMAGE);
		})();

		await expect(store.setItem("a", entryOf(stream), HOUR)).rejects.toThrow(
			/diskCacheStore\(\) requires a response with a complete body/,
		);
		expect(await filesIn(directory).catch(() => [])).toEqual([]);
	});

	test("what is in the directory and is no response of the store is nothing", async () => {
		const { store, directory } = await fresh();
		await store.setItem("a", entryOf(IMAGE), HOUR);
		const [, header] = await filesIn(directory);

		await writeFile(join(directory, header!), "not JSON");
		expect(await store.getItem("a")).toBeUndefined();
		await writeFile(join(directory, header!), '{"key":"another"}');
		expect(await store.getItem("a")).toBeUndefined();
		await writeFile(join(directory, header!), "null");
		expect(await store.getItem("a")).toBeUndefined();

		// And it is stored again over it.
		await store.setItem("a", entryOf("again"), HOUR);
		expect(
			new TextDecoder().decode(
				await bytesOf((await store.getItem("a"))!.value.body),
			),
		).toBe("again");
	});
});

describe("a response that is replaced or removed", () => {
	test("has a new file for its body, and whoever was given the first is still sent the first", async () => {
		const { store, directory } = await fresh({ "~grace": 150 });

		await store.setItem("a", entryOf("the first"), HOUR);
		const first = (await store.getItem("a"))!;

		await store.setItem("a", entryOf("the second, which is longer"), HOUR);
		const second = (await store.getItem("a"))!;

		const paths = [first, second].map(
			(found) => (found.value.body as FileBody)[FILE].path,
		);
		expect(paths[0]).not.toBe(paths[1]);
		expect((first.value.body as FileBody)[FILE].end).toBe(8);
		expect(new TextDecoder().decode(await bytesOf(first.value.body))).toBe(
			"the first",
		);
		expect(new TextDecoder().decode(await bytesOf(second.value.body))).toBe(
			"the second, which is longer",
		);
		expect(await filesIn(directory)).toHaveLength(3);

		// The first is removed once nothing can be sending it.
		await vi.waitFor(
			async () => expect(await filesIn(directory)).toHaveLength(2),
			{ timeout: 3000, interval: 20 },
		);
		expect(new TextDecoder().decode(await bytesOf(second.value.body))).toBe(
			"the second, which is longer",
		);
	});

	test("removeItem() takes it away at once, and its body a while later", async () => {
		const { store, directory } = await fresh({ "~grace": 100 });

		await store.setItem("a", entryOf(IMAGE), HOUR);
		await store.setItem("b", entryOf(IMAGE), HOUR);
		const found = (await store.getItem("a"))!;

		await store.removeItem("a");
		await store.removeItem("nothing");
		expect(await store.getItem("a")).toBeUndefined();
		expect(await store.getItem("b")).toBeDefined();
		expect(await bytesOf(found.value.body)).toEqual(IMAGE);

		await vi.waitFor(
			async () => expect(await filesIn(directory)).toHaveLength(2),
			{ timeout: 3000, interval: 20 },
		);
	});
});

describe("sweep()", () => {
	test("of a directory that is not there removes nothing", async () => {
		const { store } = await fresh();
		expect(await store.sweep()).toBe(0);
	});

	test("removes the responses whose time is up, and no others", async () => {
		const { store, directory } = await fresh({ "~grace": 1000 });
		vi.useFakeTimers({ toFake: ["Date"] });

		await store.setItem("short", entryOf(IMAGE), 1000);
		await store.setItem("empty", entryOf(null), 1000);
		await store.setItem("long", entryOf(IMAGE), HOUR);
		expect(await store.sweep()).toBe(0);

		// Not given any more, and kept for whoever was given it.
		vi.setSystemTime(Date.now() + 1500);
		expect(await store.getItem("short")).toBeUndefined();
		expect(await store.sweep()).toBe(0);
		expect(await filesIn(directory)).toHaveLength(5);

		vi.setSystemTime(Date.now() + 500);
		expect(await store.sweep()).toBe(2);
		expect(await filesIn(directory)).toHaveLength(2);
		expect(await store.getItem("long")).toBeDefined();
		expect(await store.sweep()).toBe(0);
	});

	test("removes the files that a program left behind, when they are old, and nothing that is not the store's", async () => {
		const { store, directory } = await fresh({ "~grace": 1000 });
		await store.setItem("a", entryOf(IMAGE), HOUR);
		const [body] = await filesIn(directory);
		const folder = join(directory, body!.slice(0, 2));
		const name = body!.slice(3, 65);
		const old = new Date(Date.now() - 5000);

		// A body that nothing names, and a file that was being written.
		const orphan = join(folder, `${name}.${"0".repeat(16)}`);
		const partial = join(folder, `${name}.${"1".repeat(16)}.tmp`);
		const young = join(folder, `${name}.${"2".repeat(16)}`);
		// And what somebody else put there.
		const foreign = join(folder, "notes.txt");
		const elsewhere = join(directory, "readme.md");
		await mkdir(join(directory, "other"));
		for (const path of [orphan, partial, young, foreign, elsewhere]) {
			await writeFile(path, "x");
		}
		await writeFile(join(directory, "other", "file"), "x");
		for (const path of [orphan, partial, foreign, elsewhere]) {
			await utimes(path, old, old);
		}

		expect(await store.sweep()).toBe(0);

		const left = await filesIn(directory);
		expect(left).toHaveLength(6);
		expect(left).toContain(join(body!.slice(0, 2), "notes.txt"));
		expect(left).toContain("readme.md");
		expect(left).toContain(join("other", "file"));
		expect(left).toContain(young.slice(directory.length + 1));
		expect(await bytesOf((await store.getItem("a"))!.value.body)).toEqual(
			IMAGE,
		);
	});

	test("keeps the body of a response that went a moment ago, however old its file is", async () => {
		const { store, directory } = await fresh({ "~grace": 2000 });
		const keys = ["replaced", "removed", "over the size"];
		for (const key of keys) await store.setItem(key, entryOf(key), HOUR);

		// They have been there for an hour.
		const old = new Date(Date.now() - HOUR);
		for (const name of await filesIn(directory)) {
			await utimes(join(directory, name), old, old);
		}

		// Requests are given them, and have not opened the files yet.
		const found = [];
		for (const key of keys) found.push((await store.getItem(key))!);

		await store.setItem("replaced", entryOf("another"), HOUR);
		await store.removeItem("removed");
		// The sweeps of other programs, which know nothing of what this one
		// has yet to remove. The first takes away what is left.
		const limited = diskCacheStore({ directory, maxSize: 0, "~grace": 2000 });
		expect(await limited.sweep()).toBe(2);
		expect(await diskCacheStore({ directory, "~grace": 2000 }).sweep()).toBe(0);

		for (const key of keys) expect(await store.getItem(key)).toBeUndefined();
		for (const [index, key] of keys.entries()) {
			expect(
				new TextDecoder().decode(await bytesOf(found[index]!.value.body)),
			).toBe(key);
		}
	});

	test("with `maxSize`, removes the responses that were stored longest ago until the rest fits", async () => {
		const { store, directory } = await fresh({
			maxSize: 2500,
			"~grace": 50,
		});
		vi.useFakeTimers({ toFake: ["Date"] });
		const kilobyte = new Uint8Array(1000);

		for (const key of ["first", "second", "third", "fourth"]) {
			await store.setItem(key, entryOf(kilobyte), HOUR);
			vi.setSystemTime(Date.now() + 10);
		}
		// Stored again, so the youngest of them now.
		await store.setItem("first", entryOf(kilobyte), HOUR);

		expect(await store.sweep()).toBe(2);
		expect(await store.getItem("second")).toBeUndefined();
		expect(await store.getItem("third")).toBeUndefined();
		expect(await store.getItem("fourth")).toBeDefined();
		expect(await store.getItem("first")).toBeDefined();
		expect(await store.sweep()).toBe(0);

		vi.useRealTimers();
		await vi.waitFor(
			async () => expect(await filesIn(directory)).toHaveLength(4),
			{ timeout: 3000, interval: 20 },
		);
	});

	test("without `maxSize`, leaves everything whose time is not up", async () => {
		const { store } = await fresh();
		for (let i = 0; i < 20; i++) {
			await store.setItem(`key ${i}`, entryOf(new Uint8Array(10_000)), HOUR);
		}
		expect(await store.sweep()).toBe(0);
		expect(await store.getItem("key 0")).toBeDefined();
	});
});

describe("behind `cache()`", () => {
	let server: Server;
	let origin: string;
	let asked = 0;
	const reported: unknown[] = [];

	afterAll(() => {
		server?.close();
	});

	test("a response is made once, and then sent from the directory", async () => {
		const { store, directory } = await fresh();
		const onUnhandledError = (error: unknown) => reported.push(error);
		const app = bartok()
			.use(cache({ storage: store, ttl: 60 }))
			.get("/images/{name}", () => {
				asked++;
				return new BartokResponse(IMAGE, {
					headers: { "content-type": "image/png" },
				});
			});
		server = createServer(
			createNodeListener(app.createHandler({ onUnhandledError }), {
				onUnhandledError,
			}),
		);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

		const first = await fetch(`${origin}/images/a.png`);
		expect(new Uint8Array(await first.arrayBuffer())).toEqual(IMAGE);
		expect(first.headers.get("age")).toBeNull();
		// What is kept is written behind the response.
		await vi.waitFor(
			async () => expect(await filesIn(directory)).toHaveLength(2),
			{ timeout: 3000, interval: 10 },
		);

		const second = await fetch(`${origin}/images/a.png`);
		expect(second.status).toBe(200);
		expect(second.headers.get("content-type")).toBe("image/png");
		expect(second.headers.get("content-length")).toBe("8");
		expect(second.headers.get("age")).toMatch(/^[01]$/);
		expect(new Uint8Array(await second.arrayBuffer())).toEqual(IMAGE);
		expect(asked).toBe(1);

		// The body that is sent is the file: another one in its place is
		// what the next request gets.
		const [body] = await filesIn(directory);
		await writeFile(join(directory, body!), "ANOTHER!");
		expect(await (await fetch(`${origin}/images/a.png`)).text()).toBe(
			"ANOTHER!",
		);

		const tag = second.headers.get("etag")!;
		expect(tag).toMatch(/^W\//);
		const same = await fetch(`${origin}/images/a.png`, {
			headers: { "if-none-match": tag },
		});
		expect(same.status).toBe(304);
		expect(await same.text()).toBe("");

		const head = await fetch(`${origin}/images/a.png`, { method: "HEAD" });
		expect(head.status).toBe(200);
		expect(head.headers.get("content-length")).toBe("8");
		expect(await head.text()).toBe("");

		// A store that begins with the directory has the response too.
		const again = diskCacheStore({ directory });
		expect(await again.getItem("/images/a.png")).toBeDefined();
		expect(asked).toBe(1);
		expect(reported).toEqual([]);
		await sleep(0);
	});
});
