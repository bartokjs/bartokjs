import { loaded, type HeadOf } from "@bartokjs/pages";
import { Link } from "@bartokjs/react";

// A catch-all page, for every path that no other page or file has.
export function serverLoad() {
	return loaded({}, { status: 404 });
}

export const head: HeadOf = {
	title: "Not found | Short links",
	elements: [{ name: "robots", content: "noindex" }],
};

export default function NotFoundPage() {
	return (
		<main>
			<h1>Not found</h1>
			<p>
				There's no page here. <Link href="/">Go home.</Link>
			</p>
		</main>
	);
}
