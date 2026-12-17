// A page as a list of components with their props: what a renderer is
// given, on the server and in the browser. Which level's boundary stands
// for what is decided here, so that a renderer does nothing but put the
// parts inside each other.
import { propsAt, type PagePayload } from "./payload.ts";

/** What a `Boundary` is given: the status, and the data of a refusal. */
export interface BoundaryProps {
	status: number;
	data: unknown;
}

/** What `plan` reads of a layout's or a page's module. */
export interface Level<Component = unknown> {
	readonly default?: Component;
	readonly Boundary?: Component;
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
