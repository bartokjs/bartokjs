import { loaded } from "@bartokjs/pages";

export function serverLoad() {
	return loaded({}, { status: 404 });
}

export const head = { title: "Not found" };

export default function NotFound() {
	return (
		<main>
			<h1>Not found</h1>
		</main>
	);
}
