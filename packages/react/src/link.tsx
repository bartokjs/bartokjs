import {
	useCallback,
	useEffect,
	useState,
	type AnchorHTMLAttributes,
	type ReactElement,
	type Ref,
} from "react";
import {
	follow,
	watchLink,
	type NavigateOptions,
	type PrefetchWhen,
} from "@bartokjs/pages/renderer";
import { useLocation, useNavigation } from "./context.ts";

export interface LinkProps
	extends AnchorHTMLAttributes<HTMLAnchorElement>, NavigateOptions {
	/** The element, as every component of React 19 takes it. */
	ref?: Ref<HTMLAnchorElement>;
	/**
	 * When the modules of the link's page are imported before the click.
	 * `"hover"` unless said.
	 */
	prefetch?: PrefetchWhen;
	/** Whether the page's data is asked for at that time too. */
	preload?: boolean;
}

// Whether two URLs are one page: a fragment is a place on it.
const samePage = (a: URL, b: URL) =>
	a.origin === b.origin && a.pathname === b.pathname && a.search === b.search;

/**
 * A link that goes to a page of the app without loading a document. It is
 * an `<a>`, and takes what an `<a>` takes.
 *
 * It says of itself what a style sheet may want to know:
 *
 * - `aria-current="page"` when it leads to the page that is shown.
 * - `data-pending` while the page that it leads to is on its way.
 */
export function Link(props: LinkProps): ReactElement {
	const {
		ref,
		replace,
		scroll,
		prefetch = "hover",
		preload = false,
		onClick,
		...rest
	} = props;
	const { href } = rest;

	const navigation = useNavigation();
	const { current, pending } = useLocation();
	// The element, for what watches it. Kept as state and not in a ref: it
	// is given on to the `ref` that the link was given, too.
	const [element, setElement] = useState<HTMLAnchorElement | null>(null);
	const mounted = useCallback(
		(element: HTMLAnchorElement) => {
			setElement(element);
			// A function may give back what undoes it. Then that is called
			// when the element goes, and the function is not, with `null`.
			let undo: void | (() => void);
			if (typeof ref === "function") undo = ref(element);
			else if (ref) ref.current = element;

			return () => {
				setElement(null);
				if (typeof undo === "function") undo();
				else if (typeof ref === "function") ref(null);
				else if (ref) ref.current = null;
			};
		},
		[ref],
	);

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

	return (
		<a
			aria-current={target && samePage(target, current) ? "page" : undefined}
			data-pending={
				target && pending && samePage(target, pending) ? "" : undefined
			}
			{...rest}
			ref={mounted}
			onClick={(event) => {
				onClick?.(event);
				void follow(event, navigation, { replace, scroll });
			}}
		/>
	);
}
