import { Readable } from "node:stream";

/**
 * Reads a body to its end, counting, through a stream of `node:stream`: for
 * the adapters of runtimes that have that module. It does what the reader
 * of `FetchRequest` does, which is written for runtimes that do not.
 *
 * Why there are two: on Bun a body that is read chunk by chunk with a web
 * reader costs three times the CPU of Bun's own `request.text()` for a
 * small body (49 µs against 16 µs), most of it before the first chunk is
 * there. Bun's `Readable.fromWeb` reads from the native source of such a
 * body directly and does not pay that. The numbers are in decision 0034.
 *
 * `highWaterMark` is the size of the buffers that the stream reads into,
 * for a runtime where the default is not the best one.
 */
export function collectWithNodeStream(
	body: ReadableStream<Uint8Array>,
	maxSize: number,
	highWaterMark?: number,
): Promise<Uint8Array> {
	return new Promise((resolve, reject) => {
		const stream = Readable.fromWeb(
			body as Parameters<typeof Readable.fromWeb>[0],
			highWaterMark === undefined ? undefined : { highWaterMark },
		);
		const chunks: Buffer[] = [];
		let total = 0;

		stream.on("data", (chunk: Buffer) => {
			total += chunk.length;
			if (maxSize && total > maxSize) {
				// Nothing more is read; the request can still be answered.
				chunks.length = 0;
				stream.destroy();
				reject(new RangeError("Max size exceeded"));
				return;
			}

			chunks.push(chunk);
		});
		stream.once("end", () => {
			resolve(chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, total));
		});
		stream.once("error", reject);
	});
}
