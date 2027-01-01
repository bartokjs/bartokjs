// Asking for the data of the page that is shown again: when to, and what
// became of it. With no renderer and no DOM: what it needs of a browser is
// a `RefetchHost`, so it runs in a test as it is.
import type { Client } from "./client.ts";

/**
 * Result of a refetch that got something other than data, while the page
 * stays as it is: any such response when the page stays (`stay`), and
 * otherwise a response that does not come from the pages, or no response.
 */
export interface RefetchError {
	/**
	 * The response's status code: of a level that refused or failed (when a
	 * session ended), of a redirect, or of a response that is not page data.
	 * 0 when no response arrived.
	 */
	status: number;
	/** The data that a level refused with. */
	data?: unknown;
	/**
	 * The URL that the server redirected to. The browser did not follow the
	 * redirect.
	 */
	redirect?: string;
}

/**
 * Options of automatic refetching: when a page's data is refetched, and
 * whether the page stays.
 */
export interface RefetchOptions {
	/**
	 * Refetches this many milliseconds after the data arrived, while the
	 * document is visible. When the document becomes visible again after
	 * that long, the data is refetched at once.
	 */
	interval?: number | undefined;
	/** Refetches when the visitor returns to the document's tab or window. */
	onFocus?: boolean | undefined;
	/** Refetches when the browser is back online. */
	onReconnect?: boolean | undefined;
	/**
	 * Minimum age of the data, in milliseconds, for `onFocus` and
	 * `onReconnect` to refetch it. By default, one second.
	 */
	minAge?: number | undefined;
	/**
	 * Keeps the page whatever the response is. Only data replaces data, and
	 * any other response is reported in `error`. Without `stay`, a redirect
	 * is followed and a level that refused or failed is shown, as in a
	 * navigation to the page.
	 *
	 * The option belongs to the page. It applies to every refetch, whichever
	 * component starts it, while a component that sets it is mounted.
	 */
	stay?: boolean | undefined;
}

export interface RefetchState {
	/** Whether the data is being refetched. */
	readonly refetching: boolean;
	/**
	 * The last refetch's result, when it was not data. Cleared when data
	 * arrives or another page is shown.
	 */
	readonly error: RefetchError | undefined;
}

/**
 * Refetching, as a page's components reach it: its state, a way to refetch,
 * and a way to set when to refetch.
 */
export interface Refetch {
	/** Returns the state. Returns the same object until the state changes. */
	state(): RefetchState;
	/**
	 * Calls the listener when the state changes. Returns a function that
	 * unsubscribes.
	 */
	subscribe(listener: () => void): () => void;
	/**
	 * Requests the data of every level of the page that is shown, and shows
	 * the page with the data. Only one request is in flight at a time. A call
	 * while a request is in flight resolves with the next request, which is
	 * sent when that one has ended, so the data is never from before the
	 * call. All calls in the meantime share that next request.
	 *
	 * @returns The state's `error`, when the result was not data and the
	 * page stays as it is. `undefined` when data arrived, and when another
	 * page is shown by then.
	 */
	refetch(): Promise<RefetchError | undefined>;
	/**
	 * Refetches the data automatically, or keeps the page with `stay`, until
	 * the returned function is called. When several calls are active, the
	 * options of each apply, and the shortest interval is used.
	 */
	watch(options: RefetchOptions): () => void;
}

/** The browser APIs that refetching uses. */
export interface RefetchHost {
	/** Returns the current time in milliseconds. */
	now(): number;
	/** Returns whether the document is visible. */
	visible(): boolean;
	/**
	 * Calls the listener when the document gets the focus or becomes visible
	 * again.
	 */
	onFocus(listener: () => void): void;
	/** Calls the listener when the browser is back online. */
	onOnline(listener: () => void): void;
	/**
	 * Calls a function once, after `ms` milliseconds. Returns a function that
	 * cancels the call.
	 */
	timer(run: () => void, ms: number): () => void;
}

const IDLE: RefetchState = Object.freeze({
	refetching: false,
	error: undefined,
});
const MIN_AGE = 1_000;

const STILL: Refetch = {
	state: () => IDLE,
	subscribe: () => () => {},
	refetch: () => Promise.resolve(undefined),
	watch: () => () => {},
};

/** Returns a refetch that does nothing, for the server to render with. */
export function stillRefetch(): Refetch {
	return STILL;
}

export interface RefetchSetup {
	client: Client;
	host: RefetchHost;
	/**
	 * Navigates to where the server redirected, for a page that does not
	 * stay. Settles when the navigation finishes.
	 */
	go(url: string): Promise<unknown>;
}

