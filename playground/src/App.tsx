import type { ComponentChildren } from "preact";
import { Nav } from "./components/Nav.tsx";

export function App(props: { children: ComponentChildren }) {
	return (
		<div>
			<aside>
				<Nav />
			</aside>
			{props.children}
		</div>
	);
}
