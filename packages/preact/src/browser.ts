// Preact in the browser.
import {
	Component as PreactComponent,
	h,
	hydrate,
	render,
	type ComponentChildren,
} from "preact";
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import type {
	BrowserRenderer,
	Part,
	Reach,
	Source,
} from "@bartokjs/pages/renderer";
import { inBrowser, within, type Browser } from "./context.ts";
import { Boundary, nest, type Component } from "./nest.ts";

/**
 * Creates the browser's half of the renderer.
 *
 * @param Suspense The `Suspense` of `preact/compat`, for an app whose
 * parts wait: `<ClientOnly>` is then such a boundary too.
 */
export function browserRenderer(
	Suspense?: Browser["Suspense"],
): BrowserRenderer<Component> {
	return {
		Boundary,
		mount(element, source, reach, rendered) {
			let mounted = !rendered;
			const browser: Browser = { mounted: () => mounted };
			if (Suspense) browser.Suspense = Suspense;
			const onMounted = () => {
				mounted = true;
			};
			(rendered ? hydrate : render)(
				h(Root, { source, reach, browser, onMounted }),
				element,
			);
		},
	};
}

export const renderer: BrowserRenderer<Component> = browserRenderer();

// Hydrated once, or rendered once into an empty element. When the source shows something else, this renders it:
// nothing is mounted a second time.
function Root(props: {
	source: Source<Component>;
	reach: Reach;
	browser: Browser;
	onMounted: () => void;
}) {
	const { source, reach, browser, onMounted } = props;
	const [parts, setParts] = useState(source.current());

	useEffect(() => {
		const update = () => setParts(source.current());
		// What changed between the render and this.
		update();
		return source.subscribe(update);
	}, [source]);

	// Before the browser paints: the page is scrolled to where it belongs
	// in the same frame that it appears in.
	useLayoutEffect(() => {
		// After the layout effects of everything inside: a `<ClientOnly>`
		// that is rendered from now on has nothing of the server's to be.
		onMounted();
		source.committed(parts);
	}, [source, parts, onMounted]);

	return inBrowser(
		browser,
		within(
			reach,
			nest(parts, (element, index) =>
				h(Catch, { source, parts, index }, element),
			),
			source.url(parts),
			source.params(parts),
			source.pattern(parts),
			source.rendered(parts),
		),
	);
}

interface CatchProps {
	source: Source<Component>;
	parts: readonly Part<Component>[];
	index: number;
	children?: ComponentChildren;
}

interface CatchState {
	parts: readonly Part<Component>[];
	thrown: boolean;
}

// Around each part: what the part throws while it is rendered, or what
// something inside it does that no boundary of the app's own catches, is
// the source's to hear of, which then shows other parts. Until those are
// here nothing is in the part's place, and with them this is as it was
// before anything was thrown.
class Catch extends PreactComponent<CatchProps, CatchState> {
	override state: CatchState = { parts: this.props.parts, thrown: false };

	static override getDerivedStateFromProps(
		props: CatchProps,
		state: CatchState,
	): Partial<CatchState> | null {
		return props.parts === state.parts
			? null
			: { parts: props.parts, thrown: false };
	}

	static override getDerivedStateFromError(): Partial<CatchState> {
		return { thrown: true };
	}

	override componentDidCatch(error: unknown): void {
		const { source, parts, index } = this.props;
		source.failed(parts, index, error);
	}

	render(): ComponentChildren {
		return this.state.thrown ? null : this.props.children;
	}
}
