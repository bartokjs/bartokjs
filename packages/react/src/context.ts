// How a component of React reaches the navigation and the head: contexts
// that both halves of the renderer put around a page.
import {
	createContext,
	createElement,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useState,
	type ReactElement,
} from "react";
import type {
	Head as HeadOfPage,
	HeadEntry,
	HeadProps,
	NavigateOptions,
	Navigation,
	Reach,
} from "@bartokjs/pages/renderer";

const NavigationContext = createContext<Navigation | undefined>(undefined);
const HeadContext = createContext<HeadOfPage | undefined>(undefined);

/** An element with what a page's components reach around it. */
export function within(reach: Reach, children: ReactElement): ReactElement {
	return createElement(
		HeadContext.Provider,
		{ value: reach.head },
		withNavigation(reach.navigation, children),
	);
}

// The calls of one rendering on the server, by the place of each in the
// tree. React renders a component again from its start when it had to
// wait for something, and that is the same call, not one more.
const rendered = new WeakMap<HeadOfPage, Map<string, HeadEntry>>();

function entryOf(head: HeadOfPage, id: string): HeadEntry {
	let entries = rendered.get(head);
	if (!entries) rendered.set(head, (entries = new Map()));
	let entry = entries.get(id);
	if (!entry) entries.set(id, (entry = head.entry()));
	return entry;
}

/**
 * Says what the document's head should have while the component is there:
 * a title, a description, other tags. A call of a component further in is
 * over that of one further out, by the key of each tag.
 */
export function useHead(props: HeadProps): void {
	const head = useContext(HeadContext);
	if (!head) throw new Error("There is no head here: not inside a page");

	// The same on the server and in the browser, as every hook is. Only
	// the server has a use for it.
	const id = useId();
	// Its place among the calls is that of its first rendering, which goes
	// from the outside in. In the browser a rendering that React throws
	// away leaves a place that nothing is ever said at.
	const [entry] = useState(() =>
		head.still ? entryOf(head, id) : head.entry(),
	);
	// On the server no effect runs.
	if (head.still) entry.set(props);

	// Before the browser paints, and before the page is said to be there.
	useLayoutEffect(() => {
		entry.set(props);
	});
	useLayoutEffect(() => () => entry.remove(), [entry]);
}

/** `useHead` as a component, which renders nothing. */
export function Head(props: HeadProps): null {
	useHead(props);
	return null;
}

/** An element with the navigation around it. */
export function withNavigation(
	navigation: Navigation,
	children: ReactElement,
): ReactElement {
	return createElement(
		NavigationContext.Provider,
		{ value: navigation },
		children,
	);
}

/** The navigation of the page that the component is on. */
export function useNavigation(): Navigation {
	const navigation = useContext(NavigationContext);
	if (!navigation) {
		throw new Error("There is no navigation here: not inside a page");
	}

	return navigation;
}

/** Where the app is, and where it is going. */
export interface UseLocationResult {
	/** The URL of the page that is shown. */
	current: URL;
	/** The URL of the page that is on its way, when one is. */
	pending: URL | undefined;
}

/**
 * The URL of the page that is shown, and of the one that is on its way.
 * The component is rendered again when either changes.
 */
export function useLocation(): UseLocationResult {
	const navigation = useNavigation();
	const [location, setLocation] = useState(navigation.location());

	useEffect(() => {
		const update = () => setLocation(navigation.location());
		// What changed between the render and this.
		update();
		return navigation.subscribe(update);
	}, [navigation]);

	return {
		current: new URL(location.current),
		pending:
			location.pending === undefined ? undefined : new URL(location.pending),
	};
}

/**
 * Goes to a URL, as a `Link` does when it is clicked: a page of the app
 * without loading a document, and anything else by loading it.
 */
export function useNavigate(): (
	to: string | URL,
	options?: NavigateOptions,
) => Promise<boolean> {
	return useNavigation().navigate;
}

/** What `useNavigationBlocker` gives. */
export type NavigationBlocker =
	| { isBlocking: false; leave?: undefined; stay?: undefined }
	| {
			/** A navigation is held back, and waits for one of the two. */
			isBlocking: true;
			/** Lets it go on. The blocking is over then. */
			leave(): void;
			/** Stays on the page. */
			stay(): void;
	  };

/**
 * Holds navigations to another page back while the condition is true, for
 * a page with something on it that would be lost. When one is held, the
 * component is rendered again with `isBlocking`, to ask its reader, and
 * `leave` or `stay` is what the answer calls.
 *
 * While the condition is true the browser asks before the document is
 * left as well, in its own words.
 */
export function useNavigationBlocker(condition: boolean): NavigationBlocker {
	const navigation = useNavigation();
	const [held, setHeld] = useState<{ leave: () => void } | undefined>();

	useEffect(() => {
		if (!condition) return;
		return navigation.block((leave) => setHeld({ leave }));
	}, [navigation, condition]);

	if (!held) return { isBlocking: false };
	return {
		isBlocking: true,
		leave() {
			setHeld(undefined);
			held.leave();
		},
		stay() {
			setHeld(undefined);
		},
	};
}
