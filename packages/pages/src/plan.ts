// A page as a list of components with their props: what a renderer is
// given, on the server and in the browser. Which level's boundary stands
// for what is decided here, so that a renderer does nothing but put the
// parts inside each other. What the levels say of the document's head is
// collected here too, by the same rule.
import type { HeadInfo, HeadOf, HeadProps } from "./head.ts";
import { propsAt, type PagePayload } from "./payload.ts";

/** What a `Boundary` is given: the status, and the data of a refusal. */
export interface BoundaryProps {
	status: number;
	data: unknown;
}

/**
 * The `boundaryHead` that a page or a layout exports: the head of the
 * page while the level's `Boundary` is shown, as `head` is that of the
 * level's component.
 */
export type BoundaryHead = HeadOf<BoundaryProps>;

/** What is read here of a layout's or a page's module. */
export interface Level<Component = unknown> {
	readonly default?: Component;
	readonly Boundary?: Component;
	readonly head?: HeadOf<any, any>;
	readonly boundaryHead?: BoundaryHead;
}

/** A component and what it is rendered with. */
export interface Part<Component = unknown> {
	readonly component: Component;
	readonly props: object;
}

/**
 * The page and its layouts from the outside in, each with its props: every
 * part is rendered inside the one before it.
 *
 * Where a level failed, the nearest `Boundary` from that level outward is
 * the last part, inside the layouts outside the level.
 *
 * @param page The page's module. It may be missing when a level failed
 * before the page was needed.
 * @param fallback The boundary where the app has none: the renderer's.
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
 * What the levels of a page say of the document's head, from the outside
 * in: the `head` of each level that is shown, which is given the props of
 * the level's component. A level without a component has one all the same.
 *
 * Where a level failed, the levels outside it say theirs, and then the
 * `boundaryHead` of the level whose `Boundary` is shown.
 *
 * @param url The URL of the page. A level is given it without its
 * fragment.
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
	const info: HeadInfo = { url: at, params: payload.params };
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
				say(found.boundaryHead, props);
				break;
			}
		}
	} else {
		say(page!.head, propsAt(payload, layouts.length));
	}

	return calls;
}
