// Solid in the browser.
import { createSignal, untrack } from "solid-js";
import { createComponent, hydrate, render } from "@solidjs/web";
import type { BrowserRenderer } from "@bartokjs/pages/renderer";
import type { Reached } from "./context.ts";
import { Boundary, Root, type Component, type Thrown } from "./tree.ts";

export const renderer: BrowserRenderer<Component> = {
	Boundary,
	// Hydrated once, or rendered once into an empty element. When the source
	// shows something else, signals say so to what was rendered: nothing is
	// mounted a second time.
	mount(element, source, reach, rendered) {
		const { navigation, forms, refetch } = reach;

		const [parts, setParts] = createSignal(source.current());
		source.subscribe(() => setParts(() => source.current()));

		const [location, setLocation] = createSignal(navigation.location());
		navigation.subscribe(() => setLocation(() => navigation.location()));

		const [formsChanged, setFormsChanged] = createSignal(0);
		forms.subscribe(() => setFormsChanged((count) => count + 1));

		const [refetchState, setRefetchState] = createSignal(refetch.state());
		refetch.subscribe(() => setRefetchState(() => refetch.state()));

		const reached: Reached = {
			reach,
			location,
			forms: formsChanged,
			refetch: refetchState,
			page: () => source.url(parts()),
		};

		// What a part threw. Solid does not let what is being rendered write
		// a signal, and the source's listeners do: so the source is told when
		// the render is over. It shows other parts then, and the boundary
		// that caught the error shows those in the part's place by itself,
		// since what it failed of has changed.
		const thrown: Thrown = (index, error) => {
			const shown = untrack(parts);
			queueMicrotask(() => source.failed(shown, index, error));
		};

		const root = () =>
			createComponent(Root, {
				parts,
				reached,
				committed: (shown) => source.committed(shown),
				thrown,
			});

		if (rendered) hydrate(root, element);
		else render(root, element);
	},
};
