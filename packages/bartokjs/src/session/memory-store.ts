import type { Awaitable } from "../composer.ts";
import type { SessionStore } from "./session.ts";

/**
 * Keeps sessions in the process's memory. **For development and tests.**
 * The sessions are lost when the process exits, and are not shared between
 * processes. A session that is never requested again is never removed, so
 * the store grows for as long as the server runs.
 */
export class UnsafeMemorySessionStore implements SessionStore {
	readonly #generateId: () => Awaitable<string>;
	readonly #sessions = new Map<string, { data: unknown; expires: number }>();

	constructor(generateId: () => Awaitable<string> = () => crypto.randomUUID()) {
		this.#generateId = generateId;
	}

	load(id: string): unknown {
		const kept = this.#sessions.get(id);
		if (!kept) return null;

		if (kept.expires < Date.now()) {
			this.#sessions.delete(id);
			return null;
		}

		return kept.data;
	}

	async save(
		id: string | null,
		data: unknown,
		maxAge: number,
	): Promise<string> {
		id ??= await this.#generateId();
		this.#sessions.set(id, { data, expires: Date.now() + maxAge });

		return id;
	}

	destroy(id: string): void {
		this.#sessions.delete(id);
	}
}
