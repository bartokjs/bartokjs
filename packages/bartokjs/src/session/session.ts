import type { Awaitable } from "../composer.ts";
import type { Cookie, CookieAttributes } from "../cookie.ts";
import { chain, type Chain } from "../http.ts";
import type { BaseContext } from "../request.ts";

/** The client's session, as `ctx.session` after {@link session}. */
export interface Session<Data> {
	/**
	 * The session's data. It can be changed in place or replaced, and is
	 * saved after the handler if it changed.
	 */
	data: Data;
	/**
	 * Whether the session was created for this request, because the store
	 * had no data for the client.
	 */
	readonly isFresh: boolean;
	/**
	 * Saves the session under a new ID, and deletes the data under the old
	 * one. Call it when the session's privileges change, such as when a user
	 * logs in, so that an ID that somebody else knew becomes worthless.
	 */
	regenerate(): void;
	/** Deletes the session and its cookie. */
	destroy(): void;
}

/**
 * A store of sessions. A store that keeps the data elsewhere returns an ID
 * for it. A store that keeps the data in the cookie returns the data
 * itself, serialized as a string, in place of an ID.
 */
// `Ctx` is what the store needs of the context: one that takes what it
// keeps the sessions in from there (a binding of a worker) says so, and
// `session()` then needs it of the app.
export interface SessionStore<Ctx extends BaseContext = BaseContext> {
	/**
	 * Returns the data saved under `id`, or `null` if there is none or it
	 * expired.
	 */
	load(id: string, ctx: Ctx): Awaitable<unknown>;
	/**
	 * Saves `data` for `maxAge` milliseconds under `id`, or under a new ID
	 * when `id` is `null`. Returns the ID that the data is saved under.
	 */
	save(
		id: string | null,
		data: unknown,
		maxAge: number,
		ctx: Ctx,
	): Awaitable<string>;
	/** Deletes the data under `id`. */
	destroy(id: string, ctx: Ctx): Awaitable<void>;
}

export interface SessionOptions<Data, Ctx extends BaseContext = BaseContext> {
	/** The store that keeps the sessions. */
	store: SessionStore<Ctx>;
	/**
	 * A new session's data, or a function that returns it. An object is
	 * copied one level deep for each session. Use a function for data that
	 * contains objects.
	 */
	defaultData: Data | ((ctx: BaseContext) => Awaitable<Data>);
	/**
	 * Seconds that a session is kept after it was last saved, in the store
	 * and by the browser.
	 * @default 300
	 */
	maxAge?: number;
	/**
	 * The name of the session's cookie.
	 * @default "session"
	 */
	cookieName?: string;
	/** Attributes of the session's cookie, which override the jar's. */
	cookieAttributes?: Omit<CookieAttributes, "maxAge" | "expires">;
	/**
	 * Hashes the data to detect a change. The session is saved when the
	 * hash after the handler differs from the hash before it.
	 * @default JSON.stringify
	 */
	hash?: (data: Data) => Awaitable<unknown>;
}

// What the hooks keep of a session beside what a handler sees.
class SessionState<Data> implements Session<Data> {
	data: Data;
	readonly isFresh: boolean;
	// What the client sent, when the store knew it.
	id: string | undefined;
	// What the client sent, when the store did not know it.
	stale: boolean;
	hashed: unknown;
	regenerated = false;
	destroyed = false;

	constructor(
		data: Data,
		isFresh: boolean,
		id: string | undefined,
		stale: boolean,
	) {
		this.data = data;
		this.isFresh = isFresh;
		this.id = id;
		this.stale = stale;
	}

	regenerate(): void {
		this.regenerated = true;
	}

