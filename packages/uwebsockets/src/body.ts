import type { HttpResponse } from "uWebSockets.js";

// What the library says is still to come for a body in chunks, whose
// length nobody knows: the largest number it has. Anything this large is
// taken for "not known".
const UNKNOWN = 1n << 53n;

// How much of a body is kept for a reader that has not come, or that is
// slower than the client, before the client is told to wait.
const HIGH_WATER = 64 * 1024;

// The largest body that memory is set aside for on the word of the request
// alone. A larger one is kept piece by piece, as it comes.
const PREALLOCATE_LIMIT = 16 * 1024 * 1024;

const DROP = (): void => {};

const DONE: IteratorResult<Uint8Array> = { done: true, value: undefined };

/**
 * A request body from uWebSockets.js. The library passes the body in
 * chunks to a callback, which must be registered during the library's own
 * call. The memory of each chunk belongs to the library again once the
 * callback returns.
 *
 * A `Body` is therefore created when a reader first requests the body, or
 * when the library's call returns before the response is sent. It buffers
 * the chunks until a reader consumes them.
 */
export class Body {
	#res: HttpResponse;
	// Whether the library's response can still be told to wait and to go on.
	#live = true;
	#paused = false;
	#queue: Uint8Array[] = [];
	#queued = 0;
	#ended = false;
	#failed = false;
	#error: unknown;
	#take: ((chunk: ArrayBuffer, remaining: bigint) => void) | undefined;
	#onFail: ((error: unknown) => void) | undefined;

	constructor(res: HttpResponse) {
		this.#res = res;
		// With the second form of the function the library says how much is
		// still to come, at most: a body with a length can have its memory
		// set aside once, and one that came whole is known as such.
		res.onDataV2((chunk, remaining) => {
			if (remaining === 0n) this.#ended = true;

			const take = this.#take;
			if (take) {
				take(chunk, remaining);
				return;
			}

			// Nobody reads yet: a copy is kept.
			if (chunk.byteLength !== 0) {
				this.#queue.push(new Uint8Array(chunk.slice(0)));
				this.#queued += chunk.byteLength;
				if (!this.#ended && this.#queued >= HIGH_WATER) this.#pause();
			}
		});
	}

	#pause(): void {
		if (this.#live && !this.#paused) {
			this.#paused = true;
			this.#res.pause();
		}
	}

