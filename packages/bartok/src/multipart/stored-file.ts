// A `File` whose content is not in memory: it is somewhere else, and is
// read from there when it is asked for. What validates a form looks at the
// name, the type and the size of a file, and such a file has them at hand.
//
// It is a `File` to everything that uses a file through its methods. What
// reads the memory behind a `File` instead finds none: see `StoredFile`.

/** What a stored file is made of. A storage gives these. */
export interface StoredFileInit {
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
	#size: number;
	#keep: (() => unknown) | undefined;
	#remove: (() => unknown) | undefined;
	#kept = false;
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
		this.#size = init.size;
		this.#keep = init.keep;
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

	/** Whether `keep()` was called, and did what it was to do. */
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
	 * kept when this fails.
	 */
	async keep(): Promise<void> {
		if (this.#kept) return;
		await this.#keep?.();
		this.#kept = true;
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
	const from = start < 0 ? Math.max(size + start, 0) : Math.min(start, size);
	const to = end < 0 ? Math.max(size + end, 0) : Math.min(end, size);
	return [from, Math.max(to, from)];
}

function streamOf(
	open: Open,
	start: number,
	end: number,
): ReadableStream<Uint8Array<ArrayBuffer>> {
	let iterator: AsyncIterator<Uint8Array> | undefined;

	return new ReadableStream({
		async pull(controller) {
			// An empty range is not asked for.
			if (start === end) return controller.close();

			iterator ??= open(start, end)[Symbol.asyncIterator]();
			const { done, value } = await iterator.next();
			if (done) controller.close();
			else controller.enqueue(value as Uint8Array<ArrayBuffer>);
		},
		async cancel() {
			await iterator?.return?.();
		},
	});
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
