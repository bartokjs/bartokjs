// Going from one page to another without loading a document: the entries
// of the history, the page that is on its way, and where each page was
// scrolled to. It knows no renderer, and what it needs of the browser is
// given to it (`Host`), so it runs in a test as it is.
//
// The address changes at once and the page is shown when it is ready. In
// between, the document's base is still the address of the page that is
// shown, so what is relative on that page goes where it says.
import type { Client, Shown } from "./client.ts";

/** The URLs of the page that is shown and of the page that is loading. */
export interface Locations {
	/** The URL of the page that is shown. */
	readonly current: string;
	/** The URL of the page that is loading, if any. */
	readonly pending: string | undefined;
}

export interface NavigateOptions {
	/** Replaces the current history entry instead of adding one. */
	replace?: boolean;
	/**
	 * With `false`, keeps the scroll position and the focus as they are, for
	 * a change that the visitor sees as a change within one page (a tab, a
	 * filter). Going back and forward between such entries keeps them too.
	 */
	scroll?: boolean;
}

/** The navigation, as a component reaches it through its renderer. */
export interface Navigation {
	/**
	 * Returns the locations. Returns the same object until one of the two
	 * URLs changes.
	 */
	location(): Locations;
	/**
	 * Calls the listener when the location changes. Returns a function that
	 * unsubscribes.
	 */
	subscribe(listener: () => void): () => void;
	/**
	 * Navigates to a URL: in the browser when the URL is a page of the app,
	 * and with a full page load otherwise. A relative URL is resolved against
	 * the page that is shown.
	 *
	 * Returns nothing, and does not wait for the page. `location()` has the
	 * URL of the page that is loading as `pending`, until the page is shown.
	 */
	navigate(to: string | URL, options?: NavigateOptions): void;
	/**
	 * Imports the modules of a URL's page early. With `data`, also requests
	 * the page's data, which the next navigation to the URL uses.
	 */
	prefetch(to: string | URL, data?: boolean): void;
	/**
	 * Holds back every navigation to another page, until the returned
	 * function is called. Use it on a page with something that would be
	 * lost. When a navigation is held, `held` is called with a function that
	 * lets the navigation continue. Letting a navigation continue ends the
	 * blocking. While the blocking lasts, the browser also asks for
	 * confirmation before the document is unloaded.
	 *
	 * A navigation to a fragment of the same page is not held.
	 */
	block(held: (leave: () => void) => void): () => void;
}

/** Returns a navigation that does nothing, for the server to render with. */
export function stillNavigation(url: string): Navigation {
	const location: Locations = { current: url, pending: undefined };
	return {
		location: () => location,
		subscribe: () => () => {},
		navigate: () => {},
		prefetch: () => {},
		block: () => () => {},
	};
}

/** A page's scroll position. */
export interface Scroll {
	x: number;
	y: number;
	/**
	 * Scroll positions of the scrollable elements that have a
	 * `data-bartok-pages-scroll-id`, by that attribute's value.
	 */
	elements?: Record<string, [x: number, y: number]>;
}

/** The browser APIs that the navigation uses. */
export interface Host {
	/** Returns the document's current URL. */
	url(): string;
	/** Returns the state of the current history entry. */
	state(): unknown;
	push(state: unknown, url: string): void;
	replace(state: unknown, url: string): void;
	/**
	 * Moves forward or back in the history by `delta` entries. The `onPop`
	 * listener is called.
	 */
	go(delta: number): void;
	/**
	 * Sets whether the browser asks for confirmation before the document is
	 * unloaded.
	 */
	confirmLeave(on: boolean): void;
	/** Calls the listener after the user moves to another history entry. */
	onPop(listener: () => void): void;
	/** Calls the listener when the document is about to be unloaded. */
	onLeave(listener: () => void): void;
	/**
	 * Loads a URL with a full page load, as a new history entry or in place
	 * of the current one.
	 */
	load(url: string, replace: boolean): void;
	/**
	 * Storage that outlives the document, for the tab's lifetime. Neither
	 * method throws.
	 */
	storage: {
		get(key: string): string | undefined;
		set(key: string, value: string): void;
	};
	scroll(): Scroll;
	/**
	 * Scrolls to a page's saved position. For a page without one, scrolls to
	 * the element that the fragment names, or else to the top.
	 */
	scrollTo(scroll: Scroll | undefined, fragment: string): void;
	/** Sets the document's base URL, which relative URLs resolve against. */
	base(url: string): void;
	/** Moves the focus to where a newly loaded document would have it. */
	focus(): void;
	/**
	 * Announces the new page to screen readers by its title, as for a newly
	 * loaded document.
	 */
	announce(): void;
}

