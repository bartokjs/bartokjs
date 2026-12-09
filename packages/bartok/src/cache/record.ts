// A body that is kept while it is sent, for a cache. There is one reader,
// who is the client: what the client reads is put aside, at the client's
// pace, and nothing is read for the sake of what is put aside. So this is
// no `clone()` and no `tee()`, whose two sides are equals.

export interface Recording {
	/** The body to send in place of the one that was given. */
	body: AsyncIterable<Uint8Array>;
	/**
	 * The bytes of the body, once it was read to its end. `undefined` when
	 * it was not, or was larger than the limit: the client went away, the
	 * body failed, or nobody is going to read it. It does not reject. It
	 * does not settle for a body that is neither read nor told that it will
	 * not be.
	 */
	recorded: Promise<Uint8Array | undefined>;
}

/**
 * Keeps what is read of a body, up to `limit` bytes.
 *
 * A `ReadableStream` stays one, so that an adapter sends it as it sends
 * any, and its source hears at once when the client goes away. Anything
 * else is read by its iterator. The chunks are not copied as they pass: a
 * source that writes into a chunk that it has given changes what is kept.
 */
export function record(
	body: AsyncIterable<Uint8Array>,
	limit: number,
): Recording {
	let chunks: Uint8Array[] = [];
	let size = 0;
	let open = true;
	let settle!: (bytes: Uint8Array | undefined) => void;
	const recorded = new Promise<Uint8Array | undefined>((resolve) => {
		settle = resolve;
	});

	function none(): void {
		open = false;
		chunks = [];
		settle(undefined);
	}

	function keep(chunk: Uint8Array): void {
		if (!open) return;

		size += chunk.byteLength;
		if (size > limit) none();
		else chunks.push(chunk);
	}

	function whole(): void {
		if (!open) return;
		open = false;

		const bytes = new Uint8Array(size);
		let at = 0;
		for (const chunk of chunks) {
			bytes.set(chunk, at);
			at += chunk.byteLength;
		}

		chunks = [];
		settle(bytes);
	}

	if (typeof ReadableStream === "function" && body instanceof ReadableStream) {
		const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk, controller) {
				keep(chunk);
				controller.enqueue(chunk);
			},
		});

		(body as ReadableStream<Uint8Array>)
			.pipeTo(writable)
			.then(whole, (error) => {
				none();
				// A body that could not be read at all, as one that something
				// else reads, has left the other end open.
				writable.abort(error).catch(() => {});
			});

		return { body: readable, recorded };
	}

	let source: AsyncIterator<Uint8Array> | undefined;
	let ended = false;

	// Its own iterator, so that an adapter that drops a body without
	// reading it finds a `return` to tell.
	const tapped: AsyncIterableIterator<Uint8Array> = {
		[Symbol.asyncIterator]() {
			return this;
		},

		next() {
			if (ended) return Promise.resolve({ done: true, value: undefined });

			let pending: Promise<IteratorResult<Uint8Array>>;
			try {
				source ??= body[Symbol.asyncIterator]();
				pending = source.next();
			} catch (error) {
				ended = true;
				none();
				return Promise.reject(error as Error);
			}

			return pending.then(
				(result) => {
					if (result.done) {
						ended = true;
						whole();
					} else {
						keep(result.value);
					}

					return result;
				},
				(error) => {
					ended = true;
					none();
					throw error;
				},
			);
		},

		return(value?: unknown) {
			ended = true;
			none();

			try {
				// A stream of Node hears at once only by this: its iterator
				// waits for the chunk that it is waiting for.
				const destroy = (body as { destroy?: unknown }).destroy;
				if (typeof destroy === "function") destroy.call(body);

				source ??= body[Symbol.asyncIterator]();
				return Promise.resolve(source.return?.(value)).then(() => ({
					done: true,
					value: undefined,
				}));
			} catch (error) {
				return Promise.reject(error as Error);
			}
		},
	};

	return { body: tapped, recorded };
}
