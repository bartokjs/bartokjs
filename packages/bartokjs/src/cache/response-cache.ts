import { DECLINED, type Awaitable, type WrapHooks } from "../composer.ts";
import {
	headersOfNotModified,
	httpDate,
	notModified,
	unchanged,
} from "../etag/conditional.ts";
import { weakTag } from "../etag/tag.ts";
import { parseHeaderList } from "../header-value.ts";
import { chain } from "../http.ts";
import type { BartokRequest, BaseContext } from "../request.ts";
import {
	BartokResponse,
	FILE,
	type SerializedResponse,
	type TypedResponse,
} from "../response.ts";
import { record } from "./record.ts";
import type { CachedResponse, CacheEntry, CacheStore } from "./store.ts";

type Entry = CacheEntry<CachedResponse>;

/** Information that `onResponse` receives about a response. */
export interface CacheInfo {
	/** Whether the response came from the cache. */
	hit: boolean;
	/** Whether the response is stale, and was served within `swr`. */
	stale: boolean;
}

export interface CacheOptions<Ctx extends BaseContext = BaseContext> {
	/**
	 * The store that keeps the responses, or a function that returns the
	 * store for a request, for a store that comes with the request, such as
	 * a worker's binding.
	 */
	storage:
		| CacheStore<CacheEntry<CachedResponse>>
		| ((ctx: Ctx) => Awaitable<CacheStore<CacheEntry<CachedResponse>>>);
	/** Seconds that a response is fresh. */
	ttl: number;
	/**
	 * Seconds after `ttl` during which a stale response is still served.
	 * The first request that finds it stale has a new response computed,
	 * after its own response. See `background`.
	 * @default 0
	 */
	swr?: number;
	/**
	 * Computes a response again shortly before it becomes stale, by a
	 * random draw at each request (see `computeCached()`). The request whose
	 * draw triggers it has the new response computed, after its own
	 * response. See `background`.
	 */
	xfetchBeta?: number;
	/**
	 * Refreshes a response in the background, so that nobody waits for it.
	 * The request that triggers the refresh (the first that finds the
	 * response stale within `swr`, or whose `xfetchBeta` draw picks it) is
	 * answered with the cached response, like every other request. The
	 * response that the rest of the chain then computes for it is cached,
	 * and not sent to anybody.
	 *
	 * With `false`, that request waits for the new response, and is
	 * answered with it. The cache is then a hook instead of a middleware,
	 * which costs a request that passes through it a little less. The cache
	 * is also a hook when there is neither `swr` nor `xfetchBeta`, because
	 * nothing is refreshed.
	 * @default true
	 */
	background?: boolean;
	/**
	 * Returns the key that a response is cached under.
	 * @default The request's path and query string.
	 */
	key?: (ctx: Ctx) => string;
	/**
	 * Request headers that a response depends on, such as
	 * `"accept-language"`. Their values become part of the key. A response
	 * whose `Vary` names a header that is not in this list is not cached.
	 *
	 * `"accept-encoding"` is for a `compress()` after the cache, whose
	 * compressed responses are then cached. The key has the codings that
	 * the header accepts among `zstd`, `br`, `gzip` and `deflate`, and not
	 * the header as it arrived, so two spellings of one choice share an
	 * entry. A response with any other `Content-Encoding` is not cached.
	 */
	vary?: readonly string[];
	/**
	 * Returns whether a response is cached, in place of the check for the
	 * status 200. The responses that are never cached stay uncached (see
	 * `cache()`).
	 */
	shouldCache?: (response: SerializedResponse, ctx: Ctx) => boolean;
	/**
	 * Maximum size of a cached response's body, in bytes (for a string, in
	 * characters). For a streamed body, up to this many bytes are held in
	 * memory while it is sent.
	 * @default 1048576 (1 MiB)
	 */
	maxSize?: number;
	/**
	 * Whether concurrent requests for an entry that is not cached wait for
	 * the request that is computing it, instead of each computing it.
	 * @default true
	 */
	coalesce?: boolean;
	/**
	 * Whether a request that already has the cached response is answered
	 * with a 304, which has no body. A response with the status 200 is
	 * cached with an `ETag` computed from its body (`weakTag()`), unless it
	 * already has one. The request's `If-None-Match` is compared with that
	 * tag, or its `If-Modified-Since` with the response's `Last-Modified`.
	 *
	 * A function computes the tag in place of `weakTag()`, and returns the
	 * header's value, including its quotes. With `false`, no tag is
	 * computed, and no request is checked, not even against a tag that a
	 * route set.
	 * @default true
	 */
	etag?: boolean | ((body: string | Uint8Array) => string);
	/**
	 * Called with every response that passes through the cache, and whether
	 * it came from the cache, to add a header that reports it, or to count.
	 * It can change the response or return another one. Its changes apply
	 * to this request only, and are not cached. When a 304 replaces the
	 * response (`etag`), `onResponse` receives the 304.
	 */
	onResponse?: (
		response: SerializedResponse,
		info: CacheInfo,
		ctx: Ctx,
	) => Awaitable<SerializedResponse | void>;
}

