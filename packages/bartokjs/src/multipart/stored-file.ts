// A `File` whose content is not in memory: it is somewhere else, and is
// read from there when it is asked for. What validates a form looks at the
// name, the type and the size of a file, and such a file has them at hand.
//
// It is a `File` to everything that uses a file through its methods. What
// reads the memory behind a `File` instead finds none: see `StoredFile`.

/** Options of the `StoredFile` constructor, which a storage passes. */
export interface StoredFileInit {
	/**
	 * The key that identifies the file in the storage. A program saves it to
	 * get the file again. An empty string when it is not given.
	 */
	key?: string;
	/** The file's name. */
	name: string;
	/** The file's media type. An empty string when it is not given. */
	type?: string;
	/** The file's size in bytes, as the storage records it. */
	size: number;
	/**
	 * The time of the file's last change, in milliseconds since the epoch. By
	 * default, the current time, which is another one each time the file is
	 * created. `storedFile()` compares a client's copy by it, so a storage
	 * gives the time that it has recorded.
	 */
	lastModified?: number;
	/**
	 * The file's entity tag, with its quotes, when the storage has one, such
	 * as the `ETag` of an object in S3. `storedFile()` sends it in place of
	 * a tag of its own.
	 */
	etag?: string;
	/**
	 * Opens a range of the content, from `start` (inclusive) to `end`
	 * (exclusive). Called each time the content is read, and not before.
	 */
	open(start: number, end: number): AsyncIterable<Uint8Array>;
	/**
	 * Keeps a temporary file, for `keep()`. A storage moves the file out of
	 * its temporary location here, for example. A storage whose files need no
	 * change to be kept leaves it out.
	 */
	keep?(): unknown;
	/**
	 * Whether the file is already kept, as a file that a storage returns by
	 * its key is. For a kept file, `keep()` does nothing.
	 */
	kept?: boolean;
	/** Removes the file from the storage, for `remove()`. */
	remove?(): unknown;
	/**
	 * Returns the path of the file's content in the local file system, for a
	 * storage that keeps each file as a file there. `storedFile()` then marks
	 * the response's body as a file, which an adapter sends as `file()`'s.
	 * Called when a response is created, for a kept file.
	 */
	"~path"?(): string;
}

type Open = StoredFileInit["open"];

/**
 * A `File` whose content stays in a storage. `stream()`, `bytes()`,
 * `arrayBuffer()`, and `text()` read the content from the storage when they
 * are called. So do the same methods of a `slice()`, which reads only its
 * own range.
 *
 * It works as a `File` for code that uses these methods and its `name`,
 * `type`, and `size`, as form validation libraries do. Code that reads the
 * memory behind a `File` finds it empty: `new Blob([file])` and
 * `structuredClone(file)`, and on Bun also `new Response(file)` and a
 * `FormData` that is sent as a body. For a response, use `storedFile()`.
 *
 * A file from a form is temporary until `keep()` is called. Unless it is
 * kept, the form parser removes it when the request ends.
 */
export class StoredFile extends File {
	#open: Open;
	#key: string;
	#size: number;
	#etag: string | undefined;
	#path: (() => string) | undefined;
	#keep: (() => unknown) | undefined;
	#remove: (() => unknown) | undefined;
	#kept: boolean;
	#keeping: Promise<void> | undefined;
	#removed = false;

	// `size` is a property in the types, which a getter may not replace
	// there, so it is defined here.
	static {
		Object.defineProperty(this.prototype, "size", {
			configurable: true,
			enumerable: true,
			get(this: StoredFile) {
				return this.#size;
			},
		});
	}

	constructor(init: StoredFileInit) {
		super([], init.name, {
			type: init.type,
			lastModified: init.lastModified,
		});
		this.#open = init.open;
		this.#key = init.key ?? "";
		this.#size = init.size;
		this.#etag = init.etag;
		this.#path = init["~path"];
		this.#keep = init.keep;
		this.#kept = init.kept ?? false;
		this.#remove = init.remove;
	}

