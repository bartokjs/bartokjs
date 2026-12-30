import {
	Suspense,
	useSyncExternalStore,
	type ReactElement,
	type ReactNode,
} from "react";

/** Props of `ClientOnly`. */
export interface ClientOnlyProps {
	/**
	 * The content that the server renders in place of the children. The
	 * browser shows it until it has rendered the children, and while the
	 * children wait. By default, nothing.
	 */
	fallback?: ReactNode;
	/**
	 * The content for the browser, or a function that returns it. The
	 * function is called in the browser alone.
	 */
	children?: ReactNode | (() => ReactNode);
}

/**
 * Renders its children in the browser alone. The server renders `fallback`
 * in their place, and the browser renders the children after it has
 * hydrated the page. On a page that the browser navigates to, the children
 * are rendered at once.
 *
 * `ClientOnly` is also a `Suspense` boundary with the same fallback, for
 * children that wait, such as a `lazy()` component.
 *
 * ```tsx
 * <ClientOnly fallback={<p>Loading the map…</p>}>
 * 	{() => <Map center={[41, 29]} zoom={window.innerWidth < 600 ? 9 : 11} />}
 * </ClientOnly>
 * ```
 *
 * Pass a function when the content cannot be created on the server, such
 * as an element whose props read `window`.
 */
export function ClientOnly(props: ClientOnlyProps): ReactElement {
	const { fallback = null, children } = props;
	return (
		<Suspense fallback={fallback}>
			<InBrowser fallback={fallback}>{children}</InBrowser>
		</Suspense>
	);
}

const subscribe = () => () => {};
const inBrowser = () => true;
const onServer = () => false;

// Inside the boundary, so that the boundary itself is given nothing new
// while React hydrates what is in it. React says which of the two this
// is: the server's answer while it hydrates, and the browser's for
// everything that it renders by itself.
function InBrowser(props: ClientOnlyProps): ReactNode {
	const { fallback, children } = props;
	return useSyncExternalStore(subscribe, inBrowser, onServer)
		? typeof children === "function"
			? children()
			: children
		: fallback;
}
