// A cache store in a directory, for responses: what is costly to make and
// large to keep, as an image in another size is. A response is two files.
// One says what the response is (its status, its headers, until when it
// is good), and the other is its body and nothing else, so that a response
// from the cache is a file that an adapter sends its own way.
//
// The body's file has a name that is used once. A request that was given
// an entry is sent that file some time later, by its path, and by then the
// entry may be another one: a body that took the place of the first under
// the same name would be sent with the headers of the first. So a new body
// is a new file, and the one before it stays for a while (`GRACE`) for the
// requests that still have its path.
import { createHash, randomBytes } from "node:crypto";
import {
	mkdir,
	open,
	readdir,
	readFile,
	rename,
	stat,
	unlink,
	utimes,
	writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { setTimeout as later } from "node:timers";
import type { CachedResponse, CacheEntry, CacheStore } from "../cache/store.ts";
import { FileStream } from "../static/file.ts";

/** Options of `diskCacheStore()`. */
export interface DiskCacheStoreOptions {
	/**
	 * The directory that holds the responses. It is created when the first
	 * response is stored, and is reserved for the store. Several programs can
	 * share it.
	 */
	directory: string;
	/**
	 * Maximum total size of the stored responses, in bytes, which `sweep()`
	 * enforces. Without it, `sweep()` only removes the responses whose time
	 * is up.
	 */
	maxSize?: number;
	/**
	 * Milliseconds that a body is kept after its response was replaced or
	 * removed, for the requests that are still being sent it.
	 * @default 60000
	 */
	"~grace"?: number;
}

/** A cache store in a directory, with methods beyond those that a cache calls. */
export interface DiskCacheStore extends CacheStore<CacheEntry<CachedResponse>> {
	removeItem(key: string): Promise<void>;
	/**
	 * Removes the responses whose time is up, and the files that a crashed
	 * program left behind. With `maxSize`, it then removes the responses
	 * that were stored longest ago, until the rest fits. Returns the number
	 * of responses that it removed.
	 */
	sweep(): Promise<number>;
}

// What the file beside a body says.
interface Header {
	key: string;
	/** Until when the store keeps the response, in milliseconds. */
	until: number;
	/** When it was stored. */
	written: number;
	expiry: number;
	delta?: number;
	status: number;
	statusText: string;
	headers: [name: string, value: string][];
	/** The end of the name of the body's file, or `null` for no body. */
	body: string | null;
	size: number;
}

const MINUTE = 60 * 1000;

// The files of the store: the two characters that a directory is named
// with, and the rest of a key's hash with what says which file it is.
const SHARD = /^[0-9a-f]{2}$/;
const HEADER = /^[0-9a-f]{62}\.json$/;
const OWN = /^[0-9a-f]{62}\.[0-9a-f]{16}(?:\.tmp)?$/;

const encoder = new TextEncoder();

/**
 * Creates a cache store in a directory on disk, for `cache()`. It keeps
 * responses across restarts, and is meant for responses that are costly to
 * compute and too large or too many for memory, such as resized images.
 *
 * ```ts
 * const images = diskCacheStore({
 * 	directory: "./.cache/images",
 * 	maxSize: 1024 * 1024 * 1024,
 * });
 * setInterval(() => void images.sweep(), 60 * 60 * 1000).unref();
 *
 * const app = bartok()
 * 	.use(cache({ storage: images, ttl: 30 * 24 * 60 * 60 }))
 * 	.get("/images/{name}", (ctx) => resized(ctx.params.name));
 * ```
 *
 * A response's body is a file of its own, and a response from the cache
 * has a body that is marked as that file, as the body of `file()` is. An
 * adapter sends it in the most efficient way that its runtime has, and the
 * body is not read into memory.
 *
 * **The store never removes anything by itself, except a response that is
 * replaced.** Call `sweep()` when the program starts, and periodically after
 * that. A response whose time is up is not returned, and its files stay
 * until `sweep()` removes them.
 *
 * It only stores responses, so it works with `cache()` and not with
 * `computeCached()`. It works on Node, Bun, and Deno.
 */
export function diskCacheStore(options: DiskCacheStoreOptions): DiskCacheStore {
	const directory = resolve(options.directory);
	const { maxSize } = options;
	const grace = options["~grace"] ?? MINUTE;

	// The directories that this program has made, or has seen.
	const made = new Set<string>();

	// The path of a key's files, without what says which of them.
	function pathOf(key: string): string {
		const hash = createHash("sha256").update(key).digest("hex");
		return join(directory, hash.slice(0, 2), hash.slice(2));
	}

	async function headerAt(path: string): Promise<Header | undefined> {
		const text = await readFile(path, "utf8").catch(nothingIfMissing);
		if (text === undefined) return undefined;

		try {
			const said = JSON.parse(text) as Partial<Header> | null;
			if (
				typeof said?.key === "string" &&
				typeof said.until === "number" &&
				Array.isArray(said.headers)
			) {
				return said as Header;
			}
		} catch {
			// Not a file of the store, then.
		}
		return undefined;
	}

	// Removes a body once the requests that have its path are sent. A
	// program that ends before that leaves the file to `sweep()`.
	function retire(path: string): void {
		later(() => void unlink(path).catch(() => {}), grace).unref();
	}

	// Makes a body's file young, before what names it goes. `sweep()` keeps
	// a body that nothing names while its file is young, and a file's age is
	// counted from its last change: the body of a response that was stored
	// an hour ago would be removed by the sweep of any program in the moment
	// after the response went, under the requests that still have its path.
	async function renew(path: string): Promise<void> {
		const now = new Date();
		await utimes(path, now, now).catch(() => {});
	}

	async function removeItem(key: string): Promise<void> {
		const path = pathOf(key);
		const said = await headerAt(path + ".json");
		if (said?.key !== key) return;

		if (said.body !== null) await renew(`${path}.${said.body}`);
		await unlinkIfThere(path + ".json");
		if (said.body !== null) retire(`${path}.${said.body}`);
	}

	return {
		async getItem(key) {
			const path = pathOf(key);
			const said = await headerAt(path + ".json");
			if (said?.key !== key || !(said.until > Date.now())) return undefined;

			return {
				value: {
					status: said.status,
					statusText: said.statusText,
					headers: said.headers,
					body:
						said.body === null
							? null
							: new FileStream(`${path}.${said.body}`, 0, said.size - 1, true),
				},
				expiry: said.expiry,
				delta: said.delta,
			};
		},

		async setItem(key, entry, ttl) {
			if (!(ttl > 0)) return removeItem(key);

			const { value } = entry;
			const content = value.body;
			if (
				content !== null &&
				typeof content !== "string" &&
				!(content instanceof Uint8Array)
			) {
				throw new TypeError(
					"diskCacheStore() requires a response with a complete body. `cache()` passes one. A streamed body is not supported",
				);
			}

			const bytes =
				typeof content === "string" ? encoder.encode(content) : content;
			const size = bytes?.length ?? 0;
			const now = Date.now();

			// A body that is a file is sent with the length that the headers
			// say, where the same bytes in memory would be counted.
			const headers = value.headers.some(([name]) => name === "content-length")
				? value.headers
				: [
						...value.headers,
						["content-length", String(size)] as [string, string],
					];

			const path = pathOf(key);
			const shard = dirname(path);
			if (!made.has(shard)) {
				await mkdir(shard, { recursive: true });
				made.add(shard);
			}

			const before = await headerAt(path + ".json");
			const id = randomBytes(8).toString("hex");
			const said: Header = {
				key,
				until: now + ttl,
				written: now,
				expiry: entry.expiry,
				delta: entry.delta,
				status: value.status,
				statusText: value.statusText,
				headers,
				body: size > 0 ? id : null,
				size,
			};

			// The body first, under a name that nothing knows yet, and then
			// what names it, whole or not at all.
			const temporary = `${path}.${id}.tmp`;
			try {
				if (bytes && size > 0) {
					// The body is on the disk before anything names it. After
					// a power loss the disk could otherwise have the name and
					// not the bytes, and the response would fail every time
					// until its time is up. What names it needs no such care:
					// one that is not whole is no response.
					const file = await open(`${path}.${id}`, "w");
					try {
						await file.writeFile(bytes);
						await file.sync();
					} finally {
						await file.close();
					}
				}
				await writeFile(temporary, JSON.stringify(said));
				if (before && before.body !== null) {
					await renew(`${path}.${before.body}`);
				}
				await rename(temporary, path + ".json");
			} catch (error) {
				await unlinkIfThere(`${path}.${id}`).catch(() => {});
				await unlinkIfThere(temporary).catch(() => {});
				// The directory was removed under a running program.
				if (codeOf(error) === "ENOENT") made.delete(shard);
				throw error;
			}

			if (before && before.body !== null) retire(`${path}.${before.body}`);
		},

		removeItem,

		async sweep() {
			const now = Date.now();
			let removed = 0;
			const kept: { path: string; said: Header }[] = [];

			const shards = (await readdir(directory).catch(nothingIfMissing)) ?? [];
			for (const shard of shards) {
				// What is not the store's own is left alone.
				if (!SHARD.test(shard)) continue;

				const folder = join(directory, shard);
				const names = (await readdir(folder).catch(nothingIfMissing)) ?? [];
				const bodies = new Set<string>();

				for (const name of names) {
					if (!HEADER.test(name)) continue;

					const path = join(folder, name.slice(0, -5));
					const said = await headerAt(path + ".json");
					// Another program may have been here first.
					if (!said) continue;

					if (said.body !== null)
						bodies.add(`${name.slice(0, -5)}.${said.body}`);
					// Nothing has been given it for as long as a body is kept
					// for those that were.
					if (said.until + grace <= now) {
						if (await unlinkIfThere(path + ".json")) removed++;
						if (said.body !== null) await unlinkIfThere(`${path}.${said.body}`);
					} else {
						kept.push({ path, said });
					}
				}

				// A body that nothing names: one that was replaced by a program
				// that ended before it removed it, or one that was being
				// written when its program died. A young one may be named in
				// a moment.
				for (const name of names) {
					if (!OWN.test(name) || bodies.has(name)) continue;

					const path = join(folder, name);
					const stats = await stat(path).catch(nothingIfMissing);
					if (stats && stats.mtimeMs + grace <= now) await unlinkIfThere(path);
				}
			}

			if (maxSize !== undefined) {
				let size = 0;
				for (const { said } of kept) size += said.size;

				kept.sort((a, b) => a.said.written - b.said.written);
				for (const { path, said } of kept) {
					if (size <= maxSize) break;

					if (said.body !== null) await renew(`${path}.${said.body}`);
					if (await unlinkIfThere(path + ".json")) removed++;
					if (said.body !== null) retire(`${path}.${said.body}`);
					size -= said.size;
				}
			}

			return removed;
		},
	};
}

function codeOf(error: unknown): unknown {
	return (error as { code?: unknown } | null)?.code;
}

function nothingIfMissing(error: unknown): undefined {
	if (codeOf(error) === "ENOENT") return undefined;
	throw error;
}

// Whether there was a file to remove.
async function unlinkIfThere(path: string): Promise<boolean> {
	try {
		await unlink(path);
		return true;
	} catch (error) {
		if (codeOf(error) === "ENOENT") return false;
		throw error;
	}
}