// For how long a body that is a stream is waited for. One that is neither
// read to its end nor told that it will not be would otherwise hold what
// waits for it for good: the requests for the same thing, and a server
// that closes.
const RECORDING_LIMIT = 30_000;

// As in `computeCached`.
const XFETCH_PADDING_FACTOR = 5;

/**
 * Caches the responses of the routes after it, and serves them from the
 * cache:
 *
 * ```ts
 * const app = bartok()
 * 	.use(cache({ storage: memoryCacheStore(), ttl: 60, swr: 600 }))
 * 	.get("/books/{id}", (ctx) => json(db.book(ctx.params.id)));
 * ```
 *
 * **The hooks before `cache()` in the chain run for every request. The
 * hooks and the handler after it do not run for a request that is answered
 * from the cache.** So an authentication check belongs before it, and the
 * key must include everything that makes a response differ from one client
 * to the next.
 *
 * Cached responses:
 *
 * - Responses to `GET`. A `HEAD` request is answered from the entry that a
 *   `GET` stored, and stores nothing itself. Every other method passes
 *   through untouched.
 * - Responses with the status 200, or those that `shouldCache` accepts.
 *   Never a partial response (206) or a 304.
 * - Never a response that sets a cookie, or a response whose
 *   `Cache-Control` has `no-store` or `private`.
 * - Never a response whose `Vary` names a header that is not in `vary`.
 * - Never a file, or a body that is larger than `maxSize`.
 *
 * A streamed body is cached while it is sent. The client reads the body,
 * and the cache keeps a copy of the chunks that the client reads. Nothing
 * is cached when the client disconnects before the end.
 *
 * A store that fails does not fail a request. If a read fails, the cache
 * treats the entry as missing. Both a failed read and a failed write are
 * reported.
 *
 * A request that already has the cached response gets a 304 instead (see
 * `etag`). This only applies to cached responses. `etag()` does the same
 * for the responses of routes that have no cache.
 *
 * `storage.removeItem(key)` removes a response before it expires.
 */
