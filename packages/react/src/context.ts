// How a component of React reaches the navigation: a context that both
// halves of the renderer put around a page.
import {
	createContext,
	createElement,
	useContext,
	useEffect,
	useState,
	type ReactElement,
} from "react";
import type {
	NavigateOptions,
	Navigation,
	Reach,
} from "@bartokjs/pages/renderer";

const NavigationContext = createContext<Navigation | undefined>(undefined);

/** An element with what a page's components reach around it. */
export function within(reach: Reach, children: ReactElement): ReactElement {
	return withNavigation(reach.navigation, children);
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
