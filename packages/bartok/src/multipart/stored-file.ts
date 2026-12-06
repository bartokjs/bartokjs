// A `File` whose content is not in memory: it is somewhere else, and is
// read from there when it is asked for. What validates a form looks at the
// name, the type and the size of a file, and such a file has them at hand.
//
// It is a `File` to everything that uses a file through its methods. What
// reads the memory behind a `File` instead finds none: see `StoredFile`.

/** What a stored file is made of. A storage gives these. */
export interface StoredFileInit {
	/**
	 * What the storage knows the file by, which is what a program keeps to
	 * find the file again. Empty when it is left out.
	 */
	key?: string;
	/** The name of the file. */
	name: string;
	/** Its media type. Empty when it is left out. */
	type?: string;
	/** Its size in bytes, which the storage knows without reading it. */
	size: number;
	/** When it was last changed, in milliseconds. Now, when it is left out. */
	lastModified?: number;
	/**
	 * Opens a range of the content: the bytes from `start` up to, and
	 * without, `end`. It is called each time the content is read, and not
	 * before.
	 */
	open(start: number, end: number): AsyncIterable<Uint8Array>;
	/**
	 * Makes the file one that stays, for `keep()`: what a storage does
	 * for that to a file that it stored as a temporary one, such as moving
	 * it to where the others are. A storage whose files stay as they are
	 * leaves it out.
	 */
	keep?(): unknown;
	/**
	 * Whether the file is one that stays already, as one that a storage
	 * gives by its key is. `keep()` then has nothing to do.
	 */
	kept?: boolean;
	/** Removes the file from where it is stored, for `remove()`. */
	remove?(): unknown;
}

type Open = StoredFileInit["open"];

/**
 * A `File` whose content is in a storage, and is read from there when it is
 * asked for: by `stream()`, `bytes()`, `arrayBuffer()` and `text()`, and by
 * those of a `slice()` of it, which reads its own range alone.
 *
 * It passes for a `File` where a file is used through these methods and its
 * `name`, `type` and `size`, as the libraries that validate forms do. What
 * reads the memory behind a `File` finds an empty one: `new Blob([file])`
 * and `structuredClone(file)`, and on Bun also `new Response(file)` and
 * `FormData`. For a response, give `file.stream()`. For a form, use
 * `createFormData()`, which keeps such files on every runtime.
 *
 * A file that came with a form is temporary until `keep()` is called: what
 * read the form removes it when the request is done, unless it was kept.
 */
export class StoredFile extends File {
	#open: Open;
	#key: string;
	#type: string;
	#size: number;
	#keep: (() => unknown) | undefined;
	#remove: (() => unknown) | undefined;
	#kept: boolean;
	#keeping: Promise<void> | undefined;
	#removed = false;

	// `size` is a property in the types, which a getter may not replace
	// there, so it is defined here. So is `type`: Bun makes
	// `text/plain;charset=utf-8` of `text/plain`, and a file that was stored
	// by one runtime and is read by another is to have one type.
	static {
		Object.defineProperty(this.prototype, "size", {
			configurable: true,
			enumerable: true,
			get(this: StoredFile) {
				return this.#size;
			},
		});
		Object.defineProperty(this.prototype, "type", {
			configurable: true,
			enumerable: true,
			get(this: StoredFile) {
				return this.#type;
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
		// What the standard makes of the type of a file: in small letters,
		// and none when it has a character that a type cannot have.
		const type = init.type ?? "";
		this.#type = /[^\x20-\x7e]/.test(type) ? "" : type.toLowerCase();
		this.#size = init.size;
		this.#keep = init.keep;
		this.#kept = init.kept ?? false;
		this.#remove = init.remove;
	}

	/**
	 * The file as a stored one: the same object, with the type. It is for
	 * where the types say `File`, as what a schema gives that the browser
	 * uses too, and for what a form gives.
	 *
	 * ```ts
	 * const cover = StoredFile.from(submission.value.cover);
	 * await cover.keep();
	 * ```
	 *
	 * Called on a class that extends this one, it gives and asks for that.
	 *
	 * @throws {TypeError} If it is not a file of the class, such as one that
	 * was read into memory.
	 */
	static from<T extends typeof StoredFile>(
		this: T,
		file: unknown,
	): InstanceType<T> {
		if (file instanceof this) return file as InstanceType<T>;
		throw new TypeError(
			`${this.name}.from() was given what is not a ${this.name}. A file of a form is one when an upload handler returned it`,
		);
	}

	/**
	 * What the storage knows the file by: what to keep, in a database, to
	 * ask the storage for the file again. It stays the same when the file is
	 * kept. Empty for a file that was made without one.
	 */
	get key(): string {
		return this.#key;
	}

	/**
	 * Whether the file stays: `keep()` was called and did what it was to
	 * do, or the file was one that stays when it was made.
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
	 * Says that the file is to stay where it is stored, and has the storage
	 * do what that takes. A file that came with a form is removed when the
	 * request is done unless this was called, and waited for: it is not
	 * kept when this fails. The storage is asked once, also by two calls at
	 * a time, and again after it failed.
	 *
	 * @throws {TypeError} For a file that was removed.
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
	 * Removes the file from where it is stored, if its storage said how,
	 * also one that was kept. The object is of no use afterwards. A second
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
						`A stored file did not give the ${end - start} bytes that were asked for`,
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
			`A stored file did not give the ${bytes.length} bytes that were asked for`,
		);
	}

	return bytes;
}
