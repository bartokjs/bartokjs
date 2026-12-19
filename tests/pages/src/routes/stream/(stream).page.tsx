import { Link } from "@bartokjs/react";

export default function StreamIntroPage() {
	return (
		<main>
			<Link id="to-slow" href="/stream/slow">
				A page of which a part waits
			</Link>
		</main>
	);
}
