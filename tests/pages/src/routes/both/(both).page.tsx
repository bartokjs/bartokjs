import { Link } from "@bartokjs/react";

// Where the tests go from: a page without anything to load.
export default function BothPage() {
	return (
		<main>
			<h1>Loads of both sides</h1>
			<Link id="to-item" href="/both/item/7">
				An item
			</Link>
			<Link id="to-guarded" href="/both/guarded/7">
				An item behind a guard
			</Link>
			<Link id="to-refused" href="/both/guarded/7?deny">
				An item that the guard refuses
			</Link>
			<Link id="to-shelf" href="/both/shelf/a">
				A shelf
			</Link>
			<Link id="to-plain" href="/both/plain">
				A load that calls plainly
			</Link>
			<Link id="to-shell" href="/client/both">
				A page that the browser renders
			</Link>
			<Link id="to-cached" href="/plugin/both">
				A load that fills a query client
			</Link>
			<Link id="to-begun" href="/plugin/begun">
				A load that begins a query
			</Link>
		</main>
	);
}