export function cache<Ctx extends BaseContext = BaseContext>(
	options: CacheOptions<Ctx>,
) {
	const {
		storage,
		xfetchBeta,
		shouldCache,
		onResponse,
		key: keyOf,
		coalesce = true,
		maxSize = 1024 * 1024,
	} = options;
	const ttl = options.ttl * 1000;
	const swr = (options.swr ?? 0) * 1000;
	const varied = (options.vary ?? []).map((name) => name.toLowerCase());
	const encoded = varied.includes("accept-encoding");
	const tagOf =
		options.etag === false
			? undefined
			: typeof options.etag === "function"
				? options.etag
				: weakTag;

	if (!(ttl > 0) || !(swr >= 0)) {
		throw new TypeError(
			`Invalid cache times: ttl must be a number of seconds above 0, and swr a number of seconds from 0. Got ttl ${options.ttl} and swr ${options.swr}`,
		);
	}

	// Whether a response is made again behind an answer: only where one is
	// ever made again while another can be given.
	const background = (options.background ?? true) && (swr > 0 || !!xfetchBeta);

	// The responses that are being made, by what they will be kept under.
	// Each resolves with what was kept, or with nothing.
	const inflight = new Map<string, Promise<Entry | undefined>>();

	function isDrawn(entry: Entry, now: number): boolean {
		return (
			!!xfetchBeta &&
			!!entry.delta &&
			now - entry.delta * xfetchBeta * Math.log(Math.random() || 1e-15) >=
				entry.expiry
		);
	}

	function isStorable(response: SerializedResponse, ctx: Ctx): boolean {
		const status = response.status;
		if (status === 206 || status === 304) return false;
		if (shouldCache ? !shouldCache(response, ctx) : status !== 200) {
			return false;
		}

		const headers = response.headers;
		if (headers.getSetCookie().length !== 0) return false;

		const control = headers.get("cache-control");
		if (
			control !== null &&
			/(?:^|,)\s*(?:no-store|private)\s*(?:=|,|$)/i.test(control)
		) {
			return false;
		}

		const vary = headers.get("vary");
		if (vary !== null) {
			for (const name of vary.split(",")) {
				const lower = name.trim().toLowerCase();
				// A `*` is among them for no option.
				if (lower !== "" && !varied.includes(lower)) return false;
			}
		}

		// Kept by the codings that a request accepts among these, so one
		// with another coding would be given to a request that does not
		// accept it.
		if (encoded) {
			const coding = headers.get("content-encoding");
			if (coding !== null && !CODINGS.includes(coding.trim().toLowerCase())) {
				return false;
			}
		}

		return true;
	}

	function keep(delta: number): number {
		return (
			ttl + swr + (xfetchBeta ? delta * xfetchBeta * XFETCH_PADDING_FACTOR : 0)
		);
	}

	async function put(
		store: CacheStore<Entry>,
		key: string,
		entry: Entry,
		request: BartokRequest,
	): Promise<void> {
		try {
			await store.setItem(key, entry, keep(entry.delta ?? 0));
		} catch (error) {
			request.reportError(error);
		}
	}

	async function after(
		response: SerializedResponse,
		hit: boolean,
		stale: boolean,
		ctx: Ctx,
	): Promise<SerializedResponse> {
		return (await onResponse!(response, { hit, stale }, ctx)) ?? response;
	}

	function answer(
		entry: Entry,
		stale: boolean,
		now: number,
		ctx: Ctx,
	): Awaitable<SerializedResponse> {
		const { value } = entry;
		const note = noted(value);
		let response: BartokResponse;

		// The request is asked what it has only where there is something
		// to hold it against.
		if (
			tagOf &&
			note.compared &&
			unchanged(ctx.request.headers, note.tag, note.modified)
		) {
			discard(value.body);
			response = new BartokResponse(null, {
				status: 304,
				headers: (note.lean ??= headersOfNotModified(value.headers)),
			});
		} else {
			response = new BartokResponse(value.body, {
				status: value.status,
				statusText: value.statusText,
				headers: value.headers,
			});
		}

		const made = note.made;
		if (!Number.isNaN(made)) {
			response.headers.set(
				"age",
				String(Math.max(0, Math.floor((now - made) / 1000))),
			);
		}

		return onResponse ? after(response, true, stale, ctx) : response;
	}

	// What a request is answered with, once it is known what the store has
	// for it: a response that was kept, or the hooks that keep the one
	// that is made. Nothing is waited for but another request that is
	// making the same thing, so a store that answers at once costs no turn
	// of the event loop.
	function decide(
		ctx: Ctx,
		head: boolean,
		store: CacheStore<Entry>,
		key: string,
		entry: Entry | null | undefined,
		started: number,
	): Awaitable<Answer | Behind> {
		// Whether nothing that can be given is there: only then is there
		// something to wait for.
		let cold = true;

		// What is under the key may be something else's, by a mistake with
		// the keys of a store that is shared.
		if (
			entry &&
			typeof entry.value?.status === "number" &&
			Array.isArray(entry.value.headers)
		) {
			const now = Date.now();
			const fresh = entry.expiry > now;

			if (fresh || entry.expiry + swr > now) {
				// One request has it made again, and waits for its own: the
				// first that finds it no longer fresh, or that draws the lot.
				// A `HEAD` cannot be that one.
				const pays =
					!head && !inflight.has(key) && (!fresh || isDrawn(entry, now));
				if (!pays) return answer(entry, !fresh, now, ctx);

				// Or does not wait either, and has it made behind its answer.
				if (background) {
					return {
						give: () => answer(entry, !fresh, now, ctx),
						drop: () => discard(entry.value.body),
						hooks: make(ctx, store, key, started),
					};
				}

				cold = false;
			}

			discard(entry.value.body);
		}

		if (cold && coalesce) {
			const pending = inflight.get(key);
			if (pending) {
				return pending.then((made) =>
					made
						? answer(made, false, Date.now(), ctx)
						: head
							? undefined
							: make(ctx, store, key, started),
				);
			}
		}

		// The answer to a `HEAD` has no body to keep.
		return head ? undefined : make(ctx, store, key, started);
	}

	// The hooks of a request whose response is made, and kept if it can be.
	function make(
		ctx: Ctx,
		store: CacheStore<Entry>,
		key: string,
		started: number,
	): Made {
		const { request } = ctx;

		// Not for one that has waited in vain and finds another at it: it
		// would wait again, and so would each of those that waited with it.
		let settle: ((entry: Entry | undefined) => void) | undefined;
		if (!inflight.has(key)) {
			let resolve!: (entry: Entry | undefined) => void;
			const promise = new Promise<Entry | undefined>((r) => {
				resolve = r;
			});

			inflight.set(key, promise);
			settle = (entry) => {
				if (inflight.get(key) === promise) inflight.delete(key);
				resolve(entry);
			};
		}

		return {
			// `behind` is for a response that nobody is sent: its body is read
			// here, and `onResponse` does not see it. The run does not say
			// it: only the middleware knows of such a one.
			afterSerialization(response, behind = false) {
				const finish = settle;
				settle = undefined;

				let entry: Entry | undefined;
				let recording = false;

				if (isStorable(response, ctx)) {
					const body = response.body;

					if (
						body === null ||
						typeof body === "string" ||
						body instanceof Uint8Array
					) {
						const size =
							body === null
								? 0
								: typeof body === "string"
									? body.length
									: body.byteLength;

						if (size <= maxSize) {
							// The tag is for this response too, and for its request
							// to be held against: not for one that nobody is sent.
							let same = false;
							if (tagOf && response.status === 200) {
								if (body !== null && !response.headers.has("etag")) {
									response.headers.set("etag", tagOf(body));
								}
								same = !behind && isUnchanged(response, request);
							}

							entry = {
								value: kept(response, body),
								expiry: Date.now() + ttl,
								delta: Date.now() - started,
							};
							request.waitUntil(put(store, key, entry, request));

							if (same) response = notModified(response);
						}
					} else if (!(FILE in body)) {
						// As the response is now: what is done to it later is
						// for this request.
						const value = kept(response, null);
						// A request that has what its route says this is gets
						// a 304, and then nobody reads the body but the cache.
						const same =
							!!tagOf &&
							!behind &&
							response.status === 200 &&
							isUnchanged(response, request);
						const recorded = behind || same ? undefined : record(body, maxSize);
						recording = true;

						request.waitUntil(
							(recorded
								? within(recorded.recorded)
								: whole(body, maxSize, request)
							).then((bytes) => {
								if (!bytes) {
									finish?.(undefined);
									return;
								}

								value.body = bytes;
								// The headers have gone to the client by now: the tag
								// is for those who are answered with what is kept.
								if (
									tagOf &&
									value.status === 200 &&
									!value.headers.some((header) => header[0] === "etag")
								) {
									value.headers.push(["etag", tagOf(bytes)]);
								}

								const entry: Entry = {
									value,
									expiry: Date.now() + ttl,
									delta: Date.now() - started,
								};
								finish?.(entry);
								return put(store, key, entry, request);
							}),
						);

						if (recorded) response = withBody(response, recorded.body);
						else if (same) response = notModified(response);
					}
				}

				if (!recording) {
					finish?.(entry);
					if (behind) discard(response.body);
				}

				return onResponse && !behind
					? after(response, false, false, ctx)
					: response;
			},

			// For a run that ended without a response: a route that declined,
			// a rewrite.
			onCleanup() {
				settle?.(undefined);
				settle = undefined;
			},
		};
	}

	function lookup(
		ctx: Ctx,
		head: boolean,
		store: CacheStore<Entry>,
	): Awaitable<Answer | Behind> {
		const { request } = ctx;
		const started = Date.now();

		let key = keyOf ? keyOf(ctx) : request.path + request.queryString;
		for (const name of varied) {
			const value = request.headers.get(name);
			key +=
				"\n" +
				name +
				":" +
				(name === "accept-encoding" ? codingsOf(value) : (value ?? ""));
		}

		// A store that cannot be read is taken to have nothing.
		let got: Awaitable<Entry | null | undefined>;
		try {
			got = store.getItem(key);
		} catch (error) {
			request.reportError(error);
			return decide(ctx, head, store, key, undefined, started);
		}

		if (!isThenable(got)) return decide(ctx, head, store, key, got, started);

		return got.then(
			(entry) => decide(ctx, head, store, key, entry, started),
			(error: unknown) => {
				request.reportError(error);
				return decide(ctx, head, store, key, undefined, started);
			},
		);
	}

	function find(ctx: Ctx, head: boolean): Awaitable<Answer | Behind> {
		if (typeof storage !== "function") return lookup(ctx, head, storage);

		const store = storage(ctx);
		return isThenable(store)
			? store.then((store) => lookup(ctx, head, store))
			: lookup(ctx, head, store);
	}

	if (!background) {
		return chain<Ctx>().wrap((ctx) => {
			const method = ctx.request.method;
			if (method !== "GET" && method !== "HEAD") return;

			// Nothing is made behind an answer here.
			return find(
				ctx as unknown as Ctx,
				method === "HEAD",
			) as Awaitable<Answer>;
		});
	}

	// What the hook above does, as a function around what follows: only
	// such a one can answer and let the rest run on.
	function around(
		ctx: Ctx,
		found: Answer | Behind,
		next: () => Awaitable<SerializedResponse>,
	): Awaitable<SerializedResponse> {
		if (found === undefined) return next();
		if ("status" in found) return found;

		const hooks = "hooks" in found ? found.hooks : found;
		let rest: Awaitable<SerializedResponse>;
		try {
			rest = next();
		} catch (error) {
			hooks.onCleanup();
			throw error;
		}

		// What did not wait for anything is there already: it is the answer,
		// and newer than what was kept.
		if (!isThenable(rest)) {
			if ("hooks" in found) found.drop();
			return hooks.afterSerialization(rest);
		}

		if (!("hooks" in found)) {
			return rest.then(
				(response) => hooks.afterSerialization(response),
				(error: unknown) => {
					// A route that declined, among others.
					hooks.onCleanup();
					throw error;
				},
			);
		}

		// Behind the answer. The server is kept from closing until it is
		// done, and what goes wrong has nobody to go to but the report.
		const { request } = ctx;
		request.waitUntil(
			rest
				.then((response) => hooks.afterSerialization(response, true))
				.then(undefined, (error: unknown) => {
					hooks.onCleanup();
					// A route that declined has nothing to keep, and the client
					// has its answer.
					if (error !== DECLINED) request.reportError(error);
				}),
		);

		return found.give();
	}

	return chain<Ctx>().use((ctx, next) => {
		const method = ctx.request.method;
		if (method !== "GET" && method !== "HEAD") return next();

		const own = ctx as unknown as Ctx;
		const found = find(own, method === "HEAD");
		return isThenable(found)
			? found.then((found) => around(own, found, next))
			: around(own, found, next);
	});
}

