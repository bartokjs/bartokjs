import {
	useCallback,
	useEffect,
	useState,
	type HTMLAttributes,
	type ReactElement,
	type Ref,
} from "react";
import {
	followIn,
	watchLinks,
	type NavigateOptions,
	type PrefetchLinksWhen,
} from "@bartokjs/pages/renderer";
import { useNavigation } from "./context.ts";

export interface LinkContainerProps
	extends HTMLAttributes<HTMLDivElement>, NavigateOptions {
	/** The element, as every component of React 19 takes it. */
	ref?: Ref<HTMLDivElement>;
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
export function LinkContainer(props: LinkContainerProps): ReactElement {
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

	const mounted = useCallback(
		(element: HTMLDivElement) => {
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
		if (!element) return;
		return watchLinks(element, prefetch, (url) =>
			navigation.prefetch(url, preload),
		);
	}, [navigation, element, prefetch, preload]);

	return (
		<div
			{...rest}
			ref={mounted}
			onClick={(event) => {
				onClick?.(event);
				void followIn(event, navigation, { replace, scroll });
			}}
		/>
	);
}