	destroy(): void {
		this.destroyed = true;
	}
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
	typeof (value as { then?: unknown } | null)?.then === "function";

/**
 * Adds `ctx.session` to the routes after it: data that is kept between the
 * requests of one client, in a store, and identified by a cookie. Requires
 * `cookie()` before it.
 *
 * ```ts
 * const app = bartok()
 * 	.use(cookie())
 * 	.use(
 * 		session({
 * 			store: new SignedCookieStore(keys),
 * 			defaultData: { visits: 0 },
 * 			maxAge: 86400,
 * 		}),
 * 	)
 * 	.get("/", (ctx) => text(`Visit ${++ctx.session.data.visits}`));
 * ```
 *
 * The session is loaded before the handler, and saved after it if its data
 * changed. A session that nothing was written to is not saved, and sets no
 * cookie.
 *
 * The data's type is the type of `defaultData`, or the type parameter. The
 * type is a claim. The data that a store returns is not checked against it.
 *
 * A store that requires something of the context declares it in its type
 * (`new KvSessionStore<BaseContext & { env: Env }>(...)`), and `session()`
 * then requires that context where it is used.
 */
export function session<Data, Ctx extends BaseContext = BaseContext>(
	options: SessionOptions<Data, Ctx>,
): Chain<{ session: Session<Data> }, Ctx & { cookie: Cookie }> {
	const {
		defaultData,
		cookieName = "session",
		cookieAttributes,
		hash = JSON.stringify as (data: Data) => unknown,
	} = options;
	const maxAge = options.maxAge ?? 300;
	if (!Number.isInteger(maxAge) || maxAge <= 0) {
		throw new TypeError(
			`The maxAge of a session has to be a whole number of seconds above zero, not ${maxAge}`,
		);
	}

	// What the store needs beside this is asked of the app by the type that
	// is returned. In here the context is the one that is known.
	type Own = BaseContext & { cookie: Cookie };
	const store = options.store as SessionStore;

	// The session of a request, once what the store has under its id is
	// known. Stays synchronous unless the default or the hash is not.
	function make(
		ctx: Own,
		id: string | undefined,
		loaded: unknown,
	): Awaitable<SessionState<Data>> {
		const found = loaded !== null && loaded !== undefined;

		const data = found
			? (loaded as Data)
			: typeof defaultData === "function"
				? (defaultData as (ctx: BaseContext) => Awaitable<Data>)(ctx)
				: typeof defaultData === "object" && defaultData !== null
					? Array.isArray(defaultData)
						? ([...(defaultData as unknown[])] as Data)
						: { ...defaultData }
					: defaultData;

		return isThenable(data)
			? Promise.resolve(data).then((data) => hashed(id, found, data))
			: hashed(id, found, data);
	}

	function hashed(
		id: string | undefined,
		found: boolean,
		data: Data,
	): Awaitable<SessionState<Data>> {
		const state = new SessionState(
			data,
			!found,
			found ? id : undefined,
			!found && id !== undefined,
		);

		const before = hash(data);
		if (isThenable(before)) {
			return Promise.resolve(before).then((before) => {
				state.hashed = before;
				return state;
			});
		}

		state.hashed = before;
		return state;
	}

	async function save(ctx: Own, state: SessionState<Data>): Promise<void> {
		const id = await store.save(
			state.regenerated ? null : (state.id ?? null),
			state.data,
			maxAge * 1000,
			ctx,
		);
		ctx.cookie.set(cookieName, id, { ...cookieAttributes, maxAge });

		// What the old id kept must not be good any longer.
		if (state.regenerated && state.id !== undefined && state.id !== id) {
			await store.destroy(state.id, ctx);
		}
	}

	async function forget(ctx: Own, state: SessionState<Data>): Promise<void> {
		if (state.id !== undefined) await store.destroy(state.id, ctx);
		ctx.cookie.delete(cookieName, cookieAttributes);
	}

	const made: Chain<{ session: Session<Data> }, Own> = chain<Own>()
		.derive("session", (ctx): Awaitable<Session<Data>> => {
			const id = ctx.cookie.get(cookieName) ?? undefined;
			if (id === undefined) return make(ctx, undefined, null);

			const loaded = store.load(id, ctx);
			return isThenable(loaded)
				? Promise.resolve(loaded).then((loaded) => make(ctx, id, loaded))
				: make(ctx, id, loaded);
		})
		.afterSerialization((_response, ctx) => {
			const state = ctx.session as SessionState<Data>;

			if (state.destroyed) {
				// A cookie that the store did not know is taken back too.
				if (state.id === undefined && !state.stale) return;
				return forget(ctx, state).then(() => undefined);
			}

			// A session that was made by a function may not be the same the
			// next time, so it is saved though nothing changed it.
			if (
				state.regenerated ||
				(state.isFresh && typeof defaultData === "function")
			) {
				return save(ctx, state).then(() => undefined);
			}

			const after = hash(state.data);
			if (isThenable(after)) {
				return Promise.resolve(after).then((after) =>
					after === state.hashed ? undefined : save(ctx, state),
				);
			}

			if (after === state.hashed) return;
			return save(ctx, state).then(() => undefined);
		});

	return made as unknown as Chain<
		{ session: Session<Data> },
		Ctx & { cookie: Cookie }
	>;
}