	#resume(): void {
		if (this.#live && this.#paused) {
			this.#paused = false;
			this.#res.resume();
		}
	}

	/**
	 * Prepares for the end of the response, after which the library's
	 * response must not be used. Resumes a paused client first. Otherwise,
	 * the connection would stall forever, and so would the next request on
	 * it.
	 *
	 * Chunks of the body that arrive after this are dropped, and a reader
	 * that is still reading is rejected with a `TypeError`.
	 */
	release(): void {
		this.#resume();
		this.#live = false;
		if (!this.#ended) {
			this.#break(
				new TypeError(
					"The request body cannot be read after its response was sent",
				),
			);
		}
	}

	/** Rejects the body's readers with `error` when the client disconnects. */
	fail(error: unknown): void {
		this.#live = false;
		if (!this.#ended) this.#break(error);
	}

	#break(error: unknown): void {
		if (this.#failed) return;

		this.#failed = true;
		this.#error = error;
		this.#take = DROP;
		this.#queue = [];
		this.#queued = 0;
		const onFail = this.#onFail;
		this.#onFail = undefined;
		onFail?.(error);
	}

	/**
	 * Reads the whole body, and resolves with what `finish` returns for it.
	 * `borrowed` is `true` when the bytes belong to the library, which makes
	 * them valid only until `finish` returns. A body larger than `maxSize`
	 * rejects with a `RangeError`, and the rest of the body is dropped
	 * unread.
	 */
	collect<T>(
		maxSize: number,
		finish: (bytes: Buffer, borrowed: boolean) => T,
	): Promise<T> {
		if (this.#failed) return Promise.reject(this.#error as Error);

		return new Promise<T>((resolve, reject) => {
			const chunks = this.#queue;
			let size = this.#queued;
			this.#queue = [];
			this.#queued = 0;

			// The one buffer of a body that said how long it is.
			let target: Buffer | undefined;
			let offset = 0;

			const tooLarge = () => {
				this.#take = DROP;
				this.#onFail = undefined;
				reject(new RangeError("Max size exceeded"));
			};

			const done = (bytes: Buffer, borrowed: boolean) => {
				this.#take = DROP;
				this.#onFail = undefined;
				// What is thrown here would be thrown at the library, and
				// not at who reads.
				try {
					resolve(finish(bytes, borrowed));
				} catch (error) {
					reject(error as Error);
				}
			};

			if (maxSize && size > maxSize) {
				tooLarge();
				this.#resume();
				return;
			}

			if (this.#ended) {
				done(Buffer.concat(chunks, size), false);
				return;
			}

			this.#onFail = reject;
			this.#take = (chunk, remaining) => {
				const length = chunk.byteLength;
				size += length;
				if (maxSize && size > maxSize) {
					tooLarge();
					return;
				}

				const last = remaining === 0n;

				if (target) {
					target.set(new Uint8Array(chunk), offset);
					offset += length;
					if (last) done(target.subarray(0, offset), false);
					return;
				}

				if (last) {
					// A body in one piece, as most are, is handed over where
					// it is.
					if (chunks.length === 0) {
						done(Buffer.from(chunk), true);
						return;
					}

					chunks.push(new Uint8Array(chunk));
					done(Buffer.concat(chunks, size), false);
					return;
				}

				if (chunks.length === 0 && remaining < UNKNOWN) {
					const total = size + Number(remaining);
					// One that says it is too large is not read further.
					if (maxSize && total > maxSize) {
						tooLarge();
						return;
					}

					if (total <= PREALLOCATE_LIMIT) {
						// Not from the pool that small buffers share: the
						// bytes are given away as they are.
						target = Buffer.allocUnsafeSlow(total);
						target.set(new Uint8Array(chunk), 0);
						offset = length;
						return;
					}
				}

				chunks.push(new Uint8Array(chunk.slice(0)));
			};

			this.#resume();
		});
	}

	/** Iterates over the body's chunks. A slow reader pauses the client. */
	iterate(): AsyncIterator<Uint8Array> {
		let pending:
			| {
					resolve(result: IteratorResult<Uint8Array>): void;
					reject(error: unknown): void;
			  }
			| undefined;

		this.#take = (chunk, remaining) => {
			if (chunk.byteLength !== 0) {
				const copy = new Uint8Array(chunk.slice(0));
				if (pending) {
					const waiting = pending;
					pending = undefined;
					waiting.resolve({ done: false, value: copy });
					return;
				}

				this.#queue.push(copy);
				this.#queued += copy.byteLength;
				if (!this.#ended && this.#queued >= HIGH_WATER) this.#pause();
				return;
			}

			if (remaining === 0n && pending) {
				const waiting = pending;
				pending = undefined;
				waiting.resolve(DONE);
			}
		};

		this.#onFail = (error) => {
			const waiting = pending;
			pending = undefined;
			waiting?.reject(error);
		};

		return {
			next: () => {
				const chunk = this.#queue.shift();
				if (chunk) {
					this.#queued -= chunk.byteLength;
					if (this.#queued < HIGH_WATER) this.#resume();
					return Promise.resolve({ done: false, value: chunk });
				}

				if (this.#ended) return Promise.resolve(DONE);
				if (this.#failed) return Promise.reject(this.#error as Error);

				this.#resume();
				return new Promise((resolve, reject) => {
					pending = { resolve, reject };
				});
			},
			// Whoever read has had enough: the rest is let through unread.
			return: () => {
				this.#take = DROP;
				this.#onFail = undefined;
				this.#queue = [];
				this.#queued = 0;
				this.#resume();
				const waiting = pending;
				pending = undefined;
				waiting?.resolve(DONE);
				return Promise.resolve(DONE);
			},
		};
	}
}
