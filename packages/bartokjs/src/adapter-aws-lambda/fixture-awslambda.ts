// A stand-in for what Lambda's runtime for Node.js gives a function with a
// streamed response: the global `awslambda` and the stream. It does what
// the runtime's own source does (read in its image for Node.js 18): the
// status and the headers of a response, its "prelude", are written before
// the first chunk that is given to `write()`, and not at all without one,
// nor for a chunk that is given to `end()`.
import { Buffer } from "node:buffer";
import { Writable } from "node:stream";
import type { AwsLambdaGlobal, LambdaResponseStream } from "./lambda-event.ts";

export const PRELUDE_TYPE =
	"application/vnd.awslambda.http-integration-response";

/** The stream that a function writes its response to. */
export class FakeResponseStream extends Writable {
	contentType = "application/octet-stream";
	_onBeforeFirstWrite:
		| ((write: (chunk: string | Uint8Array) => void) => void)
		| undefined;
	#written = false;

	/**
	 * @param sink Receives what is written, the prelude too, and calls back
	 * when it has taken it.
	 */
	constructor(
		sink: (chunk: Buffer, callback: (error?: Error | null) => void) => void,
		highWaterMark?: number,
	) {
		super({
			highWaterMark,
			write: (chunk: Buffer, _encoding, callback) => sink(chunk, callback),
		});
	}

	setContentType(contentType: string): void {
		if (this.#written) throw new Error("Cannot set content-type, too late.");
		this.contentType = contentType;
	}

	override write(chunk: unknown, ...rest: unknown[]): boolean {
		if (!this.#written) {
			this.#written = true;
			this._onBeforeFirstWrite?.((piece) => {
				super.write(piece);
			});
		}

		return (
			super.write as (chunk: unknown, ...rest: unknown[]) => boolean
		).call(this, chunk, ...rest);
	}
}

/** The global of the runtime. */
export const fakeAwsLambda: AwsLambdaGlobal = {
	streamifyResponse: (handler) => handler,
	HttpResponseStream: {
		from(stream, prelude) {
			const fake = stream as unknown as FakeResponseStream;
			fake.setContentType(PRELUDE_TYPE);
			const text = JSON.stringify(prelude);
			fake._onBeforeFirstWrite = (write) => {
				write(text);
				write(new Uint8Array(8));
			};
			return stream;
		},
	},
};

export interface Prelude {
	statusCode: number;
	headers?: Record<string, string>;
	cookies?: string[];
}

/**
 * Takes what a function wrote apart, as a function URL does: the prelude,
 * eight zero bytes, and the body. It is given the chunks as they come, and
 * calls `onHead` once, before the first of the body is given to `onBody`.
 */
export function createPreludeParser(
	onHead: (prelude: Prelude) => void,
	onBody: (chunk: Buffer) => void,
): (chunk: Buffer) => void {
	let held: Buffer | undefined = Buffer.alloc(0);

	return (chunk) => {
		if (held === undefined) {
			if (chunk.byteLength > 0) onBody(chunk);
			return;
		}

		held = Buffer.concat([held, chunk]);
		const at = held.indexOf(ZEROS);
		if (at === -1) return;

		const rest = held.subarray(at + 8);
		onHead(JSON.parse(held.toString("utf-8", 0, at)) as Prelude);
		held = undefined;
		if (rest.byteLength > 0) onBody(rest);
	};
}

const ZEROS = Buffer.alloc(8);

/** A stream that keeps what it is given, for a test to look at. */
export function recordingStream(highWaterMark?: number): {
	stream: FakeResponseStream & LambdaResponseStream;
	/** Each chunk as the function wrote it, the prelude too. */
	written: Buffer[];
	/** What a function URL would make of it, so far. */
	response(): { prelude: Prelude | undefined; body: string };
} {
	const written: Buffer[] = [];
	const stream = new FakeResponseStream((chunk, callback) => {
		written.push(chunk);
		// Not at once, as a connection does not take a chunk at once.
		setImmediate(callback);
	}, highWaterMark);

	return {
		stream,
		written,
		response() {
			let prelude: Prelude | undefined;
			const body: Buffer[] = [];
			const parse = createPreludeParser(
				(head) => {
					prelude = head;
				},
				(chunk) => body.push(chunk),
			);

			if (stream.contentType === PRELUDE_TYPE) {
				for (const chunk of written) parse(chunk);
			} else {
				body.push(...written);
			}

			return { prelude, body: Buffer.concat(body).toString("utf-8") };
		},
	};
}
