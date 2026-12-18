// In the place of `node:async_hooks` on Fastly Compute, which has none: a
// store that runs what it is given and keeps nothing. `requestContext()`
// gives nothing there, and the tests of it are left out.
export class AsyncLocalStorage<T> {
	run<R>(_store: T, fn: () => R): R {
		return fn();
	}

	getStore(): T | undefined {
		return undefined;
	}
}
