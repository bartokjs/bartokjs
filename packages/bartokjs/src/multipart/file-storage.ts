import type { StoredFile } from "./stored-file.ts";

/** Name and media type of a file that `store()` stores. */
export interface StoreInfo {
	/**
	 * The file's name, which the stored file has as its `name`. The storage
	 * keeps it unchanged and does not use it to identify the file. The
	 * storage generates a key of its own.
	 */
	name: string;
	/** The file's media type. An empty string when it is not given. */
	type?: string;
}

/**
 * A place where files are stored, such as a directory or a bucket.
 * `parseFormData()` takes one as its `storage` option. A storage also works
 * without a form.
 *
 * A stored file is **temporary** until `keep()` is called on it. The storage
 * itself records which files are temporary, not only the program, so that
 * the files that a crashed program left behind can be found. `sweep()`
 * removes them.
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
	 * Stores the bytes of `content` as a temporary file, under a key that the
	 * storage generates. The returned file has that key as its `key`.
	 *
	 * If `content` throws halfway, the part that was already stored is
	 * removed, and `store()` throws the same error.
	 */
	store(
		content: AsyncIterable<Uint8Array>,
		info: StoreInfo,
	): Promise<StoredFile>;
	/**
	 * Returns a kept file by its key, with the name and the type that it was
	 * stored with. Returns `undefined` for a key that matches no kept file,
	 * including the key of a temporary file. A key from the request can be
	 * passed without validation.
	 */
	get(key: string): Promise<StoredFile | undefined>;
	/**
	 * Removes a kept file by its key. A key that matches no file is not an
	 * error.
	 */
	remove(key: string): Promise<void>;
	/**
	 * Removes the temporary files that are older than `olderThan`
	 * milliseconds, and returns how many it removed. By default, `olderThan`
	 * is an hour. Such files were stored and neither kept nor removed,
	 * because the program crashed.
	 *
	 * `olderThan` must be longer than the longest time that a request can
	 * take from storing a file to keeping it.
	 */
	sweep(olderThan?: number): Promise<number>;
}
