// Preact in the browser.
import { h, hydrate } from "preact";
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import type { Navigation } from "../navigation.ts";
import type { BrowserRenderer, Source } from "../renderer.ts";
import { withNavigation } from "./context.ts";
import { Boundary, nest, type Component } from "./nest.ts";

export const renderer: BrowserRenderer<Component> = {
	Boundary,
	mount(element, source, navigation) {
		hydrate(h(Root, { source, navigation }), element);
	},
};

// Hydrated once. When the source shows something else, this renders it:
// nothing is mounted a second time.
function Root(props: { source: Source<Component>; navigation: Navigation }) {
	const { source, navigation } = props;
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

	return withNavigation(navigation, nest(parts));
}
