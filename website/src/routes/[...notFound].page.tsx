import { loaded, type HeadOf } from "@bartokjs/pages";
import { Link } from "@bartokjs/preact";

export function serverLoad() {
	return loaded({}, { status: 404 });
}

export const head: HeadOf = {
	title: "Not found | Bartok",
	description: null,
	canonical: null,
	"og:title": "Not found | Bartok",
	"og:description": null,
	"og:url": null,
	elements: [{ name: "robots", content: "noindex" }],
};

export default function NotFoundPage() {
	return (
		<main class="page">
			<h1>Not found</h1>
			<p>
				There&apos;s no page here. <Link href="/">Go home</Link>, or see{" "}
				<Link href="/docs">the documentation</Link>.
			</p>
		</main>
	);
}
