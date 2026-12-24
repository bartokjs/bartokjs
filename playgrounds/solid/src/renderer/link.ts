import { createEffect, createMemo, merge, omit } from "solid-js";
import { createComponent, dynamic, type JSX } from "@solidjs/web";
import {
	follow,
	watchLink,
	type NavigateOptions,
	type PrefetchWhen,
} from "@bartokjs/pages/renderer";
import { useLocation, useReached } from "./context.ts";

export interface LinkProps
	extends
		Omit<JSX.AnchorHTMLAttributes<HTMLAnchorElement>, "ref" | "onClick">,
		NavigateOptions {
	ref?: (element: HTMLAnchorElement) => void;
	onClick?: (event: MouseEvent) => void;
	/**
	 * When the modules of the link's page are prefetched, before a click. The
	 * default is `"hover"`.
	 */
	prefetch?: PrefetchWhen;
	/** Whether the page's data is prefetched at the same time. */
	preload?: boolean;
}

// An `<a>`, without JSX: the same call on the server and in the browser.
const Anchor = dynamic(() => "a");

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
export function Link(props: LinkProps): JSX.Element {
	const { navigation } = useReached().reach;
	const location = useLocation();
	let element: HTMLAnchorElement | undefined;

	const href = () => (typeof props.href === "string" ? props.href : undefined);
	const target = createMemo(() => {
		const to = href();
		if (to === undefined) return undefined;
		try {
			return new URL(to, location.current);
		} catch {
			// Not a URL: the browser's to make something of.
			return undefined;
		}
	});

	// In the browser alone, once the element is there, and again when what
	// it is watched for changes.
	createEffect(
		() => [href(), props.prefetch ?? "hover", props.preload ?? false] as const,
		([to, prefetch, preload]) => {
			if (!element || to === undefined) return;
			return watchLink(element, prefetch, () =>
				navigation.prefetch(to, preload),
			);
		},
	);

	return createComponent(
		Anchor,
		merge(
			{
				get "aria-current"() {
					const to = target();
					return to && samePage(to, location.current) ? "page" : undefined;
				},
				get "data-pending"() {
					const to = target();
					const { pending } = location;
					return to && pending && samePage(to, pending) ? "" : undefined;
				},
			},
			omit(props, "replace", "scroll", "prefetch", "preload"),
			{
				ref(mounted: HTMLAnchorElement) {
					element = mounted;
					props.ref?.(mounted);
				},
				onClick(event: MouseEvent) {
					props.onClick?.(event);
					void follow(event, navigation, {
						...(props.replace !== undefined && { replace: props.replace }),
						...(props.scroll !== undefined && { scroll: props.scroll }),
					});
				},
			},
		),
	);
}
