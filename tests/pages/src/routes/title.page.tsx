import type { HeadOf } from "@bartokjs/pages";

export const head: HeadOf = { title: "Page title" };

export default function TitlePage() {
	return (
		<main>
			<h1>Title</h1>
		</main>
	);
}
