import {
	mkdir,
	open,
	readdir,
	readFile,
	rename,
	stat,
	unlink,
	writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import type { FileStorage } from "../multipart/file-storage.ts";
import { StoredFile } from "../multipart/stored-file.ts";

export interface DiskStorageOptions {
	/**
	 * The directory that the files are kept in. It is made when it is not
	 * there. It is the storage's own: nothing else is to put files in it.
	 */
	directory: string;
	/**
	 * The directory that a file is in until it is kept. `.tmp` in
	 * `directory`, unless told. It has to be on the same file system as
	 * `directory`: keeping a file is a rename from the one to the other.
	 */
	temporaryDirectory?: string;
	/**
	 * Is told what went wrong where there is nobody to throw it to: what was
	 * left of a file whose stream failed could not be removed. Defaults to
	 * `console.error`.
	 */
	onUnhandledError?: (error: unknown) => void;
}

// A key is what `crypto.randomUUID()` gives. A key that comes from outside
// is checked against this before it is made a path of.
const KEY = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const HOUR = 60 * 60 * 1000;
const READ_SIZE = 64 * 1024;

/**
 * A storage of files in a directory of a disk.
 *
 * ```ts
 * const uploads = diskStorage({ directory: "./uploads" });
 *
 * app.post(
 * 	"/articles",
 * 	parseFormData({ files: ["cover"], storage: uploads }),
 * 	async ({ body }) => {
 * 		const cover = StoredFile.from(body.get("cover"));
 * 		await cover.keep();
 * 		await db.insert({ cover: cover.key });
 * 		...
 * 	},
 * );
 * ```
 *
 * A file is written to the temporary directory under a key that the storage
 * makes, a UUID, and `keep()` moves it to `directory`, where it is a file
 * with the key as its name and the content as it came. Its name and its
 * type are in a file beside it, `<key>.json`, which is written when the file
 * is kept. The name that the client gave is never the name of a file here.
 *
 * What a program that died left in the temporary directory stays there
 * until `sweep()` is called: call it when the program starts, and from time
 * to time.
 *
 * ```ts
 * setInterval(() => void uploads.sweep(), 60 * 60 * 1000).unref();
 * ```
 *
 * Several programs can share the directories.
 */
export function diskStorage(options: DiskStorageOptions): FileStorage {
	const directory = resolve(options.directory);
	const temporary = options.temporaryDirectory
		? resolve(options.temporaryDirectory)
		: join(directory, ".tmp");
	const report =
		options.onUnhandledError ?? ((error: unknown) => console.error(error));

	// The directories are made by the first file, and not again.
	let made: Promise<unknown> | undefined;
	const ready = () =>
		(made ??= Promise.all([
			mkdir(directory, { recursive: true }),
			mkdir(temporary, { recursive: true }),
		]).catch((error: unknown) => {
			made = undefined;
			throw error;
		}));

	function fileOf(
		key: string,
		name: string,
		type: string | undefined,
		size: number,
		lastModified: number,
		kept: boolean,
	): StoredFile {
		const keptPath = join(directory, key);
		let path = kept ? keptPath : join(temporary, key);

		return new StoredFile({
			key,
			name,
			type,
			size,
			lastModified,
			kept,
			// The path is the one of the moment that the content is asked for.
			open: (start, end) => read(path, start, end),
			async keep() {
				// What says the name first: a program that dies between the two
				// leaves a small file that names nothing, and not a kept file
				// without a name.
				await writeFile(keptPath + ".json", JSON.stringify({ name, type }));
				try {
					await rename(path, keptPath);
				} catch (error) {
					await unlinkIfThere(keptPath + ".json").catch(report);
					if (codeOf(error) === "EXDEV") {
						throw new Error(
							`The temporary directory of a disk storage (${temporary}) is not on the file system of its directory (${directory}), so a file cannot be moved from the one to the other`,
							{ cause: error },
						);
					}
					throw error;
				}
				path = keptPath;
				kept = true;
			},
			async remove() {
				await unlinkIfThere(path);
				if (kept) await unlinkIfThere(keptPath + ".json");
			},
		});
	}

	return {
		async store(content, info) {
			await ready();

			const key = crypto.randomUUID();
			const path = join(temporary, key);
			let size = 0;

			const handle = await open(path, "wx");
			try {
				// A chunk is written before the next one is asked for, so the
				// stream goes as fast as the disk, and may use a chunk again.
				for await (const chunk of content) {
					let offset = 0;
					while (offset < chunk.length) {
						const { bytesWritten } = await handle.write(
							chunk,
							offset,
							chunk.length - offset,
						);
						offset += bytesWritten;
					}
					size += chunk.length;
				}
				await handle.close();
			} catch (error) {
				// Closing twice is an error that says nothing.
				await handle.close().catch(() => {});
				await unlinkIfThere(path).catch(report);
				throw error;
			}

			return fileOf(key, info.name, info.type, size, Date.now(), false);
		},

		async get(key) {
			if (!KEY.test(key)) return undefined;

			const path = join(directory, key);
			const [stats, meta] = await Promise.all([
				stat(path).catch(nothingIfMissing),
				readFile(path + ".json", "utf8").catch(nothingIfMissing),
			]);
			if (!stats?.isFile()) return undefined;

			// A file that was put here by hand has no name: its key is one.
			let name = key;
			let type: string | undefined;
			if (meta !== undefined) {
				try {
					const said = JSON.parse(meta) as { name?: unknown; type?: unknown };
					if (typeof said.name === "string") name = said.name;
					if (typeof said.type === "string") type = said.type;
				} catch {
					// Not written whole. The file is there all the same.
				}
			}

			return fileOf(key, name, type, stats.size, stats.mtimeMs, true);
		},

		async remove(key) {
			if (!KEY.test(key)) return;

			const path = join(directory, key);
			await unlinkIfThere(path);
			await unlinkIfThere(path + ".json");
		},

		async sweep(olderThan = HOUR) {
			const names = await readdir(temporary).catch(nothingIfMissing);
			if (!names) return 0;

			const before = Date.now() - olderThan;
			let count = 0;
			for (const name of names) {
				// What is not the storage's own is left alone.
				if (!KEY.test(name)) continue;

				const path = join(temporary, name);
				// A file that is still written to is as young as its last
				// chunk.
				const stats = await stat(path).catch(nothingIfMissing);
				if (!stats || stats.mtimeMs > before) continue;

				// Another program may have been here first.
				if (await unlinkIfThere(path)) count++;
			}

			return count;
		},
	};
}

async function* read(
	path: string,
	start: number,
	end: number,
): AsyncGenerator<Uint8Array> {
	const handle = await open(path, "r");
	try {
		let position = start;
		while (position < end) {
			// A buffer for each chunk: what reads may keep what it was given.
			const buffer = new Uint8Array(Math.min(READ_SIZE, end - position));
			const { bytesRead } = await handle.read(
				buffer,
				0,
				buffer.length,
				position,
			);
			// The file is shorter than it was. What reads it sees that.
			if (bytesRead === 0) return;

			position += bytesRead;
			yield bytesRead === buffer.length
				? buffer
				: buffer.subarray(0, bytesRead);
		}
	} finally {
		await handle.close();
	}
}

function codeOf(error: unknown): unknown {
	return (error as { code?: unknown } | null)?.code;
}

function nothingIfMissing(error: unknown): undefined {
	if (codeOf(error) === "ENOENT") return undefined;
	throw error;
}

// Whether there was a file to remove.
async function unlinkIfThere(path: string): Promise<boolean> {
	try {
		await unlink(path);
		return true;
	} catch (error) {
		if (codeOf(error) === "ENOENT") return false;
		throw error;
	}
}
