import type { StoredFile } from "./stored-file.ts";

/** What is known of a file when it is stored. */
export interface StoreInfo {
	/**
	 * The name of the file, which the stored file has as its `name`. It is
	 * kept as it is and names nothing in the storage: the storage makes a key
	 * of its own.
	 */
	name: string;
	/** Its media type. Empty when it is left out. */
	type?: string;
}

/**
 * Where files are stored: a directory, a bucket. It is what `parseFormData`
 * takes as `storage`, and can be used without a form.
 *
 * A file is **temporary** when it is stored, and stays when `keep()` was
 * called on it. That is a fact in the storage, and not in the program alone,
 * so that what a program left behind when it died can be found: `sweep()`
 * removes it.
 *
 * ```ts
 * const file = await storage.store(stream, { name: "cover.png" });
 * await file.keep();
 * await db.insert({ cover: file.key });
 * // Later, in another request:
 * const cover = await storage.get(key);
 * ```
 */
export interface FileStorage {
	/**
	 * Stores what `content` gives, as a temporary file, under a key that the
	 * storage makes: the file has it as its `key`.
	 *
	 * When `content` fails halfway, what was stored of it is removed, and
	 * what `content` threw is thrown.
	 */
	store(
		content: AsyncIterable<Uint8Array>,
		info: StoreInfo,
	): Promise<StoredFile>;
	/**
	 * A file that was kept, by its key, with the name and the type that it
	 * was stored with. Nothing for a key that names no kept file, which a
	 * temporary one is not: so a key can come from outside as it is.
	 */
	get(key: string): Promise<StoredFile | undefined>;
	/**
	 * Removes a file that was kept, by its key. A key that names none is not
	 * an error.
	 */
	remove(key: string): Promise<void>;
	/**
	 * Removes the temporary files that are older than `olderThan`
	 * milliseconds, an hour unless told: what a program stored and neither
	 * kept nor removed, because it died. It gives how many it removed.
	 *
	 * The age has to be more than the longest that a request may take from
	 * storing a file to keeping it.
	 */
	sweep(olderThan?: number): Promise<number>;
}
