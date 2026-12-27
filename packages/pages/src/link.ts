// What a link of the app does, without a renderer: which clicks are the
// app's to follow, and when the page of a link is asked for early. A
// renderer's `Link` is an `<a>` with these two attached.
import type { NavigateOptions, Navigation } from "./navigation.ts";

/**
 * Properties of a click that the link functions read. A DOM event and a UI
 * library's event both have them.
 */
export interface ClickLike {
	readonly currentTarget: unknown;
	readonly defaultPrevented: boolean;
	readonly button: number;
	readonly shiftKey: boolean;
	readonly altKey: boolean;
	readonly ctrlKey: boolean;
	readonly metaKey: boolean;
	preventDefault(): void;
}

// What is read of the element: an `<a>`, an `<area>`, or an `<a>` of SVG,
// whose `href` and `target` are objects.
interface AnchorLike {
	href?: string | { baseVal: string };
	target?: string | { baseVal: string };
	baseURI?: string;
	hasAttribute(name: string): boolean;
	relList?: { contains(token: string): boolean };
}

const text = (value: string | { baseVal: string } | undefined) =>
	typeof value === "string" ? value : value?.baseVal;

/**
 * Returns the URL of the clicked link when the app handles the click: a
 * plain click with the main button on a link that opens in the same window.
 * Returns `undefined` for a click that the browser handles: a click whose
 * default action was already prevented, a click with a modifier key held
 * (for a new tab, or a download), and a link with a `target` other than
 * `_self`, a `download`, or `rel="external"`.
 */
export function followed(event: ClickLike): string | undefined {
	return followedOn(event, event.currentTarget as AnchorLike | null);
}

// The same, for a click on a link that is not the one who listens.
function followedOn(
	event: ClickLike,
	anchor: AnchorLike | null,
): string | undefined {
	if (
		event.defaultPrevented ||
		event.button !== 0 ||
		event.shiftKey ||
		event.altKey ||
		event.ctrlKey ||
		event.metaKey ||
		!anchor ||
		typeof anchor.hasAttribute !== "function"
	) {
		return undefined;
	}

	const href = text(anchor.href);
	const target = text(anchor.target);
	if (
		href === undefined ||
		!anchor.hasAttribute("href") ||
		(target !== undefined && target !== "" && target !== "_self") ||
		anchor.hasAttribute("download") ||
		anchor.relList?.contains("external") === true
	) {
		return undefined;
	}

	// An element of HTML gives its URL whole. One of SVG gives what was
	// written.
	try {
		return new URL(href, anchor.baseURI).href;
	} catch {
		return undefined;
	}
}

/**
 * Navigates for a click that the app handles (see `followed()`), and
 * prevents the browser's default action.
 *
 * @returns The result of `navigate()`, or `undefined` for a click that the
 * browser handles.
 */
export function follow(
	event: ClickLike,
	navigation: Navigation,
	options?: NavigateOptions,
): Promise<boolean> | undefined {
	const url = followed(event);
	if (url === undefined) return undefined;
	event.preventDefault();
	return navigation.navigate(url, options);
}

// What is read of what a click was on, and of what contains the links.
interface Inside {
	closest?(selector: string): unknown;
}
interface Around {
	contains?(other: any): boolean;
}

const LINKS = "a[href], area[href]";

// The link that something happened on, inside what listens for it.
function linkIn(target: unknown, container: unknown): AnchorLike | undefined {
	const inside = target as Inside | null;
	if (!inside || typeof inside.closest !== "function") return undefined;

	const anchor = inside.closest(LINKS);
	// A link around the container is not one of those inside it.
	return anchor &&
		anchor !== container &&
		(container as Around | null)?.contains?.(anchor) === true
		? (anchor as AnchorLike)
		: undefined;
}

/**
 * Navigates for a click on a link inside the element that listens, when the
 * app handles the click. It is meant for links that were not rendered as
 * the app's links, such as HTML from a CMS or from Markdown. The rules are
 * those of `followed()`. A click that one of the app's own links inside has
 * already handled is ignored.
 *
 * @returns The result of `navigate()`, or `undefined` for a click that was
 * not on a link, or that the browser handles.
 */
