import { loaded, type HeadOf } from "@bartokjs/pages";

export function serverLoad() {
	return loaded({}, { status: 404 });
}

export const head: HeadOf = { title: "Not Found" };

export default function NotFoundPage() {
	return (
		<main>
			<h1>Not Found</h1>
		</main>
	);
}
