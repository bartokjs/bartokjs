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
import { within } from "./context.ts";
import { Boundary, nest, type Component } from "./nest.ts";

export const renderer: BrowserRenderer<Component> = {
	Boundary,
	mount(element, source, reach, rendered) {
		(rendered ? hydrate : render)(h(Root, { source, reach }), element);
	},
};

// Hydrated once, or rendered once into an empty element. When the source shows something else, this renders it:
// nothing is mounted a second time.
function Root(props: { source: Source<Component>; reach: Reach }) {
	const { source, reach } = props;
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
		source.committed(parts);
	}, [source, parts]);

	return within(
		reach,
		nest(parts, (element, index) =>
			h(Catch, { source, parts, index }, element),
		),
		source.url(parts),
		source.params(parts),
		source.pattern(parts),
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
