import type { Awaitable } from "../composer.ts";
import type { SessionStore } from "./session.ts";

/**
 * Keeps sessions in the memory of the process. **For development and for
 * tests**: what it keeps is gone when the process stops, is not shared with
 * another process, and a session that nobody asks for again is never taken
 * out, so it grows for as long as the server runs.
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
