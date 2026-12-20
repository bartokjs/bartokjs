import type { HeadOf } from "@bartokjs/pages";

export const head: HeadOf = { title: "Theme, in the browser" };

// The browser's to render (`mode` in `vite.config.ts`): its document is a
// shell.
export default function ThemeClientPage() {
	return (
		<main>
			<h1>A page of the browser with a theme</h1>
		</main>
	);
}
