// What the server and the browser share of Preact: the parts of a page as
// one element, and the plain boundary.
import { h, type ComponentType, type VNode } from "preact";
import type { BoundaryProps, Part } from "@bartokjs/pages/renderer";

/** A component of Preact, whatever its props. */
export type Component = ComponentType<any>;

/**
 * The parts as an element: each is the child of the one before it.
 *
 * @param around Given each part's element with what is inside it, and
 * which part it is: what it returns is there in the element's place.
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

/** Shown for a level that failed, where the app has no boundary. */
export function Boundary({ status }: BoundaryProps): VNode<any> {
	return h(
		"main",
		null,
		h("h1", null, String(status)),
		h("p", null, status === 404 ? "Not found." : "Something went wrong."),
	);
}
