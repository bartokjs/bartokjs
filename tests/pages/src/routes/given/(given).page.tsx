import { Link } from "@bartokjs/react";

export default function GivenPage() {
	return (
		<main>
			<h1>What a load of the server is given</h1>
			<Link id="to-given-org" href="/given/acme?tab=members">
				An organization
			</Link>
		</main>
	);
}
