// What Bun has of its own for a response. Bun's adapter says it, and the
// entry of the handler for any runtime with the Fetch API that the
// package's conditions give to Bun (`bartokjs/fetch`).
import type { OwnWays } from "../request.ts";

// Bun's own way to a file: a blob that is not read until it is sent, and
// that Bun sends without reading it into the program.
declare const Bun: { file(path: string): Blob };

export const BUN_WAYS: OwnWays = {
	runtime: "bun",
	file(source, init) {
		const whole = Bun.file(source.path);
		return new Response(
			source.whole ? whole : whole.slice(source.start, source.end + 1),
			init,
		);
	},
	// Bun prints an error that a stream ends with and gives it to nobody.
	endsQuietly: true,
};
