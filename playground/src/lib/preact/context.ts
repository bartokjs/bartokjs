// How a component of Preact reaches the navigation: a context that both
// halves of the renderer put around a page.
import { createContext, h, type VNode } from "preact";
import { useContext, useEffect, useState } from "preact/hooks";
import type { Navigation, NavigateOptions } from "../navigation.ts";

const NavigationContext = createContext<Navigation | undefined>(undefined);

/** An element with the navigation around it. */
export function withNavigation(
	navigation: Navigation,
	children: VNode<any>,
): VNode<any> {
	return h(NavigationContext.Provider, { value: navigation }, children);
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