export function followIn(
	event: ClickLike & { readonly target: unknown },
	navigation: Navigation,
	options?: NavigateOptions,
): Promise<boolean> | undefined {
	const anchor = linkIn(event.target, event.currentTarget);
	const url = anchor && followedOn(event, anchor);
	if (url === undefined) return undefined;
	event.preventDefault();
	return navigation.navigate(url, options);
}

/**
 * When a link's page is prefetched, before the click:
 *
 * - `"eager"`: as soon as the link is in the document.
 * - `"viewport"`: when the link first enters the viewport.
 * - `"idle"`: when the link is in the viewport and the browser is idle.
 *   Falls back to `"hover"` where the browser has no
 *   `requestIdleCallback()`.
 * - `"hover"`: when the pointer enters the link, when the link is touched,
 *   or when it receives the focus.
 * - `"tap"`: when a click or a touch begins.
 * - `"never"`: not before the click.
 */
export type PrefetchWhen =
	| "eager"
	| "viewport"
	| "idle"
	| "hover"
	| "tap"
	| "never";

// What is read of an element here.
interface Watched {
	addEventListener(type: string, listener: () => void, options?: object): void;
	removeEventListener(type: string, listener: () => void): void;
}

/**
 * Calls `run` when it is time to prefetch a link's page.
 *
 * @returns A function that stops watching.
 */
export function watchLink(
	element: Watched,
	when: PrefetchWhen,
	run: () => void,
): () => void {
	const on = (types: string[]) => {
		for (const type of types) {
			element.addEventListener(type, run, { passive: true });
		}

		return () => {
			for (const type of types) element.removeEventListener(type, run);
		};
	};

	const idle =
		typeof requestIdleCallback === "function" ? requestIdleCallback : undefined;

	if (when === "eager") {
		run();
	} else if (when === "tap") {
		return on(["mousedown", "touchstart"]);
	} else if (when === "hover" || (when === "idle" && !idle)) {
		return on(["mouseenter", "touchstart", "focus"]);
	} else if (when === "viewport" || when === "idle") {
		if (typeof IntersectionObserver !== "function") return () => {};
		let ended = false;
		const observer = new IntersectionObserver((seen) => {
			if (!seen.some((entry) => entry.isIntersecting)) return;
			// Once is enough.
			observer.disconnect();
			if (when === "viewport") run();
			else idle!(() => void (ended || run()));
		});

		observer.observe(element as unknown as Element);
		return () => {
			ended = true;
			observer.disconnect();
		};
	}

	return () => {};
}

/**
 * When the pages of the links inside an element are prefetched, before the
 * click. These are the triggers that a listener on the element can detect.
 * `"hover"` and `"tap"` work as they do in `PrefetchWhen`.
 */
export type PrefetchLinksWhen = "hover" | "tap" | "never";

// What is read of what happened.
interface Happened {
	readonly target: unknown;
}

// What is read of the element that contains the links.
interface WatchedAround {
	addEventListener(
		type: string,
		listener: (event: Happened) => void,
		options?: object,
	): void;
	removeEventListener(type: string, listener: (event: Happened) => void): void;
}

/**
 * Calls `run` with a link's URL when it is time to prefetch the link's
 * page, for every link inside an element. Only the element has listeners,
 * so links can be added and removed.
 *
 * @returns A function that stops watching.
 */
export function watchLinks(
	element: WatchedAround,
	when: PrefetchLinksWhen,
	run: (url: string) => void,
): () => void {
	if (when === "never") return () => {};

	// These go on for as long as the pointer moves inside one link: said
	// once for each link that is come to.
	let last: unknown;
	const listener = (event: Happened) => {
		const anchor = linkIn(event.target, element);
		if (anchor === last) return;
		last = anchor;
		if (!anchor) return;

		const href = text(anchor.href);
		if (href === undefined) return;
		try {
			run(new URL(href, anchor.baseURI).href);
		} catch {
			// Not a URL: nothing to ask for.
		}
	};

	const types =
		when === "tap"
			? ["mousedown", "touchstart"]
			: ["mouseover", "touchstart", "focusin"];
	for (const type of types) {
		element.addEventListener(type, listener, { passive: true });
	}

	return () => {
		for (const type of types) element.removeEventListener(type, listener);
	};
}
