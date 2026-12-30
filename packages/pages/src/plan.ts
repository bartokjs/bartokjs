// A page as a list of components with their props: what a renderer is
// given, on the server and in the browser. Which level's boundary stands
// for what is decided here, so that a renderer does nothing but put the
// parts inside each other. What the levels say of the document's head is
// collected here too, by the same rule.
import type { HeadInfo, HeadOf, HeadProps } from "./head.ts";
import {
	propsAt,
	renderedUrlOf,
	type Failure,
	type PagePayload,
} from "./payload.ts";

/** Props of a `Boundary`: the status code, and the data of a refusal. */
export interface BoundaryProps {
	status: number;
	data: unknown;
	/**
	 * The thrown value, when the boundary replaces a part that threw while
	 * the browser rendered it. The status code is then 500.
	 */
	error?: unknown;
}

/**
 * Type of the `boundaryHead` export of a page or a layout: the page's head
 * while the level's `Boundary` is shown, as `head` is the head of the
 * level's component.
 */
export type BoundaryHead = HeadOf<BoundaryProps>;

/**
 * Exports of a layout's or a page's module that `plan()` and `headOf()`
 * read.
 */
export interface Level<Component = unknown> {
	readonly default?: Component;
	readonly Boundary?: Component;
	readonly head?: HeadOf<any, any>;
	readonly boundaryHead?: BoundaryHead;
}

/** A component and the props that it is rendered with. */
export interface Part<Component = unknown> {
	readonly component: Component;
	readonly props: object;
}

/**
 * Returns the parts of a page: its layouts and then the page, from the
 * outside in, each with its props. Every part is rendered inside the part
 * before it.
 *
 * When a level failed, the nearest `Boundary` from that level outward is
 * the last part, inside the layouts outside the level.
 *
 * @param page The page's module. It can be missing when a level failed
 * before the page was needed.
 * @param fallback The renderer's boundary, for when the app has none.
 */
export function plan<Component>(
	layouts: readonly Level<Component>[],
	page: Level<Component> | undefined,
	payload: PagePayload,
	fallback: Component,
): Part<Component>[] {
	const { failure } = payload;
	const shown = failure
		? Math.min(failure.level, layouts.length)
		: layouts.length;

	const parts: Part<Component>[] = [];
	for (let level = 0; level < shown; level++) {
		const component = layouts[level]!.default;
		if (component !== undefined) {
			parts.push({ component, props: propsAt(payload, level) });
		}
	}

	if (failure) {
		let component = fallback;
		for (let level = failure.level; level >= 0; level--) {
			const found = (level < layouts.length ? layouts[level] : page)?.Boundary;
			if (found !== undefined) {
				component = found;
				break;
			}
		}

		const props: BoundaryProps = {
			status: failure.status,
			data: failure.data,
		};
		if ("error" in failure) props.error = failure.error;
		parts.push({ component, props });
	} else {
		parts.push({
			component: page!.default!,
			props: propsAt(payload, layouts.length),
		});
	}

	return parts;
}

/**
 * Returns the failure for a part that threw while it was rendered. The
 * part's level fails with the status code 500, as a level whose load
 * function throws does on the server.
 *
 * When the part is itself a boundary, the level outside the boundary's own
 * level fails, and the next boundary outward is shown in that level's place.
 * Outside the outermost level, there is only the plain boundary and no
 * layout. When the plain boundary throws, there is nothing left to show,
 * and `thrownAt()` returns `undefined`.
 *
 * @param index The part's index in what `plan()` returns for the same page.
 */
export function thrownAt(
	layouts: readonly Level[],
	page: Level | undefined,
	payload: PagePayload,
	index: number,
	error: unknown,
): Failure | undefined {
	const { failure } = payload;
	const thrown = (level: number): Failure => ({
		level,
		status: 500,
		data: undefined,
		error,
	});
	const shown = failure
		? Math.min(failure.level, layouts.length)
		: layouts.length;

	let part = 0;
	for (let level = 0; level < shown; level++) {
		if (layouts[level]!.default === undefined) continue;
		if (part++ === index) return thrown(level);
	}

	if (!failure) return thrown(layouts.length);

	for (let level = failure.level; level >= 0; level--) {
		const found = level < layouts.length ? layouts[level] : page;
		if (found?.Boundary !== undefined) return thrown(level - 1);
	}

	return undefined;
}

/**
 * Returns the head declarations of a page's levels, from the outside in:
 * the `head` of each level that is shown, called with the props of the
 * level's component. A level without a component contributes its `head`
 * too.
 *
 * When a level failed, the levels outside it contribute their `head`,
 * followed by the `boundaryHead` of the level whose `Boundary` is shown.
 *
 * @param url The page's URL. A level receives it without its fragment.
 */
export function headOf(
	layouts: readonly Level[],
	page: Level | undefined,
	payload: PagePayload,
	url: string,
): HeadProps[] {
	const { failure } = payload;
	const shown = failure
		? Math.min(failure.level, layouts.length)
		: layouts.length;

	// Without the fragment, which the server is never told: the two say
	// the same of a page.
	const at = new URL(url);
	at.hash = "";
	const info: HeadInfo = {
		url: at,
		renderedUrl: new URL(renderedUrlOf(payload, at)),
		params: payload.params,
	};
	const calls: HeadProps[] = [];
	const say = (head: HeadOf<any, any> | undefined, props: object) => {
		const said = typeof head === "function" ? head(props, info) : head;
		// A function that returns nothing says nothing.
		if (said) calls.push(said);
	};

	for (let level = 0; level < shown; level++) {
		say(layouts[level]!.head, propsAt(payload, level));
	}

	if (failure) {
		for (let level = failure.level; level >= 0; level--) {
			const found = level < layouts.length ? layouts[level] : page;
			if (found?.Boundary !== undefined) {
				const props: BoundaryProps = {
					status: failure.status,
					data: failure.data,
				};
				if ("error" in failure) props.error = failure.error;
				say(found.boundaryHead, props);
				break;
			}
		}
	} else {
		say(page!.head, propsAt(payload, layouts.length));
	}

	return calls;
}
