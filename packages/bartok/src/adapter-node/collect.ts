import { Buffer } from "node:buffer";
import { Readable } from "node:stream";

/**
 * Reads a whole stream into one buffer.
 *
 * @param maxSize The largest total size to accept, in bytes. `0` means no
 * limit. When it is exceeded the stream is destroyed and the promise rejects
 * with a `RangeError`.
 */
export function collect(
	iterable: AsyncIterable<Uint8Array>,
	maxSize: number,
): Promise<Buffer> {
	let readable: Readable;
	if (iterable instanceof Readable) {
		readable = iterable;
	} else if (iterable instanceof ReadableStream) {
		readable = Readable.fromWeb(iterable);
	} else {
		readable = Readable.from(iterable, { objectMode: false });
	}

	return new Promise((resolve, reject) => {
		let totalSize = 0;
		const chunks: Buffer[] = [];

		readable.on("data", (chunk: Buffer) => {
			totalSize += chunk.length;
			if (maxSize && totalSize > maxSize) {
				readable.destroy(new RangeError("Max size exceeded"));
				return;
			}

			chunks.push(chunk);
		});

		readable.once("end", () => {
			resolve(Buffer.concat(chunks, totalSize));
		});

		readable.once("error", (error) => {
			reject(error);
		});
	});
}
