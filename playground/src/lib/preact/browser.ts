// Preact in the browser.
import { h, hydrate } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { BrowserRenderer, Source } from "../renderer.ts";
import { Boundary, nest, type Component } from "./nest.ts";

export const renderer: BrowserRenderer<Component> = {
	Boundary,
	mount(element, source) {
		hydrate(h(Root, { source }), element);
	},
};

// Hydrated once. When the source shows something else, this renders it:
// nothing is mounted a second time.
function Root({ source }: { source: Source<Component> }) {
	const [parts, setParts] = useState(source.current());

	useEffect(() => {
		const update = () => setParts(source.current());
		// What changed between the render and this.
		update();
		return source.subscribe(update);
	}, [source]);

	return nest(parts);
}
