import type { CachedResponse, CacheEntry, CacheStore } from "./store.ts";

/**
 * What the store asks of a cache of the Web Cache API: the three methods,
 * given a URL.
 */
export interface WebCache {
	match(request: string): Promise<Response | undefined>;
	put(request: string, response: Response): Promise<unknown>;
	delete(request: string): Promise<unknown>;
}

interface WebCaches {
	// Cloudflare's own, beside the standard.
	default?: WebCache;
	open(name: string): Promise<WebCache>;
}

export interface WebCacheStoreOptions {
	/**
	 * The name of the cache, for `caches.open()`. Without it, the store is
	 * `caches.default` where there is one, which is on Cloudflare, and the
	 * cache named `"bartok"` elsewhere.
	 */
	name?: string;
	/**
	 * The cache itself, in place of one of `caches`: for where the platform
	 * gives it by another way.
	 */
	cache?: WebCache;
	/**
	 * What every key has before it, so that two caches of responses can be
	 * kept in one cache of the platform.
	 * @default ""
	 */
	prefix?: string;
}

// A response is kept under a URL. No request is made for this one: the
// name cannot be anybody's.
const ORIGIN = "https://cache.bartok.invalid/";

// What is kept beside the body. The headers of the response are kept under
// names of their own, so that the platform reads none of them as said to
// itself (`cache-control`, `vary`, `etag`, `expires`), and adds to none.
const HEADER = "x-bartok-h-";
const STATUS = "x-bartok-status";
const STATUS_TEXT = "x-bartok-status-text";
const EXPIRY = "x-bartok-expiry";
const DELTA = "x-bartok-delta";
const UNTIL = "x-bartok-until";

/**
 * Keeps the responses of `cache()` in a cache of the Web Cache API
 * (`caches`), where the platform has one: Cloudflare Workers, the functions
 * of Netlify, Deno. It keeps responses and nothing else, so it is no store
 * for `computeCached`.
 *
 * - **The platform says where and for how long.** On Cloudflare and on
 *   Netlify a cache is that of one data center or region, and so is what
 *   `removeItem` takes away. The platform is told for how long to keep a
 *   response and may drop it sooner. Deno does not drop what is too old:
 *   the store does when such a response is asked for, and what nobody asks
 *   for again stays, on a disk.
 * - **A response is kept as the platform keeps one**, body and all, so a
 *   body is not read into memory when it is found: it is given on as a
 *   stream.
 * - **What the platform refuses is not kept**, and the refusal is reported:
 *   a body that is too large for it, more writes than a function may make.
 */
export function webCacheStore(
	options: WebCacheStoreOptions = {},
): CacheStore<CacheEntry<CachedResponse>> {
	const { name, prefix = "" } = options;
	let cache: WebCache | Promise<WebCache> | undefined = options.cache;

	// Opened when it is first needed: a store is made where a module is
	// loaded, and some platforms let a cache be used only for a request.
	function open(): WebCache | Promise<WebCache> {
		if (cache) return cache;

		const caches = (globalThis as { caches?: WebCaches }).caches;
		if (!caches) {
			throw new TypeError(
				"`webCacheStore()` requires the Web Cache API, and the global `caches` is not defined here. Cloudflare Workers, Netlify, and Deno have it. Pass a `cache`, or use another store",
			);
		}

		if (name === undefined && caches.default) {
			return (cache = caches.default);
		}

		const opening = caches.open(name ?? "bartok");
		cache = opening;
		opening.then(
			(opened) => {
				cache = opened;
			},
			() => {
				// Asked again the next time.
				if (cache === opening) cache = undefined;
			},
		);

		return opening;
	}

	const urlOf = (key: string): string =>
		ORIGIN + encodeURIComponent(prefix + key);

	return {
		async getItem(key) {
			const url = urlOf(key);
			const cache = await open();
			const response = await cache.match(url);
			if (!response) return undefined;

			const given = response.headers;
			const status = Number(given.get(STATUS));
			const expiry = Number(given.get(EXPIRY));
			const until = Number(given.get(UNTIL));

			// Something else's, or one that the platform should have dropped.
			if (!status || !expiry || !(until > Date.now())) {
				void response.body?.cancel().catch(() => {});
				if (status && expiry) await cache.delete(url);
				return undefined;
			}

			const headers: [string, string][] = [];
			given.forEach((value, name) => {
				if (name.startsWith(HEADER)) {
					headers.push([name.slice(HEADER.length), value]);
				}
			});

			const statusText = given.get(STATUS_TEXT);
			const delta = given.get(DELTA);

			const entry: CacheEntry<CachedResponse> = {
				value: {
					status,
					statusText: statusText === null ? "" : decodeURIComponent(statusText),
					headers,
					body: response.body as AsyncIterable<Uint8Array> | null,
				},
				expiry,
			};
			if (delta !== null) entry.delta = Number(delta);

			return entry;
		},

		async setItem(key, entry, ttl) {
			const { value } = entry;
			const body = value.body;
			if (
				body !== null &&
				typeof body !== "string" &&
				!(body instanceof Uint8Array)
			) {
				throw new TypeError(
					"`webCacheStore()` cannot store a response whose body is a stream: `cache()` gives a store buffered responses",
				);
			}

			const headers = new Headers();
			for (const [name, text] of value.headers) {
				headers.append(HEADER + name, text);
			}

			// What the platform keeps is a 200 that may be kept by anyone, for
			// this long: what the response was and said is beside it.
			headers.set(
				"cache-control",
				`public, max-age=${Math.max(Math.ceil(ttl / 1000), 1)}`,
			);
			headers.set(STATUS, String(value.status));
			if (value.statusText) {
				headers.set(STATUS_TEXT, encodeURIComponent(value.statusText));
			}
			headers.set(EXPIRY, String(entry.expiry));
			headers.set(UNTIL, String(Date.now() + ttl));
			if (entry.delta !== undefined) headers.set(DELTA, String(entry.delta));

			const cache = await open();
			await cache.put(
				urlOf(key),
				new Response(body as string | Uint8Array<ArrayBuffer> | null, {
					headers,
				}),
			);
		},

		async removeItem(key) {
			const cache = await open();
			await cache.delete(urlOf(key));
		},
	};
}
