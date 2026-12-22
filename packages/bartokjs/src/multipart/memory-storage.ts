// A storage in memory: what a storage is to do, in the fewest lines, with
// what it holds in the open.
import type { FileStorage } from "./file-storage.ts";
import { StoredFile } from "./stored-file.ts";

interface Entry {
	bytes: Uint8Array;
	name: string;
	type: string | undefined;
	storedAt: number;
}

/** A {@link FileStorage} in memory, with what it holds in the open. */
export interface MemoryStorage extends FileStorage {
	/** The files that were stored and not kept yet, by their keys. */
	readonly temporary: Map<string, Entry>;
	/** The files that were kept, by their keys. */
	readonly kept: Map<string, Entry>;
}

/**
 * A storage in memory, **for the tests** of what takes uploads: it holds
 * every file whole, and nothing of it outlasts the program.
 *
 * ```ts
 * const uploads = memoryStorage();
 * const app = bartok().decorate("uploads", uploads).use(articles);
 * // ... a request with a form
 * expect(uploads.kept.size).toBe(1);
 * expect(uploads.temporary.size).toBe(0);
 * ```
 */
export function memoryStorage(): MemoryStorage {
	const temporary = new Map<string, Entry>();
	const kept = new Map<string, Entry>();

	const fileOf = (key: string, entry: Entry, isKept: boolean) =>
		new StoredFile({
			key,
			name: entry.name,
			type: entry.type,
			size: entry.bytes.length,
			lastModified: entry.storedAt,
			kept: isKept,
			async *open(start, end) {
				const now = kept.get(key) ?? temporary.get(key);
				if (!now) throw new Error(`The file ${key} is not there any more`);
				yield await Promise.resolve(now.bytes.slice(start, end));
			},
			keep() {
				const now = temporary.get(key);
				if (!now) throw new Error(`The file ${key} is not there any more`);
				temporary.delete(key);
				kept.set(key, now);
			},
			remove() {
				temporary.delete(key);
				kept.delete(key);
			},
		});

	return {
		temporary,
		kept,

		async store(content, info) {
			const chunks: Uint8Array[] = [];
			let size = 0;
			for await (const chunk of content) {
				chunks.push(chunk.slice());
				size += chunk.length;
			}

			const bytes = new Uint8Array(size);
			let offset = 0;
			for (const chunk of chunks) {
				bytes.set(chunk, offset);
				offset += chunk.length;
			}

			const key = crypto.randomUUID();
			const entry = {
				bytes,
				name: info.name,
				type: info.type,
				storedAt: Date.now(),
			};
			temporary.set(key, entry);
			return fileOf(key, entry, false);
		},

		get(key) {
			const entry = kept.get(key);
			return Promise.resolve(entry && fileOf(key, entry, true));
		},

		remove(key) {
			kept.delete(key);
			return Promise.resolve();
		},

		sweep(olderThan = 60 * 60 * 1000) {
			const before = Date.now() - olderThan;
			let count = 0;
			for (const [key, entry] of temporary) {
				if (entry.storedAt > before) continue;
				temporary.delete(key);
				count++;
			}
			return Promise.resolve(count);
		},
	};
}