// A response that was kept, for the request that has a new one made
// behind it, with the hooks that keep that one.
interface Behind {
	/** Returns the response from the cache. */
	give(): Awaitable<SerializedResponse>;
	/** Discards the cached body, which will not be sent after all. */
	drop(): void;
	hooks: Made;
}

// The bytes of a body that nobody else reads, or nothing for one that is
// larger than the limit, takes too long, or fails, which is reported.
async function whole(
	body: AsyncIterable<Uint8Array>,
	limit: number,
	request: BartokRequest,
): Promise<Uint8Array | undefined> {
	const chunks: Uint8Array[] = [];
	let size = 0;
	let late = false;

	const timer = setTimeout(() => {
		late = true;
		discard(body);
	}, RECORDING_LIMIT);
	// A process is not kept running for it.
	(timer as { unref?: () => void }).unref?.();

	try {
		// Leaving the loop tells the body that it will not be read on.
		for await (const chunk of body) {
			size += chunk.byteLength;
			if (size > limit || late) return undefined;
			chunks.push(chunk);
		}
	} catch (error) {
		if (!late) request.reportError(error);
		return undefined;
	} finally {
		clearTimeout(timer);
	}

	if (late) return undefined;

	const bytes = new Uint8Array(size);
	let at = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.byteLength;
	}

	return bytes;
}