export function createRefetch(setup: RefetchSetup): Refetch {
	const { client, host, go } = setup;
	let state = IDLE;
	const listeners = new Set<() => void>();
	const watchers = new Set<RefetchOptions>();
	// When the data of the page that is shown came, or was last asked for.
	let since = host.now();
	let running: Promise<RefetchError | undefined> | undefined;
	// Who asked while an answer was on its way: the answer may be from
	// before what they have changed since, so they are told of the next
	// one, which is asked for when this one has come.
	let waiting: Promise<RefetchError | undefined> | undefined;
	let tell:
		| ((
				next: RefetchError | undefined | Promise<RefetchError | undefined>,
		  ) => void)
		| undefined;
	// Which page is shown, counted: an answer for an earlier one is not this
	// one's.
	let page = 0;
	// Tells a refetch that waits for a navigation that another page is shown.
	let shown: (() => void) | undefined;
	let cancel: (() => void) | undefined;

	const set = (next: RefetchState) => {
		state = next;
		for (const listener of listeners) listener();
	};

	const interval = () => {
		let shortest: number | undefined;
		for (const { interval } of watchers) {
			if (interval !== undefined && interval > 0) {
				shortest = Math.min(shortest ?? interval, interval);
			}
		}

		return shortest;
	};

	// The next time that the interval asks, counted from when the data came.
	function schedule(): void {
		cancel?.();
		cancel = undefined;
		const every = interval();
		if (every === undefined) return;

		cancel = host.timer(
			() => {
				cancel = undefined;
				// A document that nobody sees waits until somebody does.
				if (host.visible()) void refetch(true);
			},
			Math.max(0, every - (host.now() - since)),
		);
	}

	// Asking by itself takes the answer that is on its way for its own
	// (`joins`): nothing waits for it to have a change.
	function refetch(joins: boolean): Promise<RefetchError | undefined> {
		if (running) {
			if (joins) return running;
			waiting ??= new Promise((resolve) => (tell = resolve));
			return waiting;
		}

		const asked = page;
		running = (async () => {
			set({ refetching: true, error: state.error });
			let stay = false;
			for (const options of watchers) stay ||= options.stay === true;
			const result = await client.refetch(stay);
			// Something else is shown by now, which has been seen to.
			if (page !== asked) return undefined;

			if (!stay && result && !result.ok && result.redirect !== undefined) {
				// Until the navigation is over, or until the client shows
				// another page, whichever comes first. The navigation is over
				// when the page is on the screen, and a renderer may keep it
				// from there while the app waits for this refetch: React
				// does, while a transition of the app's is not over.
				const another = new Promise<void>((resolve) => (shown = resolve));
				try {
					await Promise.race([go(result.redirect), another]);
				} catch {
					// Nowhere to go, then: the page is as it was.
				}

				// Unless something held the navigation back, or the document
				// is on its way out.
				if (page !== asked) return undefined;
			}

			running = undefined;
			since = host.now();
			let error: RefetchError | undefined;
			if (result && !result.ok) {
				error = { status: result.status };
				if ("data" in result) error.data = result.data;
				if (result.redirect !== undefined) error.redirect = result.redirect;
			}

			const next = tell;
			if (next) {
				// Asked for again at once, which says what came with the rest.
				waiting = tell = undefined;
				state = error ? { refetching: false, error } : IDLE;
				next(refetch(false));
				return error;
			}

			set(error ? { refetching: false, error } : IDLE);
			schedule();
			return error;
		})();
		return running;
	}

	client.subscribe((_shown, again) => {
		since = host.now();
		// The same page with other data: the state is the one who asked's
		// to set.
		if (again) {
			schedule();
			return;
		}

		page++;
		running = undefined;
		shown?.();
		shown = undefined;
		// Who waited for the next answer of the page before: it is not shown.
		const left = tell;
		waiting = tell = undefined;
		left?.(undefined);
		if (state !== IDLE) set(IDLE);
		schedule();
	});

	// Something that makes old data worth asking for: by the interval when
	// that long has passed, or because somebody asked for it by name.
	const nudged = (wants: (options: RefetchOptions) => boolean | undefined) => {
		if (watchers.size === 0) return;

		const age = host.now() - since;
		const every = interval();
		let due = every !== undefined && age >= every;
		for (const options of watchers) {
			if (wants(options) && age >= (options.minAge ?? MIN_AGE)) due = true;
		}

		if (due) void refetch(true);
	};

	host.onFocus(() => nudged((options) => options.onFocus));
	host.onOnline(() => nudged((options) => options.onReconnect));

	return {
		state: () => state,
		subscribe(listener) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		// Without an argument, whatever it is called with: an event, as the
		// handler of a click.
		refetch: () => refetch(false),
		watch(options) {
			watchers.add(options);
			schedule();
			return () => {
				watchers.delete(options);
				schedule();
			};
		},
	};
}
