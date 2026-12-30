import { Link } from "@bartokjs/react";

export default function ClientOnlyFromPage() {
	return (
		<main>
			<h1>Before client only</h1>
			<Link id="to-only-browser" href="/only-browser">
				Client only
			</Link>
		</main>
	);
}
