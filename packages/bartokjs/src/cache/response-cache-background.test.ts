// The tests of the cache again, with every cache a middleware. A cache is
// one where a response can be made again behind an answer (`swr`,
// `xfetchBeta`), and a hook where none can; most of the tests make one of
// the second kind. The middleware is to do everything as the hook does,
// but for the answer to the request that has a response made again.
//
// It is had by an `xfetchBeta` that is as good as none: the smallest
// number there is, by which no lot is ever drawn, and which adds nothing
// to the time that a response is kept for.
import { vi } from "vitest";

vi.mock("./response-cache.ts", async (importOriginal) => {
	const original = await importOriginal<typeof import("./response-cache.ts")>();
	return {
		...original,
		cache: (options: Parameters<typeof original.cache>[0]) =>
			original.cache({ xfetchBeta: Number.MIN_VALUE, ...options }),
	};
});

await import("./response-cache.test.ts");
