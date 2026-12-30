// React in the browser.
import {
	Component as ReactComponent,
	createElement,
	startTransition,
	useEffect,
	useLayoutEffect,
	useState,
	type ReactNode,
} from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import {
	hotExportsOf,
	type BrowserRenderer,
	type Part,
	type Reach,
	type Source,
} from "@bartokjs/pages/renderer";
import { within } from "./context.ts";
import { Boundary, nest, type Component } from "./nest.ts";

export const renderer: BrowserRenderer<Component> = {
	Boundary,
	mount(element, source, reach, rendered) {
		const root = createElement(Root, { source, reach });
		if (rendered) hydrateRoot(element, root);
		else createRoot(element).render(root);
	},
};

if (import.meta.env.DEV) {
	// React's fast refresh gives a module up, and the document is loaded
	// again, when the module exports something that is no component and is
	// not what it was. A page or a layout has such exports (`head`),
	// which the pages bring to the screen themselves. Vite's plugin for
	// React asks this which exports it is to leave alone.
	(
		window as {
			__getReactRefreshIgnoredExports?: (module: {
				id: string;
			}) => readonly string[];
		}
	).__getReactRefreshIgnoredExports = ({ id }) => hotExportsOf(id);
}

// Hydrated once, or rendered once into an empty element. When the source shows something else, this renders it:
// nothing is mounted a second time.
function Root(props: { source: Source<Component>; reach: Reach }) {
	const { source, reach } = props;
	const [parts, setParts] = useState(source.current());

	useEffect(() => {
		// A transition: a page that waits for something stays behind the one
		// that is shown until it has it, and is not a fallback in between.
		const update = () => startTransition(() => setParts(source.current()));
		// What changed between the render and this.
		update();
		return source.subscribe(update);
	}, [source]);

	// Before the browser paints: the page is scrolled to where it belongs
	// in the same frame that it appears in.
	useLayoutEffect(() => {
		source.committed(parts);
	}, [source, parts]);

	// What a part threw. The source shows other parts when it is told, and
	// those are rendered at once, before the browser paints: not as a
	// transition, behind which the place of the part would be empty.
	const failed = (index: number, error: unknown) => {
		source.failed(parts, index, error);
		setParts(source.current());
	};

	return within(
		reach,
		nest(parts, (element, index) =>
			createElement(Catch, { parts, index, failed }, element),
		),
		source.url(parts),
		source.params(parts),
		source.pattern(parts),
		source.rendered(parts),
	);
}

interface CatchProps {
	parts: readonly Part<Component>[];
	index: number;
	failed: (index: number, error: unknown) => void;
	children?: ReactNode;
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
class Catch extends ReactComponent<CatchProps, CatchState> {
	override state: CatchState = { parts: this.props.parts, thrown: false };

	static getDerivedStateFromProps(
		props: CatchProps,
		state: CatchState,
	): Partial<CatchState> | null {
		return props.parts === state.parts
			? null
			: { parts: props.parts, thrown: false };
	}

	static getDerivedStateFromError(): Partial<CatchState> {
		return { thrown: true };
	}

	override componentDidCatch(error: unknown): void {
		this.props.failed(this.props.index, error);
	}

	override render(): ReactNode {
		return this.state.thrown ? null : this.props.children;
	}
}
