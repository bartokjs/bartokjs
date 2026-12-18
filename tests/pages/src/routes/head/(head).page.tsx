import type { HeadOf } from "@bartokjs/pages";
import { Link } from "@bartokjs/react";

// The title is the layout's.
export const head: HeadOf = {
	canonical: "http://example.com/head",
	htmlClassNames: { "head-page": true },
};

export default function HeadPage() {
	return (
		<main>
			<Link href="/head/elsewhere">Elsewhere</Link>
		</main>
	);
}
