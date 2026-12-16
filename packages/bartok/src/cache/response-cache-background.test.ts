// The tests of the cache again, with `background` for every cache that
// they make: the cache is a middleware then and not a hook, and is to do
// everything else as the hook does. The tests of what differs know of it
// by the mark that is left here.
import { vi } from "vitest";

(globalThis as { bartokCacheInBackground?: boolean }).bartokCacheInBackground =
	true;

vi.mock("./response-cache.ts", async (importOriginal) => {
	const original = await importOriginal<typeof import("./response-cache.ts")>();
	return {
		...original,
		cache: (options: Parameters<typeof original.cache>[0]) =>
			original.cache({ background: true, ...options }),
	};
});

await import("./response-cache.test.ts");
