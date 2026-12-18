// A load that waits until the tests say so: what a reader sees while a
// page is on its way can be looked at for as long as it takes.
//
// It looks again every few milliseconds, and is not woken by the request
// that lets it go: in a Cloudflare Worker a promise that one request
// settles does not go on in another, which waits for ever.
let waiting = 0;
let released = 0;

/** Settles when `release()` is called next. */
export async function hold(): Promise<void> {
	const before = released;
	waiting++;
	while (released === before) {
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

/** Lets every load that waits go on, and says how many there were. */
export function release(): number {
	const count = waiting;
	waiting = 0;
	released++;
	return count;
}
