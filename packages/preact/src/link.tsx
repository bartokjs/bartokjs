import type {
	AnchorHTMLAttributes,
	LooseAnchorHTMLAttributes,
	VNode,
} from "preact";
import { useEffect, useState } from "preact/hooks";
import {
	follow,
	watchLink,
	type NavigateOptions,
	type PrefetchWhen,
} from "@bartokjs/pages/renderer";
import { useLocation, useNavigation } from "./context.ts";

export interface LinkProps
	extends LooseAnchorHTMLAttributes<HTMLAnchorElement>, NavigateOptions {
	/**
	 * When the modules of the link's page are prefetched, before a click. The
	 * default is `"hover"`.
	 */
	prefetch?: PrefetchWhen;
	/** Whether the page's data is prefetched at the same time. */
	preload?: boolean;
}

// Whether two URLs are one page: a fragment is a place on it.
const samePage = (a: URL, b: URL) =>
	a.origin === b.origin && a.pathname === b.pathname && a.search === b.search;

/**
 * A link that navigates to a page of the app without a full page load. Renders
 * an `<a>`, and takes the props of an `<a>`.
 *
 * Sets two attributes for style sheets:
 *
 * - `aria-current="page"` when it links to the page that is shown.
 * - `data-pending` while the page that it links to is being navigated to.
 */
export function Link(props: LinkProps): VNode<any> {
	const {
		ref,
		replace,
		scroll,
		prefetch = "hover",
		preload = false,
		onClick,
		...rest
	} = props;
	const href = typeof rest.href === "string" ? rest.href : undefined;

	const navigation = useNavigation();
	const { current, pending } = useLocation();
	// The element, for what watches it. Kept as state and not in a ref: it
	// is given on to the `ref` that the link was given, too.
	const [element, setElement] = useState<HTMLAnchorElement | null>(null);

	useEffect(() => {
		if (!element || href === undefined) return;
		return watchLink(element, prefetch, () =>
			navigation.prefetch(href, preload),
		);
	}, [navigation, element, href, prefetch, preload]);

	let target: URL | undefined;
	if (href !== undefined) {
		try {
			target = new URL(href, current);
		} catch {
			// Not a URL: the browser's to make something of.
		}
	}

	const isCurrent = target !== undefined && samePage(target, current);
	const given = rest["aria-current"] !== undefined;
	// A document can be shown at another address than it was rendered for,
	// as a static site's `404.html` is. Taking a page over changes no
	// attribute, so the element has the mark of that other address until
	// this sets it. After the first time it changes nothing.
	useEffect(() => {
		if (!element || given) return;
		if (isCurrent) element.setAttribute("aria-current", "page");
		else element.removeAttribute("aria-current");
	}, [element, given, isCurrent]);

	return (
		<a
			aria-current={isCurrent ? "page" : undefined}
			data-pending={
				target && pending && samePage(target, pending) ? "" : undefined
			}
			// The loose type is the element's own, but for which roles a link
			// with an `href` may have, which is not checked here.
			{...(rest as AnchorHTMLAttributes<HTMLAnchorElement>)}
			ref={(mounted) => {
				setElement(mounted);
				if (typeof ref === "function") ref(mounted);
				else if (ref) ref.current = mounted;
			}}
			onClick={(event) => {
				onClick?.(event);
				void follow(event, navigation, { replace, scroll });
			}}
		/>
	);
}