export interface NavigationOptions {
	client: Client;
	host: Host;
	/** Creates an ID for a history entry. By default, a random ID. */
	id?: () => string;
}

export interface BrowserNavigation extends Navigation {
	/**
	 * Navigates as `navigate()` does, for the package's own code.
	 *
	 * @returns Whether the page was shown. `false` when another navigation
	 * replaced this one, when `block()` holds the navigation back, and when
	 * the URL gets a full page load. The promise is settled when the page is
	 * on the screen, so nothing that an app may await waits for it.
	 */
	"~navigate"(to: string | URL, options?: NavigateOptions): Promise<boolean>;
	/**
	 * Call when a page that the client showed is on the screen. The
	 * navigation to the page then finishes, and the page's scroll position
	 * is set.
	 *
	 * Returns whether a navigation finished with this call, which the
	 * document's first page counts as. It returns `false` for a page that
	 * is shown again, with other data or after a form.
	 */
	committed(shown: Shown): boolean;
}

// What the navigation keeps in an entry of the history.
interface EntryState {
	bartokPages: string;
}

// What it keeps of an entry beside that, where it outlives the document.
interface Entry {
	// The entry's place among those that the app made, to know how far
	// apart two of them are.
	index: number;
	// Entries of one group are one page to the reader: going between them
	// leaves the scroll alone.
	group?: string;
	scroll?: Scroll;
}

interface Pending {
	id: string;
	url: string;
	controller: AbortController;
	settle: (shown: boolean) => void;
	shown?: Shown;
}

const KEY = "bartok-pages:nav:";

const withoutFragment = (url: string) => {
	const at = url.indexOf("#");
	return at < 0 ? url : url.slice(0, at);
};

/**
 * Returns the location of a page's component, for a renderer's hooks, with
 * the component's own page as `current`. The navigation's `current` is the
 * page on the screen, which a page in its first render is not yet, and
 * which a page that is being replaced no longer is. A page is also not
 * pending for itself: when the navigation's `pending` is the component's
 * own page, `pending` is `undefined`. So a page shows the same location in
 * its first render and after it.
 *
 * When the page is the one on the screen, the navigation's location is
 * returned as it is, with the current fragment, which changes without a new
 * page being shown.
 *
 * @param page The URL of the component's page, as the parts' source returns
 * it (`Source.url`), if it is known.
 */
export function locationOf(
	location: Locations,
	page: string | undefined,
): Locations {
	if (
		page === undefined ||
		withoutFragment(page) === withoutFragment(location.current)
	) {
		return location;
	}

	return {
		current: page,
		pending:
			location.pending !== undefined &&
			withoutFragment(location.pending) === withoutFragment(page)
				? undefined
				: location.pending,
	};
}

const fragmentOf = (url: string) => {
	const at = url.indexOf("#");
	return at < 0 ? "" : url.slice(at);
};

