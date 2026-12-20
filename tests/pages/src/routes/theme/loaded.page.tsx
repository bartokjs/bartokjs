import type { HeadOf } from "@bartokjs/pages";

export const head: HeadOf = { title: "Theme, in the browser with data" };

// The browser's to render, with the page's data and head in its shell.
export default function ThemeLoadedPage() {
	return (
		<main>
			<h1>A page of the browser with a theme and its data</h1>
		</main>
	);
}
