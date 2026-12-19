// Asking for the data of the page that is shown again: when to, and what
// became of it. With no renderer and no DOM: what it needs of a browser is
// a `RefetchHost`, so it runs in a test as it is.
import type { Client } from "./client.ts";

/**
 * What came when a page's data was asked for again and was not data, where
 * the page is as it was: for a page that stays (`stay`) whatever came, and
 * otherwise an answer that is nothing of the pages, or none.
 */
export interface RefetchError {
	/**
	 * The status of what came: of a level that refused or failed (a session
	 * that ended), of a redirect, or of an answer that is no data. 0 when
	 * nothing came.
	 */
	status: number;
	/** What a level refused with. */
	data?: unknown;
	/** Where the server redirected to. Nothing went there. */
	redirect?: string;
}

/** When a page's data is asked for again by itself. */
export interface RefetchOptions {
	/**
	 * Every so many milliseconds after the data came, while the document
	 * can be seen. A document that is seen again after that long is asked
	 * for at once.
	 */
	interval?: number | undefined;
	/** When the document is looked at again: its tab, or its window. */
	onFocus?: boolean | undefined;
	/** When the browser is on the network again. */
	onReconnect?: boolean | undefined;
	/**
	 * Data that is younger than so many milliseconds is not asked for again
	 * because the document is looked at or the network is back. A second,
	 * unless something else is given.
	 */
	minAge?: number | undefined;
	/**
	 * The page stays whatever comes: only data takes the place of data, and
	 * what else came is said (`error`). Without it a redirect is followed
	 * and a level that refused or failed is shown, as when the page is
	 * navigated to.
	 *
	 * It is the page's: it counts for whoever asks, while a component that
	 * says so is there.
	 */
	stay?: boolean | undefined;
}

export interface RefetchState {
	/** Whether the data is being asked for. */
	readonly refetching: boolean;
	/**
	 * What came the last time, where it was not data. Nothing again once
	 * data comes, or another page is shown.
	 */
	readonly error: RefetchError | undefined;
}

/**
 * How the components of a page reach the asking: its state, the way to
 * ask, and the way to say when to ask.
 */
export interface Refetch {
	/** The same object until it changes. */
	state(): RefetchState;
	/** Calls the listener when the state changes. Returns what ends it. */
	subscribe(listener: () => void): () => void;
	/**
	 * Asks for the data of the page that is shown, all of its levels', and
	 * shows the page with it. One request at a time.
	 *
	 * @returns What came, where it was not data and the page is as it was,
	 * as the state's `error` has it. Nothing for data, and when something
	 * else is shown by then.
	 */
	refetch(): Promise<RefetchError | undefined>;
	/**
	 * Has the data asked for by itself, or says that the page stays, until
	 * what this returns is called. Where more than one says when, each is
	 * heeded, and the shortest interval counts.
	 */
	watch(options: RefetchOptions): () => void;
}

/** What the asking needs of a browser. */
export interface RefetchHost {
	/** The time in milliseconds. */
	now(): number;
	/** Whether the document can be seen. */
	visible(): boolean;
	/** Calls the listener when the document is looked at again. */
	onFocus(listener: () => void): void;
	/** Calls the listener when the browser is on the network again. */
	onOnline(listener: () => void): void;
	/** Calls a function once, after a time. Returns what calls it off. */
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

/** An asking that asks nothing: what the server renders a page with. */
export function stillRefetch(): Refetch {
	return STILL;
}

export interface RefetchSetup {
	client: Client;
	host: RefetchHost;
	/**
	 * Goes where the server redirected to, for a page that does not stay.
	 * Settles when that is over.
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
	// Which page is shown, counted: an answer for an earlier one is not this
	// one's.
	let page = 0;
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
				if (host.visible()) void refetch();
			},
			Math.max(0, every - (host.now() - since)),
		);
	}

	function refetch(): Promise<RefetchError | undefined> {
		if (running) return running;

		const asked = page;
		running = (async () => {
			set({ refetching: true, error: state.error });
			let stay = false;
			for (const options of watchers) stay ||= options.stay === true;
			const result = await client.refetch(stay);
			// Something else is shown by now, which has been seen to.
			if (page !== asked) return undefined;

			if (!stay && result && !result.ok && result.redirect !== undefined) {
				try {
					await go(result.redirect);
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

		if (due) void refetch();
	};

	host.onFocus(() => nudged((options) => options.onFocus));
	host.onOnline(() => nudged((options) => options.onReconnect));

	return {
		state: () => state,
		subscribe(listener) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		refetch,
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
