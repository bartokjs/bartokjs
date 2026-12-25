// What the server and the browser share of Solid: the parts of a page as
// one tree, and the plain boundary. It is one code for both, so that the
// browser takes over what the server rendered: the two count the same
// owners on the way down.
//
// Written without JSX, with `createComponent()` and `dynamic()`, which are
// the same call on both sides: a package of this needs no compiler.
import {
	createEffect,
	createMemo,
	createProjection,
	Errored,
	merge,
	type Accessor,
	type Component as SolidComponent,
} from "solid-js";
import {
	createComponent,
	dynamic,
	HydrationScript,
	type JSX,
} from "@solidjs/web";
import type { BoundaryProps, Part } from "@bartokjs/pages/renderer";
import { within, type Reached } from "./context.ts";

/** A Solid component with any props. */
export type Component = SolidComponent<any>;

type Parts = readonly Part<Component>[];

/** Told of what a part threw, with the part's index. */
export type Thrown = (index: number, error: unknown) => void;

export interface RootProps {
	/** The parts that are shown. */
	parts: Accessor<Parts>;
	reached: Reached;
	/** Called when parts are on the screen, in the browser. */
	committed?: (parts: Parts) => void;
	/**
	 * The nonce of the document's content security policy, on the server:
	 * Solid's script for taking a page over is an inline one.
	 */
	nonce?: string | undefined;
	/**
	 * Called with what a part threw. Without it, as on the server, what a
	 * part throws is thrown on, out of the render.
	 */
	thrown?: Thrown;
}

/**
 * The page: Solid's own script for taking a page over, which is nothing in
 * the browser, and the parts, each inside the one before it.
 */
export function Root(props: RootProps): JSX.Element {
	const { parts, reached, committed, thrown, nonce } = props;

	// After what is rendered is in the document, and before the browser
	// paints. Nothing on the server, where no effect runs.
	createEffect(parts, (shown) => {
		committed?.(shown);
	});

	return [
		createComponent(HydrationScript, nonce === undefined ? {} : { nonce }),
		within(reached, () => level(parts, 0, thrown)),
	] as unknown as JSX.Element;
}

const level = (parts: Accessor<Parts>, index: number, thrown?: Thrown) =>
	createComponent(Level, { parts, index, thrown });

// One part, and inside it (as its `children`) the next one. It stays where
// it is for as long as the part at its index has the same component: its
// props then change under it, each by itself. Another component there is
// rendered anew, with everything inside it.
function Level(given: {
	parts: Accessor<Parts>;
	index: number;
	thrown?: Thrown | undefined;
}): JSX.Element {
	// Not reactive: given once, by `level()` above.
	const { parts, index, thrown } = given;

	const Shown = dynamic(createMemo(() => parts()[index]?.component));

	// The part's props as a store, into which every new set of props is
	// reconciled: what reads one of them is told when that one changes, and
	// what did not change in a list is the same object as before.
	const own = createProjection<object>(
		() => parts()[index]?.props ?? {},
		null,
		{
			key: null,
		},
	);

	const inside = () =>
		createComponent(
			Shown,
			merge(own, {
				get children() {
					return level(parts, index + 1, thrown);
				},
			}),
		);

	// Around each part: what the part throws while it is rendered, or what
	// something inside it does that no `<Errored>` of the app's own catches.
	// An error thrown inside a part is that part's, and not that of the part
	// around it, whose own boundary is further out.
	return createComponent(Errored, {
		fallback: (error) => {
			// On the server the page fails of it.
			if (!thrown) throw error();
			thrown(index, error());
			// Nothing in the part's place until the source shows other
			// parts.
			return undefined;
		},
		get children() {
			return inside();
		},
	});
}

// An element by its tag, without JSX.
const element = (tag: string) => {
	const Tag = dynamic(() => tag);
	return (children: () => JSX.Element): JSX.Element =>
		createComponent(Tag, {
			get children() {
				return children();
			},
		});
};

const main = element("main");
const h1 = element("h1");
const p = element("p");

/**
 * The plain boundary, shown for a level that failed when the app has no
 * boundary of its own.
 */
export function Boundary(props: BoundaryProps): JSX.Element {
	return main(() => [
		h1(() => String(props.status)),
		p(() => (props.status === 404 ? "Not found." : "Something went wrong.")),
	]);
}
