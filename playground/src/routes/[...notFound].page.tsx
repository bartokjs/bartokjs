import { loaded, type HeadOf } from "@bartokjs/pages";

export function serverLoad() {
	return loaded({}, { status: 404, common: { section: "Not found" } });
}

export const head: HeadOf = {
	title: "Not found | Rakkas demo",
	elements: [{ name: "robots", content: "noindex" }],
};

export default function NotFoundPage() {
	return (
		<main>
			<h1>Not found</h1>
			<p>
				There is no page here. <a href="/">Go home.</a>
			</p>
		</main>
	);
}
