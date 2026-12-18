// A page as a list of components with their props: what a renderer is
// given, on the server and in the browser. Which level's boundary stands
// for what is decided here, so that a renderer does nothing but put the
// parts inside each other. What the levels say of the document's head is
// collected here too, by the same rule.
import type { HeadInfo, HeadOf, HeadProps } from "./head.ts";
import { propsAt, type Failure, type PagePayload } from "./payload.ts";

/** What a `Boundary` is given: the status, and the data of a refusal. */
export interface BoundaryProps {
	status: number;
	data: unknown;
	/**
	 * What was thrown, where the boundary stands for something that threw
	 * while it was rendered in the browser. The status is 500 then.
	 */
	error?: unknown;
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
 * The failure that a part is which threw while it was rendered: the level
 * of the part failed, with the status 500, as a level whose load threw
 * does on the server.
 *
 * Where the part is a boundary itself, the level outside the boundary's
 * own failed: the next boundary outward is shown, in that level's place.
 * Outside the outermost level there is the plain boundary and no layout.
 * When that one threw there is nothing left to show, and no failure.
 *
 * @param index Which of the parts that `plan()` gives for the same page.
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
