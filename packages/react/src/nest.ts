// What the server and the browser share of React: the parts of a page as
// one element, and the plain boundary.
import { createElement, type ComponentType, type ReactElement } from "react";
import type { BoundaryProps, Part } from "@bartokjs/pages/renderer";

/** A component of React, whatever its props. */
export type Component = ComponentType<any>;

/**
 * The parts as an element: each is the child of the one before it.
 *
 * @param around Given each part's element with what is inside it, and
 * which part it is: what it returns is there in the element's place.
 */
export function nest(
	parts: readonly Part<Component>[],
	around?: (element: ReactElement, index: number) => ReactElement,
): ReactElement {
	let element: ReactElement | undefined;
	for (let index = parts.length - 1; index >= 0; index--) {
		const { component, props } = parts[index]!;
		element =
			element === undefined
				? createElement(component, props)
				: createElement(component, props, element);
		if (around) element = around(element, index);
	}

	return element!;
}

/** Shown for a level that failed, where the app has no boundary. */
export function Boundary({ status }: BoundaryProps): ReactElement {
	return createElement(
		"main",
		null,
		createElement("h1", null, String(status)),
		createElement(
			"p",
			null,
			status === 404 ? "Not found." : "Something went wrong.",
		),
	);
}
