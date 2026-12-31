import { loaded } from "@bartokjs/pages";

// A load of the browser that says a value of the common data: the server
// renders the layout's default, and the browser says the value once it has
// taken the page over, and for a navigation.
export function clientLoad() {
	return loaded({}, { common: { section: "Said by the browser" } });
}

export default function SaidByClientPage() {
	return (
		<main>
			<p id="said-by">A load of the browser</p>
		</main>
	);
}
