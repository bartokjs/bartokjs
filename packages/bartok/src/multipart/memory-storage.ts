// A storage in memory, for the tests: what a storage is to do, in the
// fewest lines, with what it holds in the open.
import type { FileStorage } from "./file-storage.ts";
import { StoredFile } from "./stored-file.ts";

interface Entry {
	bytes: Uint8Array;
	name: string;
	type: string | undefined;
	storedAt: number;
}

export interface MemoryStorage extends FileStorage {
	readonly temporary: Map<string, Entry>;
	readonly kept: Map<string, Entry>;
}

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