export function createNavigation(
	options: NavigationOptions,
): BrowserNavigation {
	const { client, host } = options;
	const makeId = options.id ?? (() => Math.random().toString(36).slice(2));
	const origin = new URL(host.url()).origin;

	const entries = new Map<string, Entry>();
	const listeners = new Set<() => void>();

	function read(id: string): Entry | undefined {
		let entry = entries.get(id);
		if (entry) return entry;

		const stored = host.storage.get(KEY + id);
		if (stored === undefined) return undefined;
		try {
			const parsed: unknown = JSON.parse(stored);
			if (
				typeof parsed !== "object" ||
				parsed === null ||
				typeof (parsed as Entry).index !== "number"
			) {
				return undefined;
			}

			entry = parsed as Entry;
			entries.set(id, entry);
			return entry;
		} catch {
			return undefined;
		}
	}

	function write(id: string, entry: Entry): void {
		entries.set(id, entry);
		host.storage.set(KEY + id, JSON.stringify(entry));
	}

	// The name of the entry that the address is at, if it is one of ours.
	function idOfState(): string | undefined {
		const state = host.state() as Partial<EntryState> | null | undefined;
		return typeof state?.bartokPages === "string"
			? state.bartokPages
			: undefined;
	}

	// What holds navigations back, in the order that they came.
	const blockers = new Set<(leave: () => void) => void>();
	// The entry that the address is at, which is not the one that is shown
	// while a page is on its way.
	let addressId: string;
	// A step in the history that was taken here, to undo one of the
	// user's: what it pops is not theirs.
	let undoing = false;

	// The entry that is shown.
	let rendered: { id: string; url: string };
	// A document that was loaded again is scrolled to where it was, once
	// its page is on the screen.
	let restoreFirst = false;
	let first = true;
	let pending: Pending | undefined;
	// The group of the entry whose scroll was last kept: the one that is
	// being left.
	let leftGroup: string | undefined;

	{
		const known = idOfState();
		const entry = known === undefined ? undefined : read(known);
		if (known !== undefined && entry) {
			rendered = { id: known, url: host.url() };
			restoreFirst = entry.scroll !== undefined;
		} else {
			const id = makeId();
			write(id, { index: 0 });
			host.replace({ bartokPages: id } satisfies EntryState, host.url());
			rendered = { id, url: host.url() };
		}

		addressId = rendered.id;
		host.base(rendered.url);
	}

	let location: Locations = { current: rendered.url, pending: undefined };

	function changed(): void {
		const next: Locations = { current: rendered.url, pending: pending?.url };
		if (
			next.current === location.current &&
			next.pending === location.pending
		) {
			return;
		}

		location = next;
		for (const listener of listeners) listener();
	}

	function keepScroll(id: string): void {
		const entry = read(id) ?? { index: 0 };
		leftGroup = entry.group;
		write(id, { ...entry, scroll: host.scroll() });
	}

	// For the entry that has just come onto the screen. The focus is moved
	// for a page that came, and the page is said to a screen reader, and
	// not for another place on the same one, where the browser has its own
	// idea of what comes next.
	function settleScroll(id: string, page: boolean): void {
		const entry = read(id);
		if (leftGroup !== undefined && entry?.group === leftGroup) return;
		host.scrollTo(entry?.scroll, fragmentOf(host.url()));
		if (page) {
			host.focus();
			host.announce();
		}
	}

	function drop(): void {
		if (!pending) return;
		const dropped = pending;
		pending = undefined;
		dropped.controller.abort();
		dropped.settle(false);
	}

	// The entry `id` at the address is one whose page has to be put
	// together. Whatever was on its way is overtaken.
	function begin(id: string, url: string): Promise<boolean> {
		drop();

		const controller = new AbortController();
		let settle!: (shown: boolean) => void;
		const done = new Promise<boolean>((resolve) => (settle = resolve));
		const mine: Pending = { id, url, controller, settle };
		pending = mine;
		changed();

		client.prepare(url, controller.signal).then(
			(result) => {
				if (pending !== mine || !result) return;

				if ("leave" in result) {
					// The entry is there already: the document takes its place.
					host.load(result.leave, true);
					settle(false);
					return;
				}

				// A redirect: the entry is of the page that it led to, and that
				// is the page on its way.
				if (result.url !== mine.url) {
					mine.url = result.url;
					host.replace(host.state(), result.url);
					changed();
				}

				mine.shown = result;
				client.show(result);
			},
			() => {
				if (pending !== mine) return;
				host.load(mine.url, true);
				settle(false);
			},
		);

		return done;
	}

	function release(blocker: (leave: () => void) => void): void {
		if (blockers.delete(blocker)) host.confirmLeave(blockers.size > 0);
	}

	// Whether something holds a navigation back. If so it is told, with
	// what takes the navigation up again once it lets go.
	function heldBack(again: () => void): boolean {
		const [blocker] = blockers;
		if (!blocker) return false;
		blocker(() => {
			release(blocker);
			again();
		});
		return true;
	}

	// The address is at another entry, and the page that is shown is that
	// entry's already: nothing is asked for.
	function arrive(id: string): void {
		drop();
		rendered = { id, url: host.url() };
		host.base(rendered.url);
		settleScroll(id, false);
		changed();
	}

	host.onPop(() => {
		if (undoing) {
			undoing = false;
			return;
		}

		let id = idOfState();
		if (id === undefined) {
			// An entry that the browser made by itself: a link to a fragment
			// that nobody followed for it.
			id = makeId();
			write(id, { index: (read(rendered.id)?.index ?? 0) + 1 });
			host.replace({ bartokPages: id } satisfies EntryState, host.url());
		}

		if (id === rendered.id) {
			// Back where the page that is shown is, before another one came.
			addressId = id;
			drop();
			changed();
			return;
		}

		const url = host.url();
		const samePage = withoutFragment(url) === withoutFragment(rendered.url);

		if (!samePage && blockers.size > 0) {
			// The browser has gone already. It is sent back as far as it came,
			// and the same way again if the page is left after all.
			const delta = (read(addressId)?.index ?? 0) - (read(id)?.index ?? 0);
			if (delta !== 0 && heldBack(() => host.go(-delta))) {
				undoing = true;
				host.go(delta);
				return;
			}
		}

		addressId = id;
		keepScroll(rendered.id);
		if (samePage) arrive(id);
		else void begin(id, url);
	});

	host.onLeave(() => {
		keepScroll(rendered.id);
	});

	function going(
		to: string | URL,
		navigateOptions: NavigateOptions = {},
	): Promise<boolean> {
		const url = client.addressOf(new URL(to, rendered.url));

		// A fragment of the page that is shown: there is nothing to ask for,
		// and nothing of the page is lost.
		const samePage =
			!pending &&
			url.hash !== "" &&
			withoutFragment(url.href) === withoutFragment(rendered.url);

		// Before anything else: what is loaded in full leaves the page too.
		if (!samePage && heldBack(() => void going(to, navigateOptions))) {
			return Promise.resolve(false);
		}

		if (url.origin !== origin || !client.has(url)) {
			host.load(url.href, false);
			return Promise.resolve(false);
		}

		const at = host.url();
		// A link to where the address is already asks for the page again,
		// as a browser does, and makes no second entry.
		const replace = navigateOptions.replace === true || url.href === at;
		const from = idOfState() ?? rendered.id;
		const fromEntry = read(from) ?? { index: 0 };

		let group: string | undefined;
		if (navigateOptions.scroll === false) {
			const shownEntry = read(rendered.id) ?? { index: 0 };
			group = shownEntry.group ?? makeId();
			// Kept by `keepScroll` below.
			entries.set(rendered.id, { ...shownEntry, group });
		}

		keepScroll(rendered.id);

		const id = makeId();
		write(id, {
			index: fromEntry.index + (replace ? 0 : 1),
			...(group === undefined ? {} : { group }),
		});

		const state: EntryState = { bartokPages: id };
		if (replace) host.replace(state, url.href);
		else host.push(state, url.href);

		addressId = id;
		if (samePage) {
			arrive(id);
			return Promise.resolve(true);
		}

		return begin(id, url.href);
	}

	return {
		location: () => location,

		subscribe(listener) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},

		// No promise for an app to wait for: a renderer may keep a page from
		// the screen for as long as the app waits, as React does while a
		// transition of the app's is not over.
		navigate(to, navigateOptions) {
			void going(to, navigateOptions);
		},

		"~navigate": going,

		prefetch(to, data) {
			client.prefetch(new URL(to, rendered.url), data);
		},

		block(held) {
			// One of its own for each call, so that the same function can
			// block twice.
			const blocker = (leave: () => void) => held(leave);
			blockers.add(blocker);
			host.confirmLeave(true);
			return () => release(blocker);
		},

		committed(shown) {
			if (first) {
				first = false;
				if (restoreFirst) {
					host.scrollTo(read(rendered.id)?.scroll, fragmentOf(rendered.url));
				}

				return true;
			}

			if (pending?.shown !== shown) return false;
			const done = pending;
			pending = undefined;
			rendered = { id: done.id, url: host.url() };
			host.base(rendered.url);
			settleScroll(done.id, true);
			changed();
			done.settle(true);
			return true;
		},
	};
}
