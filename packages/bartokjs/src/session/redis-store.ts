import type { Awaitable } from "../composer.ts";
import type { BaseContext } from "../request.ts";
import type { SessionSerializationOptions } from "./cookie-stores.ts";
import type { SessionStore } from "./session.ts";

/**
 * What the store needs of a client for Redis or Valkey: `get`, `del`, and
 * a way to set a value for a number of seconds, which the clients spell in
 * two ways. `ioredis` and `iovalkey` have `setex`, and `redis` (node-redis,
 * version 4 and later) has `setEx`. Either will do.
 */
export type RedisClient = {
	get(key: string): PromiseLike<string | null>;
	del(key: string): PromiseLike<unknown>;
} & (
	| { setex(key: string, seconds: number, value: string): PromiseLike<unknown> }
	| { setEx(key: string, seconds: number, value: string): PromiseLike<unknown> }
);

export interface RedisSessionStoreOptions {
	/** Gives the client, which is to be connected. */
	getClient(ctx: BaseContext): Awaitable<RedisClient>;
	/** @default A random UUID after `session:` */
	generateId?(): Awaitable<string>;
	/**
	 * Whether an id is one of this store's. One that is not is not looked
	 * up, so that a client cannot ask for other keys of the database.
	 * @default Whether it starts with `session:`
	 */
	validateId?(id: string): Awaitable<boolean>;
	serialization?: SessionSerializationOptions;
}

/**
 * Keeps sessions in Redis or Valkey, under the id that the cookie has, each
 * with the time after which the database forgets it.
 */
export class RedisSessionStore implements SessionStore {
	readonly #getClient: (ctx: BaseContext) => Awaitable<RedisClient>;
	readonly #generateId: () => Awaitable<string>;
	readonly #validateId: (id: string) => Awaitable<boolean>;
	readonly #stringify: (data: unknown) => string;
	readonly #parse: (text: string) => unknown;

	constructor(options: RedisSessionStoreOptions) {
		this.#getClient = options.getClient;
		this.#generateId =
			options.generateId ?? (() => "session:" + crypto.randomUUID());
		this.#validateId =
			options.validateId ?? ((id) => id.startsWith("session:"));
		this.#stringify = options.serialization?.stringify ?? JSON.stringify;
		this.#parse = options.serialization?.parse ?? JSON.parse;
	}

	async load(id: string, ctx: BaseContext): Promise<unknown> {
		if (!(await this.#validateId(id))) return null;

		const client = await this.#getClient(ctx);
		const value = await client.get(id);

		return value === null ? null : this.#parse(value);
	}

	async save(
		id: string | null,
		data: unknown,
		maxAge: number,
		ctx: BaseContext,
	): Promise<string> {
		if (id === null || !(await this.#validateId(id))) {
			id = await this.#generateId();
		}

		const client = await this.#getClient(ctx);
		const seconds = Math.max(Math.ceil(maxAge / 1000), 1);
		const value = this.#stringify(data);

		if ("setex" in client) await client.setex(id, seconds, value);
		else await client.setEx(id, seconds, value);

		return id;
	}

	async destroy(id: string, ctx: BaseContext): Promise<void> {
		if (!(await this.#validateId(id))) return;

		const client = await this.#getClient(ctx);
		await client.del(id);
	}
}
