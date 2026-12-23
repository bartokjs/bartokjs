import type { HTMLAttributes, VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import {
	followIn,
	watchLinks,
	type NavigateOptions,
	type PrefetchLinksWhen,
} from "@bartokjs/pages/renderer";
import { useNavigation } from "./context.ts";

export interface LinkContainerProps
	extends HTMLAttributes<HTMLDivElement>, NavigateOptions {
	/**
	 * When the modules of a link's page are prefetched, before a click. The
	 * default is `"hover"`.
	 */
	prefetch?: PrefetchLinksWhen;
	/** Whether the page's data is prefetched at the same time. */
	preload?: boolean;
}

/**
 * A `<div>` in which links to the app's pages navigate without a full page
 * load, whoever wrote the links. Use it for HTML from a CMS or from Markdown
 * (`dangerouslySetInnerHTML`), which cannot contain a `Link`. Takes the props
 * of a `<div>`.
 *
 * Handles a click by the same rules as a `Link`. The browser handles a link
 * with `target`, `download`, or `rel="external"`, and a link to a URL that is
 * not a page of the app. One listener on the `<div>` handles every link, so
 * links can be added and removed. The links get no `aria-current` or
 * `data-pending`, which only a `Link` sets.
 */
export function LinkContainer(props: LinkContainerProps): VNode<any> {
	const {
		ref,
		replace,
		scroll,
		prefetch = "hover",
		preload = false,
		onClick,
		...rest
	} = props;

	const navigation = useNavigation();
	const [element, setElement] = useState<HTMLDivElement | null>(null);

	useEffect(() => {
		if (!element) return;
		return watchLinks(element, prefetch, (url) =>
			navigation.prefetch(url, preload),
		);
	}, [navigation, element, prefetch, preload]);

	return (
		<div
			{...rest}
			ref={(mounted) => {
				setElement(mounted);
				if (typeof ref === "function") ref(mounted);
				else if (ref) ref.current = mounted;
			}}
			onClick={(event) => {
				onClick?.(event);
				void followIn(event, navigation, { replace, scroll });
			}}
		/>
	);
}
