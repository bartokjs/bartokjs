import type { HeadOf } from "@bartokjs/pages";

export const head: HeadOf = { title: "Head page 2" };

export default function HeadElsewherePage() {
	return (
		<main>
			<h1>Elsewhere</h1>
		</main>
	);
}