// What the hook answers a request with.
type Answer = SerializedResponse | Made | void;

// The hooks of a request whose response is made: hooks of a `wrap`, of
// which the middleware calls the same two.
interface Made extends WrapHooks<TypedResponse, SerializedResponse> {
	afterSerialization(
		response: SerializedResponse,
		behind?: boolean,
	): Awaitable<SerializedResponse>;
	onCleanup(): void;
}

const isThenable = <T>(value: Awaitable<T>): value is Promise<T> =>
	typeof (value as { then?: unknown } | null | undefined)?.then === "function";

// A response as it is kept. The time is said when the response does not
// say it, so that an answer from the cache can say how old it is.
function kept(
	response: SerializedResponse,
	body: string | Uint8Array | null,
): CachedResponse {
	const headers: [string, string][] = [];
	let dated = false;

	response.headers.forEach((value, name) => {
		if (name === "age") return;
		if (name === "date") dated = true;
		headers.push([name, value]);
	});

	if (!dated) headers.push(["date", new Date().toUTCString()]);

	return {
		status: response.status,
		statusText: response.statusText,
		headers,
		body,
	};
}

// What the headers of a response that is kept say, for an answer. A store
// in memory gives the same object each time, and the headers are read once
// for it: reading them for each answer was most of what an answer cost.
interface Note {
	/** The time the response was created, from its `Date`, or `NaN`. */
	made: number;
	tag: string | undefined;
	/** The response's `Last-Modified`, in milliseconds. */
	modified: number | undefined;
	/** Whether a conditional request can be checked against the response. */
	compared: boolean;
	/** The headers of the 304 that replaces the response, once one was sent. */
	lean: [string, string][] | undefined;
}