	/**
	 * Narrows a `File` to a `StoredFile`, and returns the same object. For
	 * the places where the type is `File`, such as the output of a schema
	 * that the browser uses too, or a value of the form.
	 *
	 * ```ts
	 * const cover = StoredFile.from(submission.value.cover);
	 * await cover.keep();
	 * ```
	 *
	 * Called on a subclass, it checks for an instance of that subclass, and
	 * returns that type.
	 *
	 * @throws {TypeError} If the value is not an instance of the class, such
	 * as a file that was read into memory.
	 */
	static from<T extends typeof StoredFile>(
		this: T,
		file: unknown,
	): InstanceType<T> {
		if (file instanceof this) return file as InstanceType<T>;
		throw new TypeError(
			`${this.name}.from() was given a value that is not a ${this.name}. A form's file is a ${this.name} only if an upload handler returned one`,
		);
	}

	/**
	 * The key that identifies the file in the storage. Save it, in a database
	 * for example, to get the file from the storage later. The key does not
	 * change when the file is kept. An empty string for a file that was
	 * created without a key.
	 */
	get key(): string {
		return this.#key;
	}

	/**
	 * The file's entity tag, with its quotes, or `undefined` when the storage
	 * gave none.
	 */
	get etag(): string | undefined {
		return this.#etag;
	}

	/**
	 * The path of the file's content in the local file system, or `undefined`
	 * for a file whose storage gave none.
	 */
	get "~path"(): string | undefined {
		return this.#path?.();
	}

	/**
	 * Whether the file is kept. A file is kept after `keep()` succeeded, or
	 * when it was created with `kept: true`.
	 */
	get kept(): boolean {
		return this.#kept;
	}

