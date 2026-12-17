// A page as an element of Preact: the same for the server, which renders it
// to a string, and for the browser, which hydrates that.
import { h, type ComponentType, type VNode } from "preact";
import { propsAt, type PagePayload } from "./payload.ts";

/** What a `Boundary` is given: the status, and the data of a refusal. */
export interface BoundaryProps {
	status: number;
	data: unknown;
}

/** What `tree` reads of a layout's or a page's module. */
export interface Rendered {
	readonly default?: ComponentType<any>;
	readonly Boundary?: ComponentType<BoundaryProps>;
}

/**
 * The page inside its layouts, each with its props.
 *
 * Where a level failed, the nearest `Boundary` from that level outward is
 * in its place, inside the layouts outside the level.
 *
 * @param page The page's module. It may be missing when a level failed
 * before the page was needed.
 */
export function tree(
	layouts: readonly Rendered[],
	page: Rendered | undefined,
	payload: PagePayload,
): VNode<any> {
	const { failure } = payload;

	let element: VNode<any>;
	if (failure) {
		let Boundary: ComponentType<BoundaryProps> = DefaultBoundary;
		for (let level = failure.level; level >= 0; level--) {
			const found = (level < layouts.length ? layouts[level] : page)?.Boundary;
			if (found) {
				Boundary = found;
				break;
			}
		}

		element = h(Boundary, { status: failure.status, data: failure.data });
	} else {
		element = h(page!.default!, propsAt(payload, layouts.length));
	}

	const shown = failure
		? Math.min(failure.level, layouts.length)
		: layouts.length;
	for (let level = shown - 1; level >= 0; level--) {
		const Layout = layouts[level]!.default;
		if (Layout) element = h(Layout, propsAt(payload, level), element);
	}

	return element;
}

function DefaultBoundary({ status }: BoundaryProps) {
	return h(
		"main",
		null,
		h("h1", null, String(status)),
		h("p", null, status === 404 ? "Not found." : "Something went wrong."),
	);
}
