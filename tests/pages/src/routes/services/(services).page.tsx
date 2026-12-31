import { Link } from "@bartokjs/react";

// Where the tests of the services go from: a page without anything to
// load.
export default function ServicesPage() {
	return (
		<main>
			<h1>Services</h1>
			<Link id="to-loaded" href="/services/loaded">
				A load of both sides
			</Link>
			<Link id="to-kinds" href="/services/kinds">
				A load of each side
			</Link>
		</main>
	);
}