	override stream(): ReturnType<File["stream"]> {
		return streamOf(this.#open, 0, this.#size);
	}

	override bytes(): ReturnType<File["bytes"]> {
		return bytesOf(this.#open, 0, this.#size);
	}

	override async arrayBuffer(): Promise<ArrayBuffer> {
		return (await bytesOf(this.#open, 0, this.#size)).buffer;
	}

	override async text(): Promise<string> {
		return new TextDecoder().decode(await bytesOf(this.#open, 0, this.#size));
	}

	override slice(start?: number, end?: number, contentType?: string): Blob {
		const [from, to] = rangeOf(this.#size, start, end);
		return new StoredBlob(this.#open, from, to, contentType);
	}

	/**
	 * Marks the file as kept, and calls the `keep` function that the file
	 * was created with. A file from a form is removed when the request ends,
	 * unless `keep()` was called and awaited. A `keep()` that fails does not
	 * keep the file. The `keep` function is called once, even by two
	 * concurrent calls, and again after it failed.
	 *
	 * @throws {TypeError} If the file was removed.
	 */
	keep(): Promise<void> {
		if (this.#kept) return Promise.resolve();
		if (this.#removed) {
			return Promise.reject(
				new TypeError("A stored file that was removed cannot be kept"),
			);
		}

		if (this.#keeping) return this.#keeping;

		const keeping = (async () => {
			await this.#keep?.();
			this.#kept = true;
		})();
		this.#keeping = keeping;
		// Not inside the function above: a storage that throws at once would
		// be over before the promise is noted.
		const over = () => {
			this.#keeping = undefined;
		};
		keeping.then(over, over);

		return keeping;
	}

	/**
	 * Removes the file from the storage, kept or not, if the file was created
	 * with a `remove` function. The object is of no use afterwards. A second
	 * call does nothing.
	 */
	async remove(): Promise<void> {
		if (this.#removed) return;
		this.#removed = true;
		await this.#remove?.();
	}
}

// A part of a stored file, which `slice()` gives.
class StoredBlob extends Blob {
	#open: Open;
	#start: number;
	#end: number;

	static {
		Object.defineProperty(this.prototype, "size", {
			configurable: true,
			enumerable: true,
			get(this: StoredBlob) {
				return this.#end - this.#start;
			},
		});
	}

	constructor(open: Open, start: number, end: number, type?: string) {
		super([], { type });
		this.#open = open;
		this.#start = start;
		this.#end = end;
	}

	override stream(): ReturnType<Blob["stream"]> {
		return streamOf(this.#open, this.#start, this.#end);
	}

	override bytes(): ReturnType<Blob["bytes"]> {
		return bytesOf(this.#open, this.#start, this.#end);
	}

	override async arrayBuffer(): Promise<ArrayBuffer> {
		return (await bytesOf(this.#open, this.#start, this.#end)).buffer;
	}

	override async text(): Promise<string> {
		return new TextDecoder().decode(
			await bytesOf(this.#open, this.#start, this.#end),
		);
	}

	override slice(start?: number, end?: number, contentType?: string): Blob {
		const [from, to] = rangeOf(this.#end - this.#start, start, end);
		return new StoredBlob(
			this.#open,
			this.#start + from,
			this.#start + to,
			contentType,
		);
	}
}

// The range that `slice(start, end)` means for a blob of a size: an offset
// below zero counts from the end, and both stay inside.
function rangeOf(
	size: number,
	start = 0,
	end = size,
): [from: number, to: number] {
	start = whole(start);
	end = whole(end);
	const from = start < 0 ? Math.max(size + start, 0) : Math.min(start, size);
	const to = end < 0 ? Math.max(size + end, 0) : Math.min(end, size);
	return [from, Math.max(to, from)];
}

// What the platform's `slice()` makes of an offset: the nearest whole
// number, the even one of two that are as near, and 0 for what is no number.
function whole(offset: number): number {
	const rounded = Math.round(offset);
	if (Number.isNaN(rounded)) return 0;
	// `Math.round` goes up from a half. Adding 0 makes 0 of -0.
	return (
		(rounded - offset === 0.5 && rounded % 2 !== 0 ? rounded - 1 : rounded) + 0
	);
}

function streamOf(
	open: Open,
	start: number,
	end: number,
): ReadableStream<Uint8Array<ArrayBuffer>> {
	let iterator: AsyncIterator<Uint8Array> | undefined;
	let given = 0;

	return new ReadableStream(
		{
			async pull(controller) {
				// An empty range is not asked for.
				if (start === end) return controller.close();

				iterator ??= open(start, end)[Symbol.asyncIterator]();
				const { done, value } = await iterator.next();
				if (!done) given += value.length;

				// As `bytesOf` below: too few at the end, or too many.
				if (done ? given !== end - start : given > end - start) {
					if (!done) await iterator.return?.();
					throw new Error(
						`The storage returned fewer than the ${end - start} bytes that were requested from a stored file`,
					);
				}

				if (done) controller.close();
				else controller.enqueue(value as Uint8Array<ArrayBuffer>);
			},
			async cancel() {
				await iterator?.return?.();
			},
		},
		// Nothing is read ahead: the storage is opened by the first read, and
		// not by a stream that is made and never read.
		{ highWaterMark: 0 },
	);
}

async function bytesOf(
	open: Open,
	start: number,
	end: number,
): Promise<Uint8Array<ArrayBuffer>> {
	const bytes = new Uint8Array(end - start);
	if (start === end) return bytes;

	let offset = 0;
	for await (const chunk of open(start, end)) {
		if (offset + chunk.length > bytes.length) break;
		bytes.set(chunk, offset);
		offset += chunk.length;
	}

	// The size was given when the file was stored. Another one now means
	// that what is stored has changed.
	if (offset !== bytes.length) {
		throw new Error(
			`The storage returned fewer than the ${bytes.length} bytes that were requested from a stored file`,
		);
	}

	return bytes;
}
