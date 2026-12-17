// What a link of the app does, without a renderer: which clicks are the
// app's to follow, and when the page of a link is asked for early. A
// renderer's `Link` is an `<a>` with these two attached.
import type { NavigateOptions, Navigation } from "./navigation.ts";

/** What is read of a click. An event of the DOM or of a UI library is one. */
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
 * The URL that a click asks for, when following it is the app's business:
 * a plain click with the main button on a link that opens in its own
 * window. Anything else is the browser's: a click that somebody has taken
 * already, one with a key held (a new tab, a download), a `target`, a
 * `download`, `rel="external"`.
 */
export function followed(event: ClickLike): string | undefined {
	const anchor = event.currentTarget as AnchorLike | null;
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
 * Follows a click as a navigation of the app, if it is one to follow: the
 * browser is kept from following it too.
 *
 * @returns What `navigate` gave, or `undefined` for a click that was left
 * to the browser.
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

/**
 * When the page of a link is asked for before the click:
 *
 * - `"eager"`: as soon as the link is there.
 * - `"viewport"`: when the link is first seen.
 * - `"idle"`: when the link is seen and the browser has nothing to do.
 *   As `"hover"` where the browser cannot say that it has nothing to do.
 * - `"hover"`: when the pointer is over the link, when it is touched, or
 *   when it has the focus.
 * - `"tap"`: when a click or a touch begins.
 * - `"never"`: not before the click.
 */
export type PrefetchWhen =
	"eager" | "viewport" | "idle" | "hover" | "tap" | "never";

// What is read of an element here.
interface Watched {
	addEventListener(type: string, listener: () => void, options?: object): void;
	removeEventListener(type: string, listener: () => void): void;
}

/**
 * Calls `run` when it is time to ask for a link's page early.
 *
 * @returns What ends the watching.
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
