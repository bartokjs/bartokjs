// A load that waits until the tests say so: what a reader sees while a
// page is on its way can be looked at for as long as it takes.
//
// It looks again every few milliseconds, and is not woken by the request
// that lets it go: in a Cloudflare Worker a promise that one request
// settles does not go on in another, which waits for ever.
//
// On Fastly Compute nothing lets it go: every request has a program of its
// own there, with its own memory. So there it waits for a time, `limit`.
let waiting = 0;
let released = 0;

/** Settles when `release()` is called next, or after `limit` ms. */
export async function hold(limit = Infinity): Promise<void> {
	const before = released;
	waiting++;
	for (let waited = 0; released === before && waited < limit; waited += 10) {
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
