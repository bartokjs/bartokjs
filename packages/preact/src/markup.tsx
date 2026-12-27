import type { VNode } from "preact";
import { useState } from "preact/hooks";
import {
	MARKUP_ATTRIBUTE,
	sameMarkup,
	type Markup as MarkupValue,
} from "@bartokjs/pages/renderer";
import { useMarkups } from "./context.ts";
import { LinkContainer, type LinkContainerProps } from "./link-container.tsx";

export interface MarkupProps extends Omit<
	LinkContainerProps,
	"children" | "dangerouslySetInnerHTML" | "value"
> {
	/** The HTML to show: a value that a load function made with `markup()`. */
	value: MarkupValue;
}

/**
 * A `<div>` with the HTML of a `markup()` value. Takes the props of a
 * `LinkContainer`, and handles the links in the HTML as one does.
 *
 * In a document that the server rendered, the page's data does not have the
 * HTML: the browser takes it from this element. A value with the same HTML
 * as the one before it, such as after a refetch, leaves the element as it
 * is.
 */
export function Markup(props: MarkupProps): VNode<any> {
	const { value, ...rest } = props;
	const markups = useMarkups();
	// The value that the element has. A new value with the same HTML is not
	// shown in its place: its HTML is the server's string, and the element's
	// may be what the browser made of that string.
	const [kept, setKept] = useState(value);
	const same = sameMarkup(value, kept);
	if (!same) setKept(value);

	const { html, id } = markups.of(same ? kept : value);
	return (
		<LinkContainer
			{...rest}
			{...(id !== undefined && { [MARKUP_ATTRIBUTE]: id })}
			dangerouslySetInnerHTML={{ __html: html }}
		/>
	);
}
