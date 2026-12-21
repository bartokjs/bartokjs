import type { Awaitable } from "../composer.ts";
import type { Cookie, CookieAttributes } from "../cookie.ts";
import { chain, type Chain } from "../http.ts";
import type { BaseContext } from "../request.ts";

/** What a route after {@link session} has as `ctx.session`. */
export interface Session<Data> {
	/**
	 * What the session keeps. It can be changed in place or replaced, and is
	 * saved after the handler when it is no longer what it was.
	 */
	data: Data;
	/** Whether the session was made for this request: nothing was kept. */
	readonly isFresh: boolean;
	/**
	 * Has the session saved under a new id, and what the old one kept
	 * forgotten. To be called when what the session may do changes, as
	 * when a user logs in, so that an id that somebody else knew is worth
	 * nothing.
	 */
	regenerate(): void;
	/** Has the session forgotten, and its cookie deleted. */
	destroy(): void;
}

/**
 * Where sessions are kept. A store that keeps the data somewhere else gives
 * out an id for it; one that keeps it in the cookie gives the data itself,
 * written as a string, in place of an id.
 */
// `Ctx` is what the store needs of the context: one that takes what it
// keeps the sessions in from there (a binding of a worker) says so, and
// `session()` then needs it of the app.
export interface SessionStore<Ctx extends BaseContext = BaseContext> {
	/** What was saved under `id`, or `null` when there is nothing, or no longer. */
	load(id: string, ctx: Ctx): Awaitable<unknown>;
	/**
	 * Saves `data` for `maxAge` milliseconds, under `id`, or under a new id
	 * when `id` is `null`. Gives the id that it is under.
	 */
	save(
		id: string | null,
		data: unknown,
		maxAge: number,
		ctx: Ctx,
	): Awaitable<string>;
	/** Forgets what is under `id`. */
	destroy(id: string, ctx: Ctx): Awaitable<void>;
}

export interface SessionOptions<Data, Ctx extends BaseContext = BaseContext> {
	/** Where the sessions are kept. */
	store: SessionStore<Ctx>;
	/**
	 * What a session has when it is made, or a function that gives it. An
	 * object is copied one level deep for each session; give a function for
	 * what has objects in it.
	 */
	defaultData: Data | ((ctx: BaseContext) => Awaitable<Data>);
	/**
	 * For how many seconds a session is kept after it was last saved, in the
	 * store and by the browser.
	 * @default 300
	 */
	maxAge?: number;
	/**
	 * The name of the session's cookie.
	 * @default "session"
	 */
	cookieName?: string;
	/** Attributes of the session's cookie, over those of the jar. */
	cookieAttributes?: Omit<CookieAttributes, "maxAge" | "expires">;
	/**
	 * Says what the data is, so that it can be seen whether it has changed:
	 * the session is saved when this gives something else after the handler
	 * than before it.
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
 * Gives the routes after it `ctx.session`: data that is kept between the
 * requests of one client, in a store, and found again by a cookie. It needs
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
 * The session is loaded before the handler and saved after it, when its
 * data is no longer what it was. A session that nothing was put in is not
 * saved, and sets no cookie.
 *
 * The type of the data is that of `defaultData`, or the type parameter. It
 * is a claim: what a store gives back is not checked against it.
 *
 * A store that needs something of the context says so in its type
 * (`new KvSessionStore<BaseContext & { env: Env }>(...)`), and the session
 * then needs it where it is used.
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
