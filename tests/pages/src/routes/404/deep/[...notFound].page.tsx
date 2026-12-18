import { loaded } from "@bartokjs/pages";

export function serverLoad() {
	return loaded({}, { status: 404 });
}

export default function DeepNotFoundPage() {
	return (
		<main>
			<h1>Deep 404</h1>
		</main>
	);
}