const notes = new WeakMap<CachedResponse, Note>();

function noted(value: CachedResponse): Note {
	let note = notes.get(value);
	if (note === undefined) {
		let made = NaN;
		let tag: string | undefined;
		let modified: number | undefined;
		for (const [name, text] of value.headers) {
			if (name === "date") {
				made = Date.parse(text);
			} else if (name === "etag") {
				tag = text;
			} else if (name === "last-modified") {
				const time = httpDate(text);
				if (!Number.isNaN(time)) modified = time;
			}
		}

		note = {
			made,
			tag,
			modified,
			compared:
				value.status === 200 && (tag !== undefined || modified !== undefined),
			lean: undefined,
		};
		notes.set(value, note);
	}

	return note;
}

// Whether a request has a response already, by what the response says of
// itself. A response that says nothing is one that no request is asked
// about.
function isUnchanged(
	response: SerializedResponse,
	request: BartokRequest,
): boolean {
	const headers = response.headers;
	const tag = headers.get("etag") ?? undefined;
	const time = httpDate(headers.get("last-modified"));
	const modified = Number.isNaN(time) ? undefined : time;

	return (
		(tag !== undefined || modified !== undefined) &&
		unchanged(request.headers, tag, modified)
	);
}

// The response with another body. One of the Fetch API is made again: its
// body cannot be changed.
function withBody(
	response: SerializedResponse,
	body: AsyncIterable<Uint8Array>,
): SerializedResponse {
	if (response instanceof BartokResponse) {
		response.body = body;
		return response;
	}

	return new BartokResponse(body, {
		status: response.status,
		statusText: response.statusText,
		headers: response.headers.entries(),
	});
}

