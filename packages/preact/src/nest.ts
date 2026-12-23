// What the server and the browser share of Preact: the parts of a page as
// one element, and the plain boundary.
import { h, type ComponentType, type VNode } from "preact";
import type { BoundaryProps, Part } from "@bartokjs/pages/renderer";

/** A Preact component with any props. */
export type Component = ComponentType<any>;

/**
 * Nests the parts into one element, with each part as the child of the part
 * before it.
 *
 * @param around Called with each part's element, which contains the parts
 * inside it, and with the part's index. Its return value replaces the element.
 */
export function nest(
	parts: readonly Part<Component>[],
	around?: (element: VNode<any>, index: number) => VNode<any>,
): VNode<any> {
	let element: VNode<any> | undefined;
	for (let index = parts.length - 1; index >= 0; index--) {
		const { component, props } = parts[index]!;
		element =
			element === undefined
				? h(component, props)
				: h(component, props, element);
		if (around) element = around(element, index);
	}

	return element!;
}

/**
 * The plain boundary, shown for a level that failed when the app has no
 * boundary of its own.
 */
export function Boundary({ status }: BoundaryProps): VNode<any> {
	return h(
		"main",
		null,
		h("h1", null, String(status)),
		h("p", null, status === 404 ? "Not found." : "Something went wrong."),
	);
}
