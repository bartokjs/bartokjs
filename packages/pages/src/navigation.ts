// Going from one page to another without loading a document: the entries
// of the history, the page that is on its way, and where each page was
// scrolled to. It knows no renderer, and what it needs of the browser is
// given to it (`Host`), so it runs in a test as it is.
//
// The address changes at once and the page is shown when it is ready. In
// between, the document's base is still the address of the page that is
// shown, so what is relative on that page goes where it says.
import type { Client, Shown } from "./client.ts";

/** Where the app is, and where it is going. */
export interface Locations {
	/** The URL of the page that is shown. */
	readonly current: string;
	/** The URL of the page that is on its way, when one is. */
	readonly pending: string | undefined;
}

export interface NavigateOptions {
	/** The new page takes the place of this one in the history. */
	replace?: boolean;
	/**
	 * `false` leaves the scroll where it is, and the focus: for what is a
	 * change within a page to its reader (a tab, a filter). Going back and
	 * forth between such pages leaves them alone too.
	 */
	scroll?: boolean;
}

/** What a component reaches of the navigation, through its renderer. */
export interface Navigation {
	/** The same object until one of the two changes. */
	location(): Locations;
	/** Calls the listener when the location changes. Returns what ends it. */
	subscribe(listener: () => void): () => void;
	/**
	 * Goes to a URL: as a page of the app when it is one, and by loading it
	 * in full otherwise. A relative URL is from the page that is shown.
	 *
	 * @returns Whether the page was shown. `false` when another navigation
	 * overtook this one, and when the URL is being loaded in full.
	 */
	navigate(to: string | URL, options?: NavigateOptions): Promise<boolean>;
	/**
	 * Imports the modules of a URL's page early, and with `data` asks for
	 * its data too, which the next navigation there uses.
	 */
	prefetch(to: string | URL, data?: boolean): void;
	/**
	 * Holds every navigation to another page back, until what this returns
	 * is called: for a page with something on it that would be lost. When
	 * one is held, `held` is called with what lets it go on after all.
	 * Letting one go ends the blocking. While it lasts, the browser asks
	 * before the document is left too.
	 *
	 * Another place on the same page (a fragment) is not held.
	 */
	block(held: (leave: () => void) => void): () => void;
}

/** A navigation that goes nowhere: what the server renders a page with. */
export function stillNavigation(url: string): Navigation {
	const location: Locations = { current: url, pending: undefined };
	return {
		location: () => location,
		subscribe: () => () => {},
		navigate: () => Promise.resolve(false),
		prefetch: () => {},
		block: () => () => {},
	};
}

/** Where a page is scrolled to. */
export interface Scroll {
	x: number;
	y: number;
	/**
	 * The elements that scroll by themselves and say so
	 * (`data-bartok-pages-scroll-id`), by the name they give.
	 */
	elements?: Record<string, [x: number, y: number]>;
}

/** What the navigation needs of a browser. */
export interface Host {
	/** The address. */
	url(): string;
	/** The state of the entry of the history that is the current one. */
	state(): unknown;
	push(state: unknown, url: string): void;
	replace(state: unknown, url: string): void;
	/** Goes as many entries forward, or back. The listener of `onPop` hears. */
	go(delta: number): void;
	/** Whether the browser asks before the document is left. */
	confirmLeave(on: boolean): void;
	/** Calls the listener after the user went to another entry. */
	onPop(listener: () => void): void;
	/** Calls the listener when the document is about to be left. */
	onLeave(listener: () => void): void;
	/** Loads a URL in full, as a new entry or in the place of this one. */
	load(url: string, replace: boolean): void;
	/** What outlives a document, for as long as its tab. Neither throws. */
	storage: {
		get(key: string): string | undefined;
		set(key: string, value: string): void;
	};
	scroll(): Scroll;
	/**
	 * Scrolls to where a page was, or for a page that was nowhere yet, to
	 * the element that the fragment names, or else to the top.
	 */
	scrollTo(scroll: Scroll | undefined, fragment: string): void;
	/** Makes a URL the base of what is relative in the document. */
	base(url: string): void;
	/** Puts the focus where a newly loaded document would have it. */
	focus(): void;
	/**
	 * Says to who does not see the page that another one came, as a newly
	 * loaded document is said by its title.
	 */
	announce(): void;
}

export interface NavigationOptions {
	client: Client;
	host: Host;
	/** Makes a name for an entry. A random one, unless another is given. */
	id?: () => string;
}

export interface BrowserNavigation extends Navigation {
	/**
	 * To be called when a page that the client showed is on the screen:
	 * the navigation to it is over then, and its scroll is seen to.
	 */
	committed(shown: Shown): void;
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
 * Where a component of a page is, for a renderer's hooks: at its own
 * page's URL. The navigation's `current` is the page on the screen, which
 * a page that is rendered for the first time is not yet, and which a page
 * that is on its way out is no more. And the page that is on its way is
 * not on its way to itself: where the navigation's `pending` is the
 * component's own page, nothing is pending there. So what a page shows of
 * the location is the same in its first render and after it.
 *
 * Where the page is the one on the screen the navigation's location is
 * given as it is: it has the fragment as it is now, which changes without
 * a page being shown.
 *
 * @param page The URL of the page that the component is a part of, as the
 * source of the parts says it (`Source.url`), if it is known.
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

	function navigate(
		to: string | URL,
		navigateOptions: NavigateOptions = {},
	): Promise<boolean> {
		const url = new URL(to, rendered.url);

		// A fragment of the page that is shown: there is nothing to ask for,
		// and nothing of the page is lost.
		const samePage =
			!pending &&
			url.hash !== "" &&
			withoutFragment(url.href) === withoutFragment(rendered.url);

		// Before anything else: what is loaded in full leaves the page too.
		if (!samePage && heldBack(() => void navigate(to, navigateOptions))) {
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

		navigate,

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

				return;
			}

			if (pending?.shown !== shown) return;
			const done = pending;
			pending = undefined;
			rendered = { id: done.id, url: host.url() };
			host.base(rendered.url);
			settleScroll(done.id, true);
			changed();
			done.settle(true);
		},
	};
}
