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
	 * When the modules of a link's page are imported before the click.
	 * `"hover"` unless said.
	 */
	prefetch?: PrefetchLinksWhen;
	/** Whether the page's data is asked for at that time too. */
	preload?: boolean;
}

/**
 * A `<div>` whose links go to the pages of the app without loading a
 * document, whoever wrote them: for HTML that comes as it is, from a CMS
 * or from Markdown (`dangerouslySetInnerHTML`), where no `Link` can be.
 * It takes what a `<div>` takes.
 *
 * Which clicks it follows is as for a `Link`: a link with a `target`, a
 * `download` or `rel="external"` is the browser's, and so is one to what
 * is no page of the app. It listens once, on the `<div>`, so the links may
 * come and go. They are told nothing of where the app is (`aria-current`
 * and `data-pending` are a `Link`'s).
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
