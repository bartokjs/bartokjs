// A load that waits until the tests say so: what a reader sees while a
// page is on its way can be looked at for as long as it takes.
const waiting: (() => void)[] = [];

/** Settles when `release()` is called next. */
export function hold(): Promise<void> {
	return new Promise((resolve) => waiting.push(resolve));
}

/** Lets every load that waits go on. */
export function release(): number {
	const count = waiting.length;
	for (const resolve of waiting.splice(0)) resolve();
	return count;
}
