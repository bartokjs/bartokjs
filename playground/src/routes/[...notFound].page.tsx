import { loaded } from "../lib/index.ts";

export function serverLoad() {
	return loaded({}, { status: 404, common: { section: "Not found" } });
}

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
