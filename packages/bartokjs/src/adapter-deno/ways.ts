// What Deno has of its own for a response. Deno's adapter says it, and the
// entry of the handler for any runtime with the Fetch API that the
// package's conditions give to Deno (`bartokjs/fetch`).
import type { OwnWays } from "../request.ts";

// Deno's own way to a file: one that is open, with a stream of its own
// that Deno sends without the program reading it, and closes when it is at
// its end.
declare const Deno: {
	openSync(path: string): {
		readonly readable: ReadableStream<Uint8Array>;
		close(): void;
	};
};

export const DENO_WAYS: OwnWays = {
	runtime: "deno",
	file(source, init) {
		// A part of a file is read as any stream is.
		if (!source.whole) return undefined;

		// Opened here and not when it is read: this response is about to be
		// sent.
		const file = Deno.openSync(source.path);
		try {
			return new Response(file.readable, init);
		} catch (error) {
			file.close();
			throw error;
		}
	},
};
