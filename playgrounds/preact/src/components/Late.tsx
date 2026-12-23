import { Counter } from "./Counter.tsx";

// A module that the browser fetches by itself: the page that shows it
// imports it with `lazy()`.
export default function Late() {
	return (
		<p id="late">
			From a module of its own. <Counter />
		</p>
	);
}
