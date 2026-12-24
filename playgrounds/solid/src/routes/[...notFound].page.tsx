import { loaded, type HeadOf } from "@bartokjs/pages";
import { Link } from "../renderer/index.ts";

export function serverLoad() {
	return loaded({}, { status: 404, common: { section: "Not found" } });
}

export const head: HeadOf = {
	title: "Not found | Pages with Solid",
	elements: [{ name: "robots", content: "noindex" }],
};

export default function NotFoundPage() {
	return (
		<main>
			<h1>Not found</h1>
			<p>
				There is no page here. <Link href="/">Go home.</Link>
			</p>
		</main>
	);
}
