import { h, type ComponentChildren, type VNode } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";
import { useBrowser } from "./context.ts";

/** Props of `ClientOnly`. */
export interface ClientOnlyProps {
	/**
	 * The content that the server renders in place of the children. The
	 * browser shows it until it has rendered the children, and while the
	 * children wait. By default, nothing.
	 */
	fallback?: ComponentChildren;
	/**
	 * The content for the browser, or a function that returns it. The
	 * function is called in the browser alone.
	 */
	children?: ComponentChildren | (() => ComponentChildren);
}

/**
 * Renders its children in the browser alone. The server renders `fallback`
 * in their place, and the browser renders the children after it has
 * hydrated the page. On a page that the browser navigates to, the children
 * are rendered at once.
 *
 * With `suspense: true` in the options of `pages()`, `ClientOnly` is also a
 * `Suspense` boundary with the same fallback, for children that wait, such
 * as a `lazy()` component of `preact/compat`.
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
export function ClientOnly(props: ClientOnlyProps): VNode<any> {
	const { fallback = null, children } = props;
	// Nothing on the server. In the browser, whether the page was on the
	// screen before this was rendered: what is hydrated has to be what the
	// server rendered.
	const browser = useBrowser();
	const [shown, setShown] = useState(() => browser?.mounted() === true);
	// Before the browser paints, so that the fallback of a page that the
	// browser renders by itself is never seen.
	useLayoutEffect(() => {
		if (browser) setShown(true);
	}, [browser]);

	const content = shown
		? typeof children === "function"
			? children()
			: children
		: fallback;
	const Waits = browser?.Suspense;
	return Waits ? h(Waits, { fallback }, content) : <>{content}</>;
}
