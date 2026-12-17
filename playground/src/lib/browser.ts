// The client in a document: it reads what the server left in the page,
// has the renderer take the page over, and tells it whenever the client
// shows another page. It is also what the navigation has for a browser.
// Everything else is in `client.ts` and `navigation.ts`, and what knows a
// UI library is the renderer.
import { parse } from "devalue";
import {
	createClient,
	type ClientRoute,
	type Find,
	type Shown,
} from "./client.ts";
import {
	createNavigation,
	type BrowserNavigation,
	type Host,
	type Scroll,
} from "./navigation.ts";
import type { PagePayload } from "./payload.ts";
import { plan, type Level, type Part } from "./plan.ts";
import type { BrowserRenderer } from "./renderer.ts";

export interface StartOptions {
	/** The pages, from the written routes of the browser. */
	routes: readonly ClientRoute[];
	/** The finder, from the same file. */
	find: Find;
	/** What renders the pages, from the same file. */
	renderer: BrowserRenderer;
}

/**
 * Makes the page that the server rendered a page of the browser: imports
 * the modules of the page that the payload names, and has the renderer
 * take over what is in the root element. From then on a link of the app
 * shows its page without loading a document.
 *
 * Which page it is comes from the payload and not from the path: the
 * server may have rendered another one than the path's first.
 */
export async function start(options: StartOptions): Promise<BrowserNavigation> {
	const { renderer, ...rest } = options;
	const client = createClient({
		...rest,
		origin: location.origin,
		reload: (url) => location.assign(url),
	});

	const block = document.getElementById("rakkas-data")!;
	const payload = parse(block.textContent) as PagePayload;
	await client.adopt(payload, location.href);

	const navigation = createNavigation({ client, host: browserHost() });

	// Made once for each page that is shown, and not for each one who asks.
	// Which page a list of parts is of is kept, for when the renderer says
	// that it is on the screen.
	const pages = new WeakMap<readonly Part[], Shown>();
	const partsOf = (shown: Shown) => {
		const made = plan(
			shown.layouts as readonly Level[],
			shown.page as Level,
			shown.payload,
			renderer.Boundary,
		);
		pages.set(made, shown);
		return made;
	};

	let parts = partsOf(client.current()!);
	renderer.mount(
		document.getElementById("root")!,
		{
			current: () => parts,
			subscribe: (listener) =>
				client.subscribe((shown) => {
					parts = partsOf(shown);
					listener();
				}),
			committed(done) {
				const shown = pages.get(done);
				if (shown) navigation.committed(shown);
			},
		},
		navigation,
	);

	return navigation;
}

/** A document's window, as the navigation needs it. */
export function browserHost(): Host {
	// Where a page is scrolled to is seen to here: an entry of the history
	// is a page of the app, which the browser knows nothing of.
	history.scrollRestoration = "manual";

	const scrollers = () =>
		document.querySelectorAll<HTMLElement>("[data-rakkas-scroll-id]");

	return {
		url: () => location.href,
		state: () => history.state as unknown,
		push: (state, url) => history.pushState(state, "", url),
		replace: (state, url) => history.replaceState(state, "", url),
		go: (delta) => history.go(delta),
		confirmLeave(on) {
			if (on) addEventListener("beforeunload", askBeforeLeaving);
			else removeEventListener("beforeunload", askBeforeLeaving);
		},
		onPop: (listener) => addEventListener("popstate", listener),
		onLeave: (listener) => addEventListener("pagehide", listener),

		load(url, replace) {
			if (replace) location.replace(url);
			else location.assign(url);
		},

		// A browser may refuse the storage altogether.
		storage: {
			get(key) {
				try {
					return sessionStorage.getItem(key) ?? undefined;
				} catch {
					return undefined;
				}
			},
			set(key, value) {
				try {
					sessionStorage.setItem(key, value);
				} catch {
					// Then a page that is come back to starts at its top.
				}
			},
		},

		scroll() {
			const elements: NonNullable<Scroll["elements"]> = {};
			for (const element of scrollers()) {
				elements[element.dataset.rakkasScrollId!] = [
					element.scrollLeft,
					element.scrollTop,
				];
			}

			return { x: scrollX, y: scrollY, elements };
		},

		scrollTo(scroll, fragment) {
			let named: Element | null = null;
			if (!scroll && fragment.length > 1) {
				try {
					named = document.getElementById(
						decodeURIComponent(fragment.slice(1)),
					);
				} catch {
					// Not a name.
				}
			}

			if (named) named.scrollIntoView();
			else scrollTo(scroll?.x ?? 0, scroll?.y ?? 0);

			for (const element of scrollers()) {
				const [x, y] = scroll?.elements?.[element.dataset.rakkasScrollId!] ?? [
					0, 0,
				];
				element.scrollTo(x, y);
			}
		},

		base(url) {
			let base = document.head.querySelector("base");
			if (!base) {
				base = document.createElement("base");
				document.head.prepend(base);
			}

			base.href = url;
		},

		focus() {
			// What a page asks to have the focus gets it. Otherwise the
			// document does, so that the next Tab begins at its top, as it
			// does in a document that was just loaded.
			const wanted = document.querySelector<HTMLElement>("[autofocus]");
			if (wanted) {
				wanted.focus();
				return;
			}

			const { body } = document;
			const before = body.getAttribute("tabindex");
			body.tabIndex = -1;
			body.focus({ preventScroll: true });
			if (before === null) body.removeAttribute("tabindex");
			else body.setAttribute("tabindex", before);
		},
	};
}

// The browser asks in its own words. An older one wants the event's value
// set as well.
function askBeforeLeaving(event: BeforeUnloadEvent): void {
	event.preventDefault();
	// eslint-disable-next-line @typescript-eslint/no-deprecated -- The older browsers' way.
	event.returnValue = true;
}