// Lets a body that a store gave know that it will not be read.
function discard(body: CachedResponse["body"]): void {
	if (body === null || typeof body === "string" || body instanceof Uint8Array) {
		return;
	}

	if (typeof ReadableStream === "function" && body instanceof ReadableStream) {
		body.cancel().catch(() => {});
		return;
	}

	const iterator = body as Partial<AsyncIterator<Uint8Array>>;
	if (typeof iterator.return === "function") {
		void Promise.resolve(iterator.return()).catch(() => {});
	}
}

// What a promise resolves to, or nothing when it takes too long.
function within<T>(promise: Promise<T | undefined>): Promise<T | undefined> {
	return new Promise((resolve) => {
		const timer = setTimeout(() => resolve(undefined), RECORDING_LIMIT);
		// A process is not kept running for it.
		(timer as { unref?: () => void }).unref?.();

		void promise.then((value) => {
			clearTimeout(timer);
			resolve(value);
		});
	});
}

// The codings that a cached response may have. A response is kept by which
// of them its request accepts, and not by the `Accept-Encoding` header as
// it arrived: the header has as many spellings as a client cares to send,
// each of which would be an entry.
const CODINGS = ["zstd", "br", "gzip", "deflate"];

const CODINGS_KEPT = 64;
const codings = new Map<string, string>();

// The codings among those that an `Accept-Encoding` header accepts, as a
// part of a key. How much it prefers one to another is left out: a request
// is given what another with the same codings was given, which it accepts.
function codingsOf(header: string | null): string {
	if (header === null) return "";

	let accepted = codings.get(header);
	if (accepted === undefined) {
		const qualities = new Map<string, number>();
		for (const item of parseHeaderList(header)) {
			const q = item.parameters.get("q");
			const quality = q === undefined ? 1 : Number(q);
			qualities.set(item.value, quality >= 0 && quality <= 1 ? quality : 0);
		}

		const others = qualities.get("*") ?? 0;
		accepted = CODINGS.filter(
			(coding) => (qualities.get(coding) ?? others) > 0,
		).join(",");

		if (codings.size < CODINGS_KEPT) codings.set(header, accepted);
	}

	return accepted;
}
