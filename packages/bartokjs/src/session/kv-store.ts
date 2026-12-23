import type { Awaitable } from "../composer.ts";
import type { BaseContext } from "../request.ts";
import type { SessionSerializationOptions } from "./cookie-stores.ts";
import type { SessionStore } from "./session.ts";

/**
 * The part of a key-value store that `KvSessionStore` uses. A Cloudflare
 * Workers KV namespace implements it as it is.
 */
export interface KvNamespace {
	get(key: string): Awaitable<string | null>;
	put(
		key: string,
		value: string,
		options: { expirationTtl: number },
	): Awaitable<unknown>;
	delete(key: string): Awaitable<unknown>;
}

export interface KvSessionStoreOptions<Ctx extends BaseContext = BaseContext> {
	/**
	 * Returns the namespace for the request. On Cloudflare Workers, the
	 * namespace is a binding, which is available on each request.
	 */
	getStore(ctx: Ctx): Awaitable<KvNamespace>;
	/** @default A random UUID after `session:` */
	generateId?(): Awaitable<string>;
	/**
	 * Returns whether an ID belongs to this store. Other IDs are not looked
	 * up, so that a client cannot request other keys of the namespace.
	 * @default Whether it starts with `session:`
	 */
	validateId?(id: string): Awaitable<boolean>;
	serialization?: SessionSerializationOptions;
}

/**
 * Keeps sessions in a key-value store with the interface of Cloudflare
 * Workers KV, under the ID in the cookie.
 *
 * KV keeps a key for at least 60 seconds, so a session with a shorter
 * `maxAge` is kept for 60 seconds.
 *
 * The type parameter is the context that `getStore` reads, when it
 * requires more than every request has. `session()` then requires that
 * context from the app:
 *
 * ```ts
 * new KvSessionStore<BaseContext & { env: Env }>({
 * 	getStore: (ctx) => ctx.env.SESSIONS,
 * });
 * ```
 */
export class KvSessionStore<
	Ctx extends BaseContext = BaseContext,
> implements SessionStore<Ctx> {
	readonly #getStore: (ctx: Ctx) => Awaitable<KvNamespace>;
	readonly #generateId: () => Awaitable<string>;
	readonly #validateId: (id: string) => Awaitable<boolean>;
	readonly #stringify: (data: unknown) => string;
	readonly #parse: (text: string) => unknown;

	constructor(options: KvSessionStoreOptions<Ctx>) {
		this.#getStore = options.getStore;
		this.#generateId =
			options.generateId ?? (() => "session:" + crypto.randomUUID());
		this.#validateId =
			options.validateId ?? ((id) => id.startsWith("session:"));
		this.#stringify = options.serialization?.stringify ?? JSON.stringify;
		this.#parse = options.serialization?.parse ?? JSON.parse;
	}

	async load(id: string, ctx: Ctx): Promise<unknown> {
		if (!(await this.#validateId(id))) return null;

		const store = await this.#getStore(ctx);
		const value = await store.get(id);

		return value === null ? null : this.#parse(value);
	}

	async save(
		id: string | null,
		data: unknown,
		maxAge: number,
		ctx: Ctx,
	): Promise<string> {
		if (id === null || !(await this.#validateId(id))) {
			id = await this.#generateId();
		}

		const store = await this.#getStore(ctx);
		await store.put(id, this.#stringify(data), {
			expirationTtl: Math.max(Math.ceil(maxAge / 1000), 60),
		});

		return id;
	}

	async destroy(id: string, ctx: Ctx): Promise<void> {
		if (!(await this.#validateId(id))) return;

		const store = await this.#getStore(ctx);
		await store.delete(id);
	}
}
