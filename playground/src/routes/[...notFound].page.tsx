import { loaded } from "@bartokjs/pages";
import { useHead } from "@bartokjs/pages-preact";

export function serverLoad() {
	return loaded({}, { status: 404, common: { section: "Not found" } });
}

export default function NotFoundPage() {
	useHead({
		title: "Not found | Rakkas demo",
		elements: [{ name: "robots", content: "noindex" }],
	});

	return (
		<main>
			<h1>Not found</h1>
			<p>
				There is no page here. <a href="/">Go home.</a>
			</p>
		</main>
	);
}
